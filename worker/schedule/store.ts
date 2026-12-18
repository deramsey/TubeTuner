import type { Slot } from '../../shared/contract';
import { buildDay, DAY_MS } from './engine';
import type { ScheduleDay, ScheduleVideo } from './engine';
import type { Bindings } from '../env';
import { inGenre, isMixId, VIDEO_DATA_TTL_MS } from '../db/mixes';
import { buildMixSnapshot, unpackMixDay } from './mix-store';
import type { CompactMixDay } from './mix-store';

const TTL_MS = 2 * DAY_MS;
type Storage = Pick<Bindings, 'DB' | 'CACHE' | 'SCHEDULE_SALT'>;
type StoredDay = ScheduleDay & { mixRevision?: number };
type Schedules = Map<string, StoredDay>;
type MixRevisions = Map<string, number>;
type SnapshotData = ScheduleDay | CompactMixDay;
interface Proposal { id: string; data: string; expires: number; revision?: number }

function unpackSnapshot(id: string, snapshot: SnapshotData): StoredDay {
  if (!isMixId(id)) return snapshot as ScheduleDay;
  const mix = snapshot as CompactMixDay;
  return { ...unpackMixDay(mix), mixRevision: mix.revision ?? 0 };
}
interface SnapshotRow { channel_id: string; data: string; expires_at: number }

export function dayId(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

export function scheduleKey(id: string, day: string, revision = 0) {
  const key = `sched:v1:${id}:${day}`;
  return revision ? `${key}:r${revision}` : key;
}

async function mixRevisions(db: D1Database, ids: string[]): Promise<MixRevisions> {
  const mixes = ids.filter(isMixId);
  if (!mixes.length) return new Map();
  const { results } = await db.prepare(`
    SELECT 'mix:' || slug AS id, mix_revision AS revision
    FROM genres WHERE slug IN (SELECT substr(value, 5) FROM json_each(?))
  `).bind(JSON.stringify(mixes)).all<{ id: string; revision: number }>();
  return new Map(results.map(({ id, revision }) => [id, revision]));
}

async function trimOptedOutSpills(
  db: D1Database, schedules: Schedules, revisions: MixRevisions, day: string, now: number, recheck = false,
) {
  const boundary = Date.parse(day + 'T00:00:00Z') + DAY_MS;
  const candidates = [...schedules].flatMap(([id, schedule]) => {
    const last = schedule.slots.at(-1);
    return isMixId(id) && (recheck || schedule.mixRevision !== revisions.get(id)) && last?.creator && last.end > boundary
      ? [{ id, videoId: last.videoId, creatorId: last.creator.channelId }]
      : [];
  });
  if (!candidates.length) return;
  const { results } = await db.prepare(`
    SELECT json_extract(candidate.value, '$.id') AS id
    FROM json_each(?1) candidate
    JOIN genres g ON g.slug = substr(json_extract(candidate.value, '$.id'), 5)
    JOIN channels c ON c.id = json_extract(candidate.value, '$.creatorId')
    JOIN videos v ON v.id = json_extract(candidate.value, '$.videoId') AND v.channel_id = c.id
    WHERE c.enabled = 1 AND c.status = 'live' AND ${inGenre('c', 'g.slug')}
      AND v.eligible = 1 AND v.last_checked_at > ?2 AND (v.mix_playback_blocked = 0 OR v.report_count = 0)
  `).bind(JSON.stringify(candidates), now - VIDEO_DATA_TTL_MS).all<{ id: string }>();
  const allowed = new Set(results.map(({ id }) => id));
  for (const { id } of candidates) {
    if (!allowed.has(id)) schedules.get(id)!.slots.at(-1)!.end = boundary;
  }
}

async function readDay(env: Storage, ids: string[], day: string, now: number, revisions: MixRevisions): Promise<Schedules> {
  const schedules: Schedules = new Map();
  const misses: string[] = [];
  // KV supports up to 100 keys in a bulk read.
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const cached = await env.CACHE.get<SnapshotData>(batch.map((id) => scheduleKey(id, day, revisions.get(id))), 'json');
    for (const id of batch) {
      const value = cached.get(scheduleKey(id, day, revisions.get(id)));
      if (value) schedules.set(id, unpackSnapshot(id, value));
      else misses.push(id);
    }
  }
  if (misses.length) {
    const { results } = await env.DB.prepare(`
      SELECT channel_id, data, expires_at FROM schedule_snapshots
      WHERE day = ?1 AND expires_at > ?2 AND channel_id IN (SELECT value FROM json_each(?3))
      UNION ALL
      SELECT channel_id, data, expires_at FROM mix_schedule_snapshots
      WHERE day = ?1 AND expires_at > ?2 AND channel_id IN (SELECT value FROM json_each(?3))
    `).bind(day, now, JSON.stringify(misses)).all<SnapshotRow>();
    for (const row of results) schedules.set(row.channel_id, unpackSnapshot(row.channel_id, JSON.parse(row.data)));
  }
  if (day === dayId(now) || day === dayId(now + DAY_MS)) {
    for (const [id, schedule] of schedules) {
      if (isMixId(id) && schedule.mixRevision !== revisions.get(id)) schedules.delete(id);
    }
  }
  await trimOptedOutSpills(env.DB, schedules, revisions, day, now);
  return schedules;
}

async function creatorProposals(
  env: Storage, missing: string[], day: string, previous: Schedules, now: number,
): Promise<Proposal[]> {
  if (!missing.length) return [];
  const { results } = await env.DB.prepare(`
    SELECT v.channel_id, v.id, v.title, COALESCE(v.thumbnail_url, '') AS thumbnailUrl,
           v.duration_sec AS durationSec, v.last_checked_at AS lastCheckedAt
    FROM videos v WHERE v.eligible = 1 AND v.channel_id IN (SELECT value FROM json_each(?))
      AND v.last_checked_at > ?
    ORDER BY v.channel_id, v.id
  `).bind(JSON.stringify(missing), now - VIDEO_DATA_TTL_MS)
    .all<ScheduleVideo & { channel_id: string; lastCheckedAt: number }>();
  const libraries = new Map<string, typeof results>();
  for (const video of results) {
    let library = libraries.get(video.channel_id);
    if (!library) libraries.set(video.channel_id, library = []);
    library.push(video);
  }
  return [...libraries].map(([id, library]) => {
    const schedule = buildDay(id, day, env.SCHEDULE_SALT, library, previous.get(id));
    const usedIds = new Set(schedule.slots.map((slot) => slot.videoId));
    const expires = library.reduce((limit, video) => usedIds.has(video.id)
      ? Math.min(limit, video.lastCheckedAt + VIDEO_DATA_TTL_MS)
      : limit, now + TTL_MS);
    return { id, data: JSON.stringify(schedule), expires };
  });
}

async function freezeMissing(
  env: Storage, ids: string[], day: string, previous: Schedules, schedules: Schedules, now: number, revisions: MixRevisions,
) {
  const missing = ids.filter((id) => !schedules.has(id));
  if (!missing.length) return;
  const mixIds = missing.filter(isMixId);
  const priorMixes = new Map(mixIds.flatMap((id) => {
    const snapshot = previous.get(id);
    return snapshot ? [[id, snapshot] as const] : [];
  }));
  // A fresh day must not inherit a reported or removed video even if the previous day is frozen.
  await trimOptedOutSpills(env.DB, priorMixes, revisions, dayId(Date.parse(day) - DAY_MS), now, true);
  const [creators, mixes] = await Promise.all([
    creatorProposals(env, missing.filter((id) => !isMixId(id)), day, previous, now),
    Promise.all(mixIds.map((id) => buildMixSnapshot(
      env.DB, id, day, env.SCHEDULE_SALT, now, revisions.get(id) ?? 0, previous.get(id),
    ))).then((proposals) => proposals.filter((proposal) => proposal !== undefined)),
  ]);
  if (day < dayId(now - DAY_MS) || day > dayId(now + DAY_MS)) {
    // Out-of-band queries can calculate a schedule without consuming the daily KV write budget.
    for (const { id, data } of [...creators, ...mixes]) schedules.set(id, unpackSnapshot(id, JSON.parse(data)));
    return;
  }
  await Promise.all([
    freezeProposals(env, 'schedule_snapshots', creators, day, schedules, now),
    freezeProposals(env, 'mix_schedule_snapshots', mixes, day, schedules, now),
  ]);
}

async function freezeProposals(
  env: Storage, table: 'schedule_snapshots' | 'mix_schedule_snapshots',
  proposals: Proposal[], day: string, schedules: Schedules, now: number,
) {
  if (!proposals.length) return;
  const candidateId = "json_extract(candidate.value, '$.id')";
  const canSave = table === 'schedule_snapshots'
    ? `SELECT 1 FROM channels WHERE id = ${candidateId} AND enabled = 1 AND status = 'live'`
    : `SELECT 1 FROM genres WHERE slug = substr(${candidateId}, 5) AND mix_revision = json_extract(candidate.value, '$.revision')`;
  const replaceStale = table === 'mix_schedule_snapshots'
    ? "OR COALESCE(json_extract(mix_schedule_snapshots.data, '$.revision'), 0) <> json_extract(excluded.data, '$.revision')"
    : '';
  const [inserted, chosen] = await env.DB.batch<SnapshotRow>([
    env.DB.prepare(`
      INSERT INTO ${table} (channel_id, day, data, expires_at)
      SELECT ${candidateId}, ?1, json_extract(candidate.value, '$.data'), json_extract(candidate.value, '$.expires')
      FROM json_each(?2) candidate WHERE EXISTS (${canSave})
      ON CONFLICT (channel_id, day) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
      WHERE ${table}.expires_at <= ?3 ${replaceStale}
      RETURNING channel_id
    `).bind(day, JSON.stringify(proposals), now),
    env.DB.prepare(`
      SELECT channel_id, data, expires_at FROM ${table}
      WHERE day = ? AND channel_id IN (SELECT value FROM json_each(?))
    `).bind(day, JSON.stringify(proposals.map(({ id }) => id))),
  ]);
  const winners = new Set(inserted.results.map((row) => row.channel_id));
  for (const row of chosen.results) schedules.set(row.channel_id, unpackSnapshot(row.channel_id, JSON.parse(row.data)));
  // Only the winning generator writes KV, which limits duplicate writes across locations.
  const writes = chosen.results.filter((row) => winners.has(row.channel_id) && row.expires_at - Date.now() >= 61_000);
  for (let i = 0; i < writes.length; i += 6) {
    await Promise.all(writes.slice(i, i + 6).map((row) =>
      env.CACHE.put(scheduleKey(row.channel_id, day, schedules.get(row.channel_id)?.mixRevision), row.data, {
        expiration: Math.floor(row.expires_at / 1000),
      }).catch(() => console.warn('Schedule KV write failed', day)),
    ));
  }
}

export function scheduleBatches(ids: string[]) {
  const mixIds = ids.filter(isMixId);
  const creatorIds = ids.filter((id) => !isMixId(id));
  const batches: string[][] = [];
  // A cold Mix reads multiple catalogs. Give each Mix its own invocation when possible.
  // Reserve at most 30 loopback calls so the caller stays within the platform limit.
  for (const [group, size] of [
    [creatorIds, Math.max(12, Math.ceil(creatorIds.length / 18))],
    [mixIds, Math.max(1, Math.ceil(mixIds.length / 12))],
  ] as const) {
    for (let offset = 0; offset < group.length; offset += size) batches.push(group.slice(offset, offset + size));
  }
  return batches;
}

export async function scheduleWindow(
  env: Storage, ids: string[], from: number, to: number, now = Date.now(),
): Promise<Map<string, Slot[]>> {
  const revisions = await mixRevisions(env.DB, ids);
  const first = Math.floor(from / DAY_MS) * DAY_MS;
  let previous = await readDay(env, ids, dayId(first - DAY_MS), now, revisions);
  if (first === Math.floor(now / DAY_MS) * DAY_MS + DAY_MS) {
    // A direct request for tomorrow still needs today's Mix spill-over on a cold cache.
    const needsToday = ids.filter((id) => isMixId(id) && !previous.has(id));
    if (needsToday.length) {
      const yesterday = await readDay(env, needsToday, dayId(first - 2 * DAY_MS), now, revisions);
      await freezeMissing(env, needsToday, dayId(first - DAY_MS), yesterday, previous, now, revisions);
    }
  }
  const result = new Map(ids.map((id) => [id, [] as Slot[]]));
  for (let midnight = first; midnight < to; midnight += DAY_MS) {
    const day = dayId(midnight);
    const current = await readDay(env, ids, day, now, revisions);
    await freezeMissing(env, ids, day, previous, current, now, revisions);
    for (const [id, slots] of result) {
      const schedule = current.get(id);
      const segmentStart = Math.max(from, midnight);
      const segmentEnd = Math.min(to, midnight + DAY_MS);
      const startAt = schedule?.startAt ?? segmentEnd;
      const spill = previous.get(id)?.slots.at(-1);
      if (spill && spill.start < segmentEnd && spill.end > segmentStart && startAt > segmentStart
          && slots.at(-1)?.start !== spill.start) slots.push(spill);
      for (const slot of schedule?.slots ?? []) {
        if (slot.end > segmentStart && slot.start < segmentEnd) slots.push(slot);
      }
    }
    previous = current;
  }
  return result;
}

export async function prewarmSchedules(env: Storage, ids: string[], scheduledTime: number) {
  const now = Date.now();
  const revisions = await mixRevisions(env.DB, ids);
  const today = dayId(scheduledTime);
  const tomorrow = dayId(scheduledTime + DAY_MS);
  const yesterday = await readDay(env, ids, dayId(scheduledTime - DAY_MS), now, revisions);
  const previous = await readDay(env, ids, today, now, revisions);
  await freezeMissing(env, ids, today, yesterday, previous, now, revisions);
  const next = await readDay(env, ids, tomorrow, now, revisions);
  await freezeMissing(env, ids, tomorrow, previous, next, now, revisions);
}

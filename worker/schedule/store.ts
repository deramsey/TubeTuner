import type { Slot } from '../../shared/contract';
import { buildDay, DAY_MS } from './engine';
import type { ScheduleDay, ScheduleVideo } from './engine';
import type { Bindings } from '../env';

const TTL_MS = 2 * DAY_MS;
const VIDEO_DATA_TTL_MS = 30 * DAY_MS;
type Storage = Pick<Bindings, 'DB' | 'CACHE' | 'SCHEDULE_SALT'>;
type Schedules = Map<string, ScheduleDay>;
interface SnapshotRow { channel_id: string; data: string; expires_at: number }

export function dayId(time: number) {
  return new Date(time).toISOString().slice(0, 10);
}

export function scheduleKey(id: string, day: string) {
  return `sched:v1:${id}:${day}`;
}

async function readDay(env: Storage, ids: string[], day: string, now: number): Promise<Schedules> {
  const schedules: Schedules = new Map();
  const misses: string[] = [];
  // KV supports up to 100 keys in a bulk read.
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const cached = await env.CACHE.get<ScheduleDay>(batch.map((id) => scheduleKey(id, day)), 'json');
    for (const id of batch) {
      const value = cached.get(scheduleKey(id, day));
      if (value) schedules.set(id, value);
      else misses.push(id);
    }
  }
  if (misses.length) {
    const { results } = await env.DB.prepare(`
      SELECT channel_id, data, expires_at FROM schedule_snapshots
      WHERE day = ? AND expires_at > ? AND channel_id IN (SELECT value FROM json_each(?))
    `).bind(day, now, JSON.stringify(misses)).all<SnapshotRow>();
    for (const row of results) schedules.set(row.channel_id, JSON.parse(row.data));
  }
  return schedules;
}

async function freezeMissing(
  env: Storage, ids: string[], day: string, previous: Schedules, schedules: Schedules, now: number,
) {
  const missing = ids.filter((id) => !schedules.has(id));
  if (!missing.length) return;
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
  const proposed = [...libraries].map(([id, library]) => {
    const schedule = buildDay(id, day, env.SCHEDULE_SALT, library, previous.get(id));
    const usedIds = new Set(schedule.slots.map((slot) => slot.videoId));
    const expires = library.reduce((limit, video) => usedIds.has(video.id)
      ? Math.min(limit, video.lastCheckedAt + VIDEO_DATA_TTL_MS)
      : limit, now + TTL_MS);
    return { id, schedule, expires };
  });
  if (!proposed.length) return;
  if (day < dayId(now - DAY_MS) || day > dayId(now + DAY_MS)) {
    // Out-of-band queries can calculate a schedule without consuming the daily KV write budget.
    for (const { id, schedule } of proposed) schedules.set(id, schedule);
    return;
  }
  const snapshotData = proposed.map(({ id, schedule, expires }) => ({ id, data: JSON.stringify(schedule), expires }));

  const [inserted, chosen] = await env.DB.batch<SnapshotRow>([
    env.DB.prepare(`
      INSERT INTO schedule_snapshots (channel_id, day, data, expires_at)
      SELECT c.id, ?1, json_extract(candidate.value, '$.data'), json_extract(candidate.value, '$.expires')
      FROM json_each(?2) candidate JOIN channels c ON c.id = json_extract(candidate.value, '$.id')
      WHERE c.enabled = 1 AND c.status = 'live'
      ON CONFLICT (channel_id, day) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at
      WHERE schedule_snapshots.expires_at <= ?3
      RETURNING channel_id
    `).bind(day, JSON.stringify(snapshotData), now),
    env.DB.prepare(`
      SELECT channel_id, data, expires_at FROM schedule_snapshots
      WHERE day = ? AND channel_id IN (SELECT value FROM json_each(?))
    `).bind(day, JSON.stringify(missing)),
  ]);
  const winners = new Set(inserted.results.map((row) => row.channel_id));
  for (const row of chosen.results) schedules.set(row.channel_id, JSON.parse(row.data));
  // Only the winning generator writes KV, which limits duplicate writes across locations.
  const writes = chosen.results.filter((row) => winners.has(row.channel_id) && row.expires_at - Date.now() >= 61_000);
  for (let i = 0; i < writes.length; i += 6) {
    await Promise.all(writes.slice(i, i + 6).map((row) =>
      env.CACHE.put(scheduleKey(row.channel_id, day), row.data, {
        expiration: Math.floor(row.expires_at / 1000),
      }).catch(() => console.warn('Schedule KV write failed', day)),
    ));
  }
}

export async function scheduleWindow(
  env: Storage, ids: string[], from: number, to: number, now = Date.now(),
): Promise<Map<string, Slot[]>> {
  const first = Math.floor(from / DAY_MS) * DAY_MS;
  let previous = await readDay(env, ids, dayId(first - DAY_MS), now);
  const result = new Map(ids.map((id) => [id, [] as Slot[]]));
  for (let midnight = first; midnight < to; midnight += DAY_MS) {
    const day = dayId(midnight);
    const current = await readDay(env, ids, day, now);
    await freezeMissing(env, ids, day, previous, current, now);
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
  const today = dayId(scheduledTime);
  const tomorrow = dayId(scheduledTime + DAY_MS);
  const yesterday = await readDay(env, ids, dayId(scheduledTime - DAY_MS), now);
  const previous = await readDay(env, ids, today, now);
  await freezeMissing(env, ids, today, yesterday, previous, now);
  const next = await readDay(env, ids, tomorrow, now);
  await freezeMissing(env, ids, tomorrow, previous, next, now);
}

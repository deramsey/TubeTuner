/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { beforeAll, expect, test } from 'vitest';
import type { ScheduleResponse } from '../../shared/contract';
import type { Bindings } from '../env';
import { DAY_MS } from '../schedule/engine';
import { dayId, prewarmSchedules, scheduleKey, scheduleWindow } from '../schedule/store';
import type { CompactMixDay } from '../schedule/mix-store';

const bindings = env as typeof env & Bindings & { TEST_MIGRATIONS: D1Migration[] };
const origin = 'https://mix-opt-out.example.test';
const midnight = Math.floor(Date.now() / DAY_MS) * DAY_MS;
const today = dayId(midnight);
const tomorrow = dayId(midnight + DAY_MS);

beforeAll(async () => {
  await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS);
});

async function seed(prefix: string, block: number) {
  const db = bindings.DB;
  const targeted = prefix + 'x';
  const genres = ['a', 'b', 'c'].map((suffix) => prefix + suffix);
  const channels = genres.flatMap((genre, index) => Array.from({ length: 3 }, (_, i) => ({
    id: genre + i, genre, number: block + index * 100 + i + 1,
  })));
  channels.push({ id: targeted, genre: genres[0], number: block + 4 });
  const now = Date.now();
  await db.batch([
    ...genres.map((genre, i) => db.prepare(
      "INSERT INTO genres (slug, name, color, icon, number_block) VALUES (?1, ?1, '#fff', 'star', ?2)",
    ).bind(genre, block + i * 100)),
    ...channels.map(({ id, genre, number }) => db.prepare(`
      INSERT INTO channels (id, number, title, uploads_playlist_id, primary_genre, enabled, status, created_at, updated_at)
      VALUES (?1, ?2, ?1, 'uploads', ?3, 1, 'live', ?4, ?4)
    `).bind(id, number, genre, now)),
    db.prepare('INSERT INTO channel_genres VALUES (?, ?)').bind(targeted, genres[1]),
    ...channels.map(({ id }) => db.prepare(`
      INSERT INTO videos (id, channel_id, title, duration_sec, eligible, last_checked_at)
      SELECT printf('%s%0*d', ?1, 11 - length(?1), value), ?1, printf('Video %s %d', ?1, value), 1300, 1, ?2
      FROM json_each(?3)
    `).bind(id, now, JSON.stringify(Array.from({ length: 20 }, (_, i) => i)))),
  ]);
  return { targeted, mixes: genres.map((genre) => 'mix:' + genre), genres };
}

async function snapshots(id: string) {
  return (await bindings.DB.prepare(`
    SELECT day, data, expires_at FROM mix_schedule_snapshots WHERE channel_id = ? AND day IN (?, ?) ORDER BY day
  `).bind(id, today, tomorrow).all<{ day: string; data: string; expires_at: number }>()).results;
}

async function signIn() {
  const login = await SELF.fetch(origin + '/api/admin/login', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: bindings.ADMIN_TOKEN }),
  });
  expect(login.status).toBe(204);
  return login.headers.get('set-cookie')!.split(';')[0];
}

function adminWrite(method: string, id: string, cookie: string, body?: object) {
  return SELF.fetch(origin + '/api/admin/channels/' + id, {
    method, headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
}

async function schedule(number: number) {
  const response = await SELF.fetch(origin + `/api/channels/${number}/schedule?from=${midnight}&to=${midnight + 8 * 3_600_000}`);
  expect(response.status).toBe(200);
  return (await response.json<ScheduleResponse>()).slots;
}

test('disabling a creator invalidates both genre snapshots and ignores old KV and HTTP cache entries', async () => {
  const { targeted, mixes } = await seed('disable', 500);
  const cookie = await signIn();
  await prewarmSchedules(bindings, mixes, midnight);
  expect((await schedule(500)).some((slot) => slot.creator?.channelId === targeted)).toBe(true);
  expect((await schedule(600)).some((slot) => slot.creator?.channelId === targeted)).toBe(true);
  const other = await snapshots(mixes[2]);
  expect(other).toHaveLength(2);
  const obsolete = await bindings.CACHE.get(scheduleKey(mixes[0], today));
  expect(obsolete).toBeTruthy();

  const cached = await schedule(500);
  const wanted = cached.find(({ creator }) => creator?.channelId === 'disablea0')!;
  const transient = cached.find(({ creator }) => creator?.channelId === 'disablea1')!;
  const report = await SELF.fetch(origin + '/api/report', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.41' },
    body: JSON.stringify({ videoId: wanted.videoId, channelNumber: 500, errorCode: 150 }),
  });
  expect(report.status).toBe(204);
  const transientReport = await SELF.fetch(origin + '/api/report', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.41' },
    body: JSON.stringify({ videoId: transient.videoId, channelNumber: 500, errorCode: 5 }),
  });
  expect(transientReport.status).toBe(204);
  expect(await bindings.DB.prepare('SELECT report_count, mix_playback_blocked FROM videos WHERE id = ?')
    .bind(wanted.videoId).first()).toEqual({ report_count: 1, mix_playback_blocked: 1 });

  expect((await adminWrite('PATCH', targeted, cookie, { enabled: false })).status).toBe(200);
  expect(await snapshots(mixes[0])).toEqual([]);
  expect(await snapshots(mixes[1])).toEqual([]);
  expect(await bindings.CACHE.get(scheduleKey(mixes[0], today))).toBe(obsolete);

  for (const number of [500, 600]) {
    const slots = await schedule(number);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((slot) => slot.creator?.channelId !== targeted)).toBe(true);
  }
  const [frozen] = await snapshots(mixes[0]);
  const regenerated: CompactMixDay = JSON.parse(frozen.data);
  expect(regenerated.revision).toBe(1);
  expect(regenerated.videos.some(([id]) => id === wanted.videoId)).toBe(false);
  expect(regenerated.videos.some(([id]) => id === transient.videoId)).toBe(true);
  expect(await snapshots(mixes[2])).toEqual(other);
});

test('deleting a creator clears its primary and secondary mixes before D1 cascades its memberships', async () => {
  const { targeted, mixes } = await seed('delete', 800);
  const cookie = await signIn();
  await prewarmSchedules(bindings, mixes, midnight);
  expect((await schedule(800)).some((slot) => slot.creator?.channelId === targeted)).toBe(true);
  expect((await schedule(900)).some((slot) => slot.creator?.channelId === targeted)).toBe(true);
  const other = await snapshots(mixes[2]);

  expect((await adminWrite('DELETE', targeted, cookie)).status).toBe(204);
  expect(await snapshots(mixes[0])).toEqual([]);
  expect(await snapshots(mixes[1])).toEqual([]);
  for (const number of [800, 900]) {
    const slots = await schedule(number);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((slot) => slot.creator?.channelId !== targeted)).toBe(true);
  }
  expect(await snapshots(mixes[2])).toEqual(other);
});

test('genre edits invalidate the union of old and new mixes', async () => {
  const { targeted, mixes, genres } = await seed('genres', 1100);
  const cookie = await signIn();
  await prewarmSchedules(bindings, mixes, midnight);
  expect((await adminWrite('PATCH', targeted, cookie, { genres: [genres[0], genres[2]] })).status).toBe(200);
  for (const id of mixes) expect(await snapshots(id)).toEqual([]);
  expect((await schedule(1200)).every((slot) => slot.creator?.channelId !== targeted)).toBe(true);
  expect((await schedule(1300)).some((slot) => slot.creator?.channelId === targeted)).toBe(true);
});

test('leaving live status invalidates current mixes and stops an opted-out creator spilling from yesterday', async () => {
  const { mixes } = await seed('status', 1400);
  const first = midnight - DAY_MS;
  const yesterday = await scheduleWindow(bindings, [mixes[0]], first, midnight);
  const last = yesterday.get(mixes[0])!.at(-1)!;
  expect(last.end).toBeGreaterThan(midnight);
  await prewarmSchedules(bindings, mixes, midnight);
  const other = await snapshots(mixes[2]);
  const before = await bindings.DB.prepare('SELECT revision FROM lineup_revision').first<number>('revision');

  await bindings.DB.prepare("UPDATE channels SET status = 'insufficient' WHERE id = ?")
    .bind(last.creator!.channelId).run();
  expect(await snapshots(mixes[0])).toEqual([]);
  expect(await bindings.DB.prepare('SELECT revision FROM lineup_revision').first<number>('revision')).toBe(before! + 1);

  const slots = await schedule(1400);
  expect(slots[0].start).toBe(midnight);
  expect(slots.every(({ creator }) => creator?.channelId !== last.creator?.channelId)).toBe(true);
  expect(await snapshots(mixes[2])).toEqual(other);
  expect(await bindings.DB.prepare('SELECT 1 FROM mix_schedule_snapshots WHERE channel_id = ? AND day = ?')
    .bind(mixes[0], dayId(first)).first()).not.toBeNull();
});

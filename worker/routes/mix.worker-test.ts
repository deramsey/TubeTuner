/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, createExecutionContext, createScheduledController, env, SELF } from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { beforeAll, expect, test } from 'vitest';
import type { GuideResponse, Lineup, NowNext, ScheduleResponse } from '../../shared/contract';
import type { Bindings } from '../env';
import worker, { ScheduleWorker } from '../index';
import { DAY_MS } from '../schedule/engine';
import type { CompactMixDay } from '../schedule/mix-store';
import { dayId, scheduleKey, scheduleWindow } from '../schedule/store';

const bindings = env as typeof env & Bindings & {
  TEST_MIGRATIONS: D1Migration[];
  COLD_DB: D1Database;
  COLD_CACHE: KVNamespace;
};
const cold = { ...bindings, DB: bindings.COLD_DB, CACHE: bindings.COLD_CACHE };
const origin = 'https://mix.example.test';
const midnight = Math.floor(Date.now() / DAY_MS) * DAY_MS;
const mixId = 'mix:science';
const channel = (id: string, number: number, genre: string, count: number, enabled = 1) =>
  ({ id, number, genre, count, enabled });
const sources = [
  channel('a', 101, 'science', 60),
  channel('b', 201, 'tech', 30),
  channel('c', 102, 'science', 30),
  channel('d', 301, 'thin', 19),
  channel('e', 302, 'thin', 19),
  channel('f', 303, 'thin', 19),
  channel('g', 401, 'duo', 30),
  channel('h', 402, 'duo', 30),
  channel('i', 403, 'duo', 60, 0),
];

async function seed(db: D1Database) {
  await applyD1Migrations(db, bindings.TEST_MIGRATIONS);
  const genres = ['science', 'tech', 'thin', 'duo'];
  const at = Date.now();
  await db.batch([
    ...genres.map((genre, i) => db.prepare(
      "INSERT INTO genres (slug, name, color, icon, number_block) VALUES (?, ?, '#fff', 'star', ?)",
    ).bind(genre, genre === 'science' ? 'Science' : genre, (i + 1) * 100)),
    ...sources.map(({ id, number, genre, enabled }) => db.prepare(`
      INSERT INTO channels (id, number, title, uploads_playlist_id, primary_genre, enabled, status, created_at, updated_at)
      VALUES (?, ?, ?, 'uploads', ?, ?, 'live', ?, ?)
    `).bind(id, number, 'Creator ' + id, genre, enabled, at, at)),
    // Secondary membership counts, while a duplicated primary membership contributes just once.
    db.prepare("INSERT INTO channel_genres VALUES ('b', 'science'), ('c', 'science'), ('d', 'thin')"),
    ...sources.map(({ id, count }) => db.prepare(`
      INSERT INTO videos (id, channel_id, title, thumbnail_url, duration_sec, eligible, last_checked_at)
      SELECT printf('%s%010d', ?1, value), ?1, printf('Video %s %d', ?1, value),
        'https://i.ytimg.com/example', 7000, 1, ?2 FROM json_each(?3)
    `).bind(id, at, JSON.stringify(Array.from({ length: count }, (_, i) => i)))),
    db.prepare(`
      INSERT INTO videos (id, channel_id, title, duration_sec, eligible, last_checked_at)
      VALUES ('f9999999999', 'f', 'Ineligible', 7000, 0, ?), ('c9999999999', 'c', 'Ineligible', 7000, 0, ?)
    `).bind(at, at),
  ]);
}

beforeAll(async () => {
  await Promise.all([seed(bindings.DB), seed(cold.DB)]);
});

test('cold Mix stores agree, spill-over is contiguous, and repeat reads keep the compact D1 snapshot', async () => {
  const start = midnight - DAY_MS;
  const from = midnight - 5000;
  const to = midnight + 8_000_000;
  // Give both stores the same prior frozen day, independent of other tests' request order.
  await Promise.all([scheduleWindow(bindings, [mixId], start, from), scheduleWindow(cold, [mixId], start, from)]);
  const [a, b] = await Promise.all([
    scheduleWindow(bindings, [mixId], from, to), scheduleWindow(cold, [mixId], from, to),
  ]);
  const first = a.get(mixId)!;
  expect(first).toEqual(b.get(mixId));
  expect(first[0].start).toBeLessThan(midnight);
  expect(first[0].end).toBeGreaterThan(midnight);
  expect(first[1].start).toBe(first[0].end);
  expect(first[1].creator?.channelId).not.toBe(first[0].creator?.channelId);

  const key = scheduleKey(mixId, dayId(midnight));
  const readSnapshot = () => bindings.DB.prepare('SELECT data, expires_at FROM mix_schedule_snapshots WHERE channel_id = ? AND day = ?')
    .bind(mixId, dayId(midnight)).first<{ data: string; expires_at: number }>();
  const frozen = (await readSnapshot())!;
  const compact: CompactMixDay = JSON.parse(frozen.data);
  expect(compact.creators).toHaveLength(3);
  expect(compact.order.length).toBeGreaterThan(10);
  expect(frozen.data).not.toContain('"thumbnailUrl"');

  await bindings.CACHE.delete(key);
  const selected = compact.videos[0][0];
  await bindings.DB.prepare("UPDATE videos SET title = 'Updated video' WHERE id = ?").bind(selected).run();
  expect((await scheduleWindow(bindings, [mixId], from, to)).get(mixId)).toEqual(first);
  expect(await readSnapshot()).toEqual(frozen);
});

test('returns creator metadata on mix schedule, guide and now, and hides ineligible mixes', async () => {
  const from = midnight;
  const to = from + 4_000_000;
  const query = `from=${from}&to=${to}`;
  const get = (path: string) => SELF.fetch(origin + path);
  const lineup = await (await get('/api/lineup')).json<Lineup>();
  expect(lineup.channels.filter(({ kind }) => kind === 'mix')).toEqual([{
    id: mixId, number: 100, title: 'Science Mix', kind: 'mix', primaryGenre: 'science',
    genres: ['science'], youtubeUrl: '', avatarUrl: '',
  }]);

  const response = await get('/api/channels/100/schedule?' + query);
  expect(response.status).toBe(200);
  const { channel, slots } = await response.json<ScheduleResponse>();
  expect(channel.kind).toBe('mix');
  expect(slots[0].creator).toEqual(expect.objectContaining({
    channelId: expect.stringMatching(/^[abc]$/), channelNumber: expect.any(Number), title: expect.stringMatching(/^Creator /),
  }));
  const guide = await (await get('/api/guide?genre=science&' + query)).json<GuideResponse>();
  expect(guide.rows.map(({ channelNumber }) => channelNumber)).toEqual([100, 101, 102, 201]);
  expect(guide.rows[0].slots).toEqual(slots);
  expect(guide.rows[1].slots[0].creator).toBeUndefined();

  const now = await (await get('/api/now?numbers=100,200,300,400')).json<NowNext[]>();
  expect(now).toHaveLength(1);
  expect(now[0]).toMatchObject({ channelNumber: 100, now: { creator: expect.any(Object) }, next: { creator: expect.any(Object) } });
  for (const number of [200, 300, 400]) {
    expect((await get(`/api/channels/${number}/schedule?` + query)).status).toBe(404);
  }
  for (const overrides of [{ FEATURE_MIX_CHANNELS: '0' }, { MIX_MIN_CHANNELS: '4' }]) {
    const runtime = { ...bindings, ...overrides };
    const disabled = await worker.fetch(new Request(origin + '/api/lineup'), runtime, createExecutionContext());
    expect((await disabled.json<Lineup>()).channels.some(({ kind }) => kind === 'mix')).toBe(false);
    const schedule = await worker.fetch(new Request(origin + '/api/channels/100/schedule?' + query), runtime,
      createExecutionContext());
    expect(schedule.status).toBe(404);
  }
});

test('playback reports accept an eligible video from a secondary member of the Mix', async () => {
  const post = (videoId: string) => SELF.fetch(origin + '/api/report', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.25' },
    body: JSON.stringify({ videoId, channelNumber: 100, errorCode: 150 }),
  });
  expect((await post('b0000000000')).status).toBe(204);
  expect((await post('d0000000000')).status).toBe(204);
  const reports = await bindings.DB.prepare("SELECT id, report_count FROM videos WHERE id IN ('b0000000000', 'd0000000000') ORDER BY id").all();
  expect(reports.results).toEqual([{ id: 'b0000000000', report_count: 1 }, { id: 'd0000000000', report_count: 0 }]);
});

test('a cold request for tomorrow builds today before freezing tomorrow', async () => {
  // Use only the second store and a separate timeline so the primary route cache stays untouched.
  const now = midnight - DAY_MS;
  const today = dayId(now);
  const tomorrow = dayId(now + DAY_MS);
  await cold.DB.prepare('DELETE FROM mix_schedule_snapshots WHERE channel_id = ?').bind(mixId).run();
  await Promise.all([today, tomorrow, dayId(now - DAY_MS)].map((day) => cold.CACHE.delete(scheduleKey(mixId, day))));
  const from = now + DAY_MS;
  const slots = await scheduleWindow(cold, [mixId], from, from + 8_000_000, now);
  const [spill, next] = slots.get(mixId)!;
  expect(spill.start).toBeLessThan(from);
  expect(spill.end).toBeGreaterThan(from);
  expect(next.start).toBe(spill.end);
  const { results } = await cold.DB.prepare(
    'SELECT day FROM mix_schedule_snapshots WHERE channel_id = ? ORDER BY day',
  ).bind(mixId).all();
  expect(results).toEqual([{ day: today }, { day: tomorrow }]);
});

test('the prewarm cron includes eligible mixes and keeps one snapshot per day', async () => {
  const prewarm = new ScheduleWorker(createExecutionContext(), bindings);
  const context = Object.assign(createExecutionContext(), { exports: { ScheduleWorker: prewarm } });
  const controller = createScheduledController({ cron: '0 20 * * *', scheduledTime: midnight + 20 * 3_600_000 });
  await worker.scheduled(controller, bindings, context);
  await worker.scheduled(controller, bindings, context);
  const { results } = await bindings.DB.prepare(`
    SELECT channel_id, day FROM mix_schedule_snapshots WHERE day >= ? ORDER BY day, channel_id
  `).bind(dayId(midnight)).all();
  expect(results).toEqual([
    { channel_id: mixId, day: dayId(midnight) },
    { channel_id: mixId, day: dayId(midnight + DAY_MS) },
  ]);
});

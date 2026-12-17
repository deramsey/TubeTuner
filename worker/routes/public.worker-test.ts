/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { beforeAll, expect, test } from 'vitest';
import type { Slot } from '../../shared/contract';
import type { Bindings } from '../env';
import { DAY_MS } from '../schedule/engine';
import { dayId, scheduleKey, scheduleWindow } from '../schedule/store';

const bindings = env as typeof env & Bindings & {
  TEST_MIGRATIONS: D1Migration[];
  COLD_DB: D1Database;
  COLD_CACHE: KVNamespace;
};
const origin = 'https://schedule.example.test';
const midnight = Math.floor(Date.now() / DAY_MS) * DAY_MS;

async function seed(db: D1Database) {
  await applyD1Migrations(db, bindings.TEST_MIGRATIONS);
  await db.batch([
    db.prepare("INSERT INTO genres (slug, name, color, icon, number_block) VALUES ('science', 'Science', '#fff', 'star', 100)"),
    db.prepare(`INSERT INTO channels
      (id, number, title, uploads_playlist_id, primary_genre, status, created_at, updated_at)
      VALUES ('creator', 101, 'Creator', 'uploads', 'science', 'live', 0, 0),
             ('pending', 102, 'Pending', 'uploads2', 'science', 'pending', 0, 0)`),
    db.prepare(`INSERT INTO videos (id, channel_id, title, duration_sec, eligible, last_checked_at)
      VALUES ('aa', 'creator', 'First', 7000, 1, ?), ('zz', 'creator', 'Unavailable', 500, 0, ?)`)
      .bind(Date.now(), Date.now()),
  ]);
}

beforeAll(async () => {
  await Promise.all([seed(bindings.DB), seed(bindings.COLD_DB)]);
});

test('independent cold storage produces identical spill-over schedules, then freezes them', async () => {
  const from = midnight - 5000;
  const to = midnight + 8_000_000;
  const [one, two] = await Promise.all([
    scheduleWindow(bindings, ['creator'], from, to),
    scheduleWindow({ ...bindings, DB: bindings.COLD_DB, CACHE: bindings.COLD_CACHE }, ['creator'], from, to),
  ]);
  expect(one).toEqual(two);
  const [spill, next] = one.get('creator')!;
  expect(spill.start).toBeLessThan(midnight);
  expect(spill.end).toBeGreaterThan(midnight);
  expect(next.start).toBe(spill.end);
  expect(await bindings.CACHE.get(scheduleKey('creator', dayId(midnight)))).toBeTruthy();

  await bindings.DB.prepare("UPDATE videos SET title = 'Changed' WHERE id = 'aa'").run();
  expect(await scheduleWindow(bindings, ['creator'], from, to)).toEqual(one);
});

test('exposes live-only lineup, windowed guide and channel schedules, and Now/Next', async () => {
  const url = (path: string) => SELF.fetch(origin + path);
  const lineup = await url('/api/lineup');
  expect(lineup.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=300');
  expect(await lineup.json()).toMatchObject({ channels: [{ number: 101 }] });
  const from = midnight - 5000;
  const to = midnight + 8_000_000;
  const query = `from=${from}&to=${to}`;
  const schedule = await url('/api/channels/101/schedule?' + query);
  const body = await schedule.json<{ slots: Slot[] }>();
  expect(body.slots[0].start).toBeLessThan(midnight);
  expect(body.slots.every(({ videoId }) => videoId === 'aa')).toBe(true);
  expect(schedule.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60');
  const guide = await url('/api/guide?' + query + '&genre=science');
  expect(await guide.json()).toEqual({ rows: [{ channelNumber: 101, slots: body.slots }] });
  expect(await (await url('/api/guide?' + query + '&genre=other')).json()).toEqual({ rows: [] });
  const now = await url('/api/now?numbers=101,102,101');
  expect(now.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
  expect(await now.json()).toMatchObject([{ channelNumber: 101, now: { videoId: 'aa' }, next: { videoId: 'aa' } }]);
  expect((await url('/api/channels/102/schedule?' + query)).status).toBe(404);
  expect((await url('/api/guide?from=1&to=20000000')).status).toBe(400);
  expect((await url('/api/now?numbers=abc')).status).toBe(400);
});

test('a wide guide loads schedules across real Worker loopback invocations', async () => {
  const ids = Array.from({ length: 13 }, (_, index) => `wide-${index}`);
  await bindings.DB.batch(ids.flatMap((id, index) => [
    bindings.DB.prepare(`INSERT INTO channels
      (id, number, title, uploads_playlist_id, primary_genre, status, created_at, updated_at)
      VALUES (?, ?, ?, 'uploads', 'science', 'live', 0, 0)`)
      .bind(id, 110 + index, id),
    bindings.DB.prepare(`INSERT INTO videos (id, channel_id, title, duration_sec, eligible, last_checked_at)
      VALUES (?, ?, ?, 7000, 1, ?)`).bind(id, id, id, Date.now()),
  ]));
  const response = await SELF.fetch(origin + `/api/guide?from=${midnight}&to=${midnight + 7_200_000}`);
  expect(response.status).toBe(200);
  const { rows } = await response.json<{ rows: { channelNumber: number; slots: Slot[] }[] }>();
  expect(rows).toHaveLength(14);
  expect(rows.every((row) => row.slots.length > 0)).toBe(true);
});

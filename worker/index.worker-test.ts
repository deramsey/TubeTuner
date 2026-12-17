/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { env, SELF, applyD1Migrations, createExecutionContext, createScheduledController } from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { expect, test, vi } from 'vitest';
import type { Bindings } from './env';
import worker from './index';

const bindings = env as typeof env & Bindings & { TEST_MIGRATIONS: D1Migration[] };

test('serves server time without caching and allows YouTube frames', async () => {
  const before = Date.now();
  const response = await SELF.fetch('https://example.test/api/time');
  expect(response.status).toBe(200);
  const { now } = await response.json<{ now: number }>();
  expect(now).toBeGreaterThanOrEqual(before);
  expect(now).toBeLessThanOrEqual(Date.now());
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(response.headers.get('content-security-policy')).toContain('frame-src https://www.youtube.com https://www.youtube-nocookie.com');
  expect(response.headers.get('permissions-policy')).toContain('fullscreen=(self "https://www.youtube.com"');
});

test('returns JSON errors with security headers', async () => {
  const response = await SELF.fetch('https://example.test/api/missing');
  expect(response.status).toBe(404);
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await response.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'API route not found' } });
});

test('applies the initial D1 migration with both bindings available', async () => {
  await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS);
  const { results } = await bindings.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
  expect(results.map(({ name }) => name)).toEqual(expect.arrayContaining([
    'genres', 'channels', 'channel_genres', 'videos', 'ingest_log', 'quota_ledger',
  ]));
  expect(await bindings.CACHE.get('missing')).toBeNull();
});

test('scheduled ingest uses the D1 quota ledger and scheduled refresh deletes expired data', async () => {
  const db = bindings.DB;
  await applyD1Migrations(db, bindings.TEST_MIGRATIONS);
  const now = Date.now();
  await db.batch([
    db.prepare("INSERT INTO genres (slug,name,color,icon,number_block) VALUES ('cron','Cron','#fff','film',900)"),
    db.prepare(`INSERT INTO channels
      (id, number, title, uploads_playlist_id, primary_genre, created_at, updated_at, last_refreshed_at)
      VALUES ('cron', 901, 'Cron channel', 'cron-uploads', 'cron', ?, ?, ?)`).bind(now, now, now),
  ]);
  const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    expect(new URL(String(input)).pathname).toBe('/youtube/v3/playlistItems');
    return Response.json({ items: [] });
  });
  const jobEnv = { ...bindings, YOUTUBE_API_KEY: 'synthetic-cron-key' };
  const ctx = createExecutionContext() as Parameters<typeof worker.scheduled>[2];
  try {
    await worker.scheduled(createScheduledController({ cron: '*/10 * * * *', scheduledTime: now }), jobEnv, ctx);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(await db.prepare('SELECT SUM(units) AS units FROM quota_ledger').first('units')).toBe(1);

    await db.prepare(`INSERT INTO videos (id, channel_id, title, duration_sec, eligible, last_checked_at)
      VALUES ('expired', 'cron', 'Expired', 1000, 1, ?)`).bind(now - 31 * 86_400_000).run();
    await worker.scheduled(createScheduledController({ cron: '30 3 * * *', scheduledTime: now }), jobEnv, ctx);
    expect(await db.prepare("SELECT id FROM videos WHERE id = 'expired'").first()).toBeNull();
    expect(upstream).toHaveBeenCalledTimes(1);
  } finally {
    upstream.mockRestore();
  }
});

test('missing YouTube credentials log at most one failure per rolling hour across both crons', async () => {
  const db = bindings.DB;
  await applyD1Migrations(db, bindings.TEST_MIGRATIONS);
  const hour = 3_600_000;
  const initial = Math.floor(Date.now() / hour) * hour - 60_000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(initial);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const upstream = vi.spyOn(globalThis, 'fetch');
  const run = (cron: string, key?: string) => worker.scheduled(
    createScheduledController({ cron, scheduledTime: Date.now() }),
    { ...bindings, YOUTUBE_API_KEY: key },
    createExecutionContext() as Parameters<typeof worker.scheduled>[2],
  );
  const failures = async () => (await db.prepare(`
    SELECT at, job, units, ok, message FROM ingest_log
    WHERE message = 'YOUTUBE_API_KEY not configured' ORDER BY at
  `).all()).results;
  try {
    await Promise.all([run('*/10 * * * *'), run('30 3 * * *', '   ')]);
    expect(await failures()).toEqual([
      { at: initial, job: expect.stringMatching(/^(ingest|refresh)$/), units: 0, ok: 0, message: 'YOUTUBE_API_KEY not configured' },
    ]);

    clock.mockReturnValue(initial + hour - 1);
    await run('30 3 * * *');
    expect(await failures()).toHaveLength(1);

    clock.mockReturnValue(initial + hour);
    await run('30 3 * * *');
    expect(await failures()).toHaveLength(2);
    expect((await failures())[1]).toMatchObject({ job: 'refresh', at: initial + hour, ok: 0, units: 0 });
    expect(upstream).not.toHaveBeenCalled();
  } finally {
    upstream.mockRestore();
    warn.mockRestore();
    clock.mockRestore();
  }
});

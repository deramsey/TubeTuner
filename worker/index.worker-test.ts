/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { env, SELF, applyD1Migrations } from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { expect, test } from 'vitest';
import type { Bindings } from './env';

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

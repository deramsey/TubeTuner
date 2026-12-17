/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, SELF } from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { beforeAll, expect, test, vi } from 'vitest';
import { issueSession, SESSION_SECONDS, tokensMatch, verifySession } from '../auth/session';
import type { Bindings } from '../env';
import { createAdminRoutes } from './admin';
import { resolveYouTubeChannel } from '../admin-resolver';
import { FIXTURE_CHANNEL_RESPONSE, FIXTURE_PLAYLIST_PAGE_1, FIXTURE_VIDEOS_RESPONSE } from '../youtube/fixtures';

const bindings = env as typeof env & Bindings & { TEST_MIGRATIONS: D1Migration[] };
const origin = 'https://admin.example.test';
const publicOrigin = 'https://reports.example.test';
const id = 'UCabcdefghijklmnopqrstuv';
const videoId = 'videosample';

function request(path: string, method = 'GET', options: { body?: unknown; cookie?: string; origin?: string } = {}) {
  const headers = new Headers();
  if (options.cookie) headers.set('Cookie', options.cookie);
  if (options.origin) headers.set('Origin', options.origin);
  if (options.body) headers.set('Content-Type', 'application/json');
  return new Request(origin + '/api/admin' + path, {
    method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

async function login() {
  const response = await SELF.fetch(request('/login', 'POST', { origin, body: { token: bindings.ADMIN_TOKEN } }));
  expect(response.status).toBe(204);
  return response.headers.get('set-cookie')!;
}

beforeAll(async () => {
  await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS);
});

test('requires authentication and a same-origin mutation, with secure session cookies', async () => {
  expect((await SELF.fetch(request('/channels'))).status).toBe(401);
  expect((await SELF.fetch(request('/login', 'POST', { origin, body: { token: 'wrong' } }))).status).toBe(401);
  expect((await SELF.fetch(request('/login', 'POST', { body: { token: bindings.ADMIN_TOKEN } }))).status).toBe(403);
  const header = await login();
  for (const attribute of ['__Host-couchwave-admin=', 'Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Max-Age=43200']) {
    expect(header).toContain(attribute);
  }
  const cookie = header.split(';')[0];
  expect((await SELF.fetch(request('/channels', 'GET', { cookie, origin: 'https://other.test' }))).status).toBe(403);
  const channels = await SELF.fetch(request('/channels', 'GET', { cookie }));
  expect(channels.status).toBe(200);
  expect(channels.headers.get('Cache-Control')).toBe('no-store');
  expect((await SELF.fetch(request('/logout', 'POST', { cookie, origin: 'https://other.test' }))).status).toBe(403);
  const logout = await SELF.fetch(request('/logout', 'POST', { cookie, origin }));
  expect(logout.status).toBe(204);
  expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
});

test('uses fixed-size timing-safe comparison and rejects expired or tampered cookies', async () => {
  const compare = vi.spyOn(crypto.subtle, 'timingSafeEqual');
  try {
    expect(await tokensMatch('token', 'token')).toBe(true);
    expect(await tokensMatch('longer wrong token', 'token')).toBe(false);
    expect(compare).toHaveBeenCalledTimes(2);
    expect(compare.mock.calls.every(([a, b]) => a.byteLength === 32 && b.byteLength === 32)).toBe(true);
  } finally {
    compare.mockRestore();
  }
  const secret = bindings.SESSION_SECRET!;
  const now = Date.now();
  const signed = await issueSession(secret, now);
  expect(await verifySession(secret, signed, now + (SESSION_SECONDS - 1) * 1000)).toBe(true);
  expect(await verifySession(secret, signed, now + SESSION_SECONDS * 1000)).toBe(false);
  expect(await verifySession('wrong signing secret', signed, now)).toBe(false);
  const old = await issueSession(secret, now - SESSION_SECONDS * 1000);
  expect((await SELF.fetch(request('/channels', 'GET', { cookie: '__Host-couchwave-admin=' + old }))).status).toBe(401);
});

test('manages genres and channels, queues a single refresh, and busts a cached lineup', async () => {
  const cookie = (await login()).split(';')[0];
  const send = (path: string, method: string, body?: unknown) => SELF.fetch(request(path, method, { cookie, origin, body }));
  expect((await send('/genres', 'POST', { slug: 'tech', name: 'Tech', color: '#123456', icon: 'chip', numberBlock: 200 })).status).toBe(201);
  expect((await send('/genres', 'PATCH', { slug: 'tech', name: 'Technology' })).status).toBe(200);
  const channels = { channelId: id, number: 201, primaryGenre: 'tech', genres: ['tech'] };
  expect((await send('/channels', 'POST', channels)).status).toBe(409);

  const previewRoutes = createAdminRoutes(async () => ({
    id, title: 'Technology Channel', handle: '@tech', avatarUrl: '', uploadsPlaylistId: 'UUtech', madeForKids: false,
  }));
  const preview = await previewRoutes.fetch(new Request(origin + '/channels/resolve', {
    method: 'POST', headers: { cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: '@tech' }),
  }), bindings);
  expect(preview.status).toBe(200);
  const created = await send('/channels', 'POST', channels);
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({ title: 'Technology Channel', status: 'pending', genres: ['tech'] });
  expect((await send('/channels/' + id, 'PATCH', { number: 301 })).status).toBe(400);
  expect((await send('/channels/' + id + '/refresh', 'POST')).status).toBe(202);
  expect((await send('/channels/' + id + '/refresh', 'POST')).status).toBe(202);
  expect(await bindings.DB.prepare('SELECT COUNT(*) AS count FROM channel_refresh_requests WHERE channel_id = ?')
    .bind(id).first('count')).toBe(1);
  await bindings.DB.prepare("UPDATE channels SET status = 'live' WHERE id = ?").bind(id).run();
  const lineup = origin + '/api/lineup';
  expect(await (await SELF.fetch(lineup)).json()).toMatchObject({ channels: [{ id }] });
  expect((await send('/channels/' + id, 'PATCH', { enabled: false })).status).toBe(200);
  expect(await (await SELF.fetch(lineup)).json()).toMatchObject({ channels: [] });
  expect((await send('/channels/' + id + '/refresh', 'POST')).status).toBe(409);
  expect((await send('/channels/' + id, 'DELETE')).status).toBe(204);
  expect(await bindings.DB.prepare('SELECT id FROM channels WHERE id = ?').bind(id).first()).toBeNull();
  expect(await bindings.DB.prepare('SELECT * FROM channel_refresh_requests WHERE channel_id = ?').bind(id).first()).toBeNull();
  expect(await (await send('/ingest', 'GET')).json()).toMatchObject({ quota: { used: 0, limit: 8000 }, flaggedVideos: [] });
});

test('limits reports per IP, checks channel membership, and increments only accepted reports', async () => {
  await bindings.DB.batch([
    bindings.DB.prepare("INSERT INTO genres (slug, name, color, icon, number_block) VALUES ('report', 'Report', '#fff', 'flag', 300)"),
    bindings.DB.prepare(`INSERT INTO channels (id, number, title, uploads_playlist_id, primary_genre, status, created_at, updated_at)
      VALUES ('reports', 301, 'Reports', 'uploads', 'report', 'live', 0, 0)`),
    bindings.DB.prepare(`INSERT INTO videos (id, channel_id, title, duration_sec, eligible, last_checked_at)
      VALUES (?, 'reports', 'Sample', 1000, 1, ?)`).bind(videoId, Date.now()),
  ]);
  const post = (channelNumber: number, ip: string) => SELF.fetch(publicOrigin + '/api/report', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({ videoId, channelNumber, errorCode: 150 }),
  });
  expect((await post(300, '192.0.2.1')).status).toBe(204);
  for (let i = 0; i < 9; i++) expect((await post(301, '192.0.2.1')).status).toBe(204);
  const limited = await post(301, '192.0.2.1');
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
  expect((await post(301, '192.0.2.2')).status).toBe(204);
  const count = await bindings.DB.prepare('SELECT report_count FROM videos WHERE id = ?').bind(videoId).first('report_count');
  expect(count).toBe(10);
});

test('resolves a handle through the real quota-metered client using YouTube fixtures', async () => {
  const cookie = (await login()).split(';')[0];
  const upstream = vi.fn<typeof fetch>(async (input) => {
    const endpoint = new URL(String(input)).pathname.split('/').at(-1);
    if (endpoint === 'channels') return Response.json(FIXTURE_CHANNEL_RESPONSE);
    if (endpoint === 'playlistItems') return Response.json(FIXTURE_PLAYLIST_PAGE_1);
    if (endpoint === 'videos') return Response.json(FIXTURE_VIDEOS_RESPONSE);
    throw new Error('Unexpected endpoint');
  });
  const previewRoutes = createAdminRoutes((input, config) => resolveYouTubeChannel(input, config, upstream));
  const response = await previewRoutes.fetch(new Request(origin + '/channels/resolve', {
    method: 'POST', headers: { cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: '@veritasium' }),
  }), { ...bindings, YOUTUBE_API_KEY: 'fixture-key' });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ sampleChecked: expect.any(Number), sampleEligible: expect.any(Number) });
  expect(upstream).toHaveBeenCalledTimes(3);
  expect(await bindings.DB.prepare('SELECT SUM(units) AS units FROM quota_ledger').first('units')).toBe(3);
  expect(await bindings.DB.prepare("SELECT COUNT(*) AS count FROM ingest_log WHERE job = 'resolve'").first('count')).toBe(3);
});

test('admin ingest warns immediately for a missing key and clears the warning when configured', async () => {
  const cookie = (await login()).split(';')[0];
  const missing = await SELF.fetch(request('/ingest', 'GET', { cookie }));
  expect(missing.status).toBe(200);
  expect(missing.headers.get('Cache-Control')).toBe('no-store');
  expect(await missing.json()).toMatchObject({ warnings: ['missingYouTubeKey'] });

  const admin = createAdminRoutes();
  const configured = await admin.fetch(new Request(origin + '/ingest', { headers: { cookie } }),
    { ...bindings, YOUTUBE_API_KEY: 'synthetic-configured-key' });
  expect(configured.status).toBe(200);
  expect(await configured.json()).toMatchObject({ warnings: [] });
});

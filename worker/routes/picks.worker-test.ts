/// <reference types="@cloudflare/vitest-pool-workers/types" />
import {
  applyD1Migrations, createExecutionContext, createScheduledController, env, waitOnExecutionContext,
} from 'cloudflare:test';
import type { D1Migration } from 'cloudflare:test';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import type { Lineup, NowNext, PicksAdminChannel, ReplacePicksVideosResponse, ScheduleResponse } from '../../shared/contract';
import type { Bindings } from '../env';
import worker from '../index';
import { DAY_MS } from '../schedule/engine';
import { D1QuotaLedger, type RawVideoItem } from '../youtube';

const bindings = env as typeof env & Bindings & { TEST_MIGRATIONS: D1Migration[] };
const jobEnv = { ...bindings, YOUTUBE_API_KEY: 'synthetic-picks-key' };
const origin = 'https://picks.example.test';
const settings = { name: 'Holiday Picks', color: '#357', icon: 'compass' };
const ids = ['pickvid0001', 'pickvid0002', 'pickvid0003', 'pickvid0004', 'pickvid0005', 'pickvid0006', 'pickvid0007'];
const tenHours = 10 * 60 * 60 * 1000;
const noon = Date.UTC(2026, 11, 18, 12);

beforeAll(async () => applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS));
afterEach(() => vi.restoreAllMocks());

function fixture(id: string, details: Partial<RawVideoItem> = {}): RawVideoItem {
  return {
    id,
    snippet: { title: 'Video ' + id, channelId: 'source-creator', channelTitle: 'Source Creator', liveBroadcastContent: 'none' },
    contentDetails: { duration: 'PT2M' },
    status: { embeddable: true, privacyStatus: 'public', uploadStatus: 'processed' },
    ...details,
  };
}

function youtube(items: RawVideoItem[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe('/youtube/v3/videos');
    const requested = url.searchParams.get('id')!.split(',');
    return Response.json({ items: items.filter(({ id }) => requested.includes(id)) });
  });
}

async function send(path: string, method = 'GET', data?: unknown, cookie?: string, overrides: Partial<Bindings> = {}) {
  const ctx = createExecutionContext();
  const headers = new Headers({ Origin: origin });
  if (cookie) headers.set('Cookie', cookie);
  if (data !== undefined) headers.set('Content-Type', 'application/json');
  const response = await worker.fetch(new Request(origin + '/api' + path, {
    method, headers, body: data === undefined ? undefined : JSON.stringify(data),
  }), { ...jobEnv, ...overrides }, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

async function admin() {
  const response = await send('/admin/login', 'POST', { token: bindings.ADMIN_TOKEN });
  expect(response.status).toBe(204);
  const cookie = response.headers.get('set-cookie')!.split(';')[0];
  return (path: string, method = 'GET', data?: unknown, overrides?: Partial<Bindings>) =>
    send('/admin' + path, method, data, cookie, overrides);
}

test('publishes ordered Picks on all schedule routes, with long slots and inclusive UTC dates', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(noon);
  const upstream = youtube([fixture(ids[0], { contentDetails: { duration: 'PT10H' } }), fixture(ids[1]), fixture(ids[2])]);
  expect((await send('/admin/picks')).status).toBe(401);
  const request = await admin();
  const create = await request('/picks', 'POST', { ...settings, starts_on: '2026-12-18', ends_on: '2026-12-18' });
  expect(create.status, await create.clone().text()).toBe(201);
  const item = await create.json<PicksAdminChannel>();
  const { id, number } = item;
  const path = '/picks/' + id;
  expect(item).toMatchObject({ number: 9001, active: false, enabled: true, videos: [] });
  const lineup = async () => (await (await send('/lineup')).json<Lineup>()).channels;
  expect(await lineup()).not.toContainEqual(expect.objectContaining({ id }));
  const result = await request(path + '/videos', 'PUT', {
    videos: [
      'https://www.youtube.com/watch?v=' + ids[0], 'https://youtu.be/' + ids[1], 'https://youtube.com/shorts/' + ids[2],
    ].join('\n'),
  });
  expect(result.status, await result.clone().text()).toBe(200);
  const { channel, applied, results } = await result.json<ReplacePicksVideosResponse>();
  expect(applied).toBe(true);
  expect(results.map(({ videoId, ok }) => [videoId, ok])).toEqual(ids.slice(0, 3).map((videoId) => [videoId, true]));
  expect(channel.videos[0]).toMatchObject({ durationSec: 36000, creatorTitle: 'Source Creator', position: 1 });
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(await bindings.DB.prepare('SELECT SUM(units) AS units FROM quota_ledger').first('units')).toBe(1);
  expect(await lineup()).toContainEqual(expect.objectContaining({ id, number, kind: 'picks', title: settings.name }));
  expect((await (await request('/picks')).json<PicksAdminChannel[]>()).find((row) => row.id === id)?.active).toBe(true);
  expect((await (await request(path)).json<PicksAdminChannel>()).loop_epoch).toBe(noon);
  const query = '?from=' + noon + '&to=' + (noon + tenHours + 5 * 60_000);
  const schedulePath = '/channels/' + number + '/schedule';
  const { slots } = await (await send(schedulePath + query)).json<ScheduleResponse>();
  expect(slots.map(({ videoId, start, end }) => [videoId, start - noon, end - noon])).toEqual([
    [ids[0], 0, tenHours], [ids[1], tenHours, tenHours + 120_000],
    [ids[2], tenHours + 120_000, tenHours + 240_000], [ids[0], tenHours + 240_000, 2 * tenHours + 240_000],
  ]);
  expect(slots[0].creator).toEqual({ channelId: 'source-creator', title: 'Source Creator' });
  const { rows } = await (await send('/guide?from=' + noon + '&to=' + (noon + 60_000))).json<{ rows: unknown[] }>();
  expect(rows).toContainEqual({ channelNumber: number, slots: [slots[0]] });
  const [nowNext] = await (await send('/now?numbers=' + number)).json<NowNext[]>();
  expect(nowNext).toEqual({ channelNumber: number, now: slots[0], next: slots[1] });

  clock.mockReturnValue(noon - DAY_MS);
  expect(await lineup()).not.toContainEqual(expect.objectContaining({ id }));
  clock.mockReturnValue(noon + DAY_MS);
  expect(await lineup()).not.toContainEqual(expect.objectContaining({ id }));
  expect((await send(schedulePath + query)).status).toBe(404);
  clock.mockReturnValue(noon);
  expect((await request(path, 'PATCH', { enabled: false })).status).toBe(200);
  expect(await lineup()).not.toContainEqual(expect.objectContaining({ id }));
  expect((await send(schedulePath + query)).status).toBe(404);
  expect((await request(path, 'DELETE')).status).toBe(204);
  expect((await request(path)).status).toBe(404);
  expect(await bindings.DB.prepare('SELECT 1 FROM picks_videos WHERE channel_id = ?').bind(id).first()).toBeNull();
});

test('reports per-input validation failures and preserves the loop after rejected updates', async () => {
  youtube([
    fixture(ids[0]), fixture(ids[1], { status: { privacyStatus: 'private', embeddable: false } }),
    fixture(ids[2], { status: { privacyStatus: 'public', embeddable: false } }),
    fixture(ids[3], { snippet: { liveBroadcastContent: 'upcoming' } }),
    fixture(ids[4], { contentDetails: {} }),
    fixture(ids[5], { snippet: { liveBroadcastContent: 'live' } }),
  ]);
  const request = await admin();
  const item = await (await request('/picks', 'POST', settings)).json<PicksAdminChannel>();
  const path = '/picks/' + item.id + '/videos';
  const replacement = { videos: [
    'https://www.youtube-nocookie.com/embed/' + ids[0], ids[0], ...ids.slice(1), 'https://not-youtube.test/watch?v=' + ids[0],
  ] };
  const res = await request(path, 'PUT', replacement);
  expect(res.status, await res.clone().text()).toBe(200);
  const report = await res.json<ReplacePicksVideosResponse>();
  expect(report.results.map(({ reason }) => reason)).toEqual([
    undefined, 'duplicate', 'private', 'not_embeddable', 'live', 'duration_unknown', 'live', 'not_found', 'invalid_url',
  ]);
  expect(report.channel.videos.map(({ videoId }) => videoId)).toEqual([ids[0]]);
  const retry = await (await request(path, 'PUT', { videos: [ids[6]] })).json<ReplacePicksVideosResponse>();
  expect(retry).toMatchObject({ applied: false, channel: { loop_epoch: report.channel.loop_epoch, videos: report.channel.videos } });
  expect((await request(path, 'PUT', { videos: [ids[0]] }, { YOUTUBE_API_KEY: '' })).status).toBe(503);
  expect((await request(path, 'PUT', { videos: Array(101).fill(ids[0]) })).status).toBe(422);
  const empty = await (await request(path, 'PUT', { videos: [] })).json<ReplacePicksVideosResponse>();
  expect(empty).toMatchObject({ applied: true, channel: { active: false, videos: [] }, results: [] });
  expect((await request('/picks/' + item.id, 'DELETE')).status).toBe(204);
});

test('charges the shared quota per batch and preserves the loop if the daily stop is reached', async () => {
  const limit = String(await new D1QuotaLedger(bindings.DB).getUsed() + 2);
  const many = Array.from({ length: 51 }, (_, index) => 'batch' + String(index).padStart(6, '0'));
  const upstream = youtube(many.map((id) => fixture(id)));
  const request = await admin();
  const item = await (await request('/picks', 'POST', settings)).json<PicksAdminChannel>();
  const path = '/picks/' + item.id;
  const save = await request(path + '/videos', 'PUT', { videos: many }, { DAILY_QUOTA_STOP: limit });
  expect(save.status, await save.clone().text()).toBe(200);
  const report = await save.json<ReplacePicksVideosResponse>();
  expect(report.channel.videos).toHaveLength(51);
  const blocked = await request(path + '/videos', 'PUT', { videos: [many[0]] }, { DAILY_QUOTA_STOP: limit });
  expect(blocked.status).toBe(429);
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(await (await request(path)).json<PicksAdminChannel>()).toEqual(report.channel);
  expect((await request(path, 'DELETE')).status).toBe(204);
});

test('refresh cron updates source metadata, removes unavailable videos, and hides an empty channel', async () => {
  const initial = [fixture(ids[0]), fixture(ids[1]), fixture(ids[2])];
  const upstream = youtube(initial);
  const request = await admin();
  const item = await (await request('/picks', 'POST', settings)).json<PicksAdminChannel>();
  const path = '/picks/' + item.id;
  expect((await request(path + '/videos', 'PUT', { videos: ids.slice(0, 3) })).status).toBe(200);
  const stale = () => bindings.DB.prepare('UPDATE picks_videos SET checked_at = ? WHERE channel_id = ?')
    .bind(Date.now() - 26 * DAY_MS, item.id).run();
  const refresh = () => worker.scheduled(
    createScheduledController({ cron: '30 3 * * *', scheduledTime: Date.now() }), jobEnv,
    createExecutionContext() as Parameters<typeof worker.scheduled>[2],
  );
  const refreshed = [
    fixture(ids[0], { snippet: { ...initial[0].snippet, channelTitle: 'Updated Creator' } }),
    fixture(ids[1], { status: { privacyStatus: 'public', embeddable: false } }),
  ];
  initial.splice(0, initial.length, ...refreshed);
  await stale();
  await refresh();
  let channel = await (await request(path)).json<PicksAdminChannel>();
  expect(channel).toMatchObject({ active: true, videos: [
    { embeddable: true, creatorTitle: 'Updated Creator', reason: null },
    { embeddable: false, title: null, reason: 'not_embeddable' },
    { embeddable: false, title: null, reason: 'not_found' },
  ] });
  const [playing] = await (await send('/now?numbers=' + item.number)).json<NowNext[]>();
  expect(playing).toMatchObject({ now: { videoId: ids[0] }, next: { videoId: ids[0] } });
  initial.length = 0;
  await stale();
  await refresh();
  channel = await (await request(path)).json<PicksAdminChannel>();
  expect(channel.active).toBe(false);
  expect((await (await send('/lineup')).json<Lineup>()).channels).not.toContainEqual(expect.objectContaining({ id: item.id }));
  expect(upstream).toHaveBeenCalledTimes(3);
  expect((await request(path, 'DELETE')).status).toBe(204);
});

test('validates dates and checks number conflicts with Picks and genre blocks', async () => {
  const request = await admin();
  expect((await request('/picks', 'POST', { ...settings, number: 901 })).status).toBe(422);
  expect((await request('/picks', 'POST', { ...settings, number: 9000 })).status).toBe(422);
  expect((await request('/picks', 'POST', { ...settings, starts_on: '2026-02-30' })).status).toBe(422);
  expect((await request('/picks', 'POST', { ...settings, starts_on: '2026-12-19', ends_on: '2026-12-18' })).status).toBe(422);
  const create = await request('/picks', 'POST', { ...settings, number: 9003 });
  expect(create.status, await create.clone().text()).toBe(201);
  const channel = await create.json<PicksAdminChannel>();
  expect((await request('/picks', 'POST', { ...settings, number: 9003 })).status).toBe(409);
  const genre = { ...settings, slug: 'large-block', numberBlock: 8900 };
  expect((await request('/genres', 'POST', genre)).status).toBe(201);
  for (const response of [
    await request('/genres', 'POST', { ...genre, slug: 'reserved-block', numberBlock: 9000 }),
    await request('/genres/' + genre.slug, 'PATCH', { numberBlock: 9000 }),
  ]) {
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'PICKS_NUMBER_RESERVED' } });
  }
  await expect(bindings.DB.prepare('UPDATE genres SET number_block = 9000 WHERE slug = ?')
    .bind(genre.slug).run()).rejects.toThrow('PICKS_NUMBER_IN_USE');
  expect((await request('/picks/' + channel.id, 'DELETE')).status).toBe(204);
  // Simulate a genre block that was already present before the admin reservation.
  await bindings.DB.prepare('UPDATE genres SET number_block = 9000 WHERE slug = ?').bind(genre.slug).run();
  expect((await request('/picks', 'POST', settings)).status).toBe(409);
});

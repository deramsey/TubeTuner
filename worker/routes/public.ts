import { Hono } from 'hono';
import type { Context } from 'hono';
import type { GuideResponse, Lineup, NowNext, ScheduleResponse } from '../../shared/contract';
import { genres, liveChannels } from '../db/channels';
import type { WorkerEnv } from '../env';
import { ApiException } from '../http';
import { DAY_MS, hash32 } from '../schedule/engine';
import { scheduleWindow } from '../schedule/store';
import type { ScheduleWorker } from '../index';

const HOUR = DAY_MS / 24;

function windowParams(c: Context<WorkerEnv>, maxHours: number) {
  const rawFrom = c.req.query('from') ?? '';
  const rawTo = c.req.query('to') ?? '';
  const from = Number(rawFrom);
  const to = Number(rawTo);
  // Keep UTC dates within the four-digit year stored in KV keys.
  if (!/^\d+$/.test(rawFrom) || !/^\d+$/.test(rawTo) || to > 253402300799999
      || to <= from || to - from > maxHours * HOUR) {
    throw new ApiException(400, 'INVALID_WINDOW', `Supply epoch milliseconds for a window of at most ${maxHours} hours`);
  }
  return { from, to };
}

function numberParam(value: string) {
  const num = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(num) || num < 1) {
    throw new ApiException(400, 'INVALID_CHANNEL_NUMBER', 'Supply positive integer channel numbers');
  }
  return num;
}

async function readSchedules(c: Context<WorkerEnv>, ids: string[], from: number, to: number, now = Date.now()) {
  const batchSize = Math.max(12, Math.ceil(ids.length / 30));
  if (ids.length <= batchSize) return scheduleWindow(c.env, ids, from, to, now);
  const ctx = c.executionCtx as ExecutionContext & { exports: { ScheduleWorker: Pick<ScheduleWorker, 'window'> } };
  const jobs: ReturnType<typeof scheduleWindow>[] = [];
  for (let i = 0; i < ids.length; i += batchSize) {
    jobs.push(ctx.exports.ScheduleWorker.window(ids.slice(i, i + batchSize), from, to, now));
  }
  return new Map((await Promise.all(jobs)).flatMap((slots) => [...slots]));
}

async function cached<T>(c: Context<WorkerEnv>, ttl: number, load: () => Promise<T>) {
  const revision = await c.env.DB.prepare('SELECT revision FROM lineup_revision WHERE id = 1').first<number>('revision');
  const url = new URL(c.req.url);
  url.searchParams.set('_lineup_revision', String(revision));
  const key = new Request(url);
  const hit = await caches.default.match(key);
  if (hit) return hit;
  const response = Response.json(await load(), { headers: { 'Cache-Control': `public, max-age=0, s-maxage=${ttl}` } });
  c.executionCtx.waitUntil(caches.default.put(key, response.clone()).catch(() => {
    console.warn('Public response cache write failed', new URL(key.url).pathname);
  }));
  return response;
}

export const publicRoutes = new Hono<WorkerEnv>();

publicRoutes.get('/lineup', (c) => cached<Lineup>(c, 300, async () => {
  const [allGenres, channels] = await Promise.all([genres(c.env.DB), liveChannels(c.env.DB)]);
  return { genres: allGenres, channels, version: hash32(JSON.stringify([allGenres, channels])).toString(16) };
}));

publicRoutes.get('/channels/:number/schedule', (c) => {
  const { from, to } = windowParams(c, 12);
  const number = numberParam(c.req.param('number'));
  return cached<ScheduleResponse>(c, 60, async () => {
    const [channel] = await liveChannels(c.env.DB, { numbers: [number] });
    if (!channel) throw new ApiException(404, 'CHANNEL_NOT_FOUND', 'Live channel not found');
    const slots = await readSchedules(c, [channel.id], from, to);
    return { channel, slots: slots.get(channel.id)! };
  });
});

publicRoutes.get('/guide', (c) => {
  const { from, to } = windowParams(c, 4);
  const genre = c.req.query('genre') || undefined;
  return cached<GuideResponse>(c, 60, async () => {
    const channels = await liveChannels(c.env.DB, { genre });
    const slots = await readSchedules(c, channels.map((channel) => channel.id), from, to);
    return { rows: channels.map((channel) => ({ channelNumber: channel.number, slots: slots.get(channel.id)! })) };
  });
});

publicRoutes.get('/now', (c) => {
  const value = c.req.query('numbers');
  if (!value || value.length > 4500) {
    throw new ApiException(400, 'INVALID_CHANNEL_NUMBER', 'Supply comma-separated channel numbers');
  }
  const numbers = [...new Set(value.split(',').map(numberParam))];
  return cached<NowNext[]>(c, 30, async () => {
    const now = Date.now();
    const channels = await liveChannels(c.env.DB, { numbers });
    const slots = await readSchedules(c, channels.map((channel) => channel.id), now, now + 4 * HOUR, now);
    const result: NowNext[] = [];
    for (const channel of channels) {
      const timeline = slots.get(channel.id)!;
      const index = timeline.findIndex((slot) => slot.start <= now && now < slot.end);
      if (index >= 0 && timeline[index + 1]) {
        result.push({ channelNumber: channel.number, now: timeline[index], next: timeline[index + 1] });
      }
    }
    return result;
  });
});

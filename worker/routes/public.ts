import { Hono } from 'hono';
import type { Context } from 'hono';
import type { GuideResponse, Lineup, NowNext, ScheduleResponse } from '../../shared/contract';
import { genres } from '../db/channels';
import { publicChannels } from '../db/mixes';
import { isPicksId, picksDay, picksSchedules } from '../db/picks';
import type { WorkerEnv } from '../env';
import { ApiException } from '../http';
import { DAY_MS, hash32 } from '../schedule/engine';
import { scheduleBatches, scheduleWindow } from '../schedule/store';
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

async function readSchedules(c: Context<WorkerEnv>, ids: string[], from: number, to: number, now: number, minPicksSlots = 0) {
  const batches = scheduleBatches(ids.filter((id) => !isPicksId(id)));
  const ctx = c.executionCtx as ExecutionContext & { exports: { ScheduleWorker: Pick<ScheduleWorker, 'window'> } };
  const jobs = batches.map((batch) => batches.length === 1
    ? scheduleWindow(c.env, batch, from, to, now)
    : ctx.exports.ScheduleWorker.window(batch, from, to, now));
  jobs.push(picksSchedules(c.env.DB, ids.filter(isPicksId), from, to, now, minPicksSlots));
  return new Map((await Promise.all(jobs)).flatMap((slots) => [...slots]));
}

async function cached<T>(c: Context<WorkerEnv>, ttl: number, load: (now: number) => Promise<T>) {
  const revision = await c.env.DB.prepare('SELECT revision FROM lineup_revision WHERE id = 1').first<number>('revision');
  const now = Date.now();
  const url = new URL(c.req.url);
  url.searchParams.set('_utc_day', picksDay(now));
  url.searchParams.set('_lineup_revision', String(revision));
  url.searchParams.set('_mix_config', `${c.env.FEATURE_MIX_CHANNELS}:${c.env.MIX_MIN_CHANNELS}`);
  const key = new Request(url);
  const hit = await caches.default.match(key);
  if (hit) return hit;
  const response = Response.json(await load(now), { headers: { 'Cache-Control': `public, max-age=0, s-maxage=${ttl}` } });
  c.executionCtx.waitUntil(caches.default.put(key, response.clone()).catch(() => {
    console.warn('Public response cache write failed', new URL(key.url).pathname);
  }));
  return response;
}

export const publicRoutes = new Hono<WorkerEnv>();

publicRoutes.get('/lineup', (c) => cached<Lineup>(c, 300, async (now) => {
  const [allGenres, channels] = await Promise.all([genres(c.env.DB), publicChannels(c.env, undefined, now)]);
  return { genres: allGenres, channels, version: hash32(JSON.stringify([allGenres, channels])).toString(16) };
}));

publicRoutes.get('/channels/:number/schedule', (c) => {
  const { from, to } = windowParams(c, 12);
  const number = numberParam(c.req.param('number'));
  return cached<ScheduleResponse>(c, 60, async (now) => {
    const [channel] = await publicChannels(c.env, { numbers: [number] }, now);
    if (!channel) throw new ApiException(404, 'CHANNEL_NOT_FOUND', 'Live channel not found');
    const slots = await readSchedules(c, [channel.id], from, to, now);
    return { channel, slots: slots.get(channel.id)! };
  });
});

publicRoutes.get('/guide', (c) => {
  const { from, to } = windowParams(c, 4);
  const genre = c.req.query('genre') || undefined;
  return cached<GuideResponse>(c, 60, async (now) => {
    const channels = await publicChannels(c.env, { genre }, now);
    const slots = await readSchedules(c, channels.map((channel) => channel.id), from, to, now);
    return { rows: channels.map((channel) => ({ channelNumber: channel.number, slots: slots.get(channel.id)! })) };
  });
});

publicRoutes.get('/now', (c) => {
  const value = c.req.query('numbers');
  if (!value || value.length > 4500) {
    throw new ApiException(400, 'INVALID_CHANNEL_NUMBER', 'Supply comma-separated channel numbers');
  }
  const numbers = [...new Set(value.split(',').map(numberParam))];
  return cached<NowNext[]>(c, 30, async (now) => {
    const channels = await publicChannels(c.env, { numbers }, now);
    const slots = await readSchedules(c, channels.map((channel) => channel.id), now, now + 4 * HOUR, now, 2);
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

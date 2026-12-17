import { Hono } from 'hono';
import { z } from 'zod';
import type { WorkerEnv } from '../env';
import { errorResponse } from '../http';
import { jsonBody } from './body';
import { inGenre, minMixChannels, mixIsEligible, VIDEO_DATA_TTL_MS } from '../db/mixes';

const payload = z.strictObject({
  videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  channelNumber: z.number().int().positive(),
  errorCode: z.number().int().refine((code) => [2, 5, 100, 101, 150].includes(code)),
});
const WINDOW_MS = 60_000;
const LIMIT = 10;

export const reportRoutes = new Hono<WorkerEnv>();

reportRoutes.post('/report', async (c) => {
  const report = await jsonBody(c, payload);
  const now = Date.now();
  const windowStart = now - now % WINDOW_MS;
  // Cloudflare supplies this header. Local requests use one shared bucket.
  const ip = c.req.header('CF-Connecting-IP') ?? 'local';
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${windowStart}|${ip}`));
  const bucket = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');

  const [limit] = await c.env.DB.batch<{ count: number }>([
    c.env.DB.prepare(`
      INSERT INTO video_report_limits (ip_hash, window_start, count) VALUES (?, ?, 1)
      ON CONFLICT (ip_hash) DO UPDATE SET count = count + 1 WHERE count < ?
      RETURNING count
    `).bind(bucket, windowStart, LIMIT),
    c.env.DB.prepare(`
      UPDATE videos SET report_count = report_count + 1,
        mix_playback_blocked = CASE WHEN report_count = 0 THEN ?6 ELSE MAX(mix_playback_blocked, ?6) END
      WHERE id = ?1 AND eligible = 1 AND EXISTS (
        SELECT 1 FROM channels c
        WHERE c.id = videos.channel_id AND c.enabled = 1 AND c.status = 'live'
          AND (c.number = ?2 OR (?3 = 1 AND EXISTS (
            SELECT 1 FROM genres g WHERE g.number_block = ?2 AND ${inGenre('c', 'g.slug')}
              AND ${mixIsEligible('g', '?4', '?5')}
          )))
      ) AND changes() = 1
    `).bind(report.videoId, report.channelNumber, Number(c.env.FEATURE_MIX_CHANNELS === '1'),
      minMixChannels(c.env), now - VIDEO_DATA_TTL_MS, Number(report.errorCode === 101 || report.errorCode === 150)),
  ]);
  if (limit.results.length === 0) {
    const response = errorResponse(429, 'REPORT_RATE_LIMITED', 'Too many playback reports');
    response.headers.set('Retry-After', String(Math.ceil((windowStart + WINDOW_MS - now) / 1000)));
    return response;
  }
  c.header('Cache-Control', 'no-store');
  return c.body(null, 204);
});

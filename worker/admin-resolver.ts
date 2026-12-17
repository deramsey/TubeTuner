import type { Bindings } from './env';
import { ApiException } from './http';
import {
  ChannelNotFoundError, D1QuotaLedger, DEFAULT_CLASSIFY_CONFIG, InvalidChannelInputError,
  QuotaExceededError, YouTubeApiError, YouTubeClient,
} from './youtube';

export async function resolveYouTubeChannel(input: string, env: Bindings, fetchFn: typeof fetch = fetch) {
  const apiKey = env.YOUTUBE_API_KEY?.trim();
  if (!apiKey) throw new ApiException(503, 'RESOLVER_UNAVAILABLE', 'Channel resolution is unavailable');
  const calls: { endpoint: string; units: number; at: number; ok: boolean }[] = [];
  const client = new YouTubeClient({
    apiKey,
    quota: new D1QuotaLedger(env.DB, Number(env.DAILY_QUOTA_STOP || 8000)),
    onUnitsSpent(units, endpoint) { calls.push({ endpoint, units, at: Date.now(), ok: false }); },
    fetchFn: async (request, init) => {
      const response = await fetchFn(request, init);
      calls.at(-1)!.ok = response.ok;
      return response;
    },
  });
  let channelId: string | null = null;
  try {
    const preview = await client.resolveChannelPreview(input, {
      minDurationSec: Number(env.MIN_DURATION_SEC || DEFAULT_CLASSIFY_CONFIG.minDurationSec),
      maxDurationSec: Number(env.MAX_DURATION_SEC || DEFAULT_CLASSIFY_CONFIG.maxDurationSec),
      region: env.REGION || DEFAULT_CLASSIFY_CONFIG.region,
    });
    channelId = preview.id;
    return preview;
  } catch (error) {
    if (error instanceof InvalidChannelInputError) {
      throw new ApiException(400, 'INVALID_CHANNEL_INPUT', 'Use a YouTube channel or video URL, handle, or channel ID');
    }
    if (error instanceof ChannelNotFoundError) throw new ApiException(404, 'CHANNEL_NOT_FOUND', 'YouTube channel not found');
    if (error instanceof QuotaExceededError) throw new ApiException(429, 'QUOTA_EXCEEDED', 'The daily YouTube quota has been reached');
    if (error instanceof YouTubeApiError) throw new ApiException(502, 'YOUTUBE_UNAVAILABLE', 'YouTube could not resolve this channel');
    throw error;
  } finally {
    if (calls.length) {
      await env.DB.batch(calls.map(({ endpoint, units, at, ok }) =>
        env.DB.prepare('INSERT INTO ingest_log (at, channel_id, job, units, ok, message) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(at, channelId, 'resolve', units, Number(ok), endpoint),
      )).catch(() => console.warn('Channel resolution log write failed'));
    }
  }
}

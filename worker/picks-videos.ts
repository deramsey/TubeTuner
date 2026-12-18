import type { PicksVideoReason, PicksVideoResult } from '../shared/contract';
import { bumpLineup } from './db/admin';
import { PICKS_METADATA_TTL, type VideoUpdate } from './db/picks';
import type { Bindings } from './env';
import { ApiException } from './http';
import { DAY_MS } from './schedule/engine';
import { D1QuotaLedger, parseChannelInput, QuotaExceededError, YouTubeClient, type YouTubeVideo } from './youtube';

function videoIdFrom(input: string) {
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) return input;
  try {
    const parsed = parseChannelInput(input);
    return parsed.kind === 'videoId' ? parsed.videoId : undefined;
  } catch {
    return undefined;
  }
}

function clientFor(env: Bindings) {
  return new YouTubeClient({
    apiKey: env.YOUTUBE_API_KEY?.trim() ?? '',
    quota: new D1QuotaLedger(env.DB, Number(env.DAILY_QUOTA_STOP) || undefined),
  });
}

function rejection(video: YouTubeVideo | undefined): PicksVideoReason | null {
  if (!video || ['deleted', 'failed', 'rejected'].includes(video.uploadStatus)) return 'not_found';
  if (video.privacyStatus !== 'public' && video.privacyStatus !== 'unlisted') return 'private';
  if (video.liveBroadcastContent === 'live' || video.liveBroadcastContent === 'upcoming') return 'live';
  if (!video.embeddable) return 'not_embeddable';
  if (!video.durationSec || video.durationSec <= 0 || !Number.isSafeInteger(video.durationSec * 1000)) {
    return 'duration_unknown';
  }
  return null;
}

function videoUpdate(videoId: string, video: YouTubeVideo | undefined): VideoUpdate {
  const reason = rejection(video);
  const available = reason === null ? video : undefined;
  return {
    videoId,
    title: available?.title ?? null,
    durationSec: available?.durationSec ?? null,
    thumbnailUrl: available?.thumbnailUrl ?? null,
    creatorChannelId: available?.channelId ?? null,
    creatorTitle: available ? available.channelTitle || 'YouTube creator' : null,
    embeddable: reason === null,
    reason,
  };
}

export async function validatePicksVideos(env: Bindings, inputs: string[]) {
  const ids = new Set<string>();
  const results = inputs.map((input): PicksVideoResult => {
    const videoId = videoIdFrom(input.trim());
    if (!videoId) return { input, ok: false, reason: 'invalid_url' };
    if (ids.has(videoId)) return { input, videoId, ok: false, reason: 'duplicate' };
    ids.add(videoId);
    return { input, videoId, ok: false };
  });
  const accepted: VideoUpdate[] = [];
  if (!ids.size) return { results, accepted };
  if (!env.YOUTUBE_API_KEY?.trim()) throw new ApiException(503, 'YOUTUBE_KEY_MISSING', 'Configure YOUTUBE_API_KEY to validate videos');

  let videos: YouTubeVideo[];
  try {
    videos = await clientFor(env).getVideos([...ids]);
  } catch (error) {
    if (error instanceof QuotaExceededError) {
      throw new ApiException(429, 'YOUTUBE_QUOTA_EXHAUSTED', 'YouTube quota is exhausted. Try again after the daily reset.');
    }
    throw new ApiException(502, 'YOUTUBE_VALIDATION_FAILED', 'YouTube could not validate these videos. Try again.');
  }
  const byId = new Map(videos.map((video) => [video.id, video]));
  for (const item of results) {
    if (!item.videoId || item.reason) continue;
    const video = videoUpdate(item.videoId, byId.get(item.videoId));
    if (video.reason) item.reason = video.reason;
    else {
      item.ok = true;
      accepted.push(video);
    }
  }
  return { results, accepted };
}

export async function refreshPicksVideos(env: Bindings, now = Date.now()) {
  const db = env.DB;
  const expired = now - PICKS_METADATA_TTL;
  await db.batch([
    db.prepare(`
      UPDATE picks_videos SET title = NULL, duration_sec = NULL, thumbnail_url = NULL,
        creator_channel_id = NULL, creator_title = NULL, embeddable = 0, reason = 'metadata_expired'
      WHERE checked_at <= ? AND embeddable = 1
    `).bind(expired),
    db.prepare('UPDATE lineup_revision SET revision = revision + 1 WHERE id = 1 AND changes() > 0'),
  ]);
  if (!env.YOUTUBE_API_KEY?.trim()) return;
  // At most eight videos.list requests per night. Refresh oldest active and inactive IDs first.
  const { results } = await db.prepare(`
    SELECT video_id FROM picks_videos WHERE checked_at <= ?
    GROUP BY video_id ORDER BY MIN(checked_at), video_id LIMIT 400
  `).bind(now - 25 * DAY_MS).all<{ video_id: string }>();
  if (!results.length) return;
  const client = clientFor(env);
  for (let i = 0; i < results.length; i += 50) {
    const ids = results.slice(i, i + 50).map(({ video_id }) => video_id);
    let videos: YouTubeVideo[];
    try {
      videos = await client.getVideos(ids);
    } catch (error) {
      console.warn('Picks video refresh paused', error instanceof QuotaExceededError ? 'quota exhausted' : 'YouTube unavailable');
      return;
    }
    const byId = new Map(videos.map((video) => [video.id, video]));
    const updates = ids.map((id) => videoUpdate(id, byId.get(id)));
    await db.batch([
      db.prepare(`
        UPDATE picks_videos AS v SET
          title = json_extract(item.value, '$.title'),
          duration_sec = json_extract(item.value, '$.durationSec'),
          thumbnail_url = json_extract(item.value, '$.thumbnailUrl'),
          creator_channel_id = json_extract(item.value, '$.creatorChannelId'),
          creator_title = json_extract(item.value, '$.creatorTitle'),
          embeddable = json_extract(item.value, '$.embeddable'),
          reason = json_extract(item.value, '$.reason'),
          checked_at = ?2
        FROM json_each(?1) item
        WHERE v.video_id = json_extract(item.value, '$.videoId') AND v.checked_at <= ?3
      `).bind(JSON.stringify(updates), now, now - 25 * DAY_MS),
      bumpLineup(db),
    ]);
  }
}

import type { SlotCreator } from '../../shared/contract';
import { inGenre, mixGenre, VIDEO_DATA_TTL_MS } from '../db/mixes';
import { DAY_MS } from './engine';
import type { ScheduleDay } from './engine';
import { buildMixDay } from './mix';

type SourceRow = SlotCreator & { videos: string };
type VideoInfo = [id: string, durationSec: number, lastCheckedAt: number];
type CompactVideo = [videoId: string, title: string, thumbnailUrl: string, durationMs: number, creatorIndex: number];

export interface CompactMixDay {
  startAt: number;
  revision?: number;
  creators: SlotCreator[];
  videos: CompactVideo[];
  order: number[];
}

export function unpackMixDay({ startAt, creators, videos, order }: CompactMixDay): ScheduleDay {
  let start = startAt;
  const slots = order.map((index) => {
    const [videoId, title, thumbnailUrl, duration, creatorIndex] = videos[index];
    const end = start + duration;
    const slot = { videoId, title, thumbnailUrl, creator: creators[creatorIndex], start, end };
    start = end;
    return slot;
  });
  return { startAt, slots };
}

export async function buildMixSnapshot(
  db: D1Database, id: string, day: string, salt: string, now: number, revision: number, previous?: ScheduleDay,
) {
  // Read compact libraries first. Full metadata is fetched only for videos that get a slot.
  const { results: sources } = await db.prepare(`
    SELECT c.id AS channelId, c.number AS channelNumber, c.title,
      (SELECT json_group_array(json_array(v.id, v.duration_sec, v.last_checked_at))
       FROM videos v WHERE v.channel_id = c.id AND v.eligible = 1 AND v.last_checked_at > ?2
         AND (v.mix_playback_blocked = 0 OR v.report_count = 0)) AS videos
    FROM channels c
    WHERE c.enabled = 1 AND c.status = 'live' AND ${inGenre('c', '?1')}
  `).bind(mixGenre(id), now - VIDEO_DATA_TTL_MS).all<SourceRow>();
  const timestamps = new Map<string, number>();
  const library = sources.map(({ videos, ...creator }) => ({
    creator,
    videos: (JSON.parse(videos) as VideoInfo[]).map(([id, durationSec, checkedAt]) => {
      timestamps.set(id, checkedAt);
      return { id, durationSec };
    }),
  }));
  const { startAt, slots } = buildMixDay(id, day, salt, library, previous?.slots);
  if (!slots.length) return;
  const ids = [...new Set(slots.map(({ videoId }) => videoId))];
  const { results: details } = await db.prepare(`
    SELECT id, title, COALESCE(thumbnail_url, '') AS thumbnailUrl
    FROM videos WHERE eligible = 1 AND last_checked_at > ? AND id IN (SELECT value FROM json_each(?))
      AND (mix_playback_blocked = 0 OR report_count = 0)
  `).bind(now - VIDEO_DATA_TTL_MS, JSON.stringify(ids)).all<{ id: string; title: string; thumbnailUrl: string }>();
  const metadata = new Map(details.map((video) => [video.id, video]));
  // A deletion between the two reads must not produce a snapshot with missing metadata.
  if (metadata.size !== ids.length) return;
  const creators: SlotCreator[] = [];
  const videos: CompactVideo[] = [];
  const order: number[] = [];
  const creatorIndexes = new Map<string, number>();
  const videoIndexes = new Map<string, number>();
  let expires = now + 2 * DAY_MS;
  for (const slot of slots) {
    let index = videoIndexes.get(slot.videoId);
    if (index === undefined) {
      const { title, thumbnailUrl } = metadata.get(slot.videoId)!;
      let creatorIndex = creatorIndexes.get(slot.creator.channelId);
      if (creatorIndex === undefined) {
        creatorIndex = creators.length;
        creatorIndexes.set(slot.creator.channelId, creatorIndex);
        creators.push(slot.creator);
      }
      index = videos.length;
      videoIndexes.set(slot.videoId, index);
      videos.push([slot.videoId, title, thumbnailUrl, slot.end - slot.start, creatorIndex]);
      expires = Math.min(expires, timestamps.get(slot.videoId)! + VIDEO_DATA_TTL_MS);
    }
    order.push(index);
  }
  const compact: CompactMixDay = { startAt, revision, creators, videos, order };
  return { id, data: JSON.stringify(compact), expires, revision };
}

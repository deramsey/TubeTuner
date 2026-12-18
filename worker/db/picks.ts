import type { Channel, PicksAdminChannel, PicksVideo, PicksVideoReason, Slot } from '../../shared/contract';
import { DAY_MS } from '../schedule/engine';
import { picksWindow } from '../schedule/picks';
import { ApiException } from '../http';
import { bumpLineup } from './admin';

export const PICKS_RESERVED_NUMBER = 9000;
export const PICKS_FIRST = PICKS_RESERVED_NUMBER + 1;
export const PICKS_LAST = 9099;
export const PICKS_METADATA_TTL = 30 * DAY_MS;
const PREFIX = 'picks:';

export interface PicksSettings {
  name: string;
  number?: number;
  color: string;
  icon: string;
  enabled: boolean;
  starts_on: string | null;
  ends_on: string | null;
}

interface PicksRow extends Omit<PicksAdminChannel, 'enabled' | 'active' | 'videos'> {
  enabled: number;
  active: number;
}

export interface VideoUpdate {
  videoId: string;
  title: string | null;
  durationSec: number | null;
  thumbnailUrl: string | null;
  creatorChannelId: string | null;
  creatorTitle: string | null;
  embeddable: boolean;
  reason: PicksVideoReason | null;
}

const fields = `p.id, p.number, p.name, p.color, p.icon, p.enabled, p.starts_on, p.ends_on,
  p.loop_epoch, p.created_at, p.updated_at`;
const playable = 'v.embeddable = 1 AND v.duration_sec > 0 AND v.checked_at > ?2';
const inSeason = `p.enabled = 1 AND (p.starts_on IS NULL OR p.starts_on <= ?1)
  AND (p.ends_on IS NULL OR p.ends_on >= ?1)`;
const active = `${inSeason} AND EXISTS (SELECT 1 FROM picks_videos v WHERE v.channel_id = p.id AND ${playable})`;

export function isPicksId(id: string) {
  return id.startsWith(PREFIX);
}

export function picksDay(now: number) {
  return new Date(now).toISOString().slice(0, 10);
}

export async function livePicks(db: D1Database, numbers?: number[], now = Date.now()): Promise<Channel[]> {
  const { results } = await db.prepare(`
    SELECT ${fields} FROM picks_channels p WHERE ${active}
      AND (?3 IS NULL OR p.number IN (SELECT value FROM json_each(?3)))
    ORDER BY p.number
  `).bind(picksDay(now), now - PICKS_METADATA_TTL, numbers ? JSON.stringify(numbers) : null).all<PicksRow>();
  return results.map(({ id, number, name, color, icon }) => ({
    id, number, title: name, color, icon, kind: 'picks', avatarUrl: '', youtubeUrl: '', primaryGenre: '', genres: [],
  }));
}

export async function adminPicks(db: D1Database, id?: string, now = Date.now()): Promise<PicksAdminChannel[]> {
  const [channels, videos] = await Promise.all([
    db.prepare(`
      SELECT ${fields}, (${active}) AS active FROM picks_channels p WHERE (?3 IS NULL OR p.id = ?3)
      ORDER BY p.number
    `).bind(picksDay(now), now - PICKS_METADATA_TTL, id ?? null).all<PicksRow>(),
    db.prepare(`
      SELECT channel_id AS channelId, position, video_id AS videoId, title, duration_sec AS durationSec,
        thumbnail_url AS thumbnailUrl, creator_channel_id AS creatorChannelId, creator_title AS creatorTitle,
        embeddable, checked_at AS checkedAt, reason
      FROM picks_videos WHERE (?1 IS NULL OR channel_id = ?1) ORDER BY channel_id, position
    `).bind(id ?? null).all<Omit<PicksVideo, 'embeddable'> & { channelId: string; embeddable: number }>(),
  ]);
  const byChannel = new Map<string, PicksVideo[]>();
  for (const { channelId, embeddable, ...video } of videos.results) {
    let list = byChannel.get(channelId);
    if (!list) byChannel.set(channelId, list = []);
    const stale = video.checkedAt <= now - PICKS_METADATA_TTL;
    list.push(stale ? {
      ...video, title: null, durationSec: null, thumbnailUrl: null, creatorChannelId: null, creatorTitle: null,
      embeddable: false, reason: 'metadata_expired',
    } : { ...video, embeddable: Boolean(embeddable) });
  }
  return channels.results.map(({ enabled, active, ...channel }) => ({
    ...channel, enabled: Boolean(enabled), active: Boolean(active), videos: byChannel.get(channel.id) ?? [],
  }));
}

export async function requirePicks(db: D1Database, id: string) {
  const [channel] = await adminPicks(db, id);
  if (!channel) throw new ApiException(404, 'PICKS_NOT_FOUND', 'Picks channel not found');
  return channel;
}

export async function createPicks(db: D1Database, data: PicksSettings) {
  const id = PREFIX + crypto.randomUUID();
  const now = Date.now();
  const [insert] = await db.batch<{ id: string }>([
    db.prepare(`
      WITH RECURSIVE numbers(n) AS (VALUES (${PICKS_FIRST}) UNION ALL SELECT n + 1 FROM numbers WHERE n < ${PICKS_LAST})
      INSERT INTO picks_channels (id,number,name,color,icon,enabled,starts_on,ends_on,loop_epoch,created_at,updated_at)
      SELECT ?1,n,?3,?4,?5,?6,?7,?8,?9,?9,?9 FROM numbers
      WHERE (?2 IS NULL OR n = ?2)
        AND NOT EXISTS (SELECT 1 FROM picks_channels WHERE number = n)
        AND NOT EXISTS (SELECT 1 FROM channels WHERE number = n)
        AND NOT EXISTS (SELECT 1 FROM genres WHERE n BETWEEN number_block AND number_block + 99)
      ORDER BY n LIMIT 1 RETURNING id
    `).bind(id, data.number ?? null, data.name, data.color, data.icon, Number(data.enabled), data.starts_on, data.ends_on, now),
    db.prepare('UPDATE lineup_revision SET revision = revision + 1 WHERE id = 1 AND changes() = 1'),
  ]);
  if (!insert.results.length) throw new ApiException(409, 'PICKS_NUMBER_IN_USE', data.number
    ? 'That channel number is already in use'
    : 'No Picks channel numbers are available');
  return requirePicks(db, id);
}

export async function replacePicksVideos(db: D1Database, id: string, videos: VideoUpdate[], now = Date.now()) {
  await db.batch([
    db.prepare('DELETE FROM picks_videos WHERE channel_id = ?').bind(id),
    db.prepare(`
      INSERT INTO picks_videos (channel_id,position,video_id,title,duration_sec,thumbnail_url,creator_channel_id,creator_title,
        embeddable,checked_at,reason)
      SELECT ?1, CAST(item.key AS INTEGER) + 1, json_extract(item.value, '$.videoId'), json_extract(item.value, '$.title'),
        json_extract(item.value, '$.durationSec'), json_extract(item.value, '$.thumbnailUrl'),
        json_extract(item.value, '$.creatorChannelId'), json_extract(item.value, '$.creatorTitle'),
        json_extract(item.value, '$.embeddable'), ?3, json_extract(item.value, '$.reason')
      FROM json_each(?2) item WHERE EXISTS (SELECT 1 FROM picks_channels WHERE id = ?1)
    `).bind(id, JSON.stringify(videos), now),
    db.prepare('UPDATE picks_channels SET loop_epoch = ?, updated_at = ? WHERE id = ?').bind(now, now, id),
    bumpLineup(db),
  ]);
  return requirePicks(db, id);
}

export async function picksSchedules(
  db: D1Database, ids: string[], from: number, to: number, now: number, minimumSlots = 0,
): Promise<Map<string, Slot[]>> {
  if (!ids.length) return new Map();
  const { results } = await db.prepare(`
    SELECT p.id, p.loop_epoch AS epoch, v.video_id AS videoId, v.duration_sec AS durationSec, v.title,
      v.thumbnail_url AS thumbnailUrl, v.creator_channel_id AS creatorChannelId, v.creator_title AS creatorTitle
    FROM picks_channels p JOIN picks_videos v ON v.channel_id = p.id
    WHERE ${inSeason} AND ${playable} AND p.id IN (SELECT value FROM json_each(?3))
    ORDER BY p.id, v.position
  `).bind(picksDay(now), now - PICKS_METADATA_TTL, JSON.stringify(ids)).all<Parameters<typeof picksWindow>[0][number] & {
    id: string; epoch: number;
  }>();
  const groups = new Map<string, typeof results>();
  for (const row of results) {
    let group = groups.get(row.id);
    if (!group) groups.set(row.id, group = []);
    group.push(row);
  }
  return new Map(ids.map((id) => {
    const group = groups.get(id);
    return [id, group ? picksWindow(group, group[0].epoch, from, to, minimumSlots) : []];
  }));
}

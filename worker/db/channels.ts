import type { Channel, Genre } from '../../shared/contract';

export interface ChannelRow {
  id: string;
  number: number;
  title: string;
  handle: string | null;
  avatarUrl: string | null;
  primaryGenre: string;
  genresJson: string;
}

export const channelColumns = `c.id, c.number, c.title, c.handle, c.avatar_url AS avatarUrl,
  c.primary_genre AS primaryGenre,
  (SELECT json_group_array(genre_slug ORDER BY genre_slug)
   FROM channel_genres WHERE channel_id = c.id) AS genresJson`;

export function toChannel(row: ChannelRow): Channel {
  const genres: string[] = JSON.parse(row.genresJson);
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    ...(row.handle ? { handle: row.handle } : {}),
    avatarUrl: row.avatarUrl ?? '',
    primaryGenre: row.primaryGenre,
    genres: [row.primaryGenre, ...genres.filter((genre) => genre !== row.primaryGenre)],
    youtubeUrl: 'https://www.youtube.com/channel/' + row.id,
  };
}

interface ChannelFilter {
  numbers?: number[];
  genre?: string;
}

export async function liveChannels(db: D1Database, { numbers, genre }: ChannelFilter = {}) {
  const { results } = await db.prepare(`
    SELECT ${channelColumns} FROM channels c
    WHERE c.enabled = 1 AND c.status = 'live'
      AND (?1 IS NULL OR c.number IN (SELECT value FROM json_each(?1)))
      AND (?2 IS NULL OR c.primary_genre = ?2 OR EXISTS (
        SELECT 1 FROM channel_genres WHERE channel_id = c.id AND genre_slug = ?2))
    ORDER BY c.number
  `).bind(numbers ? JSON.stringify(numbers) : null, genre ?? null).all<ChannelRow>();
  return results.map(toChannel);
}

export async function genres(db: D1Database) {
  const { results } = await db.prepare(`
    SELECT slug, name, color, icon, number_block AS numberBlock FROM genres ORDER BY sort_order, number_block
  `).all<Genre>();
  return results;
}

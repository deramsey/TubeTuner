import type { AdminChannel, ChannelStatus } from '../../shared/contract';
import { ApiException } from '../http';
import { channelColumns, toChannel } from './channels';
import type { ChannelRow } from './channels';

interface AdminRow extends ChannelRow {
  enabled: number;
  status: ChannelStatus;
  eligibleCount: number;
  lastIngestedAt: number | null;
  excludeJson: string;
}

export async function adminChannels(db: D1Database, id?: string): Promise<AdminChannel[]> {
  const { results } = await db.prepare(`
    SELECT ${channelColumns}, c.enabled, c.status, c.eligible_count AS eligibleCount,
      c.last_ingested_at AS lastIngestedAt,
      (SELECT json_group_object(exclude_reason, amount) FROM (
        SELECT exclude_reason, count(*) AS amount FROM videos
        WHERE channel_id = c.id AND eligible = 0 AND exclude_reason IS NOT NULL
        GROUP BY exclude_reason
      )) AS excludeJson
    FROM channels c WHERE (?1 IS NULL OR c.id = ?1) ORDER BY c.number
  `).bind(id ?? null).all<AdminRow>();
  return results.map((row) => ({
    ...toChannel(row),
    enabled: row.enabled === 1,
    status: row.status,
    eligibleCount: row.eligibleCount,
    lastIngestedAt: row.lastIngestedAt,
    excludeSummary: JSON.parse(row.excludeJson),
  }));
}

export async function requireChannel(db: D1Database, id: string) {
  const [channel] = await adminChannels(db, id);
  if (!channel) throw new ApiException(404, 'CHANNEL_NOT_FOUND', 'Channel not found');
  return channel;
}

export async function validateGenres(db: D1Database, number: number, primary: string, supplied: string[]) {
  const slugs = [...new Set([primary, ...supplied])];
  const { results } = await db.prepare(`
    SELECT slug, number_block FROM genres WHERE slug IN (SELECT value FROM json_each(?))
  `).bind(JSON.stringify(slugs)).all<{ slug: string; number_block: number }>();
  if (results.length !== slugs.length) throw new ApiException(400, 'UNKNOWN_GENRE', 'Select existing genres');
  const block = results.find((row) => row.slug === primary)!.number_block;
  if (number === block) {
    throw new ApiException(400, 'MIX_NUMBER_RESERVED', 'The first channel number in a genre block is reserved for its Mix');
  }
  if (number < block || number >= block + 100) {
    throw new ApiException(400, 'INVALID_NUMBER_BLOCK', 'Channel number must be in the primary genre’s block');
  }
  return slugs;
}

export function bumpLineup(db: D1Database) {
  return db.prepare('UPDATE lineup_revision SET revision = revision + 1 WHERE id = 1');
}

export async function writeAdmin(db: D1Database, statements: D1PreparedStatement[]) {
  try {
    await db.batch([...statements, bumpLineup(db)]);
  } catch (error) {
    if (error instanceof Error && /PICKS_NUMBER_IN_USE|UNIQUE constraint failed: picks_channels\.number/i.test(error.message)) {
      throw new ApiException(409, 'PICKS_NUMBER_IN_USE', 'That channel number or block is already in use');
    }
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
      if (error.message.includes('genres.slug')) {
        throw new ApiException(409, 'GENRE_SLUG_CONFLICT', 'A genre with this slug already exists');
      }
      if (error.message.includes('genres.number_block')) {
        throw new ApiException(409, 'GENRE_BLOCK_CONFLICT', 'This channel block is already in use');
      }
      throw new ApiException(409, 'CONFLICT', 'The channel or channel number already exists');
    }
    throw error;
  }
}

export function insertGenres(db: D1Database, id: string, slugs: string[]) {
  return db.prepare(`
    INSERT INTO channel_genres (channel_id, genre_slug)
    SELECT ?, value FROM json_each(?)
  `).bind(id, JSON.stringify(slugs));
}

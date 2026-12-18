import type { Genre } from '../../shared/contract';
import type { Bindings } from '../env';
import { ApiException } from '../http';
import { inGenre, minMixChannels, mixHasEnoughVideos, mixNumberIsFree, VIDEO_DATA_TTL_MS } from './mixes';
import { PICKS_RESERVED_NUMBER } from './picks';

type GenreEnv = Pick<Bindings, 'DB' | 'FEATURE_MIX_CHANNELS' | 'MIX_MIN_CHANNELS'>;
type MixStatus = 'active' | 'disabled' | 'number block occupied' | 'needs more eligible videos'
  | `needs ${number} more live creator${'' | 's'}`;

export interface AdminGenre extends Genre {
  channelCount: number;
  liveChannelCount: number;
  mixStatus: MixStatus;
}

export async function adminGenres(env: GenreEnv): Promise<AdminGenre[]> {
  const membership = inGenre('c', 'g.slug');
  const { results } = await env.DB.prepare(`
    SELECT g.slug, g.name, g.color, g.icon, g.number_block AS numberBlock,
      (SELECT COUNT(*) FROM channels c WHERE ${membership}) AS channelCount,
      (SELECT COUNT(*) FROM channels c WHERE c.enabled = 1 AND c.status = 'live' AND ${membership}) AS liveChannelCount,
      (${mixNumberIsFree('g')}) AS numberFree,
      (${mixHasEnoughVideos('g', '?')}) AS enoughVideos
    FROM genres g ORDER BY g.sort_order, g.number_block
  `).bind(Date.now() - VIDEO_DATA_TTL_MS).all<Genre & {
    channelCount: number; liveChannelCount: number; numberFree: number; enoughVideos: number;
  }>();
  const minimum = minMixChannels(env);
  return results.map(({ numberFree, enoughVideos, ...genre }) => {
    const remaining = minimum - genre.liveChannelCount;
    let mixStatus: MixStatus = 'active';
    if (env.FEATURE_MIX_CHANNELS !== '1') mixStatus = 'disabled';
    else if (!numberFree) mixStatus = 'number block occupied';
    else if (remaining > 0) mixStatus = `needs ${remaining} more live creator${remaining === 1 ? '' : 's'}`;
    else if (!enoughVideos) mixStatus = 'needs more eligible videos';
    return { ...genre, mixStatus };
  });
}

export async function assertGenreBlockAvailable(db: D1Database, slug: string, block: number) {
  if (PICKS_RESERVED_NUMBER >= block && PICKS_RESERVED_NUMBER <= block + 99) {
    throw new ApiException(409, 'PICKS_NUMBER_RESERVED', `Channel ${PICKS_RESERVED_NUMBER} is reserved. Choose another genre block.`);
  }
  const overlap = await db.prepare(`
    SELECT number_block AS numberBlock FROM genres
    WHERE slug <> ? AND number_block BETWEEN ? AND ? LIMIT 1
  `).bind(slug, block - 99, block + 99).first<number>('numberBlock');
  if (overlap !== null) throw new ApiException(409, 'GENRE_BLOCK_CONFLICT', `Channel block ${overlap} is already in use`);

  const occupied = await db.prepare(`
    SELECT number FROM channels
    WHERE number BETWEEN ?1 AND ?2 AND (primary_genre <> ?3 OR number = ?1) LIMIT 1
  `).bind(block, block + 99, slug).first<number>('number');
  if (occupied !== null) throw new ApiException(409, 'GENRE_BLOCK_CONFLICT', `Channel ${occupied} already uses this block`);
}

import type { Channel, Genre } from '../../shared/contract';
import type { Bindings } from '../env';
import { DAY_MS } from '../schedule/engine';
import { liveChannels } from './channels';
import { livePicks } from './picks';

export const VIDEO_DATA_TTL_MS = 30 * DAY_MS;
const MIX_PREFIX = 'mix:';

type CatalogEnv = Pick<Bindings, 'DB' | 'FEATURE_MIX_CHANNELS' | 'MIX_MIN_CHANNELS'>;
type ChannelFilter = NonNullable<Parameters<typeof liveChannels>[1]>;

export function isMixId(id: string) {
  return id.startsWith(MIX_PREFIX);
}

export function mixGenre(id: string) {
  return id.slice(MIX_PREFIX.length);
}

// The caller supplies SQL column references or bind parameters, never request values.
export function inGenre(channel: string, genre: string) {
  return `(${channel}.primary_genre = ${genre} OR EXISTS (
    SELECT 1 FROM channel_genres cg WHERE cg.channel_id = ${channel}.id AND cg.genre_slug = ${genre}
  ))`;
}

export function minMixChannels(env: Pick<Bindings, 'MIX_MIN_CHANNELS'>) {
  const configured = Number(env.MIX_MIN_CHANNELS);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : 3;
}

export function mixNumberIsFree(genre: string) {
  return `NOT EXISTS (SELECT 1 FROM channels WHERE number = ${genre}.number_block)`;
}

export function mixHasEnoughVideos(genre: string, freshAfter: string) {
  const membership = inGenre('member', `${genre}.slug`);
  return `(SELECT COUNT(*) FROM (
      SELECT video.id FROM channels member JOIN videos video ON video.channel_id = member.id
      WHERE member.enabled = 1 AND member.status = 'live' AND ${membership}
        AND video.eligible = 1 AND video.last_checked_at > ${freshAfter}
      LIMIT 60
    )) = 60`;
}

export function mixIsEligible(genre: string, minChannels: string, freshAfter: string) {
  const membership = inGenre('member', `${genre}.slug`);
  return `${mixNumberIsFree(genre)}
    AND (SELECT COUNT(*) FROM channels member
         WHERE member.enabled = 1 AND member.status = 'live' AND ${membership}) >= ${minChannels}
    AND ${mixHasEnoughVideos(genre, freshAfter)}`;
}

export async function mixChannels(
  env: CatalogEnv, { numbers, genre }: ChannelFilter = {}, now = Date.now(),
): Promise<Channel[]> {
  if (env.FEATURE_MIX_CHANNELS !== '1') return [];
  const { results } = await env.DB.prepare(`
    SELECT g.slug, g.name, g.number_block AS numberBlock
    FROM genres g
    WHERE (?1 IS NULL OR g.number_block IN (SELECT value FROM json_each(?1)))
      AND (?2 IS NULL OR g.slug = ?2)
      AND ${mixIsEligible('g', '?3', '?4')}
  `).bind(numbers ? JSON.stringify(numbers) : null, genre ?? null, minMixChannels(env), now - VIDEO_DATA_TTL_MS)
    .all<Pick<Genre, 'slug' | 'name' | 'numberBlock'>>();
  return results.map(({ slug, name, numberBlock }) => ({
    id: MIX_PREFIX + slug, number: numberBlock, title: name + ' Mix', kind: 'mix',
    avatarUrl: '', youtubeUrl: '', primaryGenre: slug, genres: [slug],
  }));
}

export async function publicChannels(env: CatalogEnv, filter?: ChannelFilter, now = Date.now()) {
  const [creators, mixes, picks] = await Promise.all([
    liveChannels(env.DB, filter), mixChannels(env, filter, now),
    filter?.genre ? [] : livePicks(env.DB, filter?.numbers, now),
  ]);
  return [...creators, ...mixes, ...picks].sort((a, b) => a.number - b.number);
}

import { Hono } from 'hono';
import { z } from 'zod';
import { hasSession, issueSession, sessionCookie, tokensMatch } from '../auth/session';
import { adminChannels, insertGenres, requireChannel, validateGenres, writeAdmin } from '../db/admin';
import { adminGenres, assertGenreBlockAvailable } from '../db/admin-genres';
import { genres } from '../db/channels';
import { invalidateChannelMixes } from '../db/mix-invalidation';
import type { Bindings, WorkerEnv } from '../env';
import { ApiException } from '../http';
import { dayId, scheduleKey } from '../schedule/store';
import { DAY_MS } from '../schedule/engine';
import { pacificDateString } from '../youtube';
import { jsonBody } from './body';

const slug = z.string().min(1).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const number = z.number().int().positive();
const channelId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const channelFields = {
  number,
  primaryGenre: slug,
  genres: z.array(slug).min(1).max(20),
};
const createChannel = z.strictObject({ channelId, ...channelFields });
const updateChannel = z.strictObject({ ...channelFields, enabled: z.boolean() }).partial();
const genreSlug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits, and single hyphens for the genre slug')
  .max(64, 'The genre slug must be no more than 64 characters')
  .refine((value) => value !== 'all' && value !== 'favorites', 'The slugs all and favorites are reserved');
const genreIcons = ['atom', 'cpu', 'chip', 'gamepad', 'gamepad-2', 'smile', 'laugh', 'fork',
  'utensils', 'compass', 'hammer', 'landmark', 'car', 'palette'] as const;
const genreFields = {
  name: z.string().trim().min(1, 'Enter a genre name').max(100, 'The genre name must be no more than 100 characters'),
  color: z.string().trim().regex(/^#[0-9A-Fa-f]{3}(?:[0-9A-Fa-f]{3})?$/, 'Use a hex color such as #357 or #3366CC'),
  icon: z.enum(genreIcons, { error: 'Choose a supported genre icon: ' + genreIcons.join(', ') }),
  numberBlock: z.number({ error: 'Enter a positive multiple of 100 for the channel block' })
    .refine((value) => Number.isSafeInteger(value) && value >= 100 && value <= Number.MAX_SAFE_INTEGER - 99 && value % 100 === 0,
      'Enter a positive multiple of 100 for the channel block'),
  sortOrder: z.number().int().optional(),
};
const updateGenre = z.strictObject({ slug: genreSlug, ...genreFields }).partial();

// TT-G5 can pass YouTubeClient.resolveChannelPreview through this interface.
export interface ResolvedChannel {
  id: string;
  title: string;
  handle: string | null;
  avatarUrl: string;
  uploadsPlaylistId: string;
  madeForKids: boolean;
  sampleChecked?: number;
  sampleMadeForKids?: number;
}
export type ChannelResolver = (input: string, bindings: Bindings) => Promise<ResolvedChannel>;

export function createAdminRoutes(resolveChannel?: ChannelResolver) {
  const admin = new Hono<WorkerEnv>();
  admin.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const origin = c.req.header('Origin');
    const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(c.req.method);
    if ((!safeMethod || origin !== undefined) && origin !== new URL(c.req.url).origin) {
      throw new ApiException(403, 'INVALID_ORIGIN', 'The request origin must match CouchWave');
    }
    await next();
  });

  admin.post('/login', async (c) => {
    if (!c.env.ADMIN_TOKEN || !c.env.SESSION_SECRET) {
      throw new ApiException(503, 'ADMIN_UNAVAILABLE', 'Admin login is unavailable');
    }
    const { token } = await jsonBody(c, z.strictObject({ token: z.string().min(1).max(4096) }));
    if (!await tokensMatch(token, c.env.ADMIN_TOKEN)) {
      throw new ApiException(401, 'INVALID_TOKEN', 'Invalid admin token');
    }
    sessionCookie(c, await issueSession(c.env.SESSION_SECRET));
    return c.body(null, 204);
  });

  admin.use('*', async (c, next) => {
    if (!await hasSession(c)) throw new ApiException(401, 'UNAUTHORIZED', 'Sign in to use the admin API');
    await next();
  });

  admin.post('/logout', (c) => {
    sessionCookie(c, '');
    return c.body(null, 204);
  });

  admin.get('/channels', async (c) => c.json(await adminChannels(c.env.DB)));

  admin.post('/channels/resolve', async (c) => {
    const { input } = await jsonBody(c, z.strictObject({ input: z.string().trim().min(1).max(2048) }));
    if (!resolveChannel) throw new ApiException(503, 'RESOLVER_UNAVAILABLE', 'Channel resolution is unavailable');
    const preview = await resolveChannel(input, c.env);
    if (preview.madeForKids || (preview.sampleMadeForKids ?? 0) > (preview.sampleChecked ?? 0) / 2) {
      throw new ApiException(422, 'KIDS_CHANNEL', 'This channel is marked made for kids or has a majority of kids videos');
    }
    await c.env.DB.prepare(`
      INSERT INTO channel_previews (channel_id, title, handle, avatar_url, uploads_playlist_id, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (channel_id) DO UPDATE SET title = excluded.title, handle = excluded.handle,
        avatar_url = excluded.avatar_url, uploads_playlist_id = excluded.uploads_playlist_id,
        expires_at = excluded.expires_at
    `).bind(preview.id, preview.title, preview.handle, preview.avatarUrl, preview.uploadsPlaylistId,
      Date.now() + 15 * 60_000).run();
    return c.json(preview);
  });

  admin.post('/channels', async (c) => {
    const data = await jsonBody(c, createChannel);
    const db = c.env.DB;
    const slugs = await validateGenres(db, data.number, data.primaryGenre, data.genres);
    const now = Date.now();
    const preview = await db.prepare(`
      SELECT title, handle, avatar_url, uploads_playlist_id FROM channel_previews
      WHERE channel_id = ? AND expires_at > ?
    `).bind(data.channelId, now).first<{ title: string; handle: string | null; avatar_url: string; uploads_playlist_id: string }>();
    if (!preview) throw new ApiException(409, 'PREVIEW_REQUIRED', 'Resolve this channel before saving it');
    await writeAdmin(db, [
      db.prepare(`
        INSERT INTO channels (id, number, title, handle, avatar_url, uploads_playlist_id, primary_genre,
          created_at, updated_at, last_refreshed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(data.channelId, data.number, preview.title, preview.handle, preview.avatar_url,
        preview.uploads_playlist_id, data.primaryGenre, now, now, now),
      insertGenres(db, data.channelId, slugs),
      db.prepare('DELETE FROM channel_previews WHERE channel_id = ?').bind(data.channelId),
    ]);
    return c.json(await requireChannel(db, data.channelId), 201);
  });

  admin.patch('/channels/:id', async (c) => {
    const id = c.req.param('id');
    const data = await jsonBody(c, updateChannel);
    const db = c.env.DB;
    const current = await requireChannel(db, id);
    const newNumber = data.number ?? current.number;
    const primary = data.primaryGenre ?? current.primaryGenre;
    const slugs = await validateGenres(db, newNumber, primary, data.genres ?? current.genres);
    const enabled = data.enabled ?? current.enabled;
    const minimum = Number(c.env.MIN_ELIGIBLE_VIDEOS || 25);
    const now = Date.now();
    const genresChanged = primary !== current.primaryGenre || slugs.length !== current.genres.length
      || slugs.some((slug) => !current.genres.includes(slug));
    const invalidate = genresChanged || enabled !== current.enabled ? invalidateChannelMixes(db, id, now, slugs) : [];
    await writeAdmin(db, [
      ...invalidate,
      db.prepare(`
        UPDATE channels SET number = ?, primary_genre = ?, enabled = ?, updated_at = ?,
          status = CASE WHEN ? = 0 THEN 'disabled'
            WHEN enabled = 1 THEN status
            WHEN eligible_count >= ? THEN 'live'
            WHEN last_ingested_at IS NULL THEN 'pending'
            ELSE 'insufficient' END
        WHERE id = ?
      `).bind(newNumber, primary, Number(enabled), now, Number(enabled), minimum, id),
      ...(genresChanged ? [
        db.prepare('DELETE FROM channel_genres WHERE channel_id = ?').bind(id),
        insertGenres(db, id, slugs),
      ] : []),
    ]);
    return c.json(await requireChannel(db, id));
  });

  admin.delete('/channels/:id', async (c) => {
    const id = c.req.param('id');
    const db = c.env.DB;
    await requireChannel(db, id);
    const [snapshots, keys] = await Promise.all([
      db.prepare('SELECT day FROM schedule_snapshots WHERE channel_id = ?').bind(id).all<{ day: string }>(),
      c.env.CACHE.list({ prefix: `sched:v1:${id}:` }),
    ]);
    const now = Date.now();
    await writeAdmin(db, [
      ...invalidateChannelMixes(db, id, now),
      db.prepare('DELETE FROM channels WHERE id = ?').bind(id),
    ]);
    const days = [now - DAY_MS, now, now + DAY_MS].map(dayId);
    const names = new Set([
      ...snapshots.results.map(({ day }) => scheduleKey(id, day)),
      ...keys.keys.map(({ name }) => name),
      ...days.map((day) => scheduleKey(id, day)),
    ]);
    await Promise.all([...names].map((name) => c.env.CACHE.delete(name)));
    return c.body(null, 204);
  });

  admin.post('/channels/:id/refresh', async (c) => {
    const id = c.req.param('id');
    const db = c.env.DB;
    const channel = await requireChannel(db, id);
    if (!channel.enabled) throw new ApiException(409, 'CHANNEL_DISABLED', 'Enable this channel before refreshing');
    await db.prepare(`
      INSERT INTO channel_refresh_requests (channel_id, requested_at)
      SELECT id, ? FROM channels WHERE id = ? AND enabled = 1
      ON CONFLICT (channel_id) DO NOTHING
    `).bind(Date.now(), id).run();
    return c.body(null, 202);
  });

  admin.get('/genres', async (c) => c.json(await adminGenres(c.env)));

  admin.post('/genres', async (c) => {
    const data = await jsonBody(c, z.strictObject({ slug: genreSlug, ...genreFields }), 422);
    const db = c.env.DB;
    const existing = await db.prepare('SELECT 1 FROM genres WHERE slug = ?').bind(data.slug).first();
    if (existing) throw new ApiException(409, 'GENRE_SLUG_CONFLICT', 'A genre with this slug already exists');
    await assertGenreBlockAvailable(db, data.slug, data.numberBlock);
    await writeAdmin(db, [db.prepare(`
      INSERT INTO genres (slug, name, color, icon, number_block, sort_order) VALUES (?, ?, ?, ?, ?, ?)
    `).bind(data.slug, data.name, data.color, data.icon, data.numberBlock, data.sortOrder ?? 0)]);
    return c.json((await genres(db)).find((genre) => genre.slug === data.slug), 201);
  });

  admin.patch('/genres/:slug?', async (c) => {
    const data = await jsonBody(c, updateGenre, 422);
    const parsed = genreSlug.safeParse(c.req.param('slug') ?? data.slug);
    if (!parsed.success) throw new ApiException(422, 'INVALID_GENRE', parsed.error.issues[0].message);
    const id = parsed.data;
    if (data.slug && data.slug !== id) throw new ApiException(422, 'INVALID_GENRE', 'The genre slug cannot be changed');
    const db = c.env.DB;
    const current = (await genres(db)).find((genre) => genre.slug === id);
    if (!current) throw new ApiException(404, 'GENRE_NOT_FOUND', 'Genre not found');
    if (data.numberBlock !== undefined && data.numberBlock !== current.numberBlock) {
      await assertGenreBlockAvailable(db, id, data.numberBlock);
      const occupied = await db.prepare(`
        SELECT number FROM channels WHERE primary_genre = ? AND (number <= ? OR number > ?) LIMIT 1
      `).bind(id, data.numberBlock, data.numberBlock + 99).first<number>('number');
      if (occupied !== null) {
        throw new ApiException(409, 'GENRE_IN_USE', `Move channel ${occupied} before changing the number block`);
      }
    }
    await writeAdmin(db, [db.prepare(`
      UPDATE genres SET name = COALESCE(?, name), color = COALESCE(?, color), icon = COALESCE(?, icon),
        number_block = COALESCE(?, number_block), sort_order = COALESCE(?, sort_order) WHERE slug = ?
    `).bind(data.name ?? null, data.color ?? null, data.icon ?? null,
      data.numberBlock ?? null, data.sortOrder ?? null, id)]);
    return c.json((await genres(db)).find((genre) => genre.slug === id));
  });

  admin.get('/ingest', async (c) => {
    const db = c.env.DB;
    const day = pacificDateString();
    const [log, quota, videos] = await Promise.all([
      db.prepare(`SELECT id, at, channel_id AS channelId, job, units, ok, message
        FROM ingest_log ORDER BY id DESC LIMIT 100`).all(),
      db.prepare('SELECT units FROM quota_ledger WHERE day = ?').bind(day).first<number>('units'),
      db.prepare(`SELECT id AS videoId, channel_id AS channelId, title, report_count AS reportCount
        FROM videos WHERE report_count > 0 ORDER BY report_count DESC, id LIMIT 100`).all(),
    ]);
    return c.json({
      log: log.results,
      quota: { day, used: quota ?? 0, limit: Number(c.env.DAILY_QUOTA_STOP || 8000) },
      flaggedVideos: videos.results,
      warnings: c.env.YOUTUBE_API_KEY?.trim() ? [] : ['missingYouTubeKey'],
    });
  });

  return admin;
}

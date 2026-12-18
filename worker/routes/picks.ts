import { Hono } from 'hono';
import { z } from 'zod';
import { writeAdmin } from '../db/admin';
import { adminPicks, createPicks, PICKS_FIRST, PICKS_LAST, replacePicksVideos, requirePicks } from '../db/picks';
import type { WorkerEnv } from '../env';
import { ApiException } from '../http';
import { validatePicksVideos } from '../picks-videos';
import { jsonBody } from './body';
import { presentationFields } from './presentation';

const channel = z.strictObject({
  name: z.string().trim().min(1, 'Enter a channel name').max(100, 'Use at most 100 characters for the channel name'),
  number: z.number().int().min(PICKS_FIRST).max(PICKS_LAST).optional(),
  ...presentationFields('channel'),
  enabled: z.boolean().optional(),
  starts_on: z.iso.date().nullable().optional(),
  ends_on: z.iso.date().nullable().optional(),
});
const videoInputs = z.array(z.string().trim().max(512)).max(100, 'Enter at most 100 videos');
const videos = z.strictObject({
  videos: z.union([z.string().transform((input) => input.trim().split(/\s+/).filter(Boolean)), z.array(z.string())])
    .pipe(videoInputs),
});

function checkWindow(startsOn: string | null, endsOn: string | null) {
  if (startsOn && endsOn && startsOn > endsOn) {
    throw new ApiException(422, 'INVALID_PICKS_WINDOW', 'The start date must be on or before the end date');
  }
}

export const picksRoutes = new Hono<WorkerEnv>();
picksRoutes.get('/', async (c) => c.json(await adminPicks(c.env.DB)));
picksRoutes.get('/:id', async (c) => c.json(await requirePicks(c.env.DB, c.req.param('id'))));

picksRoutes.post('/', async (c) => {
  const data = await jsonBody(c, channel, 422);
  const settings = { ...data, enabled: data.enabled ?? true, starts_on: data.starts_on ?? null, ends_on: data.ends_on ?? null };
  checkWindow(settings.starts_on, settings.ends_on);
  return c.json(await createPicks(c.env.DB, settings), 201);
});

picksRoutes.patch('/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const data = await jsonBody(c, channel.partial(), 422);
  const current = await requirePicks(db, id);
  checkWindow(data.starts_on === undefined ? current.starts_on : data.starts_on,
    data.ends_on === undefined ? current.ends_on : data.ends_on);
  try {
    await writeAdmin(db, [db.prepare(`
      UPDATE picks_channels SET name = COALESCE(?1, name), number = COALESCE(?2, number),
        color = COALESCE(?3, color), icon = COALESCE(?4, icon), enabled = COALESCE(?5, enabled),
        starts_on = CASE WHEN ?6 THEN ?7 ELSE starts_on END,
        ends_on = CASE WHEN ?8 THEN ?9 ELSE ends_on END, updated_at = ?10
      WHERE id = ?11
    `).bind(data.name ?? null, data.number ?? null, data.color ?? null, data.icon ?? null,
      data.enabled === undefined ? null : Number(data.enabled),
      Number(data.starts_on !== undefined), data.starts_on ?? null,
      Number(data.ends_on !== undefined), data.ends_on ?? null, Date.now(), id)]);
  } catch (error) {
    if (error instanceof Error && error.message.includes('starts_on <= ends_on')) {
      throw new ApiException(422, 'INVALID_PICKS_WINDOW', 'The start date must be on or before the end date');
    }
    throw error;
  }
  return c.json(await requirePicks(db, id));
});

picksRoutes.delete('/:id', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  await requirePicks(db, id);
  await writeAdmin(db, [db.prepare('DELETE FROM picks_channels WHERE id = ?').bind(id)]);
  return c.body(null, 204);
});

picksRoutes.put('/:id/videos', async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const data = await jsonBody(c, videos, 422, 64 * 1024);
  await requirePicks(db, id);
  const { accepted, results } = await validatePicksVideos(c.env, data.videos);
  const applied = data.videos.length === 0 || accepted.length > 0;
  const updated = applied ? await replacePicksVideos(db, id, accepted) : await requirePicks(db, id);
  return c.json({ channel: updated, applied, results });
});

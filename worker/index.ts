import { WorkerEntrypoint } from 'cloudflare:workers';
import { Hono } from 'hono';
import type { Bindings, WorkerEnv } from './env';
import { ApiException, errorResponse, securityHeaders } from './http';
import { resolveYouTubeChannel } from './admin-resolver';
import { createAdminRoutes } from './routes/admin';
import { reportRoutes } from './routes/report';
import { publicRoutes } from './routes/public';
import { prewarmSchedules, scheduleBatches, scheduleWindow } from './schedule/store';
import { runScheduledIngest, runScheduledRefresh } from './ingest';
import { mixChannels } from './db/mixes';
import { refreshPicksVideos } from './picks-videos';

const app = new Hono<WorkerEnv>();
app.use('*', async (c, next) => {
  await next();
  for (const [name, value] of Object.entries(securityHeaders)) c.header(name, value);
});
app.onError((error) => {
  if (error instanceof ApiException) return errorResponse(error.status, error.code, error.message);
  console.error('Unhandled API error', error.name);
  return errorResponse(500, 'INTERNAL_ERROR', 'Internal server error');
});
app.notFound(() => errorResponse(404, 'NOT_FOUND', 'API route not found'));
app.get('/api/time', (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ now: Date.now() });
});

app.route('/api', publicRoutes);
app.route('/api', reportRoutes);
app.route('/api/admin', createAdminRoutes(resolveYouTubeChannel));

export class ScheduleWorker extends WorkerEntrypoint<Bindings> {
  async window(ids: string[], from: number, to: number, now: number) {
    return scheduleWindow(this.env, ids, from, to, now);
  }

  async run(ids: string[], scheduledTime: number) {
    await prewarmSchedules(this.env, ids, scheduledTime);
  }
}

type CronContext = ExecutionContext & { exports: { ScheduleWorker: Pick<ScheduleWorker, 'run' | 'window'> } };

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Bindings, ctx: CronContext): Promise<void> {
    switch (controller.cron) {
      case '*/10 * * * *':
      case '30 3 * * *': {
        const isIngest = controller.cron === '*/10 * * * *';
        const apiKey = env.YOUTUBE_API_KEY?.trim();
        if (!isIngest && !apiKey) await refreshPicksVideos(env);
        if (!apiKey) {
          const now = Date.now();
          // One write statement serializes the check and insert across both crons.
          await env.DB.prepare(`
            INSERT INTO ingest_log (at, job, units, ok, message)
            SELECT ?, ?, 0, 0, 'YOUTUBE_API_KEY not configured'
            WHERE NOT EXISTS (
              SELECT 1 FROM ingest_log
              WHERE ok = 0 AND message = 'YOUTUBE_API_KEY not configured' AND at > ?
            )
          `).bind(now, isIngest ? 'ingest' : 'refresh', now - 3_600_000).run();
          console.warn('YouTube jobs skipped because the API key is missing', controller.cron);
          return;
        }
        const tick = isIngest ? runScheduledIngest : runScheduledRefresh;
        await tick({ ...env, YOUTUBE_API_KEY: apiKey });
        if (!isIngest) await refreshPicksVideos(env);
        return;
      }
      case '0 20 * * *': {
        const now = Date.now();
        await env.DB.batch([
          env.DB.prepare('DELETE FROM schedule_snapshots WHERE expires_at <= ?').bind(now),
          env.DB.prepare('DELETE FROM mix_schedule_snapshots WHERE expires_at <= ?').bind(now),
          env.DB.prepare('DELETE FROM channel_previews WHERE expires_at <= ?').bind(now),
          env.DB.prepare('DELETE FROM video_report_limits WHERE window_start < ?').bind(now - 60_000),
        ]);
        const [creators, mixes] = await Promise.all([
          env.DB.prepare("SELECT id FROM channels WHERE enabled = 1 AND status = 'live' ORDER BY number").all<{ id: string }>(),
          mixChannels(env),
        ]);
        const ids = [...creators.results, ...mixes].map(({ id }) => id);
        const jobs = scheduleBatches(ids).map((batch) =>
          ctx.exports.ScheduleWorker.run(batch, controller.scheduledTime));
        await Promise.all(jobs);
        return;
      }
      default:
        console.warn('Unrecognized cron', controller.cron);
    }
  },
};

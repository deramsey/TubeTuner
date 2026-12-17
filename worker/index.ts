import { WorkerEntrypoint } from 'cloudflare:workers';
import { Hono } from 'hono';
import type { Bindings, WorkerEnv } from './env';
import { ApiException, errorResponse, securityHeaders } from './http';
import { resolveYouTubeChannel } from './admin-resolver';
import { createAdminRoutes } from './routes/admin';
import { reportRoutes } from './routes/report';
import { publicRoutes } from './routes/public';
import { prewarmSchedules, scheduleWindow } from './schedule/store';
import { ingestTick, refreshTick, resolveIngestConfig } from './ingest';
import { D1QuotaLedger, YouTubeClient } from './youtube';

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
        if (!env.YOUTUBE_API_KEY) {
          console.warn('YouTube jobs skipped because the API key is missing', controller.cron);
          return;
        }
        const config = resolveIngestConfig(env);
        const client = new YouTubeClient({
          apiKey: env.YOUTUBE_API_KEY,
          quota: new D1QuotaLedger(env.DB, config.dailyQuotaStop),
        });
        const tick = controller.cron === '*/10 * * * *' ? ingestTick : refreshTick;
        await tick(env.DB, client, config);
        return;
      }
      case '0 20 * * *': {
        const now = Date.now();
        await env.DB.batch([
          env.DB.prepare('DELETE FROM schedule_snapshots WHERE expires_at <= ?').bind(now),
          env.DB.prepare('DELETE FROM channel_previews WHERE expires_at <= ?').bind(now),
          env.DB.prepare('DELETE FROM video_report_limits WHERE window_start < ?').bind(now - 60_000),
        ]);
        const { results } = await env.DB.prepare(
          "SELECT id FROM channels WHERE enabled = 1 AND status = 'live' ORDER BY number",
        ).all<{ id: string }>();
        const ids = results.map(({ id }) => id);
        // Split the catalog across invocations to keep cron CPU work bounded.
        const batchSize = Math.max(10, Math.ceil(ids.length / 30));
        const jobs: Promise<void>[] = [];
        for (let i = 0; i < ids.length; i += batchSize) {
          jobs.push(ctx.exports.ScheduleWorker.run(ids.slice(i, i + batchSize), controller.scheduledTime));
        }
        await Promise.all(jobs);
        return;
      }
      default:
        console.warn('Unrecognized cron', controller.cron);
    }
  },
};

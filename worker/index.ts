import { Hono } from 'hono';
import type { WorkerEnv } from './env';
import { ApiException, errorResponse, securityHeaders } from './http';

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

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController): Promise<void> {
    switch (controller.cron) {
      case '*/10 * * * *': // TT-G3: ingestTick
      case '30 3 * * *': // TT-G3: refreshTick
      case '0 20 * * *': // TT-C2: schedule prewarming
        return;
      default:
        console.warn('Unrecognized cron', controller.cron);
    }
  },
};

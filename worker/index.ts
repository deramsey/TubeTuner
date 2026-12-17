import { Hono } from 'hono';

const app = new Hono();
app.get('/api/time', (c) => c.json({ now: Date.now() }));

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController): Promise<void> {
    void controller.cron; // Codex (TT-C1) branches on controller.cron.
  },
};

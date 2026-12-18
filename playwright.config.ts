import { defineConfig } from '@playwright/test';

const port = Number(process.env.PW_PORT ?? 4173);
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  retries: 0,
  use: { baseURL: `http://localhost:${port}` },
  webServer: { command: `npx vite preview --port ${port} --strictPort`, port, reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: 'phone-360', use: { viewport: { width: 360, height: 740 }, hasTouch: true } },
    { name: 'tablet-768', use: { viewport: { width: 768, height: 1024 }, hasTouch: true } },
    { name: 'desktop-1440', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'tv-1920', use: { viewport: { width: 1920, height: 1080 } } },
  ],
});

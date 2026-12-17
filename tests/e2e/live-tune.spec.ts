import { expect, test } from '@playwright/test';

// Needs a live dev server with ≥1 live channel: LIVE_BASE_URL=http://localhost:5199 npx playwright test live-tune
test.skip(!process.env.LIVE_BASE_URL, 'set LIVE_BASE_URL to run against a seeded dev server');
test.use({ baseURL: process.env.LIVE_BASE_URL });

test('real data: tune in mounts a YouTube iframe, no overlap, correct attrs', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /tune in/i }).click();
  const iframe = page.locator('iframe[src*="youtube.com"]');
  await expect(iframe).toHaveCount(1, { timeout: 15_000 });
  await expect(iframe).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  const src = (await iframe.getAttribute('src'))!;
  expect(src).toContain('enablejsapi=1');
  expect(src).toContain('origin=');
  const box = (await iframe.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(200);
  expect(box.height).toBeGreaterThanOrEqual(200);
  // Nothing of ours paints over the iframe.
  const top = await page.evaluate(() => {
    const r = document.querySelector('iframe[src*="youtube.com"]')!.getBoundingClientRect();
    const pts = [[0.1, 0.1], [0.5, 0.5], [0.9, 0.9], [0.1, 0.9], [0.9, 0.1]];
    return pts.map(([x, y]) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)?.tagName);
  });
  expect(top.every((t) => t === 'IFRAME')).toBe(true);
});

import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Read the live cache name from sw.js so a version bump never needs a test edit.
const cacheName = /const CACHE = '([^']+)'/.exec(readFileSync('public/sw.js', 'utf8'))![1]!;

test('production manifest declares installable icons and metadata', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe('/manifest.webmanifest');
  const response = await request.get(href!);
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toMatch(/^application\/manifest\+json/);
  expect((await request.get('/sw.js')).headers()['cache-control']).toContain('no-cache');
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    name: 'CouchWave', short_name: 'CouchWave', description: 'Tune In... Sit Back',
    id: '/', start_url: '/?source=pwa', scope: '/', display: 'standalone', orientation: 'any',
    background_color: '#0A0C11', theme_color: '#0A0C11', categories: ['entertainment'],
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
  for (const icon of manifest.icons) {
    const image = await request.get(icon.src);
    expect(image.status()).toBe(200);
    expect(image.headers()['content-type']).toMatch(/^image\/png/);
    const bytes = await image.body();
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    const [width, height] = icon.sizes.split('x').map(Number);
    expect(bytes.readUInt32BE(16)).toBe(width);
    expect(bytes.readUInt32BE(20)).toBe(height);
  }
  const cdp = await page.context().newCDPSession(page);
  const installability = await cdp.send('Page.getInstallabilityErrors');
  expect(installability.installabilityErrors).toEqual([]);
});

test('service worker bypasses API and third parties', async ({ page }) => {
  let apiRequests = 0;
  let externalRequests = 0;
  await page.route('**/api/time?pwa-test=1', (route) => {
    apiRequests += 1;
    return route.fulfill({ json: { now: apiRequests } });
  });
  await page.route('https://www.youtube.com/pwa-test', (route) => {
    externalRequests += 1;
    return route.fulfill({ contentType: 'text/html', body: 'network' });
  });
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  const responses = await page.evaluate(async () => {
    const first = await fetch('/api/time?pwa-test=1').then((r) => r.json());
    const second = await fetch('/api/time?pwa-test=1').then((r) => r.json());
    await fetch('/icon-192.png');
    const frame = document.createElement('iframe');
    frame.src = 'https://www.youtube.com/pwa-test';
    document.body.append(frame);
    return { first, second };
  });
  expect(responses).toEqual({ first: { now: 1 }, second: { now: 2 } });
  expect(apiRequests).toBe(2);
  await expect.poll(() => externalRequests).toBe(1);
  const cached = await page.evaluate(async (name) => {
    const cache = await caches.open(name);
    return (await cache.keys()).map((entry) => new URL(entry.url).pathname);
  }, cacheName);
  expect(cached).toContain('/offline.html');
  expect(cached).toContain('/icon-192.png');
  expect(cached).not.toContain('/');
  expect(cached.some((path) => path.startsWith('/api/'))).toBe(false);

});

test('offline navigation shows fallback and can retry', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  await page.goto('/guide');
  await expect(page.getByRole('heading', { name: "You're offline" })).toBeVisible();
  await expect(page.getByText('CouchWave needs a connection to tune in.')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')).toEqual([]);
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(/\/\??$/);
  await expect(page.locator('#root')).toBeVisible();
});

test('activation removes only old CouchWave static caches', async ({ page }) => {
  await page.goto('/?fixtures=1');
  await page.evaluate(async () => {
    await caches.open('couchwave-static-old');
    await caches.open('unrelated-cache');
  });
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  const keys = await page.evaluate(() => caches.keys());
  expect(keys).toContain(cacheName);
  expect(keys).toContain('unrelated-cache');
  expect(keys).not.toContain('couchwave-static-old');
});

test('fixture preview does not register a service worker', async ({ page }) => {
  await page.goto('/?fixtures=1');
  await page.waitForLoadState('load');
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations())).toHaveLength(0);
});

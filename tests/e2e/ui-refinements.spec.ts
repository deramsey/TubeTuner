import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('phone player is top aligned and More exposes secondary controls without overlap', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-360', 'Phone layout is specific to the phone breakpoint.');
  await page.setViewportSize({ width: 360, height: 844 });
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/c/100?fixtures=1');
  const stage = page.getByTestId('player-stage');
  const bar = page.locator('.now-bar');
  await expect(stage).toBeVisible();
  await expect(page.getByRole('button', { name: 'Surprise me' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add favorite' })).toBeHidden();
  await expect(bar.locator('.now-bar__next')).toContainText('From Veritasium');
  const playerBox = await stage.boundingBox();
  const barBox = await bar.boundingBox();
  expect(playerBox!.y).toBeLessThan(90);
  expect(playerBox!.width).toBeGreaterThanOrEqual(340);
  expect(playerBox!.height).toBeGreaterThanOrEqual(200);
  expect(barBox!.y - (playerBox!.y + playerBox!.height)).toBeGreaterThanOrEqual(0);
  expect(barBox!.y - (playerBox!.y + playerBox!.height)).toBeLessThan(30);
  const more = page.getByRole('button', { name: 'More', exact: true });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Add favorite' })).toBeVisible();
  await expect(page.getByLabel('Sleep timer')).toBeVisible();
  const expandedStage = await stage.boundingBox();
  const expandedBar = await bar.boundingBox();
  expect(expandedBar!.y).toBeGreaterThanOrEqual(expandedStage!.y + expandedStage!.height);
  const result = await new AxeBuilder({ page }).exclude('iframe').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
});

test('Guide wraps program titles, shows Mix creator and Now returns to live', async ({ page }) => {
  await page.goto('/guide?fixtures=1');
  const mix = page.getByRole('row', { name: /Science & Nature Mix/ }).first();
  await expect(mix).toContainText('From Kurzgesagt');
  await expect(mix.locator('.guide-slot strong').first()).toHaveCSS('-webkit-line-clamp', '2');
  const grid = page.getByRole('grid', { name: 'Channel guide' });
  await grid.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  const previous = await grid.evaluate((element) => element.scrollLeft);
  expect(previous).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Now', exact: true }).click();
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBe(Math.min(previous, test.info().project.name === 'phone-360' ? 180 : 220));
});

test('Guide and Browse omit empty genres while retaining Favorites', async ({ page }) => {
  const genres = [
    { slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 },
    { slug: 'empty', name: 'Empty genre', color: '#7C5CFF', icon: 'chip', numberBlock: 200 },
  ];
  const channels = [{ id: 'one', number: 101, title: 'One', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: '' }];
  await page.route('**/api/lineup', (route) => route.fulfill({ json: { version: 'test', genres, channels } }));
  await page.route('**/api/time', (route) => route.fulfill({ json: { now: Date.now() } }));
  await page.route('**/api/guide?**', (route) => route.fulfill({ json: { rows: [] } }));
  await page.route('**/api/now?**', (route) => route.fulfill({ json: [] }));
  await page.goto('/guide');
  await expect(page.getByRole('button', { name: 'Science', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '★ Favorites' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Empty genre' })).toHaveCount(0);
  await page.goto('/browse');
  await expect(page.getByRole('heading', { name: 'Science', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Empty genre' })).toHaveCount(0);
});

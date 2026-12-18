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
  await page.getByRole('button', { name: 'Surprise me' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(more).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Add favorite' })).toBeFocused();
  const expandedStage = await stage.boundingBox();
  const expandedBar = await bar.boundingBox();
  expect(expandedBar!.y).toBeGreaterThanOrEqual(expandedStage!.y + expandedStage!.height);
  const result = await new AxeBuilder({ page }).exclude('iframe').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
});

test('phone controls remain fully inside the Now Bar at 360 and 390 widths', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-360', 'Phone layout is specific to the phone breakpoint.');
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/c/100?fixtures=1');
    await expect(page.getByRole('complementary', { name: 'Channels' })).toBeVisible();
    for (const expanded of [false, true]) {
      if (expanded) await page.getByRole('button', { name: 'More', exact: true }).click();
      const outside = await page.evaluate(() => {
        const bar = document.querySelector('.now-bar')!.getBoundingClientRect();
        return Array.from(document.querySelectorAll<HTMLElement>('.watch-controls button, .watch-controls select'))
          .filter((element) => element.getClientRects().length > 0)
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.left < bar.left - 1 || box.right > bar.right + 1 || box.top < bar.top - 1 || box.bottom > bar.bottom + 1;
          })
          .map((element) => element.getAttribute('aria-label') || element.textContent?.trim());
      });
      expect(outside, `${width}px, expanded=${expanded}`).toEqual([]);
    }
  }
  await page.getByRole('button', { name: 'More', exact: true }).focus();
  await page.setViewportSize({ width: 768, height: 844 });
  await expect(page.getByRole('button', { name: 'Start Over' })).toBeFocused();
  await page.getByRole('button', { name: 'Add favorite' }).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Start Over' })).toBeFocused();
});

test('Guide wraps program titles, shows Mix creator and Now returns to live', async ({ page }) => {
  await page.goto('/guide?fixtures=1');
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'Grid', exact: true }).click();
  const mix = page.getByRole('row', { name: /Science & Nature Mix/ }).first();
  await expect(mix).toContainText('From Kurzgesagt');
  await expect(mix.locator('.guide-slot strong').first()).toHaveCSS('-webkit-line-clamp', '2');
  const grid = page.getByRole('grid', { name: 'Channel guide' });
  await grid.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  const previous = await grid.evaluate((element) => element.scrollLeft);
  expect(previous).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Now', exact: true }).click();
  const periodWidth = (await grid.locator('.guide-time-cell').first().boundingBox())!.width;
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBe(Math.min(previous, periodWidth));
  const lastCell = grid.locator('[data-row="0"][data-col="7"]');
  await lastCell.focus();
  await grid.evaluate((element) => { element.scrollLeft = 0; });
  await page.keyboard.press('ArrowLeft');
  const focused = grid.locator('[data-row="0"][data-col="6"]');
  await expect(focused).toBeFocused();
  const bounds = await focused.evaluate((element) => {
    const gridElement = element.closest('.guide-grid')!;
    const cell = element.getBoundingClientRect();
    const gridRect = gridElement.getBoundingClientRect();
    const sticky = gridElement.querySelector('.guide-channel-column')!.getBoundingClientRect();
    return { cellLeft: cell.left, cellRight: cell.right, visibleLeft: gridRect.left + sticky.width, visibleRight: gridRect.right };
  });
  expect(bounds.cellLeft).toBeGreaterThanOrEqual(bounds.visibleLeft - 1);
  expect(Math.min(bounds.cellRight, bounds.visibleRight)).toBeGreaterThan(bounds.visibleLeft);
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

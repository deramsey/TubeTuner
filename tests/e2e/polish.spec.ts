import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('phone Guide touch scroll keeps the ruler and rows aligned and Now resets both', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-360', 'Touch behavior is specific to the phone project.');
  await page.goto('/guide?fixtures=1');
  const grid = page.getByRole('grid', { name: 'Channel guide' });
  await expect(grid).toBeVisible();
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBe(180);
  const box = (await grid.boundingBox())!;
  const cdp = await context.newCDPSession(page);
  const y = box.y + 180;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 300, y }] });
  for (let x = box.x + 270; x >= box.x + 90; x -= 30) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await page.waitForTimeout(20);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBeGreaterThan(180);
  const alignment = await grid.evaluate((element) => {
    const ruler = element.querySelectorAll('.guide-time-cell')[1]!.getBoundingClientRect();
    const cell = element.querySelector<HTMLElement>('[data-row="0"][data-col="2"]')!.getBoundingClientRect();
    return Math.abs(ruler.left - cell.left);
  });
  expect(alignment).toBeLessThan(1);
  await page.getByRole('button', { name: 'Now', exact: true }).click();
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBe(180);
  await expect(grid.locator('[role="rowheader"]').first().locator('button')).toBeVisible();
  const violations = await new AxeBuilder({ page }).withRules(['aria-allowed-role']).analyze();
  expect(violations.violations).toEqual([]);
});

test('TV Guide text and rows are readable and controls fit in two rows', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'tv-1920', 'TV mode is tested at 1920px.');
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/guide?fixtures=1&tv=1');
  const grid = page.getByRole('grid', { name: 'Channel guide' });
  await expect(grid).toBeVisible();
  expect(await grid.locator('.guide-time-cell').first().evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(24);
  expect((await grid.locator('.guide-row').first().boundingBox())!.height).toBeGreaterThanOrEqual(144);
  expect((await grid.locator('.guide-channel-column').boundingBox())!.width).toBeGreaterThanOrEqual(280);
  await page.goto('/c/100?fixtures=1&tv=1');
  const controls = page.locator('.watch-controls');
  await expect(controls).toBeVisible();
  const rows = await controls.locator('button:visible, select:visible').evaluateAll((elements) => [...new Set(elements.map((element) => Math.round(element.getBoundingClientRect().top)))]);
  expect(rows.length).toBeLessThanOrEqual(2);
  await expect(controls.getByRole('button', { name: 'Help' })).toBeVisible();
});

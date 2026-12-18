import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const now = Date.parse('2025-01-01T12:00:00Z');
const minute = 60_000;
const channels = [100, 101, 102, 103].map((number) => ({
  id: `channel-${number}`, number, title: number === 100 ? 'Science Mix' : `Channel ${number}`,
  kind: number === 100 ? 'mix' : 'creator', avatarUrl: '', primaryGenre: 'science',
  genres: ['science'], youtubeUrl: '',
}));

function slot(title: string, start: number, end: number, creator = false) {
  return {
    videoId: title, title, thumbnailUrl: '', start: now + start * minute, end: now + end * minute,
    ...(creator ? { creator: { channelId: 'creator', channelNumber: 101, title: 'The Creator' } } : {}),
  };
}

async function setup(page: Page) {
  await page.clock.setFixedTime(now);
  await page.route('**/api/time', (route) => route.fulfill({ json: { now } }));
  await page.route('**/api/lineup', (route) => route.fulfill({ json: {
    version: 'test', channels,
    genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }],
  } }));
  await page.route('**/api/guide?**', (route) => route.fulfill({ json: { rows: [
    { channelNumber: 100, slots: [
      slot('Past edge', -60, -20), slot('Short one', -20, -10),
      slot('Short two', -10, 0), slot('Long live program', 0, 90, true),
      slot('Future edge', 90, 210),
    ] },
    { channelNumber: 101, slots: [
      slot('First other', -30, 10), slot('Overlapping other', 10, 60), slot('Last other', 60, 180),
    ] },
    { channelNumber: 102, slots: [
      slot('Third earlier', -30, 40), slot('Third overlapping', 40, 100), slot('Third later', 100, 180),
    ] },
    { channelNumber: 103, slots: Array.from({ length: 53 }, (_, index) =>
      slot(`Four-minute program ${index + 1}`, -30 + index * 4, -26 + index * 4, true)) },
  ] } }));
  await page.goto('/guide');
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(page.getByRole('gridcell', { name: /Long live program/ })).toHaveCount(1);
}

test('program durations and clipped edges use the shared timeline', async ({ page }) => {
  await setup(page);
  const row = page.locator('.guide-row').first();
  const rulerWidth = (await page.locator('.guide-time-cell').first().boundingBox())!.width;
  const long = row.getByRole('gridcell', { name: /Long live program/ });
  const shortOne = row.getByRole('gridcell', { name: /Short one/ });
  const shortTwo = row.getByRole('gridcell', { name: /Short two/ });
  const past = row.getByRole('gridcell', { name: /Past edge/ });
  const future = row.getByRole('gridcell', { name: /Future edge/ });
  const box = async (locator: typeof long) => (await locator.boundingBox())!;
  expect((await box(long)).width).toBeCloseTo(rulerWidth * 3, 0);
  expect((await box(shortOne)).width + (await box(shortTwo)).width).toBeLessThan(rulerWidth);
  expect((await box(shortTwo)).x).toBeCloseTo((await box(shortOne)).x + (await box(shortOne)).width, 0);
  expect((await box(past)).width).toBeCloseTo(rulerWidth / 3, 0);
  expect((await box(future)).width).toBeCloseTo(rulerWidth * 3, 0);
  await expect(past).toHaveClass(/guide-slot--compact/);
  await expect(past).toHaveAccessibleName(/Past edge/);
  await page.getByRole('grid', { name: 'Channel guide' }).evaluate((element) => { element.scrollLeft = 0; });
  await expect(past.locator('strong')).toBeVisible();
  await expect(past.locator('small').last()).toBeHidden();
  await expect(long).toContainText('From The Creator');
  const violations = await new AxeBuilder({ page }).analyze();
  expect(violations.violations).toEqual([]);
});

test('short programs stay legible and partially scrolled titles remain visible', async ({ page }) => {
  await setup(page);
  const sliver = page.getByRole('gridcell', { name: /Four-minute program 10/ });
  await expect(sliver).toHaveClass(/guide-slot--sliver/);
  await expect(sliver.locator('.guide-slot__content')).toBeHidden();
  await expect(sliver).toHaveAttribute('title', /Four-minute program 10/);
  await page.keyboard.press('Tab');
  await sliver.focus();
  await expect(sliver).toBeFocused();
  const tooltip = await sliver.evaluate((element) => getComputedStyle(element, '::after').content);
  expect(tooltip).toContain('Four-minute program 10');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('gridcell', { name: /Four-minute program 11/ })).toBeFocused();
  const slivers = await page.locator('.guide-row').nth(3).locator('.guide-slot').evaluateAll((elements) =>
    elements.map((element) => ({
      width: element.getBoundingClientRect().width,
      contentVisible: getComputedStyle(element.querySelector('.guide-slot__content')!).display !== 'none',
    })));
  expect(slivers.every(({ width, contentVisible }) => width < 64 && !contentVisible)).toBe(true);

  const grid = page.getByRole('grid', { name: 'Channel guide' });
  const periodWidth = (await grid.locator('.guide-time-cell').first().boundingBox())!.width;
  await grid.evaluate((element, width) => { element.scrollLeft = width * 1.8; }, periodWidth);
  const long = page.getByRole('gridcell', { name: /Long live program/ });
  await expect.poll(() => long.evaluate((element) => {
    const gridElement = element.closest('.guide-grid')!;
    const gridRect = gridElement.getBoundingClientRect();
    const channelWidth = gridElement.querySelector('.guide-channel-column')!.getBoundingClientRect().width;
    const cell = element.getBoundingClientRect();
    const text = element.querySelector('strong')!.getBoundingClientRect();
    return text.width > 40 && text.left >= gridRect.left + channelWidth - 1
      && text.right <= Math.min(cell.right, gridRect.right) + 1;
  })).toBe(true);
});

test('arrows move between programs and preserve time across rows', async ({ page }) => {
  await setup(page);
  const shortOne = page.getByRole('gridcell', { name: /Short one/ });
  const shortTwo = page.getByRole('gridcell', { name: /Short two/ });
  const long = page.getByRole('gridcell', { name: /Long live program/ });
  await shortOne.focus();
  await page.keyboard.press('ArrowRight');
  await expect(shortTwo).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(long).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('gridcell', { name: /Overlapping other/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('gridcell', { name: /Third overlapping/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(long).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('gridcell', { name: /Future edge/ })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.locator('[data-row="0"][data-col="0"]')).toBeFocused();
});

test('a future program previews before Enter tunes its channel', async ({ page }) => {
  await setup(page);
  const future = page.getByRole('gridcell', { name: /Future edge/ });
  await future.focus();
  await expect(future).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.guide-player-info')).toContainText('Future edge');
  expect(await page.evaluate(() => localStorage.getItem('tt:onboarded'))).toBeNull();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('tt:onboarded'))).toBe('true');
  await expect(page).toHaveURL(/\/guide$/);
});

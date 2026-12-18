import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function assertNoOverlap(page: Page) {
  const stage = await page.getByTestId('player-stage').boundingBox();
  expect(stage).not.toBeNull();
  expect(stage!.width).toBeGreaterThanOrEqual(200);
  expect(stage!.height).toBeGreaterThanOrEqual(200);
  const offenders = await page.evaluate(() => {
    const stageEl = document.querySelector('[data-testid="player-stage"]') as HTMLElement;
    const s = stageEl.getBoundingClientRect();
    return Array.from(document.body.querySelectorAll<HTMLElement>('*')).filter((el) => {
      if (el === stageEl || stageEl.contains(el) || el.contains(stageEl)) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none' || (cs.pointerEvents === 'none' && cs.backgroundColor === 'rgba(0, 0, 0, 0)')) return false;
      const r = el.getBoundingClientRect();
      const overlaps = r.width > 0 && r.height > 0 && r.left < s.right - 1 && r.right > s.left + 1 && r.top < s.bottom - 1 && r.bottom > s.top + 1;
      const ownPaint = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' || Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim());
      return overlaps && Boolean(ownPaint);
    }).map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
  });
  expect(offenders).toEqual([]);
}

async function assertAccessible(page: Page) {
  const result = await new AxeBuilder({ page }).exclude('iframe').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical').map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html).join(', ')}`)).toEqual([]);
}

test('mixes appear first in Browse and have distinct, accessible Guide rows', async ({ page }) => {
  await page.goto('/browse?fixtures=1');
  await expect(page.locator('.browse-shelf').first().getByRole('heading', { name: 'Mixes' })).toBeVisible();
  await expect(page.locator('.browse-shelf').first().getByRole('link', { name: /Science & Nature Mix/ })).toBeVisible();
  await expect(page.locator('.browse-shelf').first().getByRole('link', { name: /youtube/i })).toHaveCount(0);
  await assertAccessible(page);

  await page.goto('/guide?fixtures=1');
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'Grid', exact: true }).click();
  const row = page.getByRole('rowheader', { name: 'Science & Nature Mix, channel 100' });
  await expect(row).toBeVisible();
  await expect(row.locator('.mix-pill')).toHaveText('MIX');
  await expect(row.locator('svg')).toBeVisible();
  await expect(page.getByRole('rowheader').first()).toHaveAttribute('aria-label', 'Science & Nature Mix, channel 100');
  await assertAccessible(page);
});

test('mix detail lists its creators without a YouTube channel link', async ({ page }) => {
  await page.goto('/channel/100?fixtures=1');
  await expect(page.getByRole('heading', { name: 'Creators in this mix' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Kurzgesagt' })).toBeVisible();
  await expect(page.getByRole('link', { name: /open on youtube/i })).toHaveCount(0);
  await assertAccessible(page);
});

test('number entry, favorites and the mini guide work without overlapping the player', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/c/101?fixtures=1');
  await expect(page.getByTestId('player-stage')).toBeVisible();
  await page.keyboard.type('100');
  await expect(page).toHaveURL(/\/c\/100\?fixtures=1/);
  await expect(page.locator('.now-bar').getByText('From Kurzgesagt')).toBeVisible();
  await page.waitForTimeout(300);
  await assertNoOverlap(page);
  await assertAccessible(page);
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Add favorite' }).click();
  await expect(page.getByRole('button', { name: 'Remove favorite' })).toBeVisible();
  await page.getByRole('button', { name: 'Channel up' }).click();
  await expect(page).toHaveURL(/\/c\/101\?fixtures=1/);
  await page.keyboard.type('100');
  await expect(page).toHaveURL(/\/c\/100\?fixtures=1/);
  await expect(page.getByRole('button', { name: 'Remove favorite' })).toBeVisible();
  await page.keyboard.type('1000');
  await expect(page).toHaveURL(/\/c\/1000\?fixtures=1/);
  await expect(page.locator('.now-bar__title').getByText('From Art Studio')).toBeVisible();
  await page.getByRole('button', { name: 'Channel up' }).click();
  await expect(page).toHaveURL(/\/c\/1001\?fixtures=1/);
  await page.getByRole('button', { name: 'Open guide' }).click();
  await page.waitForTimeout(500);
  if (!page.url().includes('/guide')) {
    await expect(page.getByRole('button', { name: /100.*Science & Nature Mix/ })).toBeVisible();
    await assertNoOverlap(page);
    await assertAccessible(page);
  }
});

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function checkAccessibility(page: Page) {
  const result = await new AxeBuilder({ page }).exclude('iframe').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(result.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical')).toEqual([]);
}

async function checkPlayerSeparation(page: Page) {
  const stage = await page.getByTestId('player-stage').boundingBox();
  const finder = await page.getByRole('region', { name: 'Find a channel' }).boundingBox();
  expect(stage).not.toBeNull();
  expect(finder).not.toBeNull();
  expect(stage!.width).toBeGreaterThanOrEqual(200);
  expect(stage!.height).toBeGreaterThanOrEqual(200);
  expect(finder!.y).toBeGreaterThanOrEqual(stage!.y + stage!.height - 1);
  const offenders = await page.evaluate(() => {
    const player = document.querySelector<HTMLElement>('[data-testid="player-stage"]')!;
    const bounds = player.getBoundingClientRect();
    // A phone scrolls inside the shell, so the sticky navigation never paints over visible player pixels.
    const pane = player.closest('.cw-shell-content');
    const clip = pane && getComputedStyle(pane).overflowY !== 'visible' ? pane.getBoundingClientRect() : bounds;
    const visibleTop = Math.max(bounds.top, clip.top);
    const visibleBottom = Math.min(bounds.bottom, clip.bottom);
    return Array.from(document.body.querySelectorAll<HTMLElement>('*')).filter((element) => {
      if (element === player || player.contains(element) || element.contains(player)) return false;
      const style = getComputedStyle(element);
      if (style.visibility === 'hidden' || style.display === 'none' || (style.pointerEvents === 'none' && style.backgroundColor === 'rgba(0, 0, 0, 0)')) return false;
      const box = element.getBoundingClientRect();
      const intersects = box.width > 0 && box.height > 0 && box.left < bounds.right - 1 && box.right > bounds.left + 1 && box.top < visibleBottom - 1 && box.bottom > visibleTop + 1;
      const paints = style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none' || Array.from(element.childNodes).some((node) => node.nodeType === 3 && node.textContent?.trim());
      return intersects && Boolean(paints);
    }).map((element) => `${element.tagName.toLowerCase()}.${element.className}`);
  });
  expect(offenders).toEqual([]);
}

test('Watch finder searches loaded channels, supports keyboard and stays off the player', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  let apiRequests = 0;
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests += 1; });
  await page.goto('/c/100?fixtures=1');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  const input = page.getByRole('combobox', { name: 'Find a channel' });
  await expect(input).toBeFocused();
  await expect(page.getByRole('option', { name: /Science & Nature Mix/ })).toContainText('Now: Now on Science & Nature Mix');
  await checkPlayerSeparation(page);
  await checkAccessibility(page);
  await input.fill('science');
  await expect(page.getByRole('status')).toContainText('3 channels found');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: /Kurzgesagt/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/c\/101\?fixtures=1/);
  await expect(page.getByRole('button', { name: 'Find', exact: true })).toBeFocused();
  await page.keyboard.press('/');
  await input.fill('200');
  await page.getByRole('option', { name: /Tech & Gadgets Mix/ }).click();
  await expect(page).toHaveURL(/\/c\/200\?fixtures=1/);
  await page.keyboard.press('/');
  await input.fill('no matching channel');
  await expect(page.getByRole('status')).toHaveText('0 channels found');
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Find', exact: true })).toBeFocused();
  expect(apiRequests).toBe(0);
});

test('Guide finder opens with slash or button and tunes a title match', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/guide?fixtures=1');
  await expect(page.getByRole('button', { name: 'Find', exact: true })).toBeVisible();
  await page.keyboard.press('/');
  const input = page.getByRole('combobox', { name: 'Find a channel' });
  await expect(input).toBeFocused();
  await input.fill('Kurzgesagt');
  await expect(page.getByRole('status')).toHaveText('1 channel found');
  await expect(page.getByRole('option', { name: /Kurzgesagt/ })).toContainText('Now:');
  await checkAccessibility(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Find', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await input.fill('Kurzgesagt');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/c\/101\?fixtures=1/);
});

test('real-data Guide finder uses only already-loaded data', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1440', 'One real-API stub covers request behavior.');
  const requests: string[] = [];
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === '/api/lineup') return route.fulfill({ json: {
      version: 'test',
      genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }],
      channels: [{ id: 'one', number: 101, title: 'Test Channel', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: '' }],
    } });
    if (path === '/api/time') return route.fulfill({ json: { now: Date.now() } });
    if (path === '/api/guide') return route.fulfill({ json: { rows: [{
      channelNumber: 101, slots: [{ videoId: 'v', title: 'Cached program', thumbnailUrl: '', start: Date.now() - 60000, end: Date.now() + 600000 }],
    }] } });
    return route.fulfill({ status: 500 });
  });
  await page.goto('/guide');
  await expect(page.getByRole('gridcell', { name: /Cached program/ }).first()).toBeVisible();
  const before = [...requests];
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.getByRole('combobox', { name: 'Find a channel' }).fill('101');
  await expect(page.getByRole('option', { name: /Test Channel/ })).toContainText('Now: Cached program');
  await page.keyboard.press('Escape');
  expect(requests).toEqual(before);
});

test('TV finder has large targets and D-pad selection', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'tv-1920', 'TV mode is tested at 1920px.');
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/c/100?fixtures=1&tv=1');
  const find = page.getByRole('button', { name: 'Find', exact: true });
  await expect(find).toBeVisible();
  expect((await find.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await find.click();
  const input = page.getByRole('combobox', { name: 'Find a channel' });
  await input.fill('science');
  expect((await page.getByRole('option', { name: /Kurzgesagt/ }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: /Kurzgesagt/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/c\/101\?fixtures=1&tv=1/);
});

import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('shows the four keyboard-accessible tabs only on phones and keeps the Watch controls above the bar', async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/c/101?fixtures=1');
  const tabs = page.locator('.cw-mobile-tabs');
  const headerNav = page.locator('.cw-shell-nav');
  if (testInfo.project.name !== 'phone-360') {
    await expect(tabs).toBeHidden();
    await expect(headerNav.getByRole('link', { name: 'Favorites' })).toBeVisible();
    await expect(headerNav.getByRole('link', { name: 'Guide' })).toBeVisible();
    await expect(headerNav.getByRole('link', { name: 'Browse' })).toBeVisible();
    return;
  }

  await expect(headerNav).toBeHidden();
  await expect(tabs).toBeVisible();
  const watch = tabs.getByRole('link', { name: 'Watch' });
  const guide = tabs.getByRole('link', { name: 'Guide' });
  const browse = tabs.getByRole('link', { name: 'Browse' });
  const favorites = tabs.getByRole('link', { name: 'Favorites' });
  for (const link of [watch, guide, browse, favorites]) {
    const size = (await link.boundingBox())!;
    expect(size.height).toBeGreaterThanOrEqual(44);
    expect(size.width).toBeGreaterThanOrEqual(44);
  }
  await expect(watch).toHaveAttribute('aria-current', 'page');
  const bar = (await tabs.boundingBox())!;
  expect(bar.y + bar.height).toBe(page.viewportSize()!.height);
  const content = (await page.locator('.cw-shell-content').boundingBox())!;
  expect(content.y + content.height).toBeLessThanOrEqual(bar.y);
  const now = page.locator('.now-bar');
  await expect(now).toBeVisible();
  const nowBox = (await now.boundingBox())!;
  expect(nowBox.y + nowBox.height).toBeLessThanOrEqual(bar.y);
  const list = page.locator('.phone-channel-list');
  await list.getByRole('button').last().click({ trial: true });
  const last = (await list.getByRole('button').last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(bar.y);

  await page.getByRole('button', { name: 'Search channels' }).focus();
  await page.keyboard.press('Tab');
  await expect(watch).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(guide).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/guide\?fixtures=1$/);
  await expect(guide).toHaveAttribute('aria-current', 'page');
  const guidePlayer = page.getByTestId('player-stage');
  await expect(guidePlayer).toBeVisible();
  expect((await guidePlayer.boundingBox())!.height).toBeGreaterThanOrEqual(200);
  await favorites.click();
  await expect(page.getByRole('heading', { name: 'Favorites', exact: true })).toBeVisible();
  await expect(favorites).toHaveAttribute('aria-current', 'page');
});

test('Favorites starts empty and reflects the star on Watch', async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/favorites?fixtures=1');
  await expect(page.getByRole('heading', { name: 'No favorites yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Browse channels' }).click();
  await expect(page).toHaveURL(/\/browse\?fixtures=1$/);
  await page.getByRole('link', { name: /101 Kurzgesagt/ }).click();
  const more = page.getByRole('button', { name: 'More', exact: true });
  if (testInfo.project.name === 'phone-360') await more.click();
  await page.getByRole('button', { name: 'Add favorite' }).click();
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Favorites' }).click();
  const tune = page.getByRole('link', { name: /101 Kurzgesagt/ });
  await expect(tune).toBeVisible();
  await expect(tune.getByText('Now on Kurzgesagt')).toBeVisible();
  await expect(tune.getByText(/Up next: .*Kurzgesagt/)).toBeVisible();
  await expect(tune.getByText('LIVE', { exact: true })).toBeVisible();
  await expect(tune.getByRole('progressbar')).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(axe.violations).toEqual([]);
  await page.reload();
  await expect(tune).toBeVisible();
  await tune.click();
  await expect(page).toHaveURL(/\/c\/101\?fixtures=1$/);
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Favorites' }).click();
  await page.getByRole('button', { name: 'Remove Kurzgesagt from favorites' }).click();
  await expect(page.getByRole('heading', { name: 'No favorites yet' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Favorites', exact: true })).toBeFocused();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('tt:favorites'))).toBe('[]');
});

test('Favorites requests one Now batch and shows Mix and Picks without an external channel link', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1440', 'Network behavior is independent of viewport.');
  const requests: string[] = [];
  const channels = [
    { id: 'mix:science', number: 100, kind: 'mix', title: 'Science Mix', avatarUrl: '', youtubeUrl: '', primaryGenre: 'science', genres: ['science'] },
    { id: 'picks:holiday', number: 9001, kind: 'picks', title: 'Holiday Picks', avatarUrl: '', youtubeUrl: '', primaryGenre: '', genres: [], color: '#7352EA', icon: 'palette' },
    { id: 'creator', number: 101, title: 'Creator', avatarUrl: '', youtubeUrl: '', primaryGenre: 'science', genres: ['science'] },
  ];
  const lineup = {
    channels, genres: [{ slug: 'science', name: 'Science', numberBlock: 100, color: '#22D3EE', icon: 'atom' }], version: 'test',
  };
  await page.addInitScript(() => localStorage.setItem('tt:favorites', '[100,9001]'));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/lineup') return route.fulfill({ json: lineup });
    if (url.pathname === '/api/time') return route.fulfill({ json: { now: Date.now() } });
    if (url.pathname === '/api/now') {
      requests.push(url.searchParams.get('numbers')!);
      const items = channels.slice(0, 2).map((channel) => ({
        channelNumber: channel.number,
        now: { videoId: 'playing', title: `Airing on ${channel.title}`, thumbnailUrl: '', start: Date.now() - 1000, end: Date.now() + 60000 },
        next: { videoId: 'next', title: 'After the break', thumbnailUrl: '', start: Date.now() + 60000, end: Date.now() + 120000 },
      }));
      return route.fulfill({ json: items });
    }
    return route.abort();
  });
  await page.goto('/favorites');
  for (const channel of channels.slice(0, 2)) {
    const link = page.getByRole('link', { name: new RegExp(`${channel.number} ${channel.title}`) });
    await expect(link).toHaveAttribute('href', `/c/${channel.number}`);
    await expect(link.getByText(`Airing on ${channel.title}`)).toBeVisible();
  }
  await expect(page.getByText('Open channel on YouTube')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '101 Creator' })).toHaveCount(0);
  expect(requests).toEqual(['100,9001']);
});

for (const from of ['/guide', '/browse']) {
  test(`header search from ${from} opens Watch, finds a channel, and clears the request`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('tt:onboarded', 'true');
      localStorage.setItem('tt:lastChannel', '102');
    });
    await page.goto(`${from}?fixtures=1`);
    const search = page.getByRole('button', { name: 'Search channels' });
    await search.click();
    const input = page.getByRole('combobox', { name: 'Find a channel' });
    await expect(page).toHaveURL(/\/c\/102\?fixtures=1$/);
    await expect(input).toBeFocused();
    await input.fill('Kurzgesagt');
    await input.press('Enter');
    await expect(page).toHaveURL(/\/c\/101\?fixtures=1$/);
    await expect(input).toHaveCount(0);
    await expect(search).toBeFocused();
    await search.click();
    await expect(input).toBeFocused();
    await search.click();
    await expect(input).toHaveCount(0);
    await page.keyboard.press('/');
    await expect(input).toBeFocused();
    const player = (await page.getByTestId('player-stage').boundingBox())!;
    const finder = (await page.getByRole('region', { name: 'Find a channel' }).boundingBox())!;
    expect(finder.y).toBeGreaterThanOrEqual(player.y + player.height - 1);
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Guide' }).click();
    await expect(page.getByRole('heading', { name: 'Guide', exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/guide\?fixtures=1$/);
    await search.click();
    await expect(input).toBeFocused();
    await input.press('Escape');
    await page.reload();
    await expect(input).toHaveCount(0);
  });
}

test('header search can tune the first visit from the splash', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-360', 'The first-visit branch is independent of viewport.');
  await page.goto('/browse?fixtures=1');
  await page.getByRole('button', { name: 'Search channels' }).click();
  await expect(page.getByTestId('player-stage')).toHaveCount(0);
  const input = page.getByRole('combobox', { name: 'Find a channel' });
  await input.fill('Veritasium');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/c\/102\?fixtures=1$/);
  await expect(page.getByTestId('player-stage')).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('tt:onboarded'))).toBe('true');
});

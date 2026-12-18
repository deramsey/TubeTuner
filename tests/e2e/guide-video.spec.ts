import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('Watch and Guide share one uninterrupted player', async ({ page }) => {
  const now = Date.now();
  const channel = { id: 'one', number: 101, title: 'Test Channel', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: '' };
  const second = { ...channel, id: 'two', number: 102, title: 'Second Channel', kind: 'picks', primaryGenre: '', genres: [], color: '#AABBCC', icon: 'star' };
  const slot = { videoId: 'video-one', title: 'Current program', thumbnailUrl: '', start: now - 60_000, end: now + 600_000 };
  const secondSlot = { ...slot, videoId: 'video-two', title: 'Second current', creator: { channelId: 'source', title: 'Source Creator' } };
  const secondNext = { ...slot, videoId: 'video-three', title: 'Second next', start: slot.end, end: slot.end + 600_000 };
  let timeRequests = 0;
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.route('**/api/time', (route) => {
    timeRequests += 1;
    return route.fulfill({ json: { now: Date.now() } });
  });
  await page.route('**/api/lineup', (route) => route.fulfill({ json: {
    version: 'test', channels: [channel, second],
    genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }],
  } }));
  await page.route('**/api/channels/*/schedule**', (route) => route.fulfill({ json: route.request().url().includes('/102/')
    ? { channel: second, slots: [secondSlot, secondNext] } : { channel, slots: [slot] } }));
  await page.route('**/api/guide?**', (route) => route.fulfill({ json: { rows: [
    { channelNumber: 101, slots: [slot] }, { channelNumber: 102, slots: [secondSlot, secondNext] },
  ] } }));
  await page.route('**/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.__playerCounts = { created: 0, loads: 0, destroyed: 0 };
    window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function(el, opts) {
        window.__playerCounts.created++;
        const frame = document.createElement('iframe'); frame.src = 'about:blank'; frame.style.cssText = 'width:100%;height:100%;border:0';
        frame.dataset.fakeYt = 'true'; frame.title = 'YouTube video player'; el.replaceWith(frame);
        const self = this; let state = -1;
        this.getIframe = () => frame; this.mute = () => {}; this.unMute = () => {}; this.isMuted = () => false;
        this.getVolume = () => 100; this.setVolume = () => {}; this.pauseVideo = () => {}; this.seekTo = () => {}; this.stopVideo = () => {};
        this.loadVideoById = (video) => { window.__playerCounts.loads++; window.__lastVideo = video.videoId; state = 1; opts.events.onStateChange({target:self, data:1}); };
        this.playVideo = () => {}; this.getCurrentTime = () => 0; this.getDuration = () => 600; this.getPlayerState = () => state;
        this.destroy = () => { window.__playerCounts.destroyed++; };
        queueMicrotask(() => opts.events.onReady({target:self}));
      }
    };
    window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();
  ` }));
  await page.goto('/c/101');
  await expect(page.locator('iframe[data-fake-yt]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __playerCounts: { loads: number } }).__playerCounts.loads)).toBe(1);
  await page.evaluate(() => { (window as unknown as { __firstFrame: Element | null }).__firstFrame = document.querySelector('iframe[data-fake-yt]'); });
  await page.getByRole('link', { name: 'Guide', exact: true }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.locator('.guide-player-info')).toContainText('Current program');
  await expect(page.getByTestId('player-stage')).toBeVisible();
  const beforeFocus = timeRequests;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => timeRequests).toBe(beforeFocus + 1);
  await page.waitForTimeout(100);
  expect(timeRequests).toBe(beforeFocus + 1);
  const boxes = await page.evaluate(() => {
    const player = document.querySelector('[data-testid="player-stage"]')!.getBoundingClientRect();
    const info = document.querySelector('.guide-player-info')!.getBoundingClientRect();
    return { player: { left: player.left, right: player.right, top: player.top, bottom: player.bottom }, info: { left: info.left, right: info.right, top: info.top, bottom: info.bottom } };
  });

  expect(boxes.player.right <= boxes.info.left || boxes.info.right <= boxes.player.left || boxes.player.bottom <= boxes.info.top || boxes.info.bottom <= boxes.player.top).toBe(true);
  if ((page.viewportSize()?.width ?? 0) < 768) {
    const card = page.locator('.guide-card').filter({ hasText: 'Second Channel' });
    await expect(card).toContainText('Now: Second current');
    await expect(card).toContainText('Next: Second next');
    await page.locator('.guide-card').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(card).toBeFocused();
    await expect(page.locator('.guide-player-info')).toContainText('Second current');
    await expect(page.locator('.guide-player-info')).toContainText('From Source Creator');
    await page.locator('.guide-player-info').getByRole('button', { name: 'Add favorite' }).click();
    await expect(page.locator('.guide-player-info').getByRole('button', { name: 'Remove favorite' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __playerCounts: { loads: number } }).__playerCounts.loads)).toBe(1);
    await page.locator('.guide-player-info').getByRole('button', { name: 'Tune In' }).click();
  } else {
    await expect(page.getByRole('gridcell', { name: /Test Channel Current program/ })).toHaveClass(/is-playing/);
    const cell = page.getByRole('gridcell', { name: /Second Channel Second current/ });
    await cell.click();
    await expect(cell).toHaveAttribute('aria-selected', 'true');
    await expect(cell.locator('xpath=..').locator('xpath=..')).toHaveClass(/is-selected/);
    await expect(page.locator('.guide-player-info')).toContainText('Second current');
    await expect(page.locator('.guide-player-info')).toContainText('From Source Creator');
    await expect(page.getByRole('rowheader', { name: 'Second Channel, channel 102' })).toContainText('Picks');
    await page.locator('.guide-player-info').getByRole('button', { name: 'Add favorite' }).click();
    await expect(page.locator('.guide-player-info').getByRole('button', { name: 'Remove favorite' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __playerCounts: { loads: number } }).__playerCounts.loads)).toBe(1);
    await cell.press('Enter');
  }
  await expect(page).toHaveURL(/\/guide$/);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __lastVideo: string }).__lastVideo)).toBe('video-two');
  const violations = await new AxeBuilder({ page }).analyze();
  expect(violations.violations).toEqual([]);
  await page.getByRole('link', { name: 'CouchWave home' }).click();
  await expect(page).toHaveURL(/\/$/);
  const state = await page.evaluate(() => {
    const win = window as unknown as { __firstFrame: Element; __playerCounts: { created: number; loads: number; destroyed: number } };
    return { ...win.__playerCounts, sameFrame: win.__firstFrame === document.querySelector('iframe[data-fake-yt]') };
  });
  expect(state.created).toBe(1);
  expect(state.loads).toBeGreaterThanOrEqual(2);
  expect(state.destroyed).toBe(0);
  expect(state.sameFrame).toBe(true);
});

test('Guide recovers from a failed time sync and shows an empty lineup', async ({ page }) => {
    let timeRequests = 0;
    await page.route('**/api/time', (route) => {
      timeRequests += 1;
      return timeRequests === 1
        ? route.fulfill({ status: 503 })
        : route.fulfill({ json: { now: Date.now() } });
    });
    await page.route('**/api/lineup', (route) => route.fulfill({ json: {
      version: 'test',
      channels: [{ id: 'one', number: 101, title: 'Test Channel', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: '' }],
      genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }],
    } }));
    await page.route('**/api/guide?**', (route) => route.fulfill({ json: { rows: [] } }));
    await page.goto('/guide');
    await expect(page.getByRole('alert')).toContainText('Could not sync server time (HTTP 503)');
    await page.getByRole('button', { name: 'Retry time sync' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect.poll(() => timeRequests).toBe(2);
    await expect(page.locator('.guide-card:visible, .guide-row:visible').first()).toBeVisible();

    await page.unroute('**/api/lineup');
    await page.route('**/api/lineup', (route) => route.fulfill({ json: { version: 'test', channels: [], genres: [] } }));
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Guide', exact: true })).toBeVisible();
    await expect(page.getByText('Channels are still warming up')).toBeVisible();
});

test('phone Guide switches between Now / Next cards and the timeline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-360', 'The card view is specific to phones.');
  await page.goto('/guide?fixtures=1');
  await expect(page.locator('.guide-card').first()).toBeVisible();
  await expect(page.getByRole('grid', { name: 'Channel guide' })).toBeHidden();
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(page.getByRole('grid', { name: 'Channel guide' })).toBeVisible();
  await page.getByRole('button', { name: 'Now / Next', exact: true }).click();
  await expect(page.locator('.guide-card').first()).toBeVisible();
});

test('desktop Guide shows multiple complete rows without page scrolling', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1440', 'Desktop viewport sizing');
  for (const { width, height, rows } of [{ width: 1440, height: 900, rows: 5 }, { width: 1280, height: 720, rows: 4 }]) {
    await page.setViewportSize({ width, height });
    await page.goto('/guide?fixtures=1');
    await expect(page.getByRole('grid', { name: 'Channel guide' })).toBeVisible();
    const layout = await page.evaluate(() => {
      const player = document.querySelector('[data-testid="player-stage"]')!.getBoundingClientRect();
      const rows = Array.from(document.querySelectorAll('.guide-row'), (row) => row.getBoundingClientRect());
      return {
        playerWidth: player.width,
        playerHeight: player.height,
        visibleRows: rows.filter((row) => row.top >= 0 && row.bottom <= innerHeight).length,
        scrollY,
      };
    });
    expect(layout.scrollY).toBe(0);
    expect(layout.playerWidth).toBeLessThanOrEqual(520);
    expect(layout.playerHeight).toBeGreaterThanOrEqual(200);
    expect(layout.visibleRows).toBeGreaterThanOrEqual(rows);
  }
});

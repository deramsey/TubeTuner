import { expect, test } from '@playwright/test';

test('Watch and Guide share one uninterrupted player', async ({ page }) => {
  const now = Date.now();
  const channel = { id: 'one', number: 101, title: 'Test Channel', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: '' };
  const slot = { videoId: 'video-one', title: 'Current program', thumbnailUrl: '', start: now - 60_000, end: now + 600_000 };
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.route('**/api/time', (route) => route.fulfill({ json: { now: Date.now() } }));
  await page.route('**/api/lineup', (route) => route.fulfill({ json: {
    version: 'test', channels: [channel],
    genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }],
  } }));
  await page.route('**/api/channels/101/schedule**', (route) => route.fulfill({ json: { channel, slots: [slot] } }));
  await page.route('**/api/guide?**', (route) => route.fulfill({ json: { rows: [{ channelNumber: 101, slots: [slot] }] } }));
  await page.route('**/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.__playerCounts = { created: 0, loads: 0, destroyed: 0 };
    window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function(el, opts) {
        window.__playerCounts.created++;
        const frame = document.createElement('iframe'); frame.src = 'about:blank'; frame.style.cssText = 'width:100%;height:100%;border:0';
        frame.dataset.fakeYt = 'true'; el.replaceWith(frame);
        const self = this; let state = -1;
        this.getIframe = () => frame; this.mute = () => {}; this.unMute = () => {}; this.isMuted = () => false;
        this.getVolume = () => 100; this.setVolume = () => {}; this.pauseVideo = () => {}; this.seekTo = () => {}; this.stopVideo = () => {};
        this.loadVideoById = () => { window.__playerCounts.loads++; state = 1; opts.events.onStateChange({target:self, data:1}); };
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
  const boxes = await page.evaluate(() => {
    const player = document.querySelector('[data-testid="player-stage"]')!.getBoundingClientRect();
    const info = document.querySelector('.guide-player-info')!.getBoundingClientRect();
    return { player: { left: player.left, right: player.right, top: player.top, bottom: player.bottom }, info: { left: info.left, right: info.right, top: info.top, bottom: info.bottom } };
  });
  expect(boxes.player.right <= boxes.info.left || boxes.info.right <= boxes.player.left || boxes.player.bottom <= boxes.info.top || boxes.info.bottom <= boxes.player.top).toBe(true);
  await page.getByRole('link', { name: 'CouchWave home' }).click();
  await expect(page).toHaveURL(/\/$/);
  const state = await page.evaluate(() => {
    const win = window as unknown as { __firstFrame: Element; __playerCounts: { created: number; loads: number; destroyed: number } };
    return { ...win.__playerCounts, sameFrame: win.__firstFrame === document.querySelector('iframe[data-fake-yt]') };
  });
  expect(state).toEqual({ created: 1, loads: 1, destroyed: 0, sameFrame: true });
});

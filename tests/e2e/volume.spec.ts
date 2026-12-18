import { expect, test } from '@playwright/test';

test('volume controls persist, support keyboard and stay outside the player', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('tt:onboarded', 'true');
    if (!localStorage.getItem('tt:settings')) localStorage.setItem('tt:settings', JSON.stringify({ startMuted: false, volume: 35 }));
  });
  await page.goto('/c/101?fixtures=1');
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'More', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Volume' });
  await expect(slider).toHaveValue('35');
  const sliderBox = await slider.boundingBox();
  const playerBox = await page.getByTestId('player-stage').boundingBox();
  expect(sliderBox!.height).toBeGreaterThanOrEqual(44);
  expect(sliderBox!.y).toBeGreaterThanOrEqual(playerBox!.y + playerBox!.height);
  await slider.focus();
  await page.keyboard.press('ArrowUp');
  await expect(slider).toHaveValue('40');
  await page.keyboard.press('ArrowDown');
  await expect(slider).toHaveValue('35');
  await page.getByRole('button', { name: 'Mute', exact: true }).click();
  await expect(slider).toHaveAttribute('aria-valuetext', '35%, muted');
  await page.getByRole('button', { name: 'Unmute', exact: true }).click();
  await expect(slider).toHaveValue('35');
  await page.keyboard.press(']');
  await expect(slider).toHaveValue('40');
  await page.keyboard.press('[');
  await expect(slider).toHaveValue('35');
  await page.reload();
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'More', exact: true }).click();
  await expect(slider).toHaveValue('35');
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(page.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Unmute', exact: true }).click();
  await expect(slider).toHaveValue('35');
});

test('TV mode keeps mute but hides the volume slider', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'tv-1920', 'TV-specific layout');
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/c/101?fixtures=1&tv=1');
  await expect(page.getByRole('slider', { name: 'Volume', includeHidden: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Mute', exact: true })).toBeVisible();
});

test('volume reaches the player engine and survives reload', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1440', 'Real engine integration runs once.');
  await page.addInitScript(() => {
    localStorage.setItem('tt:onboarded', 'true');
    if (!localStorage.getItem('tt:settings')) localStorage.setItem('tt:settings', JSON.stringify({ startMuted: false, volume: 35 }));
  });
  const channel = { id: 'one', number: 101, title: 'Test Channel', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: '' };
  await page.route('**/api/lineup', (route) => route.fulfill({ json: { version: 'test', channels: [channel], genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }] } }));
  await page.route('**/api/time', (route) => route.fulfill({ json: { now: Date.now() } }));
  await page.route('**/api/channels/*/schedule**', (route) => route.fulfill({ json: { channel, slots: [{ videoId: 'video', title: 'Program', thumbnailUrl: '', start: Date.now() - 60_000, end: Date.now() + 600_000 }] } }));
  await page.route('**/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.__volumes = [];
    window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function(el, opts) {
        const frame = document.createElement('iframe'); frame.src = 'about:blank'; el.replaceWith(frame);
        const self = this; let state = -1;
        this.getIframe = () => frame; this.mute = () => {}; this.unMute = () => {}; this.isMuted = () => false;
        this.setVolume = (v) => window.__volumes.push(v); this.getVolume = () => 35;
        this.loadVideoById = () => { state = 1; opts.events.onStateChange({ target: self, data: 1 }); };
        this.playVideo = () => {}; this.pauseVideo = () => {}; this.seekTo = () => {}; this.stopVideo = () => {};
        this.getCurrentTime = () => 0; this.getDuration = () => 600; this.getPlayerState = () => state; this.destroy = () => {};
        queueMicrotask(() => opts.events.onReady({ target: self }));
      }
    };
    window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();
  ` }));
  await page.goto('/c/101');
  const slider = page.getByRole('slider', { name: 'Volume' });
  await expect(slider).toHaveValue('35');
  await slider.focus();
  await page.keyboard.press('ArrowUp');
  await expect(slider).toHaveValue('40');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __volumes: number[] }).__volumes.at(-1))).toBe(40);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('tt:settings')!).volume)).toBe(40);
  await page.reload();
  await expect(slider).toHaveValue('40');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __volumes?: number[] }).__volumes?.includes(40) ?? false)).toBe(true);
});

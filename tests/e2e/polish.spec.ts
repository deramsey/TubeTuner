import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('phone Guide touch scroll keeps the ruler and rows aligned and Now resets both', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-360', 'Touch behavior is specific to the phone project.');
  await page.goto('/guide?fixtures=1');
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  const grid = page.getByRole('grid', { name: 'Channel guide' });
  await expect(grid).toBeVisible();
  await grid.scrollIntoViewIfNeeded();
  const periodWidth = (await grid.locator('.guide-time-cell').first().boundingBox())!.width;
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBe(periodWidth);
  const box = (await grid.boundingBox())!;
  const cdp = await context.newCDPSession(page);
  const y = box.y + 180;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 300, y }] });
  for (let x = box.x + 270; x >= box.x + 90; x -= 30) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await page.waitForTimeout(20);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBeGreaterThan(periodWidth);
  const alignment = await grid.evaluate((element) => {
    const ruler = element.querySelectorAll('.guide-time-cell')[1]!.getBoundingClientRect();
    const programs = element.querySelector<HTMLElement>('.guide-programs')!.getBoundingClientRect();
    return Math.abs(ruler.left - programs.left - ruler.width);
  });
  expect(alignment).toBeLessThan(1);
  await grid.evaluate((element) => new Promise<void>((resolve) => {
    let previous = element.scrollLeft;
    let stableSince = performance.now();
    const check = () => {
      if (element.scrollLeft !== previous) {
        previous = element.scrollLeft;
        stableSince = performance.now();
      }
      if (performance.now() - stableSince >= 150) resolve();
      else requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }));
  await page.getByRole('button', { name: 'Now', exact: true }).click();
  await expect.poll(() => grid.evaluate((element) => element.scrollLeft)).toBe(periodWidth);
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

test('resting pointer does not hold the Now Bar open after tuning in', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1440', 'The auto-hide regression runs once on desktop.');
  await page.clock.install();
  await page.goto('/?fixtures=1');
  await page.getByRole('button', { name: 'Tune In' }).click();
  const bar = page.locator('.now-bar');
  await expect(bar).toBeVisible();
  const barBox = (await bar.boundingBox())!;
  await page.mouse.move(barBox.x + 20, barBox.y + 20);
  await page.clock.runFor(300);
  const before = (await page.getByTestId('player-stage').boundingBox())!;
  await page.clock.runFor(3000);
  const during = (await page.getByTestId('player-stage').boundingBox())!;
  expect(Math.abs(before.height - during.height)).toBeLessThan(1);
  await page.clock.runFor(1500);
  await expect(bar).toBeHidden();
  expect((await page.getByTestId('player-stage').boundingBox())!.height).toBeGreaterThan(before.height);
});

test('autoplay start does not resize the player before the idle timeout', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1440', 'One real-player stub covers autoplay sizing.');
  const channel = { id: 'one', number: 101, title: 'Test Channel', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: '' };
  await page.route('**/api/lineup', (route) => route.fulfill({ json: { version: 'test', genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }], channels: [channel] } }));
  await page.route('**/api/time', (route) => route.fulfill({ json: { now: Date.now() } }));
  await page.route('**/api/channels/101/schedule**', (route) => route.fulfill({ json: { channel, slots: [
    { videoId: 'one', title: 'Current program', thumbnailUrl: '', start: Date.now() - 60000, end: Date.now() + 600000 },
    { videoId: 'two', title: 'Next program', thumbnailUrl: '', start: Date.now() + 600000, end: Date.now() + 1200000 },
  ] } }));
  await page.route('**/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.__started = false;
    window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function(el, opts) {
        const frame = document.createElement('iframe'); frame.src = 'about:blank'; frame.style.cssText = 'width:100%;height:100%;border:0'; el.replaceWith(frame);
        const self = this; let state = -1;
        this.getIframe = () => frame; this.mute = () => {}; this.unMute = () => {}; this.isMuted = () => false;
        this.getVolume = () => 100; this.setVolume = () => {}; this.pauseVideo = () => {}; this.seekTo = () => {}; this.stopVideo = () => {};
        this.loadVideoById = () => { setTimeout(() => { state = 1; window.__started = true; opts.events.onStateChange({target:self, data:1}); }, 1200); };
        this.playVideo = () => {}; this.getCurrentTime = () => 0; this.getDuration = () => 600; this.getPlayerState = () => state; this.destroy = () => {};
        queueMicrotask(() => opts.events.onReady({target:self}));
      }
    };
    window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();
  ` }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Tune In' }).click();
  await expect(page.locator('.now-bar__title')).toContainText('Current program');
  await page.waitForTimeout(300);
  const before = (await page.getByTestId('player-stage').boundingBox())!;
  await expect.poll(() => page.evaluate(() => (window as unknown as { __started?: boolean }).__started)).toBe(true);
  const after = (await page.getByTestId('player-stage').boundingBox())!;
  expect(Math.abs(after.height - before.height)).toBeLessThan(1);
});

test('route titles, Watch headings, accessible links and icons', async ({ page }) => {
  await page.goto('/?fixtures=1');
  await expect(page.locator('.tune-splash h1')).toHaveText('Tune In... Sit Back');
  await page.getByRole('button', { name: 'Tune In' }).click();
  await expect(page.locator('h1.sr-only')).toContainText('Now Watching:');
  await expect(page).toHaveTitle(/ - CouchWave$/);
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'More', exact: true }).click();
  for (const name of ['Channel up', 'Channel down', 'Add favorite', 'Open guide', 'Mute', 'Toggle fullscreen']) {
    await expect(page.getByRole('button', { name }).locator('svg')).toBeVisible();
  }
  for (const [path, title] of [['guide', 'Guide'], ['browse', 'Browse'], ['channel/101', 'Kurzgesagt'], ['about', 'About'], ['terms', 'Terms'], ['privacy', 'Privacy']]) {
    await page.goto(`/${path}?fixtures=1`);
    await expect(page).toHaveTitle(`${title} - CouchWave`);
  }
  const targets = await page.locator('.cw-footer a, .cw-shell-header > a').evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().height));
  expect(targets.every((height) => height >= 44)).toBe(true);
});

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

async function openWatch(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('tt:onboarded', 'true');
    Math.random = () => 0;
  });
  await page.goto('/c/101?fixtures=1');
  await expect(page.getByTestId('player-stage')).toBeVisible();
}

test('surprise, last channel and digit entry work with buttons and keyboard', async ({ page }) => {
  await openWatch(page);
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Last channel' })).toBeDisabled();
  await page.getByRole('button', { name: 'Surprise me' }).click();
  await expect(page).toHaveURL(/\/c\/100\?fixtures=1/);
  await page.getByRole('button', { name: 'Last channel' }).click();
  await expect(page).toHaveURL(/\/c\/101\?fixtures=1/);
  await page.keyboard.press('b');
  await expect(page).toHaveURL(/\/c\/100\?fixtures=1/);
  await page.keyboard.press('Backspace');
  await expect(page).toHaveURL(/\/c\/101\?fixtures=1/);
  await page.keyboard.type('200');
  await expect(page).toHaveURL(/\/c\/200\?fixtures=1/);
  await page.keyboard.press('s');
  await expect(page).toHaveURL(/\/c\/100\?fixtures=1/);
  await page.waitForTimeout(300);
  await assertNoOverlap(page);
});

test('sleep timer cycles, expires, resumes and keeps help off the player', async ({ page }) => {
  await page.clock.install();
  await openWatch(page);
  if ((page.viewportSize()?.width ?? 0) < 768) await page.getByRole('button', { name: 'More', exact: true }).click();
  const timer = page.getByLabel('Sleep timer');
  await page.keyboard.press('z');
  await expect(timer).toHaveValue('15');
  await expect(page.getByText('Sleep in 15 min')).toBeVisible();
  await timer.selectOption('30');
  await expect(page.getByText('Sleep in 30 min')).toBeVisible();
  await timer.focus();
  await page.keyboard.press('z');
  await expect(timer).toHaveValue('60');
  await timer.selectOption('15');
  await page.clock.fastForward(15 * 60_000);
  await expect(page.getByText('Sleep timer ended — press play to rejoin live')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start Over' })).toBeDisabled();
  await page.clock.runFor(300);
  await assertNoOverlap(page);
  const violations = await new AxeBuilder({ page }).exclude('iframe').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(violations.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(', ')}`)).toEqual([]);
  await page.getByRole('button', { name: 'Play live' }).click();
  await expect(page.getByText('Sleep timer ended — press play to rejoin live')).toHaveCount(0);
  await expect(timer).toHaveValue('0');
  await page.keyboard.press('?');
  await expect(page.getByRole('region', { name: 'Keyboard shortcuts' })).toContainText('S Surprise me');
  await page.clock.runFor(300);
  await assertNoOverlap(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Keyboard shortcuts' })).toHaveCount(0);
});

test('TV mode controls support D-pad focus and large targets', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'tv-1920', 'TV mode is verified at the 1920px project size.');
  await page.addInitScript(() => localStorage.setItem('tt:onboarded', 'true'));
  await page.goto('/c/101?fixtures=1&tv=1');
  const surprise = page.getByRole('button', { name: 'Surprise me' });
  await expect(surprise).toBeVisible();
  const style = await surprise.evaluate((button) => ({ height: button.getBoundingClientRect().height, font: parseFloat(getComputedStyle(button).fontSize) }));
  expect(style.height).toBeGreaterThanOrEqual(48);
  expect(style.font).toBeGreaterThanOrEqual(24);
  await surprise.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByLabel('Sleep timer')).toBeFocused();
  await page.getByLabel('Sleep timer').selectOption('120');
  await expect(page.getByText('Sleep in 120 min')).toHaveCSS('font-size', '24px');
  await page.getByLabel('Sleep timer').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Help' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByLabel('Sleep timer')).toBeFocused();
  await assertNoOverlap(page);
});

test('sleep expiry while hidden does not auto-rejoin when visible', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1440', 'Visibility regression runs once with a stubbed real player.');
  await page.clock.install();
  await page.addInitScript(() => {
    localStorage.setItem('tt:onboarded', 'true');
    let hidden = false;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });
    Object.assign(window, {
      __setHidden: (value: boolean) => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); },
    });
  });
  const channel = { id: 'test', number: 101, title: 'Test Mix', kind: 'mix', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: '' };
  const secondChannel = { ...channel, id: 'test2', number: 102, title: 'Second Mix' };
  await page.route('**/api/lineup', (route) => route.fulfill({ json: { version: 'test', genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }], channels: [channel, secondChannel] } }));
  await page.route('**/api/time', (route) => route.fulfill({ json: { now: Date.now() } }));
  await page.route('**/api/channels/*/schedule**', (route) => {
    const selected = route.request().url().includes('/102/') ? secondChannel : channel;
    const creator = { channelId: 'creator', channelNumber: 103, title: selected.number === 101 ? 'Prior Creator' : 'New Creator' };
    return route.fulfill({ json: { channel: selected, slots: [
      { videoId: 'test', title: 'Test video', thumbnailUrl: '', start: Date.now() - 60_000, end: Date.now() + 4 * 60 * 60_000, creator },
      { videoId: 'next', title: 'Next video', thumbnailUrl: '', start: Date.now() + 4 * 60 * 60_000, end: Date.now() + 5 * 60 * 60_000, creator },
    ] } });
  });
  await page.route('**/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: `
    window.__playerCalls = [];
    window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function(el, opts) {
        const frame = document.createElement('iframe'); frame.src = 'about:blank'; frame.style.cssText = 'width:100%;height:100%;border:0'; el.replaceWith(frame);
        const self = this; let state = -1; let muted = false;
        const emit = n => { state = n; opts.events.onStateChange({target:self, data:n}); };
        this.getIframe = () => frame; this.mute = () => { muted = true; }; this.unMute = () => { muted = false; };
        this.isMuted = () => muted; this.getVolume = () => 100; this.setVolume = () => {};
        this.pauseVideo = () => { window.__playerCalls.push('pause'); emit(2); };
        this.loadVideoById = () => { window.__playerCalls.push('load'); queueMicrotask(() => emit(1)); };
        this.playVideo = () => emit(1); this.seekTo = () => {}; this.stopVideo = () => {};
        this.getCurrentTime = () => 0; this.getDuration = () => 600; this.getPlayerState = () => state; this.destroy = () => {};
        queueMicrotask(() => opts.events.onReady({target:self}));
      }
    };
    window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();
  ` }));
  await page.goto('/c/101');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __playerCalls?: string[] }).__playerCalls?.includes('load') ?? false)).toBe(true);
  await expect(page.locator('.now-bar__next')).toContainText('Prior Creator');
  await page.getByLabel('Sleep timer').selectOption('15');
  await page.evaluate(() => (window as unknown as { __setHidden: (hidden: boolean) => void }).__setHidden(true));
  await page.clock.fastForward(15 * 60_000);
  await expect(page.getByText('Sleep timer ended — press play to rejoin live')).toBeVisible();
  const loadsBefore = await page.evaluate(() => (window as unknown as { __playerCalls: string[] }).__playerCalls.filter((call) => call === 'load').length);
  await page.evaluate(() => (window as unknown as { __setHidden: (hidden: boolean) => void }).__setHidden(false));
  const loadsAfter = await page.evaluate(() => (window as unknown as { __playerCalls: string[] }).__playerCalls.filter((call) => call === 'load').length);
  expect(loadsAfter).toBe(loadsBefore);
  await page.getByRole('button', { name: 'Channel up' }).click();
  await expect(page).toHaveURL(/\/c\/102/);
  await expect(page.locator('.now-bar__next')).not.toContainText('Prior Creator');
  await page.getByRole('button', { name: 'Play live' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __playerCalls: string[] }).__playerCalls.filter((call) => call === 'load').length)).toBe(loadsBefore + 1);
  await expect(page.locator('.now-bar__next')).toContainText('New Creator');
});

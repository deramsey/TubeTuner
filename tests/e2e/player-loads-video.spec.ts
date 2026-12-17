import { expect, test } from '@playwright/test';

// Regression: YT.Player(el) REPLACES `el` with its own iframe. The engine's >50%-visible autoplay gate
// must keep working afterwards, or loadVideoById is never called and the player stays blank.
// Deterministic: stubs the IFrame API + our /api responses, no network to YouTube.
const NOW = Date.now();
const slot = (n: number, start: number, mins: number) => ({
  videoId: `VID${n}`, title: `Video ${n}`, thumbnailUrl: '', start, end: start + mins * 60_000,
});

test('tune-in calls loadVideoById even though YT.Player replaces its mount element', async ({ page }) => {
  await page.route('**/iframe_api', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        window.__calls = [];
        window.YT = { PlayerState: { UNSTARTED:-1, ENDED:0, PLAYING:1, PAUSED:2, BUFFERING:3, CUED:5 },
          Player: function (el, opts) {
            const f = document.createElement('iframe');             // replace the element, like the real API
            f.src = 'about:blank'; f.style.cssText = 'width:100%;height:100%;border:0';
            f.setAttribute('data-fake-yt', '1');
            el.replaceWith(f);
            const self = this;
            this.getIframe = () => f;
            for (const m of ['mute','unMute','pauseVideo','playVideo','seekTo','stopVideo','setVolume'])
              this[m] = (...a) => window.__calls.push([m, ...a]);
            this.loadVideoById = (a) => { window.__calls.push(['loadVideoById', a]); setTimeout(() => opts.events.onStateChange({ data: 1 }), 20); };
            this.getCurrentTime = () => 0; this.getDuration = () => 600; this.getPlayerState = () => 1;
            this.isMuted = () => false; this.destroy = () => {};
            setTimeout(() => opts.events.onReady({ target: self }), 10);
          } };
        window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();`,
    }),
  );
  await page.route('**/api/time', (r) => r.fulfill({ json: { now: Date.now() } }));
  await page.route('**/api/lineup', (r) =>
    r.fulfill({ json: {
      version: 'x',
      genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }],
      channels: [{ id: 'UC1', number: 101, title: 'Test Channel', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: 'https://www.youtube.com/channel/UC1' }],
    } }),
  );
  await page.route('**/api/channels/101/schedule**', (r) =>
    r.fulfill({ json: {
      channel: { id: 'UC1', number: 101, title: 'Test Channel', avatarUrl: '', primaryGenre: 'science', genres: ['science'], youtubeUrl: 'https://www.youtube.com/channel/UC1' },
      slots: [slot(1, NOW - 5 * 60_000, 20), slot(2, NOW + 15 * 60_000, 20)],
    } }),
  );
  await page.route('**/api/now**', (r) => r.fulfill({ json: [] }));

  await page.goto('/');
  await page.getByRole('button', { name: /tune in/i }).click();
  await expect(page.locator('iframe[data-fake-yt]')).toHaveCount(1, { timeout: 10_000 });
  await expect
    .poll(async () => (await page.evaluate(() => (window as unknown as { __calls: unknown[][] }).__calls)).some((c) => c[0] === 'loadVideoById'), { timeout: 8_000, message: 'engine never called loadVideoById (player stays blank)' })
    .toBe(true);
});

import { expect, test } from '@playwright/test';

// Regression: YT.Player(el) REPLACES `el` with its own iframe, and Chrome blocks unmuted autoplay
// without a same-task user gesture (-1, 3, -1). The engine must keep observing a stable node,
// recover by muting + calling playVideo(), surface "Tap for sound", and keep playing after unmute.
// Deterministic: stubs the IFrame API + our /api responses, no network to YouTube.
const NOW = Date.now();
const slot = (n: number, start: number, mins: number) => ({
  videoId: `VID${n}`,
  title: `Video ${n}`,
  thumbnailUrl: '',
  start,
  end: start + mins * 60_000,
});

interface FakeYTWindow {
  __calls: unknown[][];
  __playerState: number;
  __muted: boolean;
}

test('tune-in calls loadVideoById and recovers from blocked unmuted autoplay into PLAYING', async ({ page }) => {
  await page.route('**/iframe_api', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        window.__calls = [];
        window.__playerState = -1;
        window.__muted = false;
        window.YT = {
          PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
          Player: function (el, opts) {
            const f = document.createElement('iframe'); // replace the element, like the real API
            f.src = 'about:blank';
            f.style.cssText = 'width:100%;height:100%;border:0';
            f.setAttribute('data-fake-yt', '1');
            el.replaceWith(f);
            const self = this;
            const emit = (s) => {
              window.__playerState = s;
              opts.events.onStateChange({ target: self, data: s });
            };
            this.getIframe = () => f;
            this.mute = () => { window.__muted = true; window.__calls.push(['mute']); };
            this.unMute = () => { window.__muted = false; window.__calls.push(['unMute']); };
            this.isMuted = () => window.__muted;
            this.getVolume = () => 100;
            this.setVolume = (v) => { window.__calls.push(['setVolume', v]); };
            this.pauseVideo = () => { window.__calls.push(['pauseVideo']); emit(2); };
            this.seekTo = (...a) => { window.__calls.push(['seekTo', ...a]); };
            this.stopVideo = () => { window.__calls.push(['stopVideo']); };
            this.loadVideoById = (a) => {
              window.__calls.push(['loadVideoById', a]);
              // Refuse unmuted autoplay: mimic Chrome staying UNSTARTED (-1) after transient BUFFERING (3)
              emit(-1);
              if (window.__muted) {
                setTimeout(() => emit(3), 15);
                setTimeout(() => emit(1), 40);
              } else {
                setTimeout(() => emit(3), 15);
                setTimeout(() => emit(-1), 40);
              }
            };
            this.playVideo = () => {
              window.__calls.push(['playVideo']);
              if (window.__muted || window.__playerState === 1) {
                setTimeout(() => emit(1), 20);
              } else {
                setTimeout(() => emit(-1), 20);
              }
            };
            this.getCurrentTime = () => 0;
            this.getDuration = () => 600;
            this.getPlayerState = () => window.__playerState;
            this.destroy = () => {};
            setTimeout(() => opts.events.onReady({ target: self }), 10);
          }
        };
        window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady();`,
    }),
  );
  await page.route('**/api/time', (r) => r.fulfill({ json: { now: Date.now() } }));
  await page.route('**/api/lineup', (r) =>
    r.fulfill({
      json: {
        version: 'x',
        genres: [{ slug: 'science', name: 'Science', color: '#22D3EE', icon: 'atom', numberBlock: 100 }],
        channels: [
          {
            id: 'UC1',
            number: 101,
            title: 'Test Channel',
            avatarUrl: '',
            primaryGenre: 'science',
            genres: ['science'],
            youtubeUrl: 'https://www.youtube.com/channel/UC1',
          },
        ],
      },
    }),
  );
  await page.route('**/api/channels/101/schedule**', (r) =>
    r.fulfill({
      json: {
        channel: {
          id: 'UC1',
          number: 101,
          title: 'Test Channel',
          avatarUrl: '',
          primaryGenre: 'science',
          genres: ['science'],
          youtubeUrl: 'https://www.youtube.com/channel/UC1',
        },
        slots: [slot(1, NOW - 5 * 60_000, 20), slot(2, NOW + 15 * 60_000, 20)],
      },
    }),
  );
  await page.route('**/api/now**', (r) => r.fulfill({ json: [] }));

  await page.goto('/');
  await page.getByRole('button', { name: /tune in/i }).click();
  await expect(page.locator('iframe[data-fake-yt]')).toHaveCount(1, { timeout: 10_000 });

  await expect
    .poll(
      async () =>
        (await page.evaluate(() => (window as unknown as FakeYTWindow).__calls)).some(
          (c) => c[0] === 'loadVideoById',
        ),
      { timeout: 8_000, message: 'engine never called loadVideoById (player stays blank)' },
    )
    .toBe(true);

  // Must automatically recover via mute() + playVideo() and reach PLAYING (1)
  await expect
    .poll(
      async () => page.evaluate(() => (window as unknown as FakeYTWindow).__playerState),
      { timeout: 8_000, message: 'player never reached PLAYING (1) after blocked unmuted autoplay' },
    )
    .toBe(1);

  const tapForSound = page.getByRole('button', { name: /tap for sound/i });
  await expect(tapForSound).toBeVisible();
  await tapForSound.click();

  await expect
    .poll(
      async () => page.evaluate(() => (window as unknown as FakeYTWindow).__muted),
      { timeout: 3_000 },
    )
    .toBe(false);
  expect(await page.evaluate(() => (window as unknown as FakeYTWindow).__playerState)).toBe(1);
});

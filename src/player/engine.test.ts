import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReportRequest, ScheduleResponse } from '../../shared/contract';
import { ServerClock } from './clock';
import { createPlayerEngine, type PlaybackState, type PlayerEngineOptions } from './engine';
import { YTPlayerState, type YTPlayer, type YTPlayerOptions, type YTPlayerStateValue } from './types';

interface FakeIframe {
  attrs: Map<string, string>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
}

interface FakePlayerHarness {
  player: YTPlayer;
  options: YTPlayerOptions;
  iframe: FakeIframe;
  currentTime: number;
  ytState: YTPlayerStateValue;
  triggerReady(): void;
  triggerState(state: YTPlayerStateValue): void;
  triggerError(code: number): void;
}

function createFakePlayer(options: YTPlayerOptions): FakePlayerHarness {
  let muted = false;
  let volume = 0;
  const attrs = new Map<string, string>();
  const iframe: FakeIframe = {
    attrs,
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => {
      attrs.set(name, value);
    },
  };

  const harness: FakePlayerHarness = {
    options,
    iframe,
    currentTime: 0,
    ytState: YTPlayerState.UNSTARTED,
    player: {
      loadVideoById: vi.fn((opts) => {
        harness.currentTime = opts.startSeconds ?? 0;
        harness.ytState = YTPlayerState.UNSTARTED;
      }),
      playVideo: vi.fn(),
      pauseVideo: vi.fn(() => {
        harness.ytState = YTPlayerState.PAUSED;
      }),
      seekTo: vi.fn((sec) => {
        harness.currentTime = sec;
      }),
      mute: vi.fn(() => {
        muted = true;
      }),
      unMute: vi.fn(() => {
        muted = false;
      }),
      isMuted: vi.fn(() => muted),
      getVolume: vi.fn(() => volume),
      setVolume: vi.fn((v: number) => {
        volume = v;
      }),
      getCurrentTime: vi.fn(() => harness.currentTime),
      getPlayerState: vi.fn(() => harness.ytState),
      getIframe: vi.fn(() => iframe as unknown as HTMLIFrameElement),
      destroy: vi.fn(),
    },
    triggerReady() {
      options.events?.onReady?.({ target: harness.player });
    },
    triggerState(state) {
      harness.ytState = state;
      options.events?.onStateChange?.({ target: harness.player, data: state });
    },
    triggerError(code) {
      options.events?.onError?.({ target: harness.player, data: code });
    },
  };

  return harness;
}

function makeSchedule(channelNumber: number, baseMs: number): ScheduleResponse {
  return {
    channel: {
      id: `UC${String(channelNumber).padStart(22, '0')}`,
      number: channelNumber,
      title: `Channel ${channelNumber}`,
      avatarUrl: 'https://yt3.ggpht.com/avatar.jpg',
      primaryGenre: 'science',
      genres: ['science'],
      youtubeUrl: `https://www.youtube.com/channel/UC${String(channelNumber).padStart(22, '0')}`,
    },
    slots: [
      {
        videoId: `vid_${channelNumber}_1`,
        title: `Episode 1 (${channelNumber})`,
        thumbnailUrl: 'https://i.ytimg.com/vi/1/hqdefault.jpg',
        start: baseMs,
        end: baseMs + 600_000, // 10 min
      },
      {
        videoId: `vid_${channelNumber}_2`,
        title: `Episode 2 (${channelNumber})`,
        thumbnailUrl: 'https://i.ytimg.com/vi/2/hqdefault.jpg',
        start: baseMs + 600_000,
        end: baseMs + 1_200_000,
      },
      {
        videoId: `vid_${channelNumber}_3`,
        title: `Episode 3 (${channelNumber})`,
        thumbnailUrl: 'https://i.ytimg.com/vi/3/hqdefault.jpg',
        start: baseMs + 1_200_000,
        end: baseMs + 1_800_000,
      },
    ],
  };
}

function setupEngine(overrides: Partial<PlayerEngineOptions> & { initialNow?: number } = {}) {
  const baseMs = 1_700_000_000_000;
  let now = overrides.initialNow ?? baseMs + 120_000; // 2 min into slot 1
  const clock = new ServerClock({
    nowFn: () => now,
    perfNowFn: () => 0,
    fetchFn: async () => new Response(JSON.stringify({ now }), { status: 200 }),
  });

  let harness!: FakePlayerHarness;
  const reports: ReportRequest[] = [];
  const toasts: string[] = [];
  const states: PlaybackState[] = [];

  const engine = createPlayerEngine({
    clock,
    origin: 'https://couchwave.example',
    fetchSchedule: async (channelNumber) => makeSchedule(channelNumber, baseMs),
    reportError: async (payload) => {
      reports.push(payload);
    },
    onToast: (msg) => toasts.push(msg),
    createPlayer: (_el, opts) => {
      harness = createFakePlayer(opts);
      queueMicrotask(() => harness.triggerReady());
      return harness.player;
    },
    ...overrides,
  });

  engine.subscribe((s) => states.push(s));

  return {
    baseMs,
    engine,
    clock,
    reports,
    toasts,
    states,
    getHarness: () => harness,
    setNow: (next: number) => {
      now = next;
    },
    advanceNow: (deltaMs: number) => {
      now += deltaMs;
    },
    mount: () => engine.mount({} as HTMLElement),
  };
}

describe('CouchWavePlayerEngine (MVP.md §7.5)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('mounts a single player with compliant params and iframe referrerpolicy', async () => {
    const ctx = setupEngine();
    await ctx.mount();

    const { options, iframe } = ctx.getHarness();
    expect(options.host).toBe('https://www.youtube.com');
    expect(options.playerVars).toMatchObject({
      playsinline: 1,
      rel: 0,
      controls: 1,
      enablejsapi: 1,
      iv_load_policy: 3,
      origin: 'https://couchwave.example',
    });
    expect(iframe.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect(iframe.getAttribute('allow')).toContain('autoplay');
    expect(iframe.getAttribute('allow')).toContain('fullscreen');
    ctx.engine.destroy();
  });

  it('tunes live at the exact server-time offset and exposes upNext', async () => {
    const ctx = setupEngine();
    await ctx.mount();
    await ctx.engine.tune(101);

    const { player } = ctx.getHarness();
    expect(player.loadVideoById).toHaveBeenCalledWith({
      videoId: 'vid_101_1',
      startSeconds: 120,
    });

    ctx.getHarness().triggerState(YTPlayerState.PLAYING);
    const state = ctx.engine.getState();
    expect(state.channelNumber).toBe(101);
    expect(state.videoId).toBe('vid_101_1');
    expect(state.mode).toBe('live');
    expect(state.status).toBe('playing');
    expect(state.upNext).toEqual({
      videoId: 'vid_101_2',
      title: 'Episode 2 (101)',
      start: ctx.baseMs + 600_000,
    });
    ctx.engine.destroy();
  });

  it('ignores stale schedule responses when tuning rapidly', async () => {
    let resolveFirst!: (res: ScheduleResponse) => void;
    const baseMs = 1_700_000_000_000;
    const ctx = setupEngine({
      initialNow: baseMs + 60_000,
      fetchSchedule: (ch) => {
        if (ch === 101) {
          return new Promise<ScheduleResponse>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve(makeSchedule(ch, baseMs));
      },
    });
    await ctx.mount();
    await ctx.clock.sync();

    const p1 = ctx.engine.tune(101);
    const p2 = ctx.engine.tune(202);
    await p2;
    resolveFirst(makeSchedule(101, baseMs));
    await p1;

    expect(ctx.engine.getState().channelNumber).toBe(202);
    expect(ctx.engine.getState().videoId).toBe('vid_202_1');
    ctx.engine.destroy();
  });

  it('supports startOver, goLive, and rejoins live on ENDED', async () => {
    const ctx = setupEngine();
    await ctx.mount();
    await ctx.engine.tune(101);
    ctx.getHarness().triggerState(YTPlayerState.PLAYING);

    ctx.engine.startOver();
    expect(ctx.getHarness().player.seekTo).toHaveBeenCalledWith(0, true);
    expect(ctx.engine.getState().mode).toBe('startover');
    expect(ctx.engine.getState().behindLiveSec).toBe(120);

    // Move clock into slot 2 (10m30s from base) and simulate video ending
    ctx.setNow(ctx.baseMs + 630_000);
    ctx.getHarness().triggerState(YTPlayerState.ENDED);

    expect(ctx.getHarness().player.loadVideoById).toHaveBeenLastCalledWith({
      videoId: 'vid_101_2',
      startSeconds: 30,
    });
    expect(ctx.engine.getState().mode).toBe('live');

    // Back to live mid-slot
    ctx.advanceNow(45_000);
    ctx.engine.goLive();
    expect(ctx.getHarness().player.loadVideoById).toHaveBeenLastCalledWith({
      videoId: 'vid_101_2',
      startSeconds: 75,
    });
    ctx.engine.destroy();
  });

  it('tracks drift behind live without seeking mid-video', async () => {
    vi.useFakeTimers();
    const ctx = setupEngine({ pollIntervalMs: 1_000 });
    const mountPromise = ctx.mount();
    await vi.advanceTimersByTimeAsync(0);
    await mountPromise;

    await ctx.engine.tune(101);
    ctx.getHarness().triggerState(YTPlayerState.PLAYING);
    const loadCallsBefore = vi.mocked(ctx.getHarness().player.loadVideoById).mock.calls.length;

    // Server advances 35s, player stalls at 120s
    ctx.advanceNow(35_000);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(ctx.engine.getState().behindLiveSec).toBe(35);
    expect(vi.mocked(ctx.getHarness().player.loadVideoById).mock.calls.length).toBe(loadCallsBefore);
    expect(ctx.getHarness().player.seekTo).not.toHaveBeenCalled();
    ctx.engine.destroy();
  });

  it('reports skippable errors (100/101/150), includes code in toast/state, logs warn, and advances to next slot at 0s', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const ctx = setupEngine();
      await ctx.mount();
      await ctx.engine.tune(101);

      ctx.getHarness().triggerError(150);
      expect(warnSpy).toHaveBeenCalledWith('[couchwave:player] onError', 150, 'vid_101_1', 101);
      expect(ctx.reports).toEqual([{ videoId: 'vid_101_1', channelNumber: 101, errorCode: 150 }]);
      expect(ctx.toasts).toEqual(['Skipped an unavailable video (error 150)']);
      expect(ctx.engine.getState().errorCode).toBe(150);
      expect(ctx.engine.getState().errorMessage).toBe('Skipped an unavailable video (error 150)');
      expect(ctx.engine.getState().lastErrorVideoId).toBe('vid_101_1');
      expect(ctx.getHarness().player.loadVideoById).toHaveBeenLastCalledWith({
        videoId: 'vid_101_2',
        startSeconds: 0,
      });

      // Active error fields clear once the next slot starts playing
      ctx.getHarness().triggerState(YTPlayerState.PLAYING);
      expect(ctx.engine.getState().errorCode).toBeUndefined();
      expect(ctx.engine.getState().errorMessage).toBeUndefined();
      ctx.engine.destroy();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('caps consecutive skips at 3 by default and shows fallback message (MVP.md v1.4)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const ctx = setupEngine();
      await ctx.mount();
      await ctx.engine.tune(101);

      ctx.getHarness().triggerError(101); // 1 -> skips to vid 2
      expect(ctx.engine.getState().videoId).toBe('vid_101_2');
      ctx.getHarness().triggerError(101); // 2 -> skips to vid 3
      expect(ctx.engine.getState().videoId).toBe('vid_101_3');
      ctx.getHarness().triggerError(101); // 3 -> cap hit
      expect(warnSpy).toHaveBeenCalledTimes(3);
      expect(ctx.engine.getState().status).toBe('error');
      expect(ctx.engine.getState().errorCode).toBe(101);
      expect(ctx.engine.getState().lastErrorVideoId).toBe('vid_101_3');
      expect(ctx.engine.getState().errorMessage).toBe("Can't play this channel right now (error 101).");
      ctx.engine.destroy();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('handles Error 153 (Referer config error) without skipping to the next slot', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const ctx = setupEngine();
      await ctx.mount();
      await ctx.engine.tune(101);
      const loadCalls = vi.mocked(ctx.getHarness().player.loadVideoById).mock.calls.length;

      ctx.getHarness().triggerError(153);
      expect(warnSpy).toHaveBeenCalledWith('[couchwave:player] onError', 153, 'vid_101_1', 101);
      expect(ctx.reports).toEqual([{ videoId: 'vid_101_1', channelNumber: 101, errorCode: 153 }]);
      expect(ctx.engine.getState().status).toBe('error');
      expect(ctx.engine.getState().errorCode).toBe(153);
      expect(ctx.engine.getState().lastErrorVideoId).toBe('vid_101_1');
      expect(vi.mocked(ctx.getHarness().player.loadVideoById).mock.calls.length).toBe(loadCalls);
      ctx.engine.destroy();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('falls back to muted autoplay after 1.5s if playback stays unstarted', async () => {
    vi.useFakeTimers();
    const ctx = setupEngine({ autoplayTimeoutMs: 1_500 });
    const mountPromise = ctx.mount();
    await vi.advanceTimersByTimeAsync(0);
    await mountPromise;

    await ctx.engine.tune(101);
    expect(ctx.engine.getState().status).toBe('loading');

    await vi.advanceTimersByTimeAsync(1_500);
    expect(ctx.getHarness().player.mute).toHaveBeenCalled();
    expect(ctx.getHarness().player.playVideo).toHaveBeenCalled();
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');
    expect(ctx.engine.getState().muted).toBe(true);

    // User clicks "Tap for sound"
    ctx.engine.setMuted(false);
    expect(ctx.getHarness().player.unMute).toHaveBeenCalled();
    expect(ctx.engine.getState().muted).toBe(false);
    ctx.engine.destroy();
  });

  it('pauses when hidden for hiddenPauseMs and refuses auto-advance while hidden', async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, Set<() => void>>();
    const fakeDoc = {
      visibilityState: 'visible' as 'visible' | 'hidden',
      addEventListener: (type: string, fn: () => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    vi.stubGlobal('document', fakeDoc);

    const ctx = setupEngine({ requireVisibilityForAutoplay: true });
    const mountPromise = ctx.mount();
    await vi.advanceTimersByTimeAsync(0);
    await mountPromise;

    await ctx.engine.tune(101);
    ctx.getHarness().triggerState(YTPlayerState.PLAYING);

    // Hide tab -> pauses immediately by default (MVP.md v1.4)
    fakeDoc.visibilityState = 'hidden';
    for (const fn of listeners.get('visibilitychange') ?? []) fn();
    expect(ctx.getHarness().player.pauseVideo).toHaveBeenCalled();
    expect(ctx.engine.getState().status).toBe('paused');

    // Return to visible -> rejoins live
    ctx.advanceNow(10_000);
    fakeDoc.visibilityState = 'visible';
    for (const fn of listeners.get('visibilitychange') ?? []) fn();
    expect(ctx.getHarness().player.loadVideoById).toHaveBeenLastCalledWith({
      videoId: 'vid_101_1',
      startSeconds: 130,
    });

    // If ENDED happens while hidden, do not call loadVideoById until visible
    const callsBeforeEnd = vi.mocked(ctx.getHarness().player.loadVideoById).mock.calls.length;
    fakeDoc.visibilityState = 'hidden';
    ctx.setNow(ctx.baseMs + 610_000);
    ctx.getHarness().triggerState(YTPlayerState.ENDED);
    expect(vi.mocked(ctx.getHarness().player.loadVideoById).mock.calls.length).toBe(callsBeforeEnd);
    expect(ctx.engine.getState().status).toBe('paused');

    fakeDoc.visibilityState = 'visible';
    for (const fn of listeners.get('visibilitychange') ?? []) fn();
    expect(ctx.getHarness().player.loadVideoById).toHaveBeenLastCalledWith({
      videoId: 'vid_101_2',
      startSeconds: 10,
    });

    ctx.engine.destroy();
  });

  it('mounts YT.Player on a child node so replacing it never trips the IntersectionObserver (TT-G8)', async () => {
    interface FakeNode {
      style: Record<string, string>;
      isConnected: boolean;
      parentNode: FakeNode | null;
      children: FakeNode[];
      setAttribute: ReturnType<typeof vi.fn>;
      getAttribute: () => string | null;
      appendChild: (child: FakeNode) => FakeNode;
      replaceChildren: (child: FakeNode) => void;
      replaceWith: (next: FakeNode) => void;
      remove: () => void;
    }

    const makeNode = (connected = false): FakeNode => {
      const node: FakeNode = {
        style: {},
        isConnected: connected,
        parentNode: null,
        children: [],
        setAttribute: vi.fn(),
        getAttribute: () => null,
        appendChild(child) {
          child.parentNode = node;
          child.isConnected = node.isConnected;
          node.children.push(child);
          return child;
        },
        replaceChildren(child) {
          for (const prev of node.children) {
            prev.parentNode = null;
            prev.isConnected = false;
          }
          node.children = [];
          node.appendChild(child);
        },
        replaceWith(next) {
          const parent = node.parentNode;
          if (!parent) return;
          const idx = parent.children.indexOf(node);
          if (idx >= 0) parent.children[idx] = next;
          next.parentNode = parent;
          next.isConnected = parent.isConnected;
          node.parentNode = null;
          node.isConnected = false;
        },
        remove() {
          const parent = node.parentNode;
          if (!parent) return;
          parent.children = parent.children.filter((c) => c !== node);
          node.parentNode = null;
          node.isConnected = false;
        },
      };
      return node;
    };

    const observed: FakeNode[] = [];
    let ioCallback: ((entries: Array<{ target: FakeNode; intersectionRatio: number }>) => void) | null = null;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(cb: (entries: Array<{ target: FakeNode; intersectionRatio: number }>) => void) {
          ioCallback = cb;
        }
        observe(el: FakeNode) {
          observed.push(el);
        }
        disconnect() {}
      },
    );
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      createElement: () => makeNode(false),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const outerContainer = makeNode(true);
    let passedToYt: FakeNode | null = null;
    let triggerReadyLater!: () => void;
    let loadCallsBeforeReady = 0;
    let readyFired = false;

    const baseMs = 1_700_000_000_000;
    const now = baseMs + 60_000;
    const clock = new ServerClock({
      nowFn: () => now,
      perfNowFn: () => 0,
      fetchFn: async () => new Response(JSON.stringify({ now }), { status: 200 }),
    });
    await clock.sync();

    let harness!: FakePlayerHarness;
    const engine = createPlayerEngine({
      clock,
      origin: 'https://couchwave.example',
      fetchSchedule: async (ch) => makeSchedule(ch, baseMs),
      createPlayer: (el, opts) => {
        passedToYt = el as unknown as FakeNode;
        const fakeIframe = makeNode(false);
        // Simulate real YT.Player replacing the passed element with its iframe
        passedToYt.replaceWith(fakeIframe);
        // Even if an observer emits ratio 0 for the now-detached node, it must be ignored
        ioCallback?.([{ target: passedToYt, intersectionRatio: 0 }]);

        harness = createFakePlayer(opts);
        harness.player.loadVideoById = vi.fn(() => {
          if (!readyFired) loadCallsBeforeReady += 1;
        });
        triggerReadyLater = () => {
          readyFired = true;
          harness.triggerReady();
        };
        return harness.player;
      },
    });

    const mountPromise = engine.mount(outerContainer as unknown as HTMLElement);
    // Calling tune() while onReady has not fired yet must wait for onReady
    const tunePromise = engine.tune(101);
    await Promise.resolve();
    expect(loadCallsBeforeReady).toBe(0);

    triggerReadyLater();
    await mountPromise;
    await tunePromise;

    expect(passedToYt).not.toBeNull();
    expect(passedToYt).not.toBe(outerContainer);
    expect(observed).toEqual([outerContainer]);
    expect(outerContainer.isConnected).toBe(true);
    expect(harness.player.loadVideoById).toHaveBeenCalledTimes(1);
    expect(loadCallsBeforeReady).toBe(0);
    engine.destroy();
  });

  it('recovers immediately on -1, 3, -1 autoplay block sequence (once per load) and restores volume on Tap for sound (TT-G9)', async () => {
    const ctx = setupEngine();
    await ctx.mount();
    await ctx.engine.tune(101);

    const h = ctx.getHarness();
    // Initial -1 reset on load should NOT prematurely mute
    h.triggerState(YTPlayerState.UNSTARTED);
    expect(h.player.mute).not.toHaveBeenCalled();

    // Transient BUFFERING(3)
    h.triggerState(YTPlayerState.BUFFERING);
    expect(h.player.mute).not.toHaveBeenCalled();

    // Drop back to UNSTARTED(-1) -> immediately mute + playVideo once and emit blocked-autoplay
    h.triggerState(YTPlayerState.UNSTARTED);
    expect(h.player.mute).toHaveBeenCalledTimes(1);
    expect(h.player.playVideo).toHaveBeenCalledTimes(1);
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');
    expect(ctx.engine.getState().muted).toBe(true);

    // Extra UNSTARTED(-1) does NOT loop mute/playVideo
    h.triggerState(YTPlayerState.UNSTARTED);
    expect(h.player.mute).toHaveBeenCalledTimes(1);
    expect(h.player.playVideo).toHaveBeenCalledTimes(1);

    // Muted playback starts -> stays 'blocked-autoplay' so "Tap for sound" remains visible
    h.triggerState(YTPlayerState.PLAYING);
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');

    // User taps "Tap for sound" -> unMute + setVolume(100) + stays playing
    ctx.engine.setMuted(false);
    expect(h.player.unMute).toHaveBeenCalledTimes(1);
    expect(h.player.setVolume).toHaveBeenCalledWith(100);
    expect(h.player.playVideo).toHaveBeenCalledTimes(2);
    expect(ctx.engine.getState().status).toBe('playing');
    expect(ctx.engine.getState().muted).toBe(false);
    ctx.engine.destroy();
  });

  it('watchdog retries with mute+loadVideoById at +1.5s and +4s (even when BUFFERING/blocked-autoplay) and sets needsUserPlay at +8s (TT-G9)', async () => {
    vi.useFakeTimers();
    const ctx = setupEngine();
    const mountPromise = ctx.mount();
    await vi.advanceTimersByTimeAsync(0);
    await mountPromise;

    await ctx.engine.tune(101);
    const h = ctx.getHarness();
    expect(h.player.loadVideoById).toHaveBeenCalledTimes(1);

    // Stuck transiently in BUFFERING at 1.5s -> triggers initial muted fallback (mute + playVideo)
    h.triggerState(YTPlayerState.BUFFERING);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(h.player.mute).toHaveBeenCalledTimes(1);
    expect(h.player.playVideo).toHaveBeenCalledTimes(1);
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');
    expect(ctx.engine.getState().needsUserPlay).toBe(false);

    // +1.5s after recovery (still not PLAYING) -> mute + loadVideoById reload #1
    h.ytState = YTPlayerState.UNSTARTED;
    await vi.advanceTimersByTimeAsync(1_500);
    expect(h.player.mute).toHaveBeenCalledTimes(2);
    expect(h.player.loadVideoById).toHaveBeenCalledTimes(2);
    expect(ctx.engine.getState().needsUserPlay).toBe(false);

    // +4s after recovery (still not PLAYING) -> mute + loadVideoById reload #2 from startSeconds=0
    await vi.advanceTimersByTimeAsync(2_500);
    expect(h.player.mute).toHaveBeenCalledTimes(3);
    expect(h.player.loadVideoById).toHaveBeenCalledTimes(3);
    expect(h.player.loadVideoById).toHaveBeenLastCalledWith({ videoId: 'vid_101_1', startSeconds: 0 });
    expect(ctx.engine.getState().needsUserPlay).toBe(false);

    // +8s after recovery (still not PLAYING) -> stops retrying and sets needsUserPlay=true ("Tap to play")
    await vi.advanceTimersByTimeAsync(4_000);
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');
    expect(ctx.engine.getState().needsUserPlay).toBe(true);

    // No further retries after +8s (bounded, no infinite loop)
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.player.loadVideoById).toHaveBeenCalledTimes(3);
    expect(h.player.mute).toHaveBeenCalledTimes(3);
    ctx.engine.destroy();
  });

  it('starts muted proactively when user gesture is stale and emits blocked-autoplay (TT-G9)', async () => {
    const ctx = setupEngine({ hasUserGesture: () => false });
    await ctx.mount();
    await ctx.engine.tune(101);

    const h = ctx.getHarness();
    expect(h.player.mute).toHaveBeenCalled();
    expect(ctx.engine.getState().muted).toBe(true);
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');
    ctx.engine.destroy();
  });

  it('auto-unmutes once ~1s after muted recovery reaches PLAYING when unmute holds (TT-G9 addendum)', async () => {
    vi.useFakeTimers();
    const ctx = setupEngine({ hadSessionGesture: () => true });
    const mountPromise = ctx.mount();
    await vi.advanceTimersByTimeAsync(0);
    await mountPromise;

    await ctx.engine.tune(101);
    const h = ctx.getHarness();
    // Simulate -1, 3, -1 muted recovery -> PLAYING
    h.triggerState(YTPlayerState.UNSTARTED);
    h.triggerState(YTPlayerState.BUFFERING);
    h.triggerState(YTPlayerState.UNSTARTED);
    h.triggerState(YTPlayerState.PLAYING);
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');
    expect(h.player.unMute).not.toHaveBeenCalled();

    // 1s later -> unMute + setVolume(100)
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.player.unMute).toHaveBeenCalledTimes(1);
    expect(h.player.setVolume).toHaveBeenCalledWith(100);
    expect(ctx.engine.getState().status).toBe('playing');
    expect(ctx.engine.getState().muted).toBe(false);

    // Holds past 1.5s verification window
    await vi.advanceTimersByTimeAsync(1_500);
    expect(ctx.engine.getState().status).toBe('playing');
    expect(ctx.engine.getState().muted).toBe(false);
    expect(h.player.mute).toHaveBeenCalledTimes(1); // only the initial fallback
    ctx.engine.destroy();
  });

  it('re-mutes and shows Tap for sound if browser refuses auto-unmute (PAUSED or isMuted still true)', async () => {
    vi.useFakeTimers();
    // Case A: browser drops to PAUSED during 1.5s verify window
    const ctxA = setupEngine({ hadSessionGesture: () => true });
    const mA = ctxA.mount();
    await vi.advanceTimersByTimeAsync(0);
    await mA;

    await ctxA.engine.tune(101);
    const hA = ctxA.getHarness();
    hA.triggerState(YTPlayerState.UNSTARTED);
    hA.triggerState(YTPlayerState.BUFFERING);
    hA.triggerState(YTPlayerState.UNSTARTED);
    hA.triggerState(YTPlayerState.PLAYING);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(hA.player.unMute).toHaveBeenCalledTimes(1);

    hA.triggerState(YTPlayerState.PAUSED);
    expect(hA.player.mute).toHaveBeenCalledTimes(2); // fallback + rollback
    expect(hA.player.playVideo).toHaveBeenCalledTimes(2); // fallback + rollback
    expect(ctxA.engine.getState().status).toBe('blocked-autoplay');
    expect(ctxA.engine.getState().muted).toBe(true);

    // Returning to PLAYING must NOT loop auto-unmute again
    hA.triggerState(YTPlayerState.PLAYING);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(hA.player.unMute).toHaveBeenCalledTimes(1);
    ctxA.engine.destroy();

    // Case B: player stays PLAYING but isMuted() remains true at 1.5s check
    const ctxB = setupEngine({ hadSessionGesture: () => true });
    const mB = ctxB.mount();
    await vi.advanceTimersByTimeAsync(0);
    await mB;

    await ctxB.engine.tune(101);
    const hB = ctxB.getHarness();
    hB.player.isMuted = vi.fn(() => true);
    hB.triggerState(YTPlayerState.UNSTARTED);
    hB.triggerState(YTPlayerState.BUFFERING);
    hB.triggerState(YTPlayerState.UNSTARTED);
    hB.triggerState(YTPlayerState.PLAYING);

    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(hB.player.mute).toHaveBeenCalledTimes(2);
    expect(ctxB.engine.getState().status).toBe('blocked-autoplay');
    expect(ctxB.engine.getState().muted).toBe(true);
    ctxB.engine.destroy();
  });

  it('never auto-unmutes without a session gesture or when startMuted is true', async () => {
    vi.useFakeTimers();
    for (const opts of [
      { hadSessionGesture: () => false, startMuted: false },
      { hadSessionGesture: () => true, startMuted: true },
    ]) {
      const ctx = setupEngine(opts);
      const m = ctx.mount();
      await vi.advanceTimersByTimeAsync(0);
      await m;

      await ctx.engine.tune(101);
      const h = ctx.getHarness();
      h.triggerState(YTPlayerState.UNSTARTED);
      h.triggerState(YTPlayerState.BUFFERING);
      h.triggerState(YTPlayerState.UNSTARTED);
      h.triggerState(YTPlayerState.PLAYING);

      await vi.advanceTimersByTimeAsync(5_000);
      expect(h.player.unMute).not.toHaveBeenCalled();
      ctx.engine.destroy();
    }
  });

  it('tracks Slot.creator on PlaybackState and upNext across tune, startOver, goLive, error-skip, ENDED rejoin, and clears on creator channels (TT-G12)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const baseMs = 1_700_000_000_000;
    const c1 = { channelId: 'UCcreator000000000000001', channelNumber: 101, title: 'Veritasium' };
    const c2 = { channelId: 'UCcreator000000000000002', channelNumber: 102, title: 'Mark Rober' };
    const c3 = { channelId: 'UCcreator000000000000003', channelNumber: 103, title: 'SmarterEveryDay' };

    const mixSchedule: ScheduleResponse = {
      channel: {
        id: 'mix:science',
        number: 100,
        title: 'Science & Nature Mix',
        avatarUrl: '',
        primaryGenre: 'science',
        genres: ['science'],
        youtubeUrl: '',
        kind: 'mix',
      },
      slots: [
        { videoId: 'mix_vid_001', title: 'Mix 1', thumbnailUrl: '', start: baseMs, end: baseMs + 600_000, creator: c1 },
        { videoId: 'mix_vid_002', title: 'Mix 2', thumbnailUrl: '', start: baseMs + 600_000, end: baseMs + 1_200_000, creator: c2 },
        { videoId: 'mix_vid_003', title: 'Mix 3', thumbnailUrl: '', start: baseMs + 1_200_000, end: baseMs + 1_800_000, creator: c3 },
      ],
    };

    try {
      const ctx = setupEngine({
        initialNow: baseMs + 60_000,
        fetchSchedule: async (ch) => (ch === 100 ? mixSchedule : makeSchedule(ch, baseMs)),
      });
      await ctx.mount();

      // 1. Tune to mix channel 100
      await ctx.engine.tune(100);
      expect(ctx.engine.getState().creator).toEqual(c1);
      expect(ctx.engine.getState().upNext?.creator).toEqual(c2);

      // Snapshot cloning: mutating returned creator does not alter internal state
      const snap = ctx.engine.getState();
      snap.creator!.title = 'Mutated';
      expect(ctx.engine.getState().creator?.title).toBe('Veritasium');

      // 2. startOver preserves current slot creator and upNext creator
      ctx.engine.startOver();
      expect(ctx.engine.getState().creator).toEqual(c1);
      expect(ctx.engine.getState().upNext?.creator).toEqual(c2);

      // 3. Error-skip (150) moves to slot 2 and updates creator + upNext.creator
      ctx.getHarness().triggerError(150);
      expect(ctx.engine.getState().videoId).toBe('mix_vid_002');
      expect(ctx.engine.getState().creator).toEqual(c2);
      expect(ctx.engine.getState().upNext?.creator).toEqual(c3);

      // 4. goLive returns to slot 1 while still in slot 1 window
      ctx.engine.goLive();
      expect(ctx.engine.getState().videoId).toBe('mix_vid_001');
      expect(ctx.engine.getState().creator).toEqual(c1);
      expect(ctx.engine.getState().upNext?.creator).toEqual(c2);

      // 5. ENDED rejoin when clock has moved to slot 3 updates creator to c3 and clears upNext
      ctx.setNow(baseMs + 1_300_000);
      ctx.getHarness().triggerState(YTPlayerState.ENDED);
      expect(ctx.engine.getState().videoId).toBe('mix_vid_003');
      expect(ctx.engine.getState().creator).toEqual(c3);
      expect(ctx.engine.getState().upNext).toBeUndefined();

      // 6. Tuning to a creator channel (no Slot.creator) clears creator and upNext.creator
      await ctx.engine.tune(101);
      expect(ctx.engine.getState().creator).toBeUndefined();
      expect(ctx.engine.getState().upNext?.creator).toBeUndefined();
      ctx.engine.destroy();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('manual pause() cancels pendingRejoinOnVisible and hiddenPauseTimer so returning visible stays paused (TT-P8)', async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, Set<() => void>>();
    const fakeDoc = {
      visibilityState: 'visible' as 'visible' | 'hidden',
      addEventListener: (type: string, fn: () => void) => {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        listeners.get(type)?.delete(fn);
      },
    };
    vi.stubGlobal('document', fakeDoc);

    // Case 1: visibility pause happens first, then manual pause (e.g. sleep timer) while hidden
    const ctx = setupEngine({ hiddenPauseMs: 0, requireVisibilityForAutoplay: true });
    const mountPromise = ctx.mount();
    await vi.advanceTimersByTimeAsync(0);
    await mountPromise;

    await ctx.engine.tune(101);
    ctx.getHarness().triggerState(YTPlayerState.PLAYING);
    const loadsBefore = vi.mocked(ctx.getHarness().player.loadVideoById).mock.calls.length;

    fakeDoc.visibilityState = 'hidden';
    for (const fn of listeners.get('visibilitychange') ?? []) fn();
    expect(ctx.engine.getState().status).toBe('paused');

    // Manual pause while hidden (sleep timer expired)
    ctx.engine.pause();

    // Returning visible must NOT auto-rejoin live
    ctx.advanceNow(10_000);
    fakeDoc.visibilityState = 'visible';
    for (const fn of listeners.get('visibilitychange') ?? []) fn();
    expect(ctx.engine.getState().status).toBe('paused');
    expect(vi.mocked(ctx.getHarness().player.loadVideoById).mock.calls.length).toBe(loadsBefore);
    ctx.engine.destroy();

    // Case 2: delayed hiddenPauseTimer is pending when manual pause() fires
    const ctx2 = setupEngine({ hiddenPauseMs: 5_000, requireVisibilityForAutoplay: true });
    const m2 = ctx2.mount();
    await vi.advanceTimersByTimeAsync(0);
    await m2;
    await ctx2.engine.tune(101);
    ctx2.getHarness().triggerState(YTPlayerState.PLAYING);
    const loadsBefore2 = vi.mocked(ctx2.getHarness().player.loadVideoById).mock.calls.length;

    fakeDoc.visibilityState = 'hidden';
    for (const fn of listeners.get('visibilitychange') ?? []) fn();
    // Manual pause before the 5s timer fires
    ctx2.engine.pause();
    await vi.advanceTimersByTimeAsync(10_000);

    fakeDoc.visibilityState = 'visible';
    for (const fn of listeners.get('visibilitychange') ?? []) fn();
    expect(ctx2.engine.getState().status).toBe('paused');
    expect(vi.mocked(ctx2.getHarness().player.loadVideoById).mock.calls.length).toBe(loadsBefore2);
    ctx2.engine.destroy();
  });

  it('exposes volume API, clamps 0-100, persists in tt:settings, and restores on new instance (TT-G14b)', async () => {
    const store = new Map<string, string>();
    store.set('tt:settings', JSON.stringify({ startMuted: false, customFlag: true }));
    vi.stubGlobal('window', {
      location: { origin: 'https://couchwave.test' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      innerWidth: 1280,
      innerHeight: 720,
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    });

    const ctx = setupEngine();
    expect(ctx.engine.getVolume()).toBe(100);
    expect(ctx.engine.getState().volume).toBe(100);
    expect(ctx.engine.getState().muted).toBe(false);

    await ctx.mount();
    const h = ctx.getHarness();
    expect(h.player.setVolume).toHaveBeenCalledWith(100);

    ctx.engine.setVolume(62.6);
    expect(ctx.engine.getVolume()).toBe(63);
    expect(ctx.engine.getState().volume).toBe(63);
    expect(h.player.setVolume).toHaveBeenLastCalledWith(63);
    expect(JSON.parse(store.get('tt:settings')!)).toEqual({
      startMuted: false,
      customFlag: true,
      volume: 63,
    });

    // Clamping + non-finite guard
    ctx.engine.setVolume(150);
    expect(ctx.engine.getVolume()).toBe(100);
    ctx.engine.setVolume(-20);
    expect(ctx.engine.getVolume()).toBe(0);
    expect(ctx.engine.getState().muted).toBe(true);
    ctx.engine.setVolume(Number.NaN);
    ctx.engine.setVolume(Number.POSITIVE_INFINITY);
    expect(ctx.engine.getVolume()).toBe(0);

    // Unmuting from 0 restores last non-zero volume (100) and persists
    ctx.engine.setMuted(false);
    expect(ctx.engine.getVolume()).toBe(100);
    expect(ctx.engine.getState().muted).toBe(false);
    expect(h.player.setVolume).toHaveBeenLastCalledWith(100);
    expect(JSON.parse(store.get('tt:settings')!).volume).toBe(100);

    // Save 42 and verify a fresh engine restores it on construction and onReady
    ctx.engine.setVolume(42);
    ctx.engine.destroy();

    const ctx2 = setupEngine();
    expect(ctx2.engine.getVolume()).toBe(42);
    expect(ctx2.engine.getState().volume).toBe(42);
    expect(ctx2.engine.getState().muted).toBe(false);
    await ctx2.mount();
    expect(ctx2.getHarness().player.setVolume).toHaveBeenCalledWith(42);
    ctx2.engine.destroy();
  });

  it('applies saved volume on every new video and during TT-G9 auto-unmute (TT-G14b)', async () => {
    vi.useFakeTimers();
    const ctx = setupEngine({
      volume: 35,
      hasUserGesture: () => false,
      hadSessionGesture: () => true,
      autoUnmuteDelayMs: 1_000,
      autoUnmuteVerifyMs: 1_500,
    });
    await ctx.mount();
    const h = ctx.getHarness();

    await ctx.engine.tune(101);
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');
    expect(ctx.engine.getState().muted).toBe(true);
    expect(ctx.engine.getState().volume).toBe(35);
    expect(h.player.setVolume).toHaveBeenLastCalledWith(35);

    // Muted playback starts -> 1s later TT-G9 auto-unmutes at saved volume 35 (not 100)
    h.triggerState(YTPlayerState.PLAYING);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ctx.engine.getState().muted).toBe(false);
    expect(ctx.engine.getState().status).toBe('playing');
    expect(h.player.unMute).toHaveBeenCalled();
    expect(h.player.setVolume).toHaveBeenLastCalledWith(35);

    await vi.advanceTimersByTimeAsync(1_500);
    expect(ctx.engine.getState().muted).toBe(false);

    // Surf to channel 102 and verify volume 35 is re-applied
    vi.mocked(h.player.setVolume!).mockClear();
    await ctx.engine.tune(102);
    expect(h.player.setVolume).toHaveBeenCalledWith(35);
    h.triggerState(YTPlayerState.PLAYING);
    expect(h.player.setVolume).toHaveBeenLastCalledWith(35);
    ctx.engine.destroy();
  });

  it('unmutes and exits blocked-autoplay when raising volume > 0; never auto-unmutes when stored volume is 0 (TT-G14b)', async () => {
    vi.useFakeTimers();
    const ctx = setupEngine({
      volume: 50,
      hasUserGesture: () => false,
      hadSessionGesture: () => true,
      autoUnmuteDelayMs: 1_000,
    });
    await ctx.mount();
    const h = ctx.getHarness();

    await ctx.engine.tune(101);
    h.triggerState(YTPlayerState.PLAYING);
    expect(ctx.engine.getState().status).toBe('blocked-autoplay');
    expect(ctx.engine.getState().muted).toBe(true);

    // Raising volume while in blocked-autoplay acts like explicit unmute
    ctx.engine.setVolume(70);
    expect(ctx.engine.getState().muted).toBe(false);
    expect(ctx.engine.getState().volume).toBe(70);
    expect(ctx.engine.getState().status).toBe('playing');
    expect(h.player.unMute).toHaveBeenCalled();
    expect(h.player.setVolume).toHaveBeenLastCalledWith(70);
    ctx.engine.destroy();

    // Stored volume 0 starts muted and never auto-unmutes
    const ctxZero = setupEngine({
      volume: 0,
      hasUserGesture: () => false,
      hadSessionGesture: () => true,
      autoUnmuteDelayMs: 1_000,
    });
    expect(ctxZero.engine.getState().muted).toBe(true);
    expect(ctxZero.engine.getState().volume).toBe(0);
    await ctxZero.mount();
    const hz = ctxZero.getHarness();
    await ctxZero.engine.tune(101);
    hz.triggerState(YTPlayerState.PLAYING);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(ctxZero.engine.getState().muted).toBe(true);
    expect(hz.player.unMute).not.toHaveBeenCalled();

    // Explicit unmute from initial volume 0 falls back to 100
    ctxZero.engine.setMuted(false);
    expect(ctxZero.engine.getState().muted).toBe(false);
    expect(ctxZero.engine.getVolume()).toBe(100);
    ctxZero.engine.destroy();
  });
});

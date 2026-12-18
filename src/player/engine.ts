import type { ReportRequest, ScheduleResponse, Slot, SlotCreator } from '../../shared/contract';
import { readLocal, writeLocal } from '../lib/storage';
import { ServerClock } from './clock';
import { loadYouTubeIframeApi } from './iframe-api';
import {
  YTPlayerState,
  type YTNamespace,
  type YTPlayer,
  type YTPlayerOptions,
  type YTPlayerStateValue,
} from './types';

/** Default player host per docs/youtube-compliance.md §2 (configurable). */
export const DEFAULT_PLAYER_HOST = 'https://www.youtube.com';

const DEFAULT_AUTOPLAY_CHECK_DELAYS_MS = [1_500, 4_000, 8_000] as const;
const DEFAULT_GESTURE_WINDOW_MS = 1_000;
const DEFAULT_AUTO_UNMUTE_DELAY_MS = 1_000;
const DEFAULT_AUTO_UNMUTE_VERIFY_MS = 1_500;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
/** MVP.md v1.4 §7.5: pause immediately on hidden tab by default; 30m is an upper bound only. */
const DEFAULT_HIDDEN_PAUSE_MS = 0;
const MAX_HIDDEN_PAUSE_MS = 30 * 60 * 1_000;
const DEFAULT_SCHEDULE_WINDOW_MS = 6 * 60 * 60 * 1_000;
const DEFAULT_SCHEDULE_LOOKBACK_MS = 60 * 1_000;
const DEFAULT_MAX_CONSECUTIVE_ERRORS = 3;
const LIVE_DRIFT_TOLERANCE_SEC = 2;
const DEFAULT_VOLUME = 100;
const SETTINGS_STORAGE_KEY = 'settings';

/** Video-specific YouTube IFrame error codes that warrant skipping to the next slot (MVP.md §7.5). */
const SKIPPABLE_ERROR_CODES = new Set([2, 5, 100, 101, 150]);
/** Client identity / Referer configuration error (do not skip in a loop; see compliance doc R2c). */
const REFERRER_CONFIG_ERROR_CODE = 153;

export type { SlotCreator } from '../../shared/contract';
export type Mode = 'live' | 'startover';

export interface PlaybackState {
  channelNumber: number;
  videoId: string;
  title: string;
  slotStart: number;
  slotEnd: number; // epoch ms (server time)
  position: number; // seconds into video
  mode: Mode;
  behindLiveSec: number; // 0 when live
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'blocked-autoplay' | 'error';
  /** Source creator of the active slot (present only on mix-channel slots; MVP §6.4). */
  creator?: SlotCreator;
  upNext?: { videoId: string; title: string; start: number; creator?: SlotCreator };
  volume: number; // 0-100
  muted: boolean;
  /** True when muted autoplay recovery exhausted its retries and requires a user click ("Tap to play"). */
  needsUserPlay?: boolean;
  errorCode?: number;
  errorMessage?: string;
  lastErrorVideoId?: string;
}

export interface PlayerEngine {
  mount(el: HTMLElement): Promise<void>;
  tune(channelNumber: number): Promise<void>; // joins live
  startOver(): void; // current video from 0
  goLive(): void;
  setMuted(m: boolean): void;
  setVolume(volume: number): void;
  getVolume(): number;
  subscribe(fn: (s: PlaybackState) => void): () => void;
  destroy(): void;
}

export type PlayerFactory = (element: HTMLElement, options: YTPlayerOptions) => YTPlayer;

export interface PlayerEngineOptions {
  /** Player iframe host. Defaults to https://www.youtube.com (can be https://www.youtube-nocookie.com). */
  host?: string;
  /** Initial muted preference (e.g. from tt:settings.startMuted). */
  startMuted?: boolean;
  /** Initial volume override (0-100). Defaults to tt:settings.volume or 100. */
  volume?: number;
  /** Delay before first autoplay-blocked watchdog check (default schedule: 1500/4000/8000ms). */
  autoplayTimeoutMs?: number;
  /** Explicit bounded watchdog check delays in ms from load start (default [1500, 4000, 8000]). */
  autoplayCheckDelaysMs?: readonly number[];
  /** Override user-gesture freshness check (defaults to tracking recent pointer/key events + navigator.userActivation). */
  hasUserGesture?: () => boolean;
  /** Override session-level gesture check (used to gate one-shot auto-unmute after muted recovery). */
  hadSessionGesture?: () => boolean;
  /** Delay after muted recovery reaches PLAYING before attempting one-shot auto-unmute (default 1000ms). */
  autoUnmuteDelayMs?: number;
  /** Window to verify playback stayed PLAYING and unmuted after auto-unmute (default 1500ms). */
  autoUnmuteVerifyMs?: number;
  /** Interval for polling position and drift (default 1000ms). */
  pollIntervalMs?: number;
  /** Pause playback after tab stays hidden this long (default 30 min per §7.5; set 0 to pause immediately). */
  hiddenPauseMs?: number;
  /** Refuse automatic playback advance when tab is hidden or player is <=50% visible (RMF / R2b). */
  requireVisibilityForAutoplay?: boolean;
  /** Stop skipping unavailable videos after this many consecutive errors (default 5). */
  maxConsecutiveErrors?: number;
  /** Custom clock instance (defaults to ServerClock syncing /api/time). */
  clock?: ServerClock;
  /** Override fetch for API requests. */
  fetchFn?: typeof fetch;
  /** Override schedule fetcher (useful for fixtures/tests). */
  fetchSchedule?: (channelNumber: number, from: number, to: number) => Promise<ScheduleResponse>;
  /** Override error reporter (POST /api/report). */
  reportError?: (payload: ReportRequest) => Promise<void>;
  /** Override IFrame API loader (useful for tests). */
  loadApi?: () => Promise<YTNamespace>;
  /** Override player constructor directly (useful for tests). */
  createPlayer?: PlayerFactory;
  /** Site origin for playerVars.origin (defaults to window.location.origin). */
  origin?: string;
  /** Callback for user-facing toast notifications (e.g. "Skipped an unavailable video"). */
  onToast?: (message: string) => void;
}

const INITIAL_STATE: PlaybackState = {
  channelNumber: 0,
  videoId: '',
  title: '',
  slotStart: 0,
  slotEnd: 0,
  position: 0,
  mode: 'live',
  behindLiveSec: 0,
  status: 'idle',
  volume: DEFAULT_VOLUME,
  muted: false,
};

function clampVolume(value: number): number {
  return Math.round(Math.min(100, Math.max(0, value)));
}

function readStoredVolume(): number {
  const settings = readLocal<unknown>(SETTINGS_STORAGE_KEY, null);
  if (settings && typeof settings === 'object' && 'volume' in settings) {
    const raw = (settings as { volume?: unknown }).volume;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return clampVolume(raw);
    }
  }
  return DEFAULT_VOLUME;
}

function persistStoredVolume(volume: number): void {
  const existing = readLocal<unknown>(SETTINGS_STORAGE_KEY, null);
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {};
  writeLocal(SETTINGS_STORAGE_KEY, { ...base, volume });
}

function findSlotIndexAt(slots: readonly Slot[], nowMs: number): number {
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    if (nowMs >= slot.start && nowMs < slot.end) return i;
  }
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!;
    if (slot.end > nowMs) return i;
  }
  return -1;
}

let lastGlobalGestureAt = 0;
let gestureListenersInstalled = false;

function recordGlobalGesture(): void {
  lastGlobalGestureAt = Date.now();
}

function installGlobalGestureListeners(): void {
  if (gestureListenersInstalled || typeof window === 'undefined') return;
  gestureListenersInstalled = true;
  for (const type of ['pointerdown', 'keydown', 'click', 'touchstart'] as const) {
    window.addEventListener(type, recordGlobalGesture, { capture: true, passive: true });
  }
}

function defaultHasFreshUserGesture(): boolean {
  if (typeof window === 'undefined') return true;
  if (lastGlobalGestureAt > 0 && Date.now() - lastGlobalGestureAt <= DEFAULT_GESTURE_WINDOW_MS) {
    return true;
  }
  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { userActivation?: { isActive?: boolean } })
    : undefined;
  return nav?.userActivation?.isActive === true;
}

function defaultHadSessionGesture(): boolean {
  if (typeof window === 'undefined') return false;
  if (lastGlobalGestureAt > 0) return true;
  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } })
    : undefined;
  return nav?.userActivation?.hasBeenActive === true;
}

installGlobalGestureListeners();

export class CouchWavePlayerEngine implements PlayerEngine {
  private readonly host: string;
  private readonly autoplayCheckDelaysMs: readonly number[];
  private readonly hasUserGestureFn: () => boolean;
  private readonly hadSessionGestureFn: () => boolean;
  private readonly autoUnmuteDelayMs: number;
  private readonly autoUnmuteVerifyMs: number;
  private readonly preferredStartMuted: boolean;
  private readonly pollIntervalMs: number;
  private readonly hiddenPauseMs: number;
  private readonly requireVisibilityForAutoplay: boolean;
  private readonly maxConsecutiveErrors: number;
  private readonly clock: ServerClock;
  private readonly ownsClock: boolean;
  private readonly fetchFn: typeof fetch;
  private readonly fetchScheduleFn: (
    channelNumber: number,
    from: number,
    to: number,
  ) => Promise<ScheduleResponse>;
  private readonly reportErrorFn: (payload: ReportRequest) => Promise<void>;
  private readonly loadApi: () => Promise<YTNamespace>;
  private readonly createPlayer?: PlayerFactory;
  private readonly originOverride?: string;
  private readonly onToast?: (message: string) => void;

  private container: HTMLElement | null = null;
  private mountNode: HTMLElement | null = null;
  private observedElement: HTMLElement | null = null;
  private player: YTPlayer | null = null;
  private playerReady = false;
  private mountPromise: Promise<void> | null = null;
  private destroyed = false;

  private state: PlaybackState;
  private readonly subscribers = new Set<(s: PlaybackState) => void>();

  private slots: Slot[] = [];
  private currentSlotIndex = -1;
  private tuneSeq = 0;
  private consecutiveErrors = 0;
  private pendingRejoinOnVisible = false;
  private isPlayerVisible = true;
  private volume: number;
  private lastNonZeroVolume: number;
  private muted: boolean;
  private userUnmuted = false;
  private autoUnmuteAttempted = false;
  private autoUnmuteVerifying = false;
  private awaitingPlaybackForLoad = false;
  private sawBufferingForLoad = false;
  private unstartedCountForLoad = 0;
  private muteFallbackAttemptedForLoad = false;

  private autoplayTimer: ReturnType<typeof setTimeout> | null = null;
  private autoUnmuteTimer: ReturnType<typeof setTimeout> | null = null;
  private autoUnmuteVerifyTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private hiddenPauseTimer: ReturnType<typeof setTimeout> | null = null;
  private intersectionObserver: IntersectionObserver | null = null;

  private readonly handleVisibilityChange = () => {
    if (this.destroyed || typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      this.scheduleHiddenPause();
    } else {
      this.clearHiddenPauseTimer();
      this.maybeRejoinOnVisible();
    }
  };

  constructor(options: PlayerEngineOptions = {}) {
    this.host = options.host ?? DEFAULT_PLAYER_HOST;
    this.preferredStartMuted = options.startMuted ?? false;
    this.volume =
      typeof options.volume === 'number' && Number.isFinite(options.volume)
        ? clampVolume(options.volume)
        : readStoredVolume();
    this.lastNonZeroVolume = this.volume > 0 ? this.volume : DEFAULT_VOLUME;
    this.muted = this.preferredStartMuted || this.volume === 0;
    this.autoplayCheckDelaysMs = options.autoplayCheckDelaysMs
      ? [...options.autoplayCheckDelaysMs].sort((a, b) => a - b)
      : options.autoplayTimeoutMs !== undefined
        ? [
            options.autoplayTimeoutMs,
            Math.round(options.autoplayTimeoutMs * 2.5),
            Math.round(options.autoplayTimeoutMs * 5),
          ]
        : DEFAULT_AUTOPLAY_CHECK_DELAYS_MS;
    this.hasUserGestureFn = options.hasUserGesture ?? defaultHasFreshUserGesture;
    this.hadSessionGestureFn = options.hadSessionGesture ?? defaultHadSessionGesture;
    this.autoUnmuteDelayMs = options.autoUnmuteDelayMs ?? DEFAULT_AUTO_UNMUTE_DELAY_MS;
    this.autoUnmuteVerifyMs = options.autoUnmuteVerifyMs ?? DEFAULT_AUTO_UNMUTE_VERIFY_MS;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.hiddenPauseMs = Math.min(
      Math.max(0, options.hiddenPauseMs ?? DEFAULT_HIDDEN_PAUSE_MS),
      MAX_HIDDEN_PAUSE_MS,
    );
    this.requireVisibilityForAutoplay = options.requireVisibilityForAutoplay ?? true;
    this.maxConsecutiveErrors = options.maxConsecutiveErrors ?? DEFAULT_MAX_CONSECUTIVE_ERRORS;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.ownsClock = !options.clock;
    this.clock = options.clock ?? new ServerClock({ fetchFn: this.fetchFn });
    this.loadApi = options.loadApi ?? loadYouTubeIframeApi;
    this.createPlayer = options.createPlayer;
    this.originOverride = options.origin;
    this.onToast = options.onToast;

    this.fetchScheduleFn =
      options.fetchSchedule ??
      (async (channelNumber, from, to) => {
        const res = await this.fetchFn(
          `/api/channels/${encodeURIComponent(String(channelNumber))}/schedule?from=${Math.floor(from)}&to=${Math.floor(to)}`,
        );
        if (!res.ok) {
          throw new Error(`Failed to fetch schedule for channel ${channelNumber} (HTTP ${res.status})`);
        }
        return (await res.json()) as ScheduleResponse;
      });

    this.reportErrorFn =
      options.reportError ??
      (async (payload) => {
        try {
          await this.fetchFn('/api/report', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        } catch {
          // Best-effort reporting; never block playback recovery.
        }
      });

    this.state = { ...INITIAL_STATE, volume: this.volume, muted: this.muted };
  }

  getState(): PlaybackState {
    return {
      ...this.state,
      creator: this.state.creator ? { ...this.state.creator } : undefined,
      upNext: this.state.upNext
        ? {
            ...this.state.upNext,
            ...(this.state.upNext.creator ? { creator: { ...this.state.upNext.creator } } : {}),
          }
        : undefined,
    };
  }

  subscribe(fn: (s: PlaybackState) => void): () => void {
    this.subscribers.add(fn);
    fn(this.getState());
    return () => {
      this.subscribers.delete(fn);
    };
  }

  private emit(patch: Partial<PlaybackState>): void {
    if (this.destroyed) return;
    this.state = { ...this.state, ...patch };
    const snapshot = this.getState();
    for (const fn of this.subscribers) {
      fn(snapshot);
    }
  }

  private createMountNode(container: HTMLElement): HTMLElement {
    if (
      typeof document === 'undefined' ||
      typeof document.createElement !== 'function' ||
      typeof container.appendChild !== 'function'
    ) {
      return container;
    }
    const target = document.createElement('div');
    target.setAttribute?.('data-couchwave-player-target', '');
    if (target.style) {
      target.style.width = '100%';
      target.style.height = '100%';
    }
    if (typeof container.replaceChildren === 'function') {
      container.replaceChildren(target);
    } else {
      container.appendChild(target);
    }
    this.mountNode = target;
    return target;
  }

  async mount(el: HTMLElement): Promise<void> {
    if (this.destroyed) {
      throw new Error('Cannot mount a destroyed PlayerEngine');
    }
    if (this.playerReady && this.container === el) return;
    if (this.mountPromise) return this.mountPromise;

    this.container = el;
    this.isPlayerVisible = true;
    if (this.ownsClock) {
      this.clock.start();
    }

    // Observe the stable outer container; YT.Player replaces the inner target node with its iframe.
    this.setupVisibilityTracking(el);

    this.mountPromise = new Promise<void>((resolve, reject) => {
      const initPlayer = (YT: YTNamespace | null) => {
        if (this.destroyed) {
          reject(new Error('PlayerEngine destroyed before mount completed'));
          return;
        }

        const origin =
          this.originOverride ?? (typeof window !== 'undefined' ? window.location.origin : '');
        const options: YTPlayerOptions = {
          host: this.host,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            playsinline: 1,
            rel: 0,
            controls: 1,
            enablejsapi: 1,
            iv_load_policy: 3,
            ...(origin ? { origin } : {}),
          },
          events: {
            onReady: ({ target }) => {
              this.player = target;
              this.playerReady = true;
              this.configureIframeAttributes(target);
              this.ensureObservingLiveElement(target);
              target.setVolume?.(this.volume);
              if (this.muted) {
                target.mute();
              }
              this.startPolling();
              this.recheckVisibility();
              resolve();
            },
            onStateChange: ({ data }) => {
              this.handlePlayerStateChange(data);
            },
            onError: ({ data }) => {
              this.handlePlayerError(data);
            },
          },
        };

        try {
          const mountTarget = this.createMountNode(el);
          const instance = this.createPlayer
            ? this.createPlayer(mountTarget, options)
            : new YT!.Player(mountTarget, options);
          this.player = instance;
          this.configureIframeAttributes(instance);
        } catch (err) {
          this.mountPromise = null;
          reject(err);
        }
      };

      if (this.createPlayer) {
        initPlayer(null);
      } else {
        this.loadApi().then(initPlayer).catch((err) => {
          this.mountPromise = null;
          reject(err);
        });
      }
    });

    return this.mountPromise;
  }

  private configureIframeAttributes(player: YTPlayer): void {
    const iframe = player.getIframe?.();
    if (!iframe || typeof iframe.setAttribute !== 'function') return;
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    const existingAllow = iframe.getAttribute('allow') ?? '';
    const required = ['autoplay', 'fullscreen', 'encrypted-media', 'picture-in-picture'];
    const parts = new Set(
      existingAllow
        .split(';')
        .map((p) => p.trim())
        .filter(Boolean),
    );
    for (const feature of required) {
      parts.add(feature);
    }
    iframe.setAttribute('allow', Array.from(parts).join('; '));
  }

  private setupVisibilityTracking(el: HTMLElement): void {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          const target = entry.target as HTMLElement | undefined;
          // Ignore observations for a detached/replaced node (e.g. if YT.Player swapped it out).
          if (target && 'isConnected' in target && target.isConnected === false) return;
          this.isPlayerVisible = entry.intersectionRatio > 0.5;
          if (this.isPlayerVisible) {
            this.maybeRejoinOnVisible();
          } else if (this.requireVisibilityForAutoplay) {
            this.pauseForHidden();
          }
        },
        { threshold: [0, 0.5, 0.51, 1] },
      );
      this.observedElement = el;
      this.intersectionObserver.observe(el);
    }
  }

  private ensureObservingLiveElement(player: YTPlayer): void {
    if (!this.intersectionObserver) return;
    const container = this.container;
    if (container && (!('isConnected' in container) || container.isConnected !== false)) {
      if (this.observedElement !== container) {
        this.intersectionObserver.disconnect();
        this.observedElement = container;
        this.intersectionObserver.observe(container);
      }
      return;
    }
    const iframe = player.getIframe?.();
    if (iframe && (!('isConnected' in iframe) || iframe.isConnected !== false)) {
      this.intersectionObserver.disconnect();
      this.observedElement = iframe;
      this.intersectionObserver.observe(iframe);
    }
  }

  private recheckVisibility(): void {
    const target = this.observedElement ?? this.container;
    if (
      !target ||
      typeof target.getBoundingClientRect !== 'function' ||
      typeof window === 'undefined' ||
      window.innerWidth <= 0 ||
      window.innerHeight <= 0
    ) {
      return;
    }
    const rect = target.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area <= 0) return;
    const visibleW = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const visibleH = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    this.isPlayerVisible = (visibleW * visibleH) / area > 0.5;
    if (this.isPlayerVisible) {
      this.maybeRejoinOnVisible();
    }
  }

  private canAutoplayNow(): boolean {
    if (!this.requireVisibilityForAutoplay) return true;
    const docHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    return !docHidden && this.isPlayerVisible;
  }

  private scheduleHiddenPause(): void {
    this.clearHiddenPauseTimer();
    if (this.state.status !== 'playing' && this.state.status !== 'loading') return;
    if (this.hiddenPauseMs <= 0) {
      this.pauseForHidden();
      return;
    }
    this.hiddenPauseTimer = setTimeout(() => {
      this.pauseForHidden();
    }, this.hiddenPauseMs);
  }

  private clearHiddenPauseTimer(): void {
    if (this.hiddenPauseTimer !== null) {
      clearTimeout(this.hiddenPauseTimer);
      this.hiddenPauseTimer = null;
    }
  }

  private pauseForHidden(): void {
    this.awaitingPlaybackForLoad = false;
    this.clearAutoplayTimer();
    this.clearAutoUnmuteTimers();
    if (
      this.player &&
      (this.state.status === 'playing' ||
        this.state.status === 'loading' ||
        this.state.status === 'blocked-autoplay')
    ) {
      this.player.pauseVideo();
      this.pendingRejoinOnVisible = true;
      this.emit({ status: 'paused' });
    }
  }

  private maybeRejoinOnVisible(): void {
    if (!this.pendingRejoinOnVisible) return;
    if (!this.canAutoplayNow()) return;
    if (this.state.channelNumber <= 0) return;
    this.pendingRejoinOnVisible = false;
    this.goLive();
  }

  /** Optional helper for full-screen overlays on small viewports (MVP.md §7.3) or manual/sleep pause. */
  pause(): void {
    this.awaitingPlaybackForLoad = false;
    this.pendingRejoinOnVisible = false;
    this.clearHiddenPauseTimer();
    this.clearAutoplayTimer();
    this.clearAutoUnmuteTimers();
    this.player?.pauseVideo();
    if (this.state.status !== 'idle' && this.state.status !== 'error') {
      this.emit({ status: 'paused' });
    }
  }

  /** Optional helper to resume after a full-screen guide closes (rejoins live). */
  resume(): void {
    if (this.state.channelNumber > 0) {
      this.goLive();
    }
  }

  async tune(channelNumber: number): Promise<void> {
    if (this.destroyed) return;
    const seq = ++this.tuneSeq;
    this.consecutiveErrors = 0;
    this.pendingRejoinOnVisible = false;
    this.clearAutoplayTimer();
    this.clearAutoUnmuteTimers();

    if (!this.playerReady && this.mountPromise) {
      await this.mountPromise;
    }
    if (this.destroyed || seq !== this.tuneSeq) return;
    if (!this.player) {
      throw new Error('PlayerEngine must be mounted before calling tune()');
    }

    this.emit({
      channelNumber,
      mode: 'live',
      status: 'loading',
      behindLiveSec: 0,
      needsUserPlay: false,
      creator: undefined,
      upNext: undefined,
      errorCode: undefined,
      errorMessage: undefined,
      lastErrorVideoId: undefined,
    });

    if (!this.clock.isSynced()) {
      await this.clock.sync();
    }
    if (this.destroyed || seq !== this.tuneSeq) return;

    const nowMs = this.clock.now();
    try {
      const schedule = await this.fetchScheduleFn(
        channelNumber,
        nowMs - DEFAULT_SCHEDULE_LOOKBACK_MS,
        nowMs + DEFAULT_SCHEDULE_WINDOW_MS,
      );
      if (this.destroyed || seq !== this.tuneSeq) return;

      this.slots = schedule.slots;
      const idx = findSlotIndexAt(this.slots, this.clock.now());
      if (idx === -1) {
        this.currentSlotIndex = -1;
        this.emit({
          status: 'error',
          errorMessage: 'No scheduled videos available for this channel.',
        });
        return;
      }

      this.playSlot(idx, 'live');
    } catch (err) {
      if (this.destroyed || seq !== this.tuneSeq) return;
      this.emit({
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Unable to load channel schedule.',
      });
    }
  }

  startOver(): void {
    if (this.destroyed || !this.player || this.currentSlotIndex < 0) return;
    const slot = this.slots[this.currentSlotIndex];
    if (!slot) return;

    this.pendingRejoinOnVisible = false;
    this.clearAutoplayTimer();
    const nowMs = this.clock.now();
    const behindLiveSec = Math.max(0, Math.round((nowMs - slot.start) / 1_000));

    const nextSlot = this.slots[this.currentSlotIndex + 1];
    this.emit({
      mode: 'startover',
      position: 0,
      behindLiveSec,
      status: 'loading',
      creator: slot.creator ? { ...slot.creator } : undefined,
      upNext: nextSlot
        ? {
            videoId: nextSlot.videoId,
            title: nextSlot.title,
            start: nextSlot.start,
            ...(nextSlot.creator ? { creator: { ...nextSlot.creator } } : {}),
          }
        : undefined,
      errorCode: undefined,
      errorMessage: undefined,
    });

    if (this.state.videoId === slot.videoId) {
      this.beginLoadTracking(false);
      this.player.seekTo(0, true);
      this.player.playVideo();
    } else {
      this.beginLoadTracking(true);
      this.player.setVolume?.(this.volume);
      if (this.muted) {
        this.player.mute();
      }
      this.player.loadVideoById({ videoId: slot.videoId, startSeconds: 0 });
    }
    this.startAutoplayWatchdog();
  }

  goLive(): void {
    if (this.destroyed || !this.player || this.state.channelNumber <= 0) return;
    const nowMs = this.clock.now();
    const idx = findSlotIndexAt(this.slots, nowMs);

    if (idx === -1 || (this.slots[idx] && this.slots[idx]!.end <= nowMs)) {
      void this.tune(this.state.channelNumber);
      return;
    }

    this.pendingRejoinOnVisible = false;
    this.playSlot(idx, 'live');
  }

  getVolume(): number {
    return this.volume;
  }

  setVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    const clamped = clampVolume(volume);
    const wasMuted = this.muted;
    const wasBlocked = this.state.status === 'blocked-autoplay';

    this.volume = clamped;
    if (clamped > 0) {
      this.lastNonZeroVolume = clamped;
    }
    persistStoredVolume(clamped);

    if (clamped === 0) {
      this.muted = true;
      this.clearAutoUnmuteTimers();
      // Setting volume to 0 explicitly cancels any future auto-unmute attempt.
      this.autoUnmuteAttempted = true;
      this.player?.setVolume?.(0);
      this.player?.mute();
      this.emit({ volume: 0, muted: true });
      return;
    }

    this.player?.setVolume?.(clamped);
    let nextStatus = this.state.status;
    if (wasMuted) {
      this.muted = false;
      this.clearAutoUnmuteTimers();
      this.userUnmuted = true;
      if (this.player) {
        this.player.unMute();
        if (wasBlocked || this.player.getPlayerState() !== YTPlayerState.PLAYING) {
          this.player.playVideo();
        }
      }
      if (wasBlocked) {
        nextStatus =
          this.player?.getPlayerState() === YTPlayerState.PLAYING ? 'playing' : 'loading';
      }
    }
    this.emit({ volume: clamped, muted: this.muted, status: nextStatus });
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.clearAutoUnmuteTimers();
    if (m) {
      // Explicit mute cancels any future auto-unmute attempt.
      this.autoUnmuteAttempted = true;
    } else {
      this.userUnmuted = true;
      if (this.volume === 0) {
        this.volume = this.lastNonZeroVolume > 0 ? this.lastNonZeroVolume : DEFAULT_VOLUME;
        persistStoredVolume(this.volume);
      }
    }
    const wasBlocked = this.state.status === 'blocked-autoplay';
    if (this.player) {
      if (m) {
        this.player.mute();
      } else {
        this.player.unMute();
        this.player.setVolume?.(this.volume);
        if (wasBlocked || this.player.getPlayerState() !== YTPlayerState.PLAYING) {
          this.player.playVideo();
        }
      }
    }
    const nextStatus =
      !m && wasBlocked
        ? this.player?.getPlayerState() === YTPlayerState.PLAYING
          ? 'playing'
          : 'loading'
        : this.state.status;
    this.emit({ volume: this.volume, muted: m, status: nextStatus });
  }

  private playSlot(
    index: number,
    mode: Mode,
    forceStartSeconds?: number,
    preserveError = false,
  ): void {
    if (!this.player) return;
    const slot = this.slots[index];
    if (!slot) return;

    this.currentSlotIndex = index;
    const nextSlot = this.slots[index + 1];
    const nowMs = this.clock.now();
    const rawOffset =
      forceStartSeconds !== undefined
        ? forceStartSeconds
        : mode === 'live'
          ? Math.max(0, (nowMs - slot.start) / 1_000)
          : 0;
    const durationSec = Math.max(0, (slot.end - slot.start) / 1_000);
    const startSeconds = durationSec > 0 ? Math.min(rawOffset, Math.max(0, durationSec - 1)) : rawOffset;
    const behindLiveSec =
      mode === 'live' ? 0 : Math.max(0, Math.round((nowMs - slot.start) / 1_000 - startSeconds));

    const creator = slot.creator ? { ...slot.creator } : undefined;
    const upNext = nextSlot
      ? {
          videoId: nextSlot.videoId,
          title: nextSlot.title,
          start: nextSlot.start,
          ...(nextSlot.creator ? { creator: { ...nextSlot.creator } } : {}),
        }
      : undefined;

    if (!this.canAutoplayNow()) {
      this.pendingRejoinOnVisible = true;
      this.clearAutoplayTimer();
      this.emit({
        videoId: slot.videoId,
        title: slot.title,
        slotStart: slot.start,
        slotEnd: slot.end,
        position: startSeconds,
        mode,
        behindLiveSec,
        status: 'paused',
        creator,
        upNext,
      });
      return;
    }

    this.clearAutoplayTimer();
    this.clearAutoUnmuteTimers();
    const shouldStartMuted = this.beginLoadTracking(true);
    this.emit({
      videoId: slot.videoId,
      title: slot.title,
      slotStart: slot.start,
      slotEnd: slot.end,
      position: startSeconds,
      mode,
      behindLiveSec,
      status: shouldStartMuted && !this.preferredStartMuted ? 'blocked-autoplay' : 'loading',
      volume: this.volume,
      muted: this.muted,
      needsUserPlay: false,
      creator,
      upNext,
      ...(preserveError
        ? {}
        : { errorCode: undefined, errorMessage: undefined, lastErrorVideoId: undefined }),
    });

    this.player.setVolume?.(this.volume);
    if (this.muted) {
      this.player.mute();
    }
    this.player.loadVideoById({ videoId: slot.videoId, startSeconds });
    this.startAutoplayWatchdog();
  }

  /**
   * Resets per-load autoplay tracking. Returns true when proactively muting because
   * the user gesture is stale (>1s) or startMuted is configured (TT-G9).
   */
  private beginLoadTracking(checkGesture: boolean): boolean {
    this.awaitingPlaybackForLoad = true;
    this.sawBufferingForLoad = false;
    this.unstartedCountForLoad = 0;
    this.muteFallbackAttemptedForLoad = false;

    if (this.muted) return false;
    if (this.preferredStartMuted) {
      this.muted = true;
      return true;
    }
    if (checkGesture && !this.userUnmuted && !this.hasUserGestureFn()) {
      this.muted = true;
      this.muteFallbackAttemptedForLoad = true;
      return true;
    }
    return false;
  }

  private triggerMutedAutoplayFallback(): void {
    if (!this.player || this.muteFallbackAttemptedForLoad) return;
    this.muteFallbackAttemptedForLoad = true;
    if (!this.muted) {
      this.muted = true;
      this.player.mute();
    }
    this.player.playVideo();
    this.emit({ status: 'blocked-autoplay', muted: true, needsUserPlay: false });
    // Restart bounded watchdog (+1.5s / +4s reload muted, +8s "Tap to play") from recovery trigger.
    this.startAutoplayWatchdog(0, 0);
  }

  private reloadCurrentSlotMuted(fromStart: boolean): void {
    if (!this.player || this.currentSlotIndex < 0) return;
    const slot = this.slots[this.currentSlotIndex];
    if (!slot) return;
    this.muted = true;
    this.player.setVolume?.(this.volume);
    this.player.mute();
    const nowMs = this.clock.now();
    const rawOffset =
      fromStart || this.state.mode === 'startover' ? 0 : Math.max(0, (nowMs - slot.start) / 1_000);
    const durationSec = Math.max(0, (slot.end - slot.start) / 1_000);
    const startSeconds = durationSec > 0 ? Math.min(rawOffset, Math.max(0, durationSec - 1)) : rawOffset;
    const behindLiveSec = fromStart ? Math.max(0, Math.round((nowMs - slot.start) / 1_000)) : this.state.behindLiveSec;
    this.player.loadVideoById({ videoId: slot.videoId, startSeconds });
    this.emit({
      status: 'blocked-autoplay',
      muted: true,
      needsUserPlay: false,
      position: startSeconds,
      behindLiveSec,
    });
  }

  /**
   * Bounded watchdog at ~1.5s / 4s / 8s (no loops).
   * Only skips when PLAYING — NOT BUFFERING or 'blocked-autoplay'.
   * If muted playVideo() was ignored by YouTube, retries with mute()+loadVideoById at +1.5s and +4s,
   * and at +8s sets needsUserPlay=true ("Tap to play" in the Now Bar).
   */
  private startAutoplayWatchdog(stepIndex = 0, elapsedMs = 0): void {
    this.clearAutoplayTimer();
    const targetMs = this.autoplayCheckDelaysMs[stepIndex];
    if (targetMs === undefined) return;
    const delayMs = Math.max(0, targetMs - elapsedMs);

    this.autoplayTimer = setTimeout(() => {
      if (this.destroyed || !this.player || !this.awaitingPlaybackForLoad) return;
      if (this.state.status !== 'loading' && this.state.status !== 'blocked-autoplay') return;

      const ytState = this.player.getPlayerState();
      if (ytState === YTPlayerState.PLAYING) {
        this.awaitingPlaybackForLoad = false;
        this.clearAutoplayTimer();
        return;
      }

      if (!this.muteFallbackAttemptedForLoad) {
        // First time noticing stall while still unmuted: trigger muted fallback (which starts +1.5/4/8s watchdog).
        this.triggerMutedAutoplayFallback();
        return;
      }

      const isFinalStep = stepIndex + 1 >= this.autoplayCheckDelaysMs.length;
      if (!isFinalStep) {
        // +1.5s: retry muted at live offset; +4s: fall back to startSeconds=0 because Chrome/YouTube
        // rejects non-zero startSeconds on cold muted autoplay without an inside-iframe gesture.
        this.reloadCurrentSlotMuted(stepIndex >= 1);
        this.startAutoplayWatchdog(stepIndex + 1, targetMs);
      } else {
        // +8s: exhausted bounded retries; surface "Tap to play" in the Now Bar.
        this.awaitingPlaybackForLoad = false;
        this.clearAutoplayTimer();
        this.emit({ status: 'blocked-autoplay', muted: true, needsUserPlay: true });
      }
    }, delayMs);
  }

  private clearAutoplayTimer(): void {
    if (this.autoplayTimer !== null) {
      clearTimeout(this.autoplayTimer);
      this.autoplayTimer = null;
    }
  }

  private clearAutoUnmuteTimers(): void {
    if (this.autoUnmuteTimer !== null) {
      clearTimeout(this.autoUnmuteTimer);
      this.autoUnmuteTimer = null;
    }
    if (this.autoUnmuteVerifyTimer !== null) {
      clearTimeout(this.autoUnmuteVerifyTimer);
      this.autoUnmuteVerifyTimer = null;
    }
    this.autoUnmuteVerifying = false;
  }

  /**
   * TT-G9 addendum: after muted recovery reaches PLAYING, attempt one-shot auto-unmute ~1s later
   * only if the user interacted this session (e.g. clicked Tune In) and startMuted is not enabled.
   */
  private scheduleAutoUnmute(): void {
    if (
      this.destroyed ||
      !this.player ||
      this.preferredStartMuted ||
      this.volume === 0 ||
      this.autoUnmuteAttempted ||
      this.autoUnmuteTimer !== null ||
      this.autoUnmuteVerifying ||
      !this.hadSessionGestureFn()
    ) {
      return;
    }

    this.autoUnmuteTimer = setTimeout(() => {
      this.autoUnmuteTimer = null;
      if (
        this.destroyed ||
        !this.player ||
        this.preferredStartMuted ||
        this.volume === 0 ||
        this.autoUnmuteAttempted ||
        !this.muted ||
        this.state.status !== 'blocked-autoplay'
      ) {
        return;
      }

      this.autoUnmuteAttempted = true;
      this.autoUnmuteVerifying = true;
      this.muted = false;
      this.player.unMute();
      this.player.setVolume?.(this.volume);
      this.emit({ status: 'playing', volume: this.volume, muted: false });

      this.autoUnmuteVerifyTimer = setTimeout(() => {
        this.autoUnmuteVerifyTimer = null;
        if (this.destroyed || !this.player || !this.autoUnmuteVerifying) return;
        this.autoUnmuteVerifying = false;

        const ytState = this.player.getPlayerState();
        const stillMuted = this.player.isMuted();
        if (ytState !== YTPlayerState.PLAYING || stillMuted) {
          this.rollbackAutoUnmute();
        } else {
          this.userUnmuted = true;
        }
      }, this.autoUnmuteVerifyMs);
    }, this.autoUnmuteDelayMs);
  }

  private rollbackAutoUnmute(): void {
    this.clearAutoUnmuteTimers();
    if (this.destroyed || !this.player) return;
    this.muted = true;
    this.player.setVolume?.(this.volume);
    this.player.mute();
    this.player.playVideo();
    this.emit({ status: 'blocked-autoplay', muted: true });
  }

  private handlePlayerStateChange(data: YTPlayerStateValue): void {
    if (this.destroyed) return;

    switch (data) {
      case YTPlayerState.PLAYING: {
        this.consecutiveErrors = 0;
        this.awaitingPlaybackForLoad = false;
        this.clearAutoplayTimer();
        this.player?.setVolume?.(this.volume);
        const wasBlockedAutoplay = this.state.status === 'blocked-autoplay';
        // Keep 'blocked-autoplay' until the user taps for sound or one-shot auto-unmute succeeds.
        this.emit({
          status: wasBlockedAutoplay ? 'blocked-autoplay' : 'playing',
          needsUserPlay: false,
          position: this.safeCurrentTime(),
          errorCode: undefined,
          errorMessage: undefined,
        });
        if (wasBlockedAutoplay) {
          this.scheduleAutoUnmute();
        }
        break;
      }
      case YTPlayerState.PAUSED:
        if (this.autoUnmuteVerifying) {
          this.rollbackAutoUnmute();
          break;
        }
        this.awaitingPlaybackForLoad = false;
        this.clearAutoplayTimer();
        this.clearAutoUnmuteTimers();
        if (this.state.status !== 'idle' && this.state.status !== 'error') {
          this.emit({ status: 'paused', position: this.safeCurrentTime() });
        }
        break;
      case YTPlayerState.BUFFERING:
        if (this.awaitingPlaybackForLoad) {
          this.sawBufferingForLoad = true;
        }
        if (this.state.status !== 'blocked-autoplay') {
          this.emit({ status: 'loading' });
        }
        break;
      case YTPlayerState.ENDED:
        this.awaitingPlaybackForLoad = false;
        this.clearAutoplayTimer();
        this.clearAutoUnmuteTimers();
        if (this.state.channelNumber > 0) {
          if (!this.canAutoplayNow()) {
            this.pendingRejoinOnVisible = true;
            this.emit({ status: 'paused' });
          } else {
            this.goLive();
          }
        }
        break;
      case YTPlayerState.UNSTARTED:
        if (this.autoUnmuteVerifying) {
          this.rollbackAutoUnmute();
          break;
        }
        if (
          this.awaitingPlaybackForLoad &&
          this.state.status === 'loading' &&
          !this.muted &&
          !this.muteFallbackAttemptedForLoad
        ) {
          this.unstartedCountForLoad += 1;
          // Chrome emits -1, 3, -1 when unmuted autoplay is blocked (ignore the initial -1 reset).
          if (this.sawBufferingForLoad || this.unstartedCountForLoad >= 2) {
            this.triggerMutedAutoplayFallback();
          }
        }
        break;
      case YTPlayerState.CUED:
      default:
        break;
    }
  }

  private handlePlayerError(errorCode: number): void {
    if (this.destroyed) return;
    this.awaitingPlaybackForLoad = false;
    this.clearAutoplayTimer();
    this.clearAutoUnmuteTimers();

    const failedVideoId = this.state.videoId;
    const channelNumber = this.state.channelNumber;
    console.warn('[couchwave:player] onError', errorCode, failedVideoId, channelNumber);

    if (failedVideoId && channelNumber > 0) {
      void this.reportErrorFn({
        videoId: failedVideoId,
        channelNumber,
        errorCode,
      });
    }

    if (errorCode === REFERRER_CONFIG_ERROR_CODE) {
      const message =
        'Video player configuration error (code 153). Please check referrer or privacy blocker settings.';
      this.emit({ status: 'error', errorCode, errorMessage: message, lastErrorVideoId: failedVideoId });
      this.onToast?.(message);
      return;
    }

    if (SKIPPABLE_ERROR_CODES.has(errorCode)) {
      this.consecutiveErrors += 1;
      if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
        this.emit({
          status: 'error',
          errorCode,
          errorMessage: `Can't play this channel right now (error ${errorCode}).`,
          lastErrorVideoId: failedVideoId,
        });
        return;
      }

      const skipMessage = `Skipped an unavailable video (error ${errorCode})`;
      this.emit({ errorCode, errorMessage: skipMessage, lastErrorVideoId: failedVideoId });
      this.onToast?.(skipMessage);

      const nextIndex = this.currentSlotIndex + 1;
      if (nextIndex < this.slots.length) {
        this.playSlot(nextIndex, 'live', 0, true);
        return;
      }

      void this.tune(channelNumber);
      return;
    }

    this.emit({
      status: 'error',
      errorCode,
      errorMessage: `Playback error (code ${errorCode}).`,
      lastErrorVideoId: failedVideoId,
    });
  }

  private safeCurrentTime(): number {
    if (!this.player) return this.state.position;
    try {
      const t = this.player.getCurrentTime();
      return Number.isFinite(t) && t >= 0 ? t : this.state.position;
    } catch {
      return this.state.position;
    }
  }

  private startPolling(): void {
    if (this.pollTimer !== null) return;
    this.pollTimer = setInterval(() => {
      if (this.destroyed || !this.player) return;
      if (
        this.state.status !== 'playing' &&
        this.state.status !== 'paused' &&
        this.state.status !== 'blocked-autoplay'
      ) {
        return;
      }
      if (!this.state.videoId) return;

      const position = this.safeCurrentTime();
      const nowMs = this.clock.now();
      const expectedSec = (nowMs - this.state.slotStart) / 1_000;
      const rawBehind = Math.max(0, Math.round(expectedSec - position));
      const behindLiveSec =
        this.state.mode === 'live' && rawBehind <= LIVE_DRIFT_TOLERANCE_SEC ? 0 : rawBehind;

      if (
        Math.floor(position) !== Math.floor(this.state.position) ||
        behindLiveSec !== this.state.behindLiveSec
      ) {
        this.emit({ position, behindLiveSec });
      }
    }, this.pollIntervalMs);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    this.awaitingPlaybackForLoad = false;
    this.clearAutoplayTimer();
    this.clearAutoUnmuteTimers();
    this.clearHiddenPauseTimer();

    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.intersectionObserver) {
      this.intersectionObserver.disconnect();
      this.intersectionObserver = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (this.ownsClock) {
      this.clock.stop();
    }
    if (this.player) {
      const iframe = this.player.getIframe?.();
      try {
        this.player.destroy();
      } catch {
        // Ignore teardown errors if the iframe was already detached.
      }
      if (iframe && this.container && iframe.parentNode === this.container) {
        iframe.remove?.();
      }
      this.player = null;
    }
    this.playerReady = false;
    this.mountNode?.remove?.();
    this.mountNode = null;
    this.observedElement = null;
    this.container = null;
    this.subscribers.clear();
  }
}

export function createPlayerEngine(options?: PlayerEngineOptions): CouchWavePlayerEngine {
  return new CouchWavePlayerEngine(options);
}

import type { TimeResponse } from '../../shared/contract';
import { computeOffset, serverTime } from '../../shared/time';

export const DEFAULT_SYNC_INTERVAL_MS = 10 * 60 * 1_000;

export interface ServerClockOptions {
  endpoint?: string;
  syncIntervalMs?: number;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  perfNowFn?: () => number;
}

/**
 * Maintains server-time offset using GET /api/time with half-RTT compensation (MVP.md §6.3).
 * Re-syncs every 10 minutes and on tab focus/visibility.
 */
export class ServerClock {
  private readonly endpoint: string;
  private readonly syncIntervalMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private readonly perfNowFn: () => number;

  private offsetMs = 0;
  private synced = false;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<number> | null = null;
  private started = false;

  private readonly handleFocus = () => {
    void this.sync();
  };

  private readonly handleVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      void this.sync();
    }
  };

  constructor(options: ServerClockOptions = {}) {
    this.endpoint = options.endpoint ?? '/api/time';
    this.syncIntervalMs = options.syncIntervalMs ?? DEFAULT_SYNC_INTERVAL_MS;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.perfNowFn =
      options.perfNowFn ??
      (() => (typeof performance !== 'undefined' ? performance.now() : this.nowFn()));
  }

  getOffset(): number {
    return this.offsetMs;
  }

  isSynced(): boolean {
    return this.synced;
  }

  now(): number {
    return serverTime(this.offsetMs, this.nowFn());
  }

  async sync(): Promise<number> {
    if (this.inFlight) return this.inFlight;

    this.inFlight = (async () => {
      try {
        const p0 = this.perfNowFn();
        const res = await this.fetchFn(this.endpoint, { cache: 'no-store' });
        const p1 = this.perfNowFn();
        if (!res.ok) {
          return this.offsetMs;
        }
        const data = (await res.json()) as Partial<TimeResponse>;
        if (typeof data.now !== 'number' || !Number.isFinite(data.now)) {
          return this.offsetMs;
        }
        const rttMs = Math.max(0, p1 - p0);
        this.offsetMs = computeOffset(data.now, rttMs, this.nowFn());
        this.synced = true;
      } catch {
        // Keep last known offset (or 0 on initial failure); next scheduled sync will retry.
      } finally {
        this.inFlight = null;
      }
      return this.offsetMs;
    })();

    return this.inFlight;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.sync();

    this.timerId = setInterval(() => {
      void this.sync();
    }, this.syncIntervalMs);

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', this.handleFocus);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibility);
    }
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;

    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', this.handleFocus);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }
  }
}

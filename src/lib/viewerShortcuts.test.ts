import { afterEach, describe, expect, it, vi } from 'vitest';
import { lastChannel, recordTune, scheduleSleepExpiry, surpriseChannel } from './viewerShortcuts';

describe('viewer shortcuts', () => {
  afterEach(() => vi.useRealTimers());

  it('chooses among all other channels, including mixes', () => {
    expect(surpriseChannel([100, 101, 200], 101, () => 0)).toBe(100);
    expect(surpriseChannel([100, 101, 200], 101, () => 0.99)).toBe(200);
    expect(surpriseChannel([101], 101)).toBeUndefined();
    expect(surpriseChannel([], 101)).toBeUndefined();
  });

  it('toggles the last available channel and ignores the current channel', () => {
    const first = recordTune([], 101, 100);
    expect(lastChannel(first, 100, [100, 101])).toBe(101);
    const second = recordTune(first, 100, 101);
    expect(lastChannel(second, 101, [100, 101])).toBe(100);
    expect(lastChannel(second, 101, [101])).toBeUndefined();
  });

  it('expires once at the deadline and can be cancelled', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const expire = vi.fn();
    scheduleSleepExpiry(15 * 60_000, expire);
    vi.advanceTimersByTime(15 * 60_000 - 1);
    expect(expire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(expire).toHaveBeenCalledOnce();
    const cancel = scheduleSleepExpiry(Date.now() + 1000, expire);
    cancel();
    vi.advanceTimersByTime(1000);
    expect(expire).toHaveBeenCalledOnce();
  });
});

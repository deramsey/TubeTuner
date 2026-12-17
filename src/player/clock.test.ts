import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerClock } from './clock';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('ServerClock (MVP.md §6.3)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('computes offset using half-RTT compensation', async () => {
    let perf = 1_000;
    let wall = 10_000;
    const fetchFn = vi.fn<typeof fetch>(async () => {
      perf += 200; // 200ms RTT
      wall += 200; // client wall clock at receive = 10_200
      return jsonResponse({ now: 15_000 });
    });

    const clock = new ServerClock({
      fetchFn,
      nowFn: () => wall,
      perfNowFn: () => perf,
    });

    const offset = await clock.sync();
    // 15_000 + 200/2 - 10_200 = 4_900
    expect(offset).toBe(4_900);
    expect(clock.isSynced()).toBe(true);
    expect(clock.now()).toBe(15_100);
  });

  it('deduplicates concurrent sync calls', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => jsonResponse({ now: 5_000 }));
    const clock = new ServerClock({ fetchFn, nowFn: () => 5_000, perfNowFn: () => 0 });

    const [a, b, c] = await Promise.all([clock.sync(), clock.sync(), clock.sync()]);
    expect(a).toBe(0);
    expect(b).toBe(0);
    expect(c).toBe(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('keeps last known offset when sync fails', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ now: 20_000 }))
      .mockResolvedValueOnce(jsonResponse({ error: 'boom' }, 503))
      .mockRejectedValueOnce(new TypeError('offline'));

    const clock = new ServerClock({ fetchFn, nowFn: () => 18_000, perfNowFn: () => 0 });
    await clock.sync();
    expect(clock.getOffset()).toBe(2_000);

    await clock.sync();
    expect(clock.getOffset()).toBe(2_000);

    await clock.sync();
    expect(clock.getOffset()).toBe(2_000);
  });

  it('re-syncs on interval and stops cleanly', async () => {
    vi.useFakeTimers();
    let serverNow = 1_000;
    const fetchFn = vi.fn<typeof fetch>(async () => {
      serverNow += 100;
      return jsonResponse({ now: serverNow });
    });

    const clock = new ServerClock({
      fetchFn,
      syncIntervalMs: 600_000,
      nowFn: () => 1_000,
      perfNowFn: () => 0,
    });

    clock.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(600_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    clock.stop();
    await vi.advanceTimersByTimeAsync(1_200_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

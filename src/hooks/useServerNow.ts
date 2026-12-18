import { useCallback, useEffect, useState } from 'react';
import type { TimeResponse } from '../../shared/contract';
import { ServerClock } from '../player/clock';

export function useServerNow(fixtures: boolean, enabled = true): {
  now: number;
  error: Error | null;
  synced: boolean;
  retry: () => void;
  clock: ServerClock;
} {
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<Error | null>(null);
  const [clock] = useState(() => new ServerClock({
    fetchFn: async (input, init) => {
      try {
        const response = await fetch(input, init);
        if (!response.ok) throw new Error(`Could not sync server time (HTTP ${response.status})`);
        const data = await response.clone().json() as Partial<TimeResponse>;
        if (typeof data.now !== 'number' || !Number.isFinite(data.now)) throw new Error('The server returned an invalid time');
        setError(null);
        return response;
      } catch (reason) {
        setError(reason instanceof Error ? reason : new Error('Could not sync server time'));
        throw reason;
      }
    },
  }));
  const retry = useCallback(() => {
    setError(null);
    void clock.sync();
  }, [clock]);

  useEffect(() => {
    if (!enabled) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    if (!fixtures) clock.start();
    return () => {
      window.clearInterval(interval);
      if (!fixtures) clock.stop();
    };
  }, [clock, enabled, fixtures]);

  return {
    now: fixtures ? now : now + clock.getOffset(),
    error: fixtures ? null : error,
    synced: fixtures || (enabled && clock.isSynced() && !error),
    retry,
    clock,
  };
}

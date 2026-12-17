import { useCallback, useEffect, useState } from 'react';
import type { TimeResponse } from '../../shared/contract';
import { apiJson } from '../lib/api';

export function useServerNow(fixtures: boolean): {
  now: number;
  error: Error | null;
  synced: boolean;
  retry: () => void;
} {
  const [now, setNow] = useState(() => Date.now());
  const [syncResult, setSyncResult] = useState<{
    generation: number;
    offset: number;
    error: Error | null;
  } | null>(null);
  const [generation, setGeneration] = useState(0);
  const retry = useCallback(() => setGeneration((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    const tick = () => setNow(Date.now());
    const tickInterval = window.setInterval(tick, 1000);
    if (fixtures) {
      return () => {
        active = false;
        window.clearInterval(tickInterval);
      };
    }

    const sync = async () => {
      try {
        const before = Date.now();
        const response = await apiJson<TimeResponse>('/api/time', { cache: 'no-store' });
        const roundTrip = Date.now() - before;
        if (active) {
          setSyncResult({
            generation,
            offset: response.now + roundTrip / 2 - Date.now(),
            error: null,
          });
        }
      } catch (reason) {
        if (active) {
          setSyncResult({
            generation,
            offset: 0,
            error: reason instanceof Error ? reason : new Error('Could not sync server time'),
          });
        }
      }
    };

    void sync();
    const interval = window.setInterval(() => { void sync(); }, 10 * 60 * 1000);
    const onFocus = () => { void sync(); };
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.clearInterval(tickInterval);
      window.removeEventListener('focus', onFocus);
    };
  }, [fixtures, generation]);

  const currentSync = syncResult?.generation === generation ? syncResult : null;
  return {
    now: now + (fixtures ? 0 : (currentSync?.offset ?? 0)),
    error: fixtures ? null : (currentSync?.error ?? null),
    synced: fixtures || Boolean(currentSync && !currentSync.error),
    retry,
  };
}

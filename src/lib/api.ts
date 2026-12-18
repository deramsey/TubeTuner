import { useCallback, useEffect, useState } from 'react';
import type { ApiError } from '../../shared/contract';

export class ApiRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function responseFor(path: string, init: RequestInit = {}): Promise<Response> {
  // Cloudflare's Browser Cache TTL can stretch our max-age=0 to hours; always revalidate so new
  // channels show up immediately (the edge cache, keyed by lineup revision, still absorbs the load).
  const response = await fetch(path, {
    cache: 'no-cache',
    ...init,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      ...init.headers,
    },
  });
  if (response.ok) return response;

  let message = `Request failed (HTTP ${response.status})`;
  let code: string | undefined;
  try {
    const body = await response.json() as ApiError;
    if (body.error?.message) message = body.error.message;
    if (body.error?.code) code = body.error.code;
  } catch {
    // Keep the HTTP status message when an error response is not JSON.
  }
  throw new ApiRequestError(message, response.status, code);
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await responseFor(path, init);
  try {
    return await response.json() as T;
  } catch {
    throw new Error(`The server returned an invalid response for ${path}`);
  }
}

export async function apiRequest(path: string, init: RequestInit = {}): Promise<void> {
  await responseFor(path, init);
}

export function jsonBody(method: string, value: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  };
}

interface Resource<T> {
  data: T | null;
  error: Error | null;
  loading: boolean;
  refresh: () => void;
}

export function useApiResource<T>(path: string, enabled = true): Resource<T> {
  const [result, setResult] = useState<{
    key: string;
    data: T | null;
    error: Error | null;
  } | null>(null);
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => setGeneration((value) => value + 1), []);
  const key = JSON.stringify([path, generation]);

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    apiJson<T>(path, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setResult({ key, data: result, error: null });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        setResult({
          key,
          data: null,
          error: reason instanceof Error ? reason : new Error('The request failed'),
        });
      }
    });

    return () => controller.abort();
  }, [enabled, key, path]);

  const current = result?.key === key ? result : null;
  return {
    data: enabled ? (current?.data ?? null) : null,
    error: enabled ? (current?.error ?? null) : null,
    loading: enabled && !current,
    refresh,
  };
}

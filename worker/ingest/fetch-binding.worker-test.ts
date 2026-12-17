import { afterEach, describe, expect, it, vi } from 'vitest';
import { YouTubeClient } from '../youtube';
import { runScheduledIngest, runScheduledRefresh } from './ingest';

// Regression: the Workers runtime throws "Illegal invocation" when the global fetch is stored on an object
// and called as a method (`this.fetchFn(...)`). The scheduled entry points must not pass bare `fetch`.
function strictFetch(this: unknown, ..._args: unknown[]): Promise<Response> {
  if (this !== undefined && this !== globalThis) {
    throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
  }
  return Promise.resolve(Response.json({ items: [], pageInfo: {} }));
}

afterEach(() => vi.unstubAllGlobals());

describe('fetch binding in scheduled entry points', () => {
  it('YouTubeClient default fetch survives method-style calls', async () => {
    vi.stubGlobal('fetch', strictFetch);
    const quota = { reserve: async () => {}, refund: async () => {} } as never;
    const client = new YouTubeClient({ apiKey: 'k', quota });
    await expect(client.listUploads('UU1', undefined)).resolves.toBeDefined();
  });

  it('runScheduledIngest/Refresh default fetchFn is safe when called as a method', async () => {
    vi.stubGlobal('fetch', strictFetch);
    for (const run of [runScheduledIngest, runScheduledRefresh]) {
      // No API key => early return; the point is the DEFAULT parameter must be a wrapper, not bare fetch.
      expect(run.toString()).not.toMatch(/fetchFn\s*=\s*fetch\s*[,)]/);
    }
  });
});

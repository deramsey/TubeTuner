/// <reference types="@cloudflare/vitest-pool-workers/types" />
import {
  applyD1Migrations,
  createExecutionContext,
  createScheduledController,
  env,
  type D1Migration,
} from 'cloudflare:test';
import { expect, test, vi } from 'vitest';
import type { Bindings } from '../env';
import worker from '../index';

const baseEnv = env as typeof env & Bindings & { TEST_MIGRATIONS: D1Migration[] };
const ORIGIN = 'https://example.test';
const CHANNEL_ID = 'UCTestCreator00000000001';
const UPLOADS_ID = 'UUTestCreator00000000001';

function makeVideo(id: string, embeddable = true) {
  return {
    id,
    snippet: {
      channelId: CHANNEL_ID,
      title: `Video ${id}`,
      description: 'Test episode',
      publishedAt: '2026-12-10T00:00:00Z',
      thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } },
      liveBroadcastContent: 'none',
    },
    contentDetails: { duration: 'PT12M00S' },
    status: {
      embeddable,
      privacyStatus: 'public',
      uploadStatus: 'processed',
      madeForKids: false,
    },
  };
}

async function loginCookie(testEnv: Bindings): Promise<string> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: JSON.stringify({ token: testEnv.ADMIN_TOKEN }),
    }),
    testEnv,
    ctx,
  );
  expect(res.status).toBe(204);
  const raw = res.headers.get('set-cookie') ?? '';
  return raw.split(';')[0]!;
}

test('TT-G5: resolve -> save -> refresh-now -> cron ingest -> live -> flagged recheck', async () => {
  const db = baseEnv.DB;
  await applyD1Migrations(db, baseEnv.TEST_MIGRATIONS);

  await db
    .prepare("INSERT INTO genres (slug, name, color, icon, number_block) VALUES ('science', 'Science', '#22D3EE', 'atom', 100)")
    .run();

  // Without YOUTUBE_API_KEY, resolve returns 503 RESOLVER_UNAVAILABLE
  const noKeyEnv: Bindings = { ...baseEnv, YOUTUBE_API_KEY: undefined };
  const cookie = await loginCookie(noKeyEnv);
  const missingKeyRes = await worker.fetch(
    new Request(`${ORIGIN}/api/admin/channels/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie },
      body: JSON.stringify({ input: 'https://www.youtube.com/@testcreator' }),
    }),
    noKeyEnv,
    createExecutionContext(),
  );
  expect(missingKeyRes.status).toBe(503);
  expect(await missingKeyRes.json()).toMatchObject({ error: { code: 'RESOLVER_UNAVAILABLE' } });

  // Seed an older pending channel to prove refresh-now prioritizes our new channel
  const now = Date.now();
  await db
    .prepare(
      `INSERT INTO channels (id, number, title, uploads_playlist_id, primary_genre, created_at, updated_at)
       VALUES ('UCOlderChannel0000000001', 101, 'Older', 'UUOlderChannel0000000001', 'science', ?, ?)`,
    )
    .bind(now - 1_000_000, now - 1_000_000)
    .run();

  const videoIds = Array.from({ length: 25 }, (_, i) => `ttg5vid_${String(i).padStart(3, '0')}`);
  const disabledIds = new Set<string>();

  const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/channels')) {
      return Response.json({
        items: [
          {
            id: CHANNEL_ID,
            snippet: {
              title: 'Test Creator',
              customUrl: '@testcreator',
              thumbnails: { high: { url: 'https://yt3.ggpht.com/avatar.jpg' } },
            },
            contentDetails: { relatedPlaylists: { uploads: UPLOADS_ID } },
            status: { madeForKids: false },
          },
        ],
      });
    }
    if (url.pathname.endsWith('/playlistItems')) {
      expect(url.searchParams.get('playlistId')).toBe(UPLOADS_ID);
      return Response.json({
        items: videoIds.map((id, idx) => ({
          id: `item_${idx}`,
          contentDetails: {
            videoId: id,
            videoPublishedAt: '2026-12-10T00:00:00Z',
          },
        })),
      });
    }
    if (url.pathname.endsWith('/videos')) {
      const ids = (url.searchParams.get('id') ?? '').split(',').filter(Boolean);
      return Response.json({
        items: ids.map((id) => makeVideo(id, !disabledIds.has(id))),
      });
    }
    throw new Error(`Unexpected upstream fetch: ${url}`);
  });

  const liveEnv: Bindings = {
    ...baseEnv,
    YOUTUBE_API_KEY: 'synthetic-live-key',
    INGEST_BATCH_SIZE: '1',
    MIN_ELIGIBLE_VIDEOS: '25',
    MAX_VIDEOS_PER_CHANNEL: '500',
    REGION: 'US',
    MIN_DURATION_SEC: '181',
    MAX_DURATION_SEC: '7200',
  };
  const cronCtx = createExecutionContext() as Parameters<typeof worker.scheduled>[2];

  try {
    // 1. Resolve preview
    const resolveRes = await worker.fetch(
      new Request(`${ORIGIN}/api/admin/channels/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie },
        body: JSON.stringify({ input: 'https://www.youtube.com/@testcreator' }),
      }),
      liveEnv,
      createExecutionContext(),
    );
    expect(resolveRes.status).toBe(200);
    const preview = await resolveRes.json<{ id: string; title: string }>();
    expect(preview).toMatchObject({ id: CHANNEL_ID, title: 'Test Creator' });

    // 2. Save channel
    const createRes = await worker.fetch(
      new Request(`${ORIGIN}/api/admin/channels`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie },
        body: JSON.stringify({
          channelId: CHANNEL_ID,
          number: 102,
          primaryGenre: 'science',
          genres: ['science'],
        }),
      }),
      liveEnv,
      createExecutionContext(),
    );
    expect(createRes.status).toBe(201);
    expect(await createRes.json()).toMatchObject({ id: CHANNEL_ID, status: 'pending' });

    // 3. Queue refresh-now
    const refreshRes = await worker.fetch(
      new Request(`${ORIGIN}/api/admin/channels/${CHANNEL_ID}/refresh`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: cookie },
      }),
      liveEnv,
      createExecutionContext(),
    );
    expect(refreshRes.status).toBe(202);
    expect(
      await db.prepare('SELECT channel_id FROM channel_refresh_requests').all<{ channel_id: string }>(),
    ).toMatchObject({ results: [{ channel_id: CHANNEL_ID }] });

    // 4. Scheduled ingest prioritizes queued channel, completes, transitions pending -> live, dequeues
    await worker.scheduled(
      createScheduledController({ cron: '*/10 * * * *', scheduledTime: Date.now() }),
      liveEnv,
      cronCtx,
    );

    const listRes = await worker.fetch(
      new Request(`${ORIGIN}/api/admin/channels`, { headers: { Cookie: cookie } }),
      liveEnv,
      createExecutionContext(),
    );
    const channels = await listRes.json<Array<{ id: string; status: string; eligibleCount: number }>>();
    const ours = channels.find((c) => c.id === CHANNEL_ID);
    const older = channels.find((c) => c.id === 'UCOlderChannel0000000001');
    expect(ours).toMatchObject({ status: 'live', eligibleCount: 25 });
    expect(older).toMatchObject({ status: 'pending', eligibleCount: 0 });
    expect(await db.prepare('SELECT COUNT(*) AS c FROM channel_refresh_requests').first('c')).toBe(0);

    // 5. Report a video as non-embeddable, then trigger manual refresh -> flagged video deleted & status updated
    const badId = videoIds[0]!;
    disabledIds.add(badId);
    const reportRes = await worker.fetch(
      new Request(`${ORIGIN}/api/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': '198.51.100.10' },
        body: JSON.stringify({ videoId: badId, channelNumber: 102, errorCode: 150 }),
      }),
      liveEnv,
      createExecutionContext(),
    );
    expect(reportRes.status).toBe(204);

    await worker.fetch(
      new Request(`${ORIGIN}/api/admin/channels/${CHANNEL_ID}/refresh`, {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: cookie },
      }),
      liveEnv,
      createExecutionContext(),
    );
    await worker.scheduled(
      createScheduledController({ cron: '*/10 * * * *', scheduledTime: Date.now() }),
      liveEnv,
      cronCtx,
    );

    expect(await db.prepare('SELECT id FROM videos WHERE id = ?').bind(badId).first()).toBeNull();
    expect(await db.prepare('SELECT status, eligible_count FROM channels WHERE id = ?').bind(CHANNEL_ID).first()).toEqual({
      status: 'insufficient',
      eligible_count: 24,
    });
  } finally {
    upstream.mockRestore();
  }
});

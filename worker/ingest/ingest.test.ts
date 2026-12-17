import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error node:sqlite is built into Node 22.5+ and tsconfig.worker.json omits @types/node
import { DatabaseSync } from 'node:sqlite';
import { MemoryQuotaLedger, YouTubeClient } from '../youtube';
import { makeRawVideo } from '../youtube/fixtures';
import { computeBackoffMs, MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE, resolveIngestConfig } from './config';
import { getChannelRow } from './db';
import { ingestTick, refreshTick } from './ingest';

const SCHEMA_SQL = `
CREATE TABLE genres (
  slug TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL,
  number_block INTEGER NOT NULL UNIQUE, sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE channels (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  handle TEXT, title TEXT NOT NULL, avatar_url TEXT,
  uploads_playlist_id TEXT NOT NULL,
  primary_genre TEXT NOT NULL REFERENCES genres(slug),
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  eligible_count INTEGER NOT NULL DEFAULT 0,
  ingest_cursor TEXT,
  last_ingested_at INTEGER, last_refreshed_at INTEGER,
  last_attempt_at INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE videos (
  id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  title TEXT NOT NULL, thumbnail_url TEXT, duration_sec INTEGER NOT NULL,
  published_at INTEGER, eligible INTEGER NOT NULL, exclude_reason TEXT,
  report_count INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER NOT NULL
);
CREATE TABLE ingest_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, channel_id TEXT,
  job TEXT NOT NULL, units INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL, message TEXT
);
CREATE TABLE quota_ledger ( day TEXT PRIMARY KEY, units INTEGER NOT NULL DEFAULT 0 );
CREATE TABLE lineup_revision ( id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL DEFAULT 0 );
INSERT INTO lineup_revision (id) VALUES (1);
CREATE TABLE channel_refresh_requests (
  channel_id TEXT PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
  requested_at INTEGER NOT NULL
);
`;

function createSqliteD1(): { db: D1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec(SCHEMA_SQL);
  raw.exec(
    `INSERT INTO genres (slug, name, color, icon, number_block) VALUES ('science', 'Science', '#22D3EE', 'flask', 100)`,
  );

  const makeStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...args: unknown[]) {
      // Enforce D1's 100 bound parameter limit in tests
      if (args.length > 100) {
        throw new Error(`D1 limit exceeded: ${args.length} bound parameters`);
      }
      return makeStmt(sql, args);
    },
    async first<T>() {
      const stmt = raw.prepare(sql);
      const row = stmt.get(...bound);
      return (row ?? null) as T | null;
    },
    async all<T>() {
      const stmt = raw.prepare(sql);
      const results = stmt.all(...bound) as T[];
      return { success: true, results, meta: { changes: 0 } };
    },
    async run() {
      const stmt = raw.prepare(sql);
      const info = stmt.run(...bound) as { changes: number | bigint };
      return { success: true, results: [], meta: { changes: Number(info.changes) } };
    },
  });

  const db = {
    prepare: (sql: string) => makeStmt(sql),
    async batch(stmts: Array<ReturnType<typeof makeStmt>>) {
      const out = [];
      for (const s of stmts) {
        if (/^\s*SELECT/i.test(s.sql)) {
          out.push(await s.all());
        } else {
          out.push(await s.run());
        }
      }
      return out;
    },
  } as unknown as D1Database;

  return { db, raw };
}

function seedChannel(raw: DatabaseSync, id: string, number: number, now: number, lastIngestedAt: number | null = null) {
  raw
    .prepare(
      `INSERT INTO channels (id, number, handle, title, uploads_playlist_id, primary_genre, enabled, status, eligible_count, last_ingested_at, last_refreshed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'science', 1, 'pending', 0, ?, ?, ?, ?)`,
    )
    .run(id, number, `@ch${number}`, `Channel ${number}`, `UU${id.slice(2)}`, lastIngestedAt, lastIngestedAt, now, now);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('worker/ingest (TT-G3)', () => {
  const BASE_NOW = Date.parse('2026-12-17T12:00:00Z');

  it('performs resumable multi-page backfill and transitions pending -> live', async () => {
    const { db, raw } = createSqliteD1();
    const chId = 'UC0000000000000000000101';
    seedChannel(raw, chId, 101, BASE_NOW);

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlistItems')) {
        const token = url.searchParams.get('pageToken');
        if (!token) {
          return jsonResponse({
            nextPageToken: 'PAGE2',
            items: [
              { id: '1', contentDetails: { videoId: 'vid01', videoPublishedAt: '2026-12-10T00:00:00Z' } },
              { id: '2', contentDetails: { videoId: 'vid02', videoPublishedAt: '2026-12-09T00:00:00Z' } },
            ],
          });
        }
        return jsonResponse({
          items: [
            { id: '3', contentDetails: { videoId: 'vid03', videoPublishedAt: '2026-12-08T00:00:00Z' } },
            { id: '4', contentDetails: { videoId: 'short1', videoPublishedAt: '2026-12-07T00:00:00Z' } },
          ],
        });
      }
      if (url.pathname.endsWith('/videos')) {
        const ids = (url.searchParams.get('id') ?? '').split(',');
        return jsonResponse({
          items: ids.map((id) =>
            makeRawVideo({
              id,
              snippet: { channelId: chId, title: id, liveBroadcastContent: 'none' },
              contentDetails: { duration: id === 'short1' ? 'PT30S' : 'PT15M' },
            }),
          ),
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, quota: new MemoryQuotaLedger(100) });
    const config = resolveIngestConfig({}, { maxPagesPerTick: 1, minEligibleVideos: 3, now: () => BASE_NOW });

    // Tick 1: fetches page 1 only, stays pending with cursor PAGE2
    const tick1 = await ingestTick(db, client, config);
    expect(tick1.channelsProcessed).toHaveLength(1);
    expect(tick1.channelsProcessed[0]).toMatchObject({
      mode: 'backfill',
      pagesFetched: 1,
      videosChecked: 2,
      totalEligible: 2,
      completed: false,
      nextCursor: 'PAGE2',
      status: 'pending',
    });

    // Tick 2: resumes PAGE2, completes, transitions to live (3 eligible >= 3)
    const tick2 = await ingestTick(db, client, config);
    expect(tick2.channelsProcessed[0]).toMatchObject({
      mode: 'backfill',
      pagesFetched: 1,
      videosChecked: 2,
      totalEligible: 3,
      completed: true,
      nextCursor: null,
      status: 'live',
    });

    const row = await getChannelRow(db, chId);
    expect(row?.status).toBe('live');
    expect(row?.eligible_count).toBe(3);
    expect(row?.ingest_cursor).toBeNull();
    expect(row?.last_ingested_at).toBe(BASE_NOW);
  });

  it('marks channel insufficient when backfill completes below minEligibleVideos', async () => {
    const { db, raw } = createSqliteD1();
    const chId = 'UC0000000000000000000102';
    seedChannel(raw, chId, 102, BASE_NOW);

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({
          items: [{ id: '1', contentDetails: { videoId: 'only1', videoPublishedAt: '2026-12-10T00:00:00Z' } }],
        });
      }
      return jsonResponse({
        items: [makeRawVideo({ id: 'only1', snippet: { channelId: chId, title: 'Only', liveBroadcastContent: 'none' } })],
      });
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn });
    const config = resolveIngestConfig({}, { minEligibleVideos: 5, now: () => BASE_NOW });
    const res = await ingestTick(db, client, config);
    expect(res.channelsProcessed[0]?.status).toBe('insufficient');
    expect(res.channelsProcessed[0]?.completed).toBe(true);
  });

  it('stops incremental ingest when reaching a known video older than last_ingested_at', async () => {
    const { db, raw } = createSqliteD1();
    const chId = 'UC0000000000000000000103';
    const lastIngest = BASE_NOW - 2 * MS_PER_DAY;
    seedChannel(raw, chId, 103, BASE_NOW - 10 * MS_PER_DAY, lastIngest);
    raw
      .prepare(
        `INSERT INTO videos (id, channel_id, title, duration_sec, published_at, eligible, last_checked_at)
         VALUES ('oldVid', ?, 'Old', 600, ?, 1, ?)`,
      )
      .run(chId, lastIngest - MS_PER_DAY, lastIngest);

    const fetchedVideoIds: string[] = [];
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({
          nextPageToken: 'SHOULD_NOT_FETCH',
          items: [
            { id: '1', contentDetails: { videoId: 'newVid', videoPublishedAt: new Date(BASE_NOW - MS_PER_DAY).toISOString() } },
            { id: '2', contentDetails: { videoId: 'oldVid', videoPublishedAt: new Date(lastIngest - MS_PER_DAY).toISOString() } },
            { id: '3', contentDetails: { videoId: 'veryOld', videoPublishedAt: new Date(lastIngest - 5 * MS_PER_DAY).toISOString() } },
          ],
        });
      }
      const ids = (url.searchParams.get('id') ?? '').split(',');
      fetchedVideoIds.push(...ids);
      return jsonResponse({
        items: ids.map((id) => makeRawVideo({ id, snippet: { channelId: chId, title: id, liveBroadcastContent: 'none' } })),
      });
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn });
    const config = resolveIngestConfig({}, { minEligibleVideos: 2, now: () => BASE_NOW });
    const res = await ingestTick(db, client, config);

    expect(res.channelsProcessed[0]?.mode).toBe('incremental');
    expect(res.channelsProcessed[0]?.pagesFetched).toBe(1);
    expect(fetchedVideoIds).toEqual(['newVid']);
    expect(res.channelsProcessed[0]?.completed).toBe(true);
    expect(res.channelsProcessed[0]?.status).toBe('live');
  });

  it('saves cursor and stops cleanly on quota exhaustion without marking channel error', async () => {
    const { db, raw } = createSqliteD1();
    const chId = 'UC0000000000000000000104';
    seedChannel(raw, chId, 104, BASE_NOW);

    // Allow only 2 units (enough for page 1 playlistItems + videos, not page 2)
    const quota = new MemoryQuotaLedger(2);
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({
          nextPageToken: 'RESUME_HERE',
          items: [{ id: '1', contentDetails: { videoId: 'v1', videoPublishedAt: '2026-12-10T00:00:00Z' } }],
        });
      }
      return jsonResponse({
        items: [makeRawVideo({ id: 'v1', snippet: { channelId: chId, title: 'v1', liveBroadcastContent: 'none' } })],
      });
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, quota });
    const config = resolveIngestConfig({}, { maxPagesPerTick: 5, minEligibleVideos: 5, now: () => BASE_NOW });
    const res = await ingestTick(db, client, config);

    expect(res.quotaExhausted).toBe(true);
    expect(res.channelsProcessed[0]?.status).toBe('pending');
    expect(res.channelsProcessed[0]?.nextCursor).toBe('RESUME_HERE');

    const row = await getChannelRow(db, chId);
    expect(row?.ingest_cursor).toBe('RESUME_HERE');
    expect(row?.status).toBe('pending');
  });

  it('refreshTick deletes >30-day expired rows, rechecks stale & flagged videos, and removes private/non-embeddable', async () => {
    const { db, raw } = createSqliteD1();
    const chId = 'UC0000000000000000000105';
    seedChannel(raw, chId, 105, BASE_NOW - 40 * MS_PER_DAY, BASE_NOW - 26 * MS_PER_DAY);

    const insertVid = raw.prepare(
      `INSERT INTO videos (id, channel_id, title, duration_sec, published_at, eligible, report_count, last_checked_at)
       VALUES (?, ?, ?, 600, ?, 1, ?, ?)`,
    );
    insertVid.run('expired31d', chId, 'Expired', BASE_NOW - 50 * MS_PER_DAY, 0, BASE_NOW - 31 * MS_PER_DAY);
    insertVid.run('stale26d_ok', chId, 'Stale OK', BASE_NOW - 40 * MS_PER_DAY, 0, BASE_NOW - 26 * MS_PER_DAY);
    insertVid.run('stale26d_deleted', chId, 'Deleted', BASE_NOW - 40 * MS_PER_DAY, 0, BASE_NOW - 26 * MS_PER_DAY);
    insertVid.run('flagged_noembed', chId, 'NoEmbed', BASE_NOW - 5 * MS_PER_DAY, 3, BASE_NOW - 1 * MS_PER_DAY);
    insertVid.run('fresh_ok', chId, 'Fresh', BASE_NOW - 1 * MS_PER_DAY, 0, BASE_NOW - 1 * MS_PER_DAY);

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/videos')) {
        return jsonResponse({
          items: [
            makeRawVideo({ id: 'stale26d_ok', snippet: { channelId: chId, title: 'Stale OK Updated', liveBroadcastContent: 'none' } }),
            makeRawVideo({
              id: 'flagged_noembed',
              snippet: { channelId: chId, title: 'NoEmbed', liveBroadcastContent: 'none' },
              status: { embeddable: false, privacyStatus: 'public', uploadStatus: 'processed' },
            }),
            // stale26d_deleted omitted (removed/private)
          ],
        });
      }
      if (url.pathname.endsWith('/channels')) {
        return jsonResponse({
          items: [
            {
              id: chId,
              snippet: { title: 'Channel 105', customUrl: '@ch105' },
              contentDetails: { relatedPlaylists: { uploads: `UU${chId.slice(2)}` } },
            },
          ],
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn });
    const config = resolveIngestConfig({}, { minEligibleVideos: 2, now: () => BASE_NOW });
    const res = await refreshTick(db, client, config);

    expect(res.expiredDeleted).toBe(1);
    expect(res.videosChecked).toBe(3); // flagged_noembed, stale26d_ok, stale26d_deleted
    expect(res.videosUpdated).toBe(1);
    expect(res.videosDeleted).toBe(2); // deleted + non-embeddable
    expect(res.channelsRefreshed).toBe(1);

    const remaining = raw
      .prepare('SELECT id, title, last_checked_at FROM videos ORDER BY id')
      .all() as Array<{ id: string; title: string; last_checked_at: number }>;
    expect(remaining.map((r) => r.id)).toEqual(['fresh_ok', 'stale26d_ok']);
    expect(remaining[1]?.title).toBe('Stale OK Updated');
    expect(remaining[1]?.last_checked_at).toBe(BASE_NOW);

    const ch = await getChannelRow(db, chId);
    expect(ch?.eligible_count).toBe(2);
    expect(ch?.status).toBe('live');
  });

  it('refreshTick still deletes >30-day expired videos when quota is 0', async () => {
    const { db, raw } = createSqliteD1();
    const chId = 'UC0000000000000000000106';
    seedChannel(raw, chId, 106, BASE_NOW - 40 * MS_PER_DAY, BASE_NOW - 2 * MS_PER_DAY);
    raw
      .prepare(
        `INSERT INTO videos (id, channel_id, title, duration_sec, published_at, eligible, last_checked_at)
         VALUES ('expired', ?, 'Expired', 600, ?, 1, ?)`,
      )
      .run(chId, BASE_NOW - 50 * MS_PER_DAY, BASE_NOW - 35 * MS_PER_DAY);

    const client = new YouTubeClient({ apiKey: 'k', quota: new MemoryQuotaLedger(0), fetchFn: vi.fn() });
    const config = resolveIngestConfig({}, { minEligibleVideos: 1, now: () => BASE_NOW });
    const res = await refreshTick(db, client, config);

    expect(res.expiredDeleted).toBe(1);
    const ch = await getChannelRow(db, chId);
    expect(ch?.eligible_count).toBe(0);
    expect(ch?.status).toBe('insufficient');
  });

  it('prioritizes and dequeues channel_refresh_requests on completion and bumps lineup_revision', async () => {
    const { db, raw } = createSqliteD1();
    const pendingId = 'UC0000000000000000000201';
    const queuedId = 'UC0000000000000000000202';
    // pendingId has never been ingested; queuedId was ingested recently, yet has a manual refresh request
    seedChannel(raw, pendingId, 201, BASE_NOW - 10 * MS_PER_DAY, null);
    seedChannel(raw, queuedId, 202, BASE_NOW - 10 * MS_PER_DAY, BASE_NOW - 1_000);
    raw
      .prepare('INSERT INTO channel_refresh_requests (channel_id, requested_at) VALUES (?, ?)')
      .run(queuedId, BASE_NOW - 500);

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({
          items: [{ id: '1', contentDetails: { videoId: 'fresh1', videoPublishedAt: new Date(BASE_NOW).toISOString() } }],
        });
      }
      return jsonResponse({
        items: [makeRawVideo({ id: 'fresh1', snippet: { channelId: queuedId, title: 'Fresh', liveBroadcastContent: 'none' } })],
      });
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn });
    const config = resolveIngestConfig({}, { batchSize: 1, minEligibleVideos: 1, now: () => BASE_NOW });
    const res = await ingestTick(db, client, config);

    expect(res.channelsProcessed.map((c) => c.channelId)).toEqual([queuedId]);
    expect(res.channelsProcessed[0]?.status).toBe('live');

    const remainingQueue = raw.prepare('SELECT channel_id FROM channel_refresh_requests').all();
    expect(remainingQueue).toEqual([]);

    const log = raw.prepare('SELECT job, channel_id, ok FROM ingest_log ORDER BY id DESC LIMIT 1').get() as {
      job: string;
      channel_id: string;
      ok: number;
    };
    expect(log).toEqual({ job: 'manual_refresh', channel_id: queuedId, ok: 1 });

    const rev = raw.prepare('SELECT revision FROM lineup_revision WHERE id = 1').get() as { revision: number };
    expect(rev.revision).toBe(1);
  });

  it('computes exponential backoff schedule 10m -> 30m -> 2h -> 6h cap (TT-G10)', () => {
    expect(computeBackoffMs(0)).toBe(0);
    expect(computeBackoffMs(1)).toBe(10 * MS_PER_MINUTE);
    expect(computeBackoffMs(2)).toBe(30 * MS_PER_MINUTE);
    expect(computeBackoffMs(3)).toBe(2 * MS_PER_HOUR);
    expect(computeBackoffMs(4)).toBe(6 * MS_PER_HOUR);
    expect(computeBackoffMs(10)).toBe(6 * MS_PER_HOUR);
  });

  it('backs off a failing channel so it does not starve never-tried channels, then resets on success (TT-G10)', async () => {
    const { db, raw } = createSqliteD1();
    const badId = 'UC0000000000000000000301';
    const goodId = 'UC0000000000000000000302';
    // badId is older so it gets picked first
    seedChannel(raw, badId, 301, BASE_NOW - 20 * MS_PER_DAY, null);
    seedChannel(raw, goodId, 302, BASE_NOW - 10 * MS_PER_DAY, null);

    let now = BASE_NOW;
    let shouldFailBad = true;
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlistItems')) {
        const pl = url.searchParams.get('playlistId');
        if (pl === `UU${badId.slice(2)}` && shouldFailBad) {
          return jsonResponse({ error: { code: 500, message: 'boom' } }, 500);
        }
        return jsonResponse({
          items: [{ id: '1', contentDetails: { videoId: `v_${pl}`, videoPublishedAt: new Date(now).toISOString() } }],
        });
      }
      const ids = (url.searchParams.get('id') ?? '').split(',');
      const chId = ids[0]?.includes(badId.slice(2)) ? badId : goodId;
      return jsonResponse({
        items: ids.map((id) => makeRawVideo({ id, snippet: { channelId: chId, title: id, liveBroadcastContent: 'none' } })),
      });
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, maxRetries: 0 });
    const makeCfg = () => resolveIngestConfig({}, { batchSize: 1, minEligibleVideos: 1, now: () => now });

    // Tick 1: badId fails -> status='error', attempt_count=1, next_attempt_at = now + 10m
    const t1 = await ingestTick(db, client, makeCfg());
    expect(t1.channelsProcessed[0]?.channelId).toBe(badId);
    expect(t1.channelsProcessed[0]?.status).toBe('error');
    const badAfter1 = await getChannelRow(db, badId);
    expect(badAfter1?.attempt_count).toBe(1);
    expect(badAfter1?.last_attempt_at).toBe(BASE_NOW);
    expect(badAfter1?.next_attempt_at).toBe(BASE_NOW + 10 * MS_PER_MINUTE);

    // Tick 2 (1m later): goodId (never-tried) is picked instead of badId!
    now = BASE_NOW + 1 * MS_PER_MINUTE;
    const t2 = await ingestTick(db, client, makeCfg());
    expect(t2.channelsProcessed[0]?.channelId).toBe(goodId);
    expect(t2.channelsProcessed[0]?.status).toBe('live');

    // Repeated failures advance backoff: +10m -> attempt 2 (30m), +30m -> attempt 3 (2h), +2h -> attempt 4 (6h)
    now = BASE_NOW + 10 * MS_PER_MINUTE;
    // Push goodId ahead so we only test badId's backoff schedule
    raw.prepare('UPDATE channels SET last_attempt_at = ?, last_ingested_at = ? WHERE id = ?').run(now + 1, now + 1, goodId);
    await ingestTick(db, client, makeCfg());
    expect((await getChannelRow(db, badId))?.attempt_count).toBe(2);
    expect((await getChannelRow(db, badId))?.next_attempt_at).toBe(now + 30 * MS_PER_MINUTE);

    // Before 30m expires, badId is skipped
    now += 29 * MS_PER_MINUTE;
    const skipped = await ingestTick(db, client, makeCfg());
    expect(skipped.channelsProcessed.map((c) => c.channelId)).not.toContain(badId);

    // At +30m, badId fails -> attempt 3 (2h)
    now += 1 * MS_PER_MINUTE;
    raw.prepare('UPDATE channels SET last_attempt_at = ?, last_ingested_at = ? WHERE id = ?').run(now + 1, now + 1, goodId);
    await ingestTick(db, client, makeCfg());
    expect((await getChannelRow(db, badId))?.attempt_count).toBe(3);
    expect((await getChannelRow(db, badId))?.next_attempt_at).toBe(now + 2 * MS_PER_HOUR);

    // At +2h, badId succeeds -> attempt_count resets to 0, next_attempt_at = null, status = 'live'
    now += 2 * MS_PER_HOUR;
    shouldFailBad = false;
    raw.prepare('UPDATE channels SET last_attempt_at = ?, last_ingested_at = ? WHERE id = ?').run(now + 1, now + 1, goodId);
    const tOk = await ingestTick(db, client, makeCfg());
    expect(tOk.channelsProcessed[0]?.channelId).toBe(badId);
    expect(tOk.channelsProcessed[0]?.status).toBe('live');
    const badRecovered = await getChannelRow(db, badId);
    expect(badRecovered?.attempt_count).toBe(0);
    expect(badRecovered?.next_attempt_at).toBeNull();
    expect(badRecovered?.status).toBe('live');
  });

  it('does not let a failing queued refresh request starve other channels (TT-G10)', async () => {
    const { db, raw } = createSqliteD1();
    const badQueuedId = 'UC0000000000000000000303';
    const goodId = 'UC0000000000000000000304';
    seedChannel(raw, badQueuedId, 303, BASE_NOW - 10 * MS_PER_DAY, null);
    seedChannel(raw, goodId, 304, BASE_NOW - 10 * MS_PER_DAY, null);
    raw
      .prepare('INSERT INTO channel_refresh_requests (channel_id, requested_at) VALUES (?, ?)')
      .run(badQueuedId, BASE_NOW - 1_000);

    let now = BASE_NOW;
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlistItems') && url.searchParams.get('playlistId') === `UU${badQueuedId.slice(2)}`) {
        return jsonResponse({ error: { code: 500, message: 'fail' } }, 500);
      }
      if (url.pathname.endsWith('/playlistItems')) {
        return jsonResponse({ items: [{ id: '1', contentDetails: { videoId: 'ok_vid', videoPublishedAt: new Date(now).toISOString() } }] });
      }
      return jsonResponse({
        items: [makeRawVideo({ id: 'ok_vid', snippet: { channelId: goodId, title: 'ok', liveBroadcastContent: 'none' } })],
      });
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, maxRetries: 0 });
    const makeCfg = () => resolveIngestConfig({}, { batchSize: 1, minEligibleVideos: 1, now: () => now });

    await ingestTick(db, client, makeCfg());
    expect((await getChannelRow(db, badQueuedId))?.status).toBe('error');

    now += 1 * MS_PER_MINUTE;
    const next = await ingestTick(db, client, makeCfg());
    expect(next.channelsProcessed[0]?.channelId).toBe(goodId);
    expect(next.channelsProcessed[0]?.status).toBe('live');
  });

  it('TT-G13: visits all 5 pending channels (one pass each) before deepening a live-with-cursor channel, then incremental', async () => {
    const { db, raw } = createSqliteD1();
    const liveCursorId = 'UC0000000000000000000400';
    const liveDoneId = 'UC0000000000000000000499';
    const pendingIds = Array.from({ length: 5 }, (_, i) => `UC000000000000000000040${i + 1}`);

    // Seed a live channel with an unfinished backfill cursor (oldest created_at & last_attempt_at)
    seedChannel(raw, liveCursorId, 400, BASE_NOW - 30 * MS_PER_DAY, null);
    raw
      .prepare("UPDATE channels SET status = 'live', eligible_count = 30, ingest_cursor = 'CUR_LIVE', last_attempt_at = ? WHERE id = ?")
      .run(BASE_NOW - 5 * MS_PER_DAY, liveCursorId);

    // Seed a fully ingested live channel (tier 3)
    seedChannel(raw, liveDoneId, 499, BASE_NOW - 40 * MS_PER_DAY, BASE_NOW - 10 * MS_PER_DAY);
    raw.prepare("UPDATE channels SET status = 'live', eligible_count = 50 WHERE id = ?").run(liveDoneId);

    // Seed 5 never-tried pending channels
    pendingIds.forEach((id, idx) => {
      seedChannel(raw, id, 401 + idx, BASE_NOW - (5 - idx) * MS_PER_MINUTE, null);
    });

    // Make pending[0] fail on pass 1 to verify backoff still works and doesn't block pending[1..4]
    let now = BASE_NOW;
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlistItems')) {
        const pl = url.searchParams.get('playlistId')!;
        if (pl === `UU${pendingIds[0]!.slice(2)}`) {
          return jsonResponse({ error: { code: 500, message: 'transient' } }, 500);
        }
        return jsonResponse({
          nextPageToken: `NEXT_${pl}`,
          items: [{ id: '1', contentDetails: { videoId: `v_${pl}_${now}`, videoPublishedAt: new Date(now).toISOString() } }],
        });
      }
      const ids = (url.searchParams.get('id') ?? '').split(',');
      return jsonResponse({
        items: ids.map((id) => {
          const suffix = id.split('_')[1]?.slice(2) ?? '';
          const chId = `UC${suffix}`;
          return makeRawVideo({ id, snippet: { channelId: chId, title: id, liveBroadcastContent: 'none' } });
        }),
      });
    });

    const client = new YouTubeClient({ apiKey: 'k', fetchFn, maxRetries: 0 });
    const makeCfg = () => resolveIngestConfig({}, { batchSize: 1, maxPagesPerTick: 1, minEligibleVideos: 1, now: () => now });

    const visited: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await ingestTick(db, client, makeCfg());
      visited.push(res.channelsProcessed[0]!.channelId);
      now += 1 * MS_PER_MINUTE;
    }

    // All 5 pending channels are visited before liveCursorId (even though liveCursorId has a cursor and pending[0] failed!)
    expect(visited.slice(0, 5)).toEqual(pendingIds);
    expect(visited[5]).toBe(liveCursorId);
    expect((await getChannelRow(db, pendingIds[0]!))?.status).toBe('error');
    // pending[1] transitioned to live with an unfinished cursor, so it did NOT hog tick 2
    expect((await getChannelRow(db, pendingIds[1]!))?.status).toBe('live');
    expect((await getChannelRow(db, pendingIds[1]!))?.ingest_cursor).toBeTruthy();

    // Clear all live cursors -> tier 3 (liveDoneId, stalest incremental) runs next
    raw.prepare('UPDATE channels SET ingest_cursor = NULL').run();
    const t7 = await ingestTick(db, client, makeCfg());
    expect(t7.channelsProcessed[0]!.channelId).toBe(liveDoneId);
  });
});

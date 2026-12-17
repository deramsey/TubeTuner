/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from 'cloudflare:test';
import { expect, test } from 'vitest';
import type { Bindings } from '../env';
import { D1QuotaLedger, YouTubeClient } from '../youtube';
import { makeRawVideo } from '../youtube/fixtures';
import { ingestTick, MS_PER_DAY, resolveIngestConfig, upsertVideos, type VideoUpsertRow } from './index';

const bindings = env as typeof env & Bindings & { TEST_MIGRATIONS: D1Migration[] };
const CH_ID = 'UCD1WritesBench000000001';
const UPLOADS_ID = 'UUD1WritesBench000000001';

interface WriteCounter {
  db: D1Database;
  reset(): void;
  totalRowsWritten(): number;
  byTable(): Record<string, number>;
}

function classifyTable(sql: string): string {
  const m = /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(\w+)/i.exec(sql);
  return m?.[1]?.toLowerCase() ?? 'other';
}

function wrapDbWithWriteCounter(rawDb: D1Database): WriteCounter {
  let total = 0;
  const counts: Record<string, number> = {};

  const record = (sql: string, meta?: { rows_written?: number }) => {
    const w = meta?.rows_written ?? 0;
    if (w > 0) {
      total += w;
      const table = classifyTable(sql);
      counts[table] = (counts[table] ?? 0) + w;
    }
  };

  const stmtSql = new WeakMap<object, string>();
  const stmtRaw = new WeakMap<object, D1PreparedStatement>();

  const wrapStmt = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const proxy = new Proxy(stmt, {
      get(target, prop, receiver) {
        if (prop === 'bind') {
          return (...args: unknown[]) => wrapStmt(target.bind(...args), sql);
        }
        if (prop === 'run' || prop === 'all' || prop === 'raw') {
          return async (...args: unknown[]) => {
            const fn = Reflect.get(target, prop, target) as (...a: unknown[]) => Promise<D1Result>;
            const res = await fn.apply(target, args);
            record(sql, res?.meta as { rows_written?: number } | undefined);
            return res;
          };
        }
        if (prop === 'first') {
          return async (...args: unknown[]) => {
            const fn = Reflect.get(target, prop, target) as (...a: unknown[]) => Promise<unknown>;
            return fn.apply(target, args);
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    stmtSql.set(proxy as unknown as object, sql);
    stmtRaw.set(proxy as unknown as object, stmt);
    return proxy;
  };

  const db = {
    prepare(sql: string) {
      return wrapStmt(rawDb.prepare(sql), sql);
    },
    async batch(stmts: D1PreparedStatement[]) {
      const sqls = stmts.map((s) => stmtSql.get(s as unknown as object) ?? 'other');
      const rawStmts = stmts.map((s) => stmtRaw.get(s as unknown as object) ?? s);
      const results = await rawDb.batch(rawStmts);
      for (let i = 0; i < results.length; i += 1) {
        record(sqls[i]!, results[i]?.meta as { rows_written?: number } | undefined);
      }
      return results;
    },
    exec: (sql: string) => rawDb.exec(sql),
    dump: () => rawDb.dump(),
    withSession: rawDb.withSession?.bind(rawDb),
  } as unknown as D1Database;

  return {
    db,
    reset() {
      total = 0;
      for (const k of Object.keys(counts)) delete counts[k];
    },
    totalRowsWritten: () => total,
    byTable: () => ({ ...counts }),
  };
}

function makeRows(count: number, checkedAt: number, basePublishedAt: number, titlePrefix = 'Episode'): VideoUpsertRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `wvid_${String(i).padStart(6, '0')}`,
    channelId: CH_ID,
    title: `${titlePrefix} ${i}`,
    thumbnailUrl: `https://i.ytimg.com/vi/wvid_${String(i).padStart(6, '0')}/hqdefault.jpg`,
    durationSec: 600 + i,
    publishedAt: basePublishedAt - (i + 1) * 3_600_000,
    eligible: true,
    excludeReason: null,
    lastCheckedAt: checkedAt,
  }));
}

async function legacyUnconditionalUpsert(db: D1Database, rows: readonly VideoUpsertRow[]): Promise<void> {
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += 10) {
    const chunk = rows.slice(i, i + 10);
    const ph = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params: unknown[] = [];
    for (const r of chunk) {
      params.push(r.id, r.channelId, r.title, r.thumbnailUrl, r.durationSec, r.publishedAt, r.eligible ? 1 : 0, r.excludeReason, r.lastCheckedAt);
    }
    stmts.push(
      db
        .prepare(
          `INSERT INTO videos (id, channel_id, title, thumbnail_url, duration_sec, published_at, eligible, exclude_reason, last_checked_at)
           VALUES ${ph}
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title, thumbnail_url = excluded.thumbnail_url, duration_sec = excluded.duration_sec,
             published_at = excluded.published_at, eligible = excluded.eligible, exclude_reason = excluded.exclude_reason,
             last_checked_at = excluded.last_checked_at`,
        )
        .bind(...params),
    );
  }
  await db.batch(stmts);
}

test('TT-G11: conditional upsert writes 0 video rows on unchanged re-ingest and respects 7-day touch gate', async () => {
  await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS);
  const now = Date.parse('2026-12-17T12:00:00Z');
  await bindings.DB.batch([
    bindings.DB.prepare("INSERT INTO genres (slug,name,color,icon,number_block) VALUES ('science','Science','#22D3EE','atom',100)"),
    bindings.DB
      .prepare(
        `INSERT INTO channels (id, number, title, uploads_playlist_id, primary_genre, created_at, updated_at)
         VALUES (?, 101, 'Bench', ?, 'science', ?, ?)`,
      )
      .bind(CH_ID, UPLOADS_ID, now, now),
  ]);

  const counter = wrapDbWithWriteCounter(bindings.DB);

  // 1. Initial insert of 50 videos
  const initialRows = makeRows(50, now, now);
  counter.reset();
  const insertedChanges = await upsertVideos(counter.db, initialRows);
  const initialWrites = counter.totalRowsWritten();
  expect(insertedChanges).toBe(50);

  // 2. Legacy unconditional upsert 1 day later (same metadata, newer last_checked_at)
  const day1Rows = makeRows(50, now + 1 * MS_PER_DAY, now);
  counter.reset();
  await legacyUnconditionalUpsert(counter.db, day1Rows);
  const legacyReingestWrites = counter.totalRowsWritten();
  expect(legacyReingestWrites).toBeGreaterThan(0);

  // 3. New conditional upsert 2 days later (within 7-day gate, identical metadata) -> 0 writes!
  const day2Rows = makeRows(50, now + 2 * MS_PER_DAY, now);
  counter.reset();
  const unchangedChanges = await upsertVideos(counter.db, day2Rows, { lastCheckedMinAgeMs: 7 * MS_PER_DAY });
  const conditionalUnchangedWrites = counter.totalRowsWritten();
  expect(unchangedChanges).toBe(0);
  expect(conditionalUnchangedWrites).toBe(0);

  // 4. Only 1 of 50 videos changes title (day 2, within 7-day gate) -> 1 change, preserves last_checked_at
  const oneEdited = day2Rows.map((r, idx) => (idx === 0 ? { ...r, title: 'Updated Episode 0' } : r));
  counter.reset();
  const oneEditedChanges = await upsertVideos(counter.db, oneEdited, { lastCheckedMinAgeMs: 7 * MS_PER_DAY });
  const oneEditedWrites = counter.totalRowsWritten();
  expect(oneEditedChanges).toBe(1);
  expect(oneEditedWrites).toBeLessThan(legacyReingestWrites);
  const editedRow = await bindings.DB
    .prepare('SELECT title, last_checked_at FROM videos WHERE id = ?')
    .bind('wvid_000000')
    .first<{ title: string; last_checked_at: number }>();
  expect(editedRow?.title).toBe('Updated Episode 0');
  // last_checked_at stays at day 1 (when legacy upsert wrote it) because only 1 day passed (< 7d)
  expect(editedRow?.last_checked_at).toBe(now + 1 * MS_PER_DAY);

  // 5. 9 days later (> 7 days since day 1) -> refreshes last_checked_at on all 50 rows
  const day9Rows = oneEdited.map((r) => ({ ...r, lastCheckedAt: now + 9 * MS_PER_DAY }));
  counter.reset();
  const staleChanges = await upsertVideos(counter.db, day9Rows, { lastCheckedMinAgeMs: 7 * MS_PER_DAY });
  const staleTouchWrites = counter.totalRowsWritten();
  expect(staleChanges).toBe(50);

  // 6. Full incremental ingestTick with 0 new videos (including 3 known with publishedAt > last_ingested_at)
  const lastIngest = now + 9 * MS_PER_DAY;
  await bindings.DB
    .prepare('UPDATE channels SET last_ingested_at = ?, last_attempt_at = ?, status = ?, eligible_count = 50 WHERE id = ?')
    .bind(lastIngest, lastIngest, 'live', CH_ID)
    .run();

  const videosListFetched: string[] = [];
  const fetchFn: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/playlistItems')) {
      return Response.json({
        items: [
          { id: 'n1', contentDetails: { videoId: 'newvid_0001', videoPublishedAt: new Date(lastIngest + 2_000).toISOString() } },
          { id: 'n2', contentDetails: { videoId: 'newvid_0002', videoPublishedAt: new Date(lastIngest + 1_000).toISOString() } },
          // Already known, publishedAt >= last_ingested_at -> must NOT be fetched or written
          { id: 'k0', contentDetails: { videoId: 'wvid_000000', videoPublishedAt: new Date(lastIngest + 500).toISOString() } },
          // Already known and older -> stops incremental scan
          { id: 'k1', contentDetails: { videoId: 'wvid_000001', videoPublishedAt: new Date(lastIngest - 5_000).toISOString() } },
        ],
      });
    }
    const ids = (url.searchParams.get('id') ?? '').split(',').filter(Boolean);
    videosListFetched.push(...ids);
    return Response.json({
      items: ids.map((id) => makeRawVideo({ id, snippet: { channelId: CH_ID, title: id, liveBroadcastContent: 'none' } })),
    });
  };

  counter.reset();
  const client = new YouTubeClient({
    apiKey: 'synthetic-key',
    quota: new D1QuotaLedger(counter.db, 8_000),
    fetchFn,
  });
  await ingestTick(counter.db, client, resolveIngestConfig({}, { batchSize: 1, now: () => lastIngest + 10 * 60_000 }));
  expect(videosListFetched).toEqual(['newvid_0001', 'newvid_0002']);
  const incremental2NewByTable = counter.byTable();

  // 7. Re-running incremental tick with 0 new videos writes 0 video rows
  videosListFetched.length = 0;
  counter.reset();
  await ingestTick(counter.db, client, resolveIngestConfig({}, { batchSize: 1, now: () => lastIngest + 20 * 60_000 }));
  expect(videosListFetched).toEqual([]);
  const incremental0NewByTable = counter.byTable();
  expect(incremental0NewByTable.videos ?? 0).toBe(0);

  console.log(
    '[TT-G11 benchmark]',
    JSON.stringify({
      initial50Inserts: initialWrites,
      legacy50Reingest: legacyReingestWrites,
      conditional50Unchanged: conditionalUnchangedWrites,
      conditional1EditedOf50: oneEditedWrites,
      conditional50StaleTouch9d: staleTouchWrites,
      incremental2NewByTable,
      incremental0NewByTable,
    }),
  );
});

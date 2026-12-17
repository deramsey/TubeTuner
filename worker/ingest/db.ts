import type { ChannelStatus } from '../../shared/contract';
import type { ExcludeReason, YouTubeChannel } from '../youtube';

/** D1 allows at most 100 bound parameters per query. 9 cols × 10 rows = 90 params. */
const VIDEO_UPSERT_CHUNK_SIZE = 10;
const ID_IN_CHUNK_SIZE = 50;

export interface ChannelRow {
  id: string;
  number: number;
  handle: string | null;
  title: string;
  avatar_url: string | null;
  uploads_playlist_id: string;
  primary_genre: string;
  enabled: number;
  status: ChannelStatus;
  eligible_count: number;
  ingest_cursor: string | null;
  last_ingested_at: number | null;
  last_refreshed_at: number | null;
  last_attempt_at?: number | null;
  attempt_count?: number;
  next_attempt_at?: number | null;
  created_at: number;
  updated_at: number;
  /** Non-null when selected from a queued admin refresh request (migrations/0003_admin.sql). */
  refresh_requested_at?: number | null;
}

export interface VideoUpsertRow {
  id: string;
  channelId: string;
  title: string;
  thumbnailUrl: string;
  durationSec: number;
  publishedAt: number | null;
  eligible: boolean;
  excludeReason: ExcludeReason | null;
  lastCheckedAt: number;
  resetReports?: boolean;
}

export interface RefreshCandidateRow {
  id: string;
  channel_id: string;
  report_count: number;
  last_checked_at: number;
}

export async function selectStaleChannels(
  db: D1Database,
  limit: number,
  now: number = Date.now(),
): Promise<ChannelRow[]> {
  if (limit <= 0) return [];
  const res = await db
    .prepare(
      `SELECT c.*, r.requested_at AS refresh_requested_at
       FROM channels c
       LEFT JOIN channel_refresh_requests r ON r.channel_id = c.id
       WHERE c.enabled = 1
         AND c.status != 'disabled'
         AND (
           c.next_attempt_at IS NULL
           OR c.next_attempt_at <= ?
           OR (r.requested_at IS NOT NULL AND r.requested_at > COALESCE(c.last_attempt_at, 0))
         )
       ORDER BY
         CASE WHEN r.requested_at IS NOT NULL THEN 0 ELSE 1 END ASC,
         r.requested_at ASC,
         CASE
           WHEN c.status IN ('pending', 'error') THEN 1
           WHEN c.status = 'live' AND c.ingest_cursor IS NOT NULL THEN 2
           ELSE 3
         END ASC,
         COALESCE(c.last_attempt_at, c.last_ingested_at, 0) ASC,
         c.created_at ASC
       LIMIT ?`,
    )
    .bind(now, limit)
    .all<ChannelRow>();
  return res.results;
}

export async function dequeueRefreshRequest(db: D1Database, channelId: string): Promise<void> {
  await db.prepare('DELETE FROM channel_refresh_requests WHERE channel_id = ?').bind(channelId).run();
}

export async function bumpLineupRevision(db: D1Database): Promise<void> {
  await db.prepare('UPDATE lineup_revision SET revision = revision + 1 WHERE id = 1').run();
}

export async function getChannelRow(db: D1Database, channelId: string): Promise<ChannelRow | null> {
  return db.prepare('SELECT * FROM channels WHERE id = ?').bind(channelId).first<ChannelRow>();
}

export async function countChannelVideos(db: D1Database, channelId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS count FROM videos WHERE channel_id = ?')
    .bind(channelId)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function countEligibleVideos(db: D1Database, channelId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS count FROM videos WHERE channel_id = ? AND eligible = 1')
    .bind(channelId)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function findExistingVideoIds(
  db: D1Database,
  channelId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += ID_IN_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + ID_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db
      .prepare(`SELECT id FROM videos WHERE channel_id = ? AND id IN (${placeholders})`)
      .bind(channelId, ...chunk)
      .all<{ id: string }>();
    for (const row of res.results) {
      found.add(row.id);
    }
  }
  return found;
}

export interface UpsertVideosOptions {
  /** Only bump last_checked_at when existing last_checked_at is at least this old (default 7 days; TT-G11). */
  lastCheckedMinAgeMs?: number;
  /** Always update last_checked_at (used by refreshTick / flagged rechecks). */
  forceTouchCheckedAt?: boolean;
}

const DEFAULT_LAST_CHECKED_MIN_AGE_MS = 7 * 86_400_000;

export async function upsertVideos(
  db: D1Database,
  rows: readonly VideoUpsertRow[],
  options: UpsertVideosOptions = {},
): Promise<number> {
  if (rows.length === 0) return 0;

  const minAgeMs = options.forceTouchCheckedAt
    ? 0
    : Math.max(0, Math.floor(options.lastCheckedMinAgeMs ?? DEFAULT_LAST_CHECKED_MIN_AGE_MS));

  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += VIDEO_UPSERT_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + VIDEO_UPSERT_CHUNK_SIZE);
    const resetReports = chunk.every((r) => r.resetReports === true);
    const placeholders = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const params: unknown[] = [];
    for (const r of chunk) {
      params.push(
        r.id,
        r.channelId,
        r.title,
        r.thumbnailUrl,
        r.durationSec,
        r.publishedAt,
        r.eligible ? 1 : 0,
        r.excludeReason,
        r.lastCheckedAt,
      );
    }

    const reportSet = resetReports ? ', report_count = 0' : '';
    const reportWhere = resetReports ? ' OR videos.report_count != 0' : '';
    const checkedExpr =
      minAgeMs === 0
        ? 'excluded.last_checked_at'
        : `CASE WHEN videos.last_checked_at <= excluded.last_checked_at - ${minAgeMs} THEN excluded.last_checked_at ELSE videos.last_checked_at END`;
    const checkedWhere =
      minAgeMs === 0
        ? 'videos.last_checked_at IS NOT excluded.last_checked_at'
        : `videos.last_checked_at <= excluded.last_checked_at - ${minAgeMs}`;

    // Conditional upsert: unchanged recently-checked videos produce 0 D1 row/index writes (TT-G11).
    const sql = `INSERT INTO videos
      (id, channel_id, title, thumbnail_url, duration_sec, published_at, eligible, exclude_reason, last_checked_at)
      VALUES ${placeholders}
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        thumbnail_url = excluded.thumbnail_url,
        duration_sec = excluded.duration_sec,
        published_at = excluded.published_at,
        eligible = excluded.eligible,
        exclude_reason = excluded.exclude_reason,
        last_checked_at = ${checkedExpr}${reportSet}
      WHERE videos.title IS NOT excluded.title
         OR videos.thumbnail_url IS NOT excluded.thumbnail_url
         OR videos.duration_sec IS NOT excluded.duration_sec
         OR videos.published_at IS NOT excluded.published_at
         OR videos.eligible IS NOT excluded.eligible
         OR videos.exclude_reason IS NOT excluded.exclude_reason
         OR ${checkedWhere}${reportWhere}`;

    statements.push(db.prepare(sql).bind(...params));
  }

  const results = await db.batch(statements);
  let changes = 0;
  for (const res of results) {
    changes += res.meta.changes ?? 0;
  }
  return changes;
}

export async function deleteVideosByIds(db: D1Database, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  let deleted = 0;
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < ids.length; i += ID_IN_CHUNK_SIZE) {
    const chunk = ids.slice(i, i + ID_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    statements.push(db.prepare(`DELETE FROM videos WHERE id IN (${placeholders})`).bind(...chunk));
  }
  const results = await db.batch(statements);
  for (const res of results) {
    deleted += res.meta.changes ?? 0;
  }
  return deleted;
}

export async function deleteExpiredVideos(
  db: D1Database,
  expireBeforeMs: number,
): Promise<{ deletedCount: number; affectedChannelIds: string[] }> {
  const affectedRes = await db
    .prepare('SELECT DISTINCT channel_id FROM videos WHERE last_checked_at <= ?')
    .bind(expireBeforeMs)
    .all<{ channel_id: string }>();
  const affectedChannelIds = affectedRes.results.map((r) => r.channel_id);
  if (affectedChannelIds.length === 0) {
    return { deletedCount: 0, affectedChannelIds: [] };
  }

  const delRes = await db
    .prepare('DELETE FROM videos WHERE last_checked_at <= ?')
    .bind(expireBeforeMs)
    .run();

  return {
    deletedCount: delRes.meta.changes ?? 0,
    affectedChannelIds,
  };
}

export async function selectFlaggedVideoIdsForChannel(
  db: D1Database,
  channelId: string,
  limit = 50,
): Promise<string[]> {
  const res = await db
    .prepare(
      `SELECT id FROM videos
       WHERE channel_id = ? AND report_count > 0
       ORDER BY report_count DESC, last_checked_at ASC
       LIMIT ?`,
    )
    .bind(channelId, limit)
    .all<{ id: string }>();
  return res.results.map((r) => r.id);
}

export async function selectVideosForRefresh(
  db: D1Database,
  staleBeforeMs: number,
  limit: number,
): Promise<RefreshCandidateRow[]> {
  if (limit <= 0) return [];
  const res = await db
    .prepare(
      `SELECT id, channel_id, report_count, last_checked_at
       FROM videos
       WHERE report_count > 0 OR last_checked_at <= ?
       ORDER BY
         CASE WHEN report_count > 0 THEN 0 ELSE 1 END ASC,
         report_count DESC,
         last_checked_at ASC
       LIMIT ?`,
    )
    .bind(staleBeforeMs, limit)
    .all<RefreshCandidateRow>();
  return res.results;
}

export async function selectStaleChannelsForMetadataRefresh(
  db: D1Database,
  staleBeforeMs: number,
  limit: number,
): Promise<ChannelRow[]> {
  if (limit <= 0) return [];
  const res = await db
    .prepare(
      `SELECT * FROM channels
       WHERE enabled = 1 AND (last_refreshed_at IS NULL OR last_refreshed_at <= ?)
       ORDER BY
         CASE WHEN last_refreshed_at IS NULL THEN 0 ELSE 1 END ASC,
         last_refreshed_at ASC
       LIMIT ?`,
    )
    .bind(staleBeforeMs, limit)
    .all<ChannelRow>();
  return res.results;
}

export async function updateChannelAfterIngest(
  db: D1Database,
  params: {
    channelId: string;
    status: ChannelStatus;
    eligibleCount: number;
    ingestCursor: string | null;
    completed: boolean;
    now: number;
    /** Non-zero on failure; omitted/0 resets backoff state on success (TT-G10). */
    attemptCount?: number;
    nextAttemptAt?: number | null;
  },
): Promise<void> {
  const attemptCount = params.attemptCount ?? 0;
  const nextAttemptAt = params.nextAttemptAt ?? null;

  if (params.completed) {
    await db
      .prepare(
        `UPDATE channels
         SET status = ?, eligible_count = ?, ingest_cursor = ?,
             last_ingested_at = ?, last_refreshed_at = ?,
             last_attempt_at = ?, attempt_count = 0, next_attempt_at = NULL,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        params.status,
        params.eligibleCount,
        params.ingestCursor,
        params.now,
        params.now,
        params.now,
        params.now,
        params.channelId,
      )
      .run();
  } else {
    await db
      .prepare(
        `UPDATE channels
         SET status = ?, eligible_count = ?, ingest_cursor = ?,
             last_attempt_at = ?, attempt_count = ?, next_attempt_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        params.status,
        params.eligibleCount,
        params.ingestCursor,
        params.now,
        attemptCount,
        nextAttemptAt,
        params.now,
        params.channelId,
      )
      .run();
  }
}

export async function updateChannelCursorAndTimestamp(
  db: D1Database,
  channelId: string,
  ingestCursor: string | null,
  now: number,
): Promise<void> {
  await db
    .prepare('UPDATE channels SET ingest_cursor = ?, updated_at = ? WHERE id = ?')
    .bind(ingestCursor, now, channelId)
    .run();
}

export async function updateChannelMetadata(
  db: D1Database,
  channel: YouTubeChannel,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE channels
       SET handle = ?, title = ?, avatar_url = ?, uploads_playlist_id = ?, last_refreshed_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      channel.handle,
      channel.title,
      channel.avatarUrl,
      channel.uploadsPlaylistId,
      now,
      now,
      channel.id,
    )
    .run();
}

export async function recomputeChannelStatus(
  db: D1Database,
  channelId: string,
  minEligibleVideos: number,
  now: number,
): Promise<{ eligibleCount: number; status: ChannelStatus } | null> {
  const channel = await getChannelRow(db, channelId);
  if (!channel) return null;

  const eligibleCount = await countEligibleVideos(db, channelId);
  let status: ChannelStatus = channel.status;
  if (channel.enabled === 0) {
    status = 'disabled';
  } else if (eligibleCount >= minEligibleVideos) {
    status = 'live';
  } else if (channel.ingest_cursor === null && channel.last_ingested_at !== null) {
    status = 'insufficient';
  }

  if (eligibleCount === channel.eligible_count && status === channel.status) {
    return { eligibleCount, status };
  }

  await db
    .prepare('UPDATE channels SET eligible_count = ?, status = ?, updated_at = ? WHERE id = ?')
    .bind(eligibleCount, status, now, channelId)
    .run();

  if (status !== channel.status && (status === 'live' || channel.status === 'live')) {
    await bumpLineupRevision(db);
  }

  return { eligibleCount, status };
}

export async function writeIngestLog(
  db: D1Database,
  entry: {
    at: number;
    channelId: string | null;
    job: 'ingest' | 'refresh' | 'manual_refresh';
    units: number;
    ok: boolean;
    message: string;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ingest_log (at, channel_id, job, units, ok, message)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      entry.at,
      entry.channelId,
      entry.job,
      entry.units,
      entry.ok ? 1 : 0,
      entry.message.slice(0, 500),
    )
    .run();
}

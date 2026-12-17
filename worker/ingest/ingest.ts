import type { ChannelStatus } from '../../shared/contract';
import {
  classify,
  D1QuotaLedger,
  QuotaExceededError,
  redactApiKey,
  YouTubeApiError,
  YouTubeClient,
  type YouTubeVideo,
} from '../youtube';
import { computeBackoffMs, MS_PER_DAY, MS_PER_MINUTE, resolveIngestConfig, type IngestConfig, type IngestEnvVars } from './config';
import {
  bumpLineupRevision,
  countChannelVideos,
  countEligibleVideos,
  deleteExpiredVideos,
  deleteVideosByIds,
  dequeueRefreshRequest,
  findExistingVideoIds,
  getChannelRow,
  recomputeChannelStatus,
  selectFlaggedVideoIdsForChannel,
  selectStaleChannels,
  selectStaleChannelsForMetadataRefresh,
  selectVideosForRefresh,
  updateChannelAfterIngest,
  updateChannelCursorAndTimestamp,
  updateChannelMetadata,
  upsertVideos,
  writeIngestLog,
  type ChannelRow,
  type VideoUpsertRow,
} from './db';

const PLAYLIST_PAGE_SIZE = 50;

export interface ChannelIngestResult {
  channelId: string;
  mode: 'backfill' | 'incremental';
  pagesFetched: number;
  videosChecked: number;
  videosEligibleInRun: number;
  totalEligible: number;
  completed: boolean;
  nextCursor: string | null;
  status: ChannelStatus;
  unitsUsed: number;
  quotaExhausted: boolean;
  error?: string;
}

export interface IngestTickResult {
  channelsProcessed: ChannelIngestResult[];
  totalUnitsUsed: number;
  quotaExhausted: boolean;
}

export interface RefreshTickResult {
  expiredDeleted: number;
  videosChecked: number;
  videosUpdated: number;
  videosDeleted: number;
  channelsRefreshed: number;
  channelsMissing: number;
  unitsUsed: number;
  quotaExhausted: boolean;
  error?: string;
}

function toUpsertRow(
  video: YouTubeVideo,
  channelId: string,
  config: IngestConfig,
  now: number,
  resetReports = false,
): VideoUpsertRow {
  const result = classify(video, config.classify);
  return {
    id: video.id,
    channelId: video.channelId || channelId,
    title: video.title,
    thumbnailUrl: video.thumbnailUrl,
    durationSec: Math.max(0, video.durationSec ?? 0),
    publishedAt: video.publishedAt,
    eligible: result.eligible,
    excludeReason: result.reason,
    lastCheckedAt: now,
    resetReports,
  };
}

function resolveNextStatus(
  channel: ChannelRow,
  eligibleCount: number,
  completed: boolean,
  minEligibleVideos: number,
): ChannelStatus {
  if (channel.enabled === 0) return 'disabled';
  if (eligibleCount >= minEligibleVideos) return 'live';
  if (completed) return 'insufficient';
  return channel.status === 'live' ? 'live' : 'pending';
}

/**
 * Ingests one channel (backfill or incremental), resumable via `ingest_cursor`.
 * Safe to invoke from both `ingestTick` (cron) and admin "Refresh now" (TT-G5).
 */
export async function ingestChannel(
  db: D1Database,
  client: YouTubeClient,
  channelOrId: ChannelRow | string,
  configInput?: IngestConfig | IngestEnvVars,
  job: 'ingest' | 'manual_refresh' = 'ingest',
): Promise<ChannelIngestResult> {
  const config: IngestConfig =
    configInput && 'classify' in configInput ? configInput : resolveIngestConfig(configInput);
  const channel =
    typeof channelOrId === 'string' ? await getChannelRow(db, channelOrId) : channelOrId;
  if (!channel) {
    throw new Error(`Channel not found in DB: ${String(channelOrId)}`);
  }

  const now = config.now();
  const isBackfill = channel.last_ingested_at === null || channel.ingest_cursor !== null;
  const mode: 'backfill' | 'incremental' = isBackfill ? 'backfill' : 'incremental';

  let pageToken: string | null = channel.ingest_cursor;
  let pagesFetched = 0;
  let videosChecked = 0;
  let videosEligibleInRun = 0;
  let unitsUsed = 0;
  let completed = false;
  let nextCursor: string | null = pageToken;

  const existingCount = isBackfill ? await countChannelVideos(db, channel.id) : 0;
  let totalStoredInBackfill = existingCount;

  try {
    while (pagesFetched < config.maxPagesPerTick) {
      let page;
      try {
        page = await client.listUploads(channel.uploads_playlist_id, pageToken, PLAYLIST_PAGE_SIZE);
        unitsUsed += 1;
      } catch (err) {
        if (err instanceof YouTubeApiError && err.status === 404 && err.reason === 'playlistNotFound') {
          completed = true;
          nextCursor = null;
          break;
        }
        throw err;
      }

      pagesFetched += 1;
      const items = page.items;
      if (items.length === 0) {
        completed = true;
        nextCursor = null;
        break;
      }

      let hitIncrementalStop = false;
      let hitCap = false;
      let idsToFetch: string[];

      if (!isBackfill && channel.last_ingested_at !== null) {
        const pageIds = items.map((i) => i.videoId);
        const existingIds = await findExistingVideoIds(db, channel.id, pageIds);
        idsToFetch = [];
        for (const item of items) {
          const isKnown = existingIds.has(item.videoId);
          const isOlder =
            item.publishedAt !== null && item.publishedAt <= channel.last_ingested_at;
          if (isKnown && isOlder) {
            hitIncrementalStop = true;
            break;
          }
          // Skip already-known videos during incremental ticks so we only fetch/write NEW videos (TT-G11).
          if (isKnown) continue;
          idsToFetch.push(item.videoId);
        }
      } else {
        const remaining = Math.max(0, config.maxVideosPerChannel - totalStoredInBackfill);
        if (remaining <= 0) {
          hitCap = true;
          idsToFetch = [];
        } else if (items.length >= remaining) {
          idsToFetch = items.slice(0, remaining).map((i) => i.videoId);
          hitCap = true;
        } else {
          idsToFetch = items.map((i) => i.videoId);
        }
      }

      if (idsToFetch.length > 0) {
        const videos = await client.getVideos(idsToFetch);
        unitsUsed += Math.ceil(idsToFetch.length / 50);

        const upsertRows = videos.map((v) => toUpsertRow(v, channel.id, config, now));
        await upsertVideos(db, upsertRows, { lastCheckedMinAgeMs: config.lastCheckedMinAgeMs });

        videosChecked += upsertRows.length;
        videosEligibleInRun += upsertRows.filter((r) => r.eligible).length;
        if (isBackfill) {
          totalStoredInBackfill += idsToFetch.length;
        }
      }

      if (hitIncrementalStop || hitCap || !page.nextPageToken) {
        completed = true;
        nextCursor = null;
        break;
      }

      pageToken = page.nextPageToken;
      nextCursor = page.nextPageToken;
    }

    // On admin-triggered refresh, also immediately recheck up to 50 flagged videos for this channel.
    if (job === 'manual_refresh') {
      const flaggedIds = await selectFlaggedVideoIdsForChannel(db, channel.id, 50);
      if (flaggedIds.length > 0) {
        const fetched = await client.getVideos(flaggedIds);
        unitsUsed += 1;
        const fetchedMap = new Map(fetched.map((v) => [v.id, v]));
        const toDelete: string[] = [];
        const toUpdate: VideoUpsertRow[] = [];
        for (const id of flaggedIds) {
          const video = fetchedMap.get(id);
          if (!video) {
            toDelete.push(id);
            continue;
          }
          const result = classify(video, config.classify);
          if (result.reason === 'not_public' || result.reason === 'not_embeddable') {
            toDelete.push(id);
            continue;
          }
          toUpdate.push(toUpsertRow(video, channel.id, config, now, true));
        }
        if (toDelete.length > 0) await deleteVideosByIds(db, toDelete);
        if (toUpdate.length > 0) await upsertVideos(db, toUpdate, { forceTouchCheckedAt: true });
        videosChecked += flaggedIds.length;
      }
    }

    const totalEligible = await countEligibleVideos(db, channel.id);
    const nextStatus = resolveNextStatus(channel, totalEligible, completed, config.minEligibleVideos);

    await updateChannelAfterIngest(db, {
      channelId: channel.id,
      status: nextStatus,
      eligibleCount: totalEligible,
      ingestCursor: nextCursor,
      completed,
      now,
    });

    if (nextStatus !== channel.status && (nextStatus === 'live' || channel.status === 'live')) {
      await bumpLineupRevision(db);
    }

    if (completed && (job === 'manual_refresh' || channel.refresh_requested_at != null)) {
      await dequeueRefreshRequest(db, channel.id);
    }

    await writeIngestLog(db, {
      at: now,
      channelId: channel.id,
      job,
      units: unitsUsed,
      ok: true,
      message: `${mode}: ${videosChecked} checked (${videosEligibleInRun} eligible), total eligible=${totalEligible}, completed=${completed}`,
    });

    return {
      channelId: channel.id,
      mode,
      pagesFetched,
      videosChecked,
      videosEligibleInRun,
      totalEligible,
      completed,
      nextCursor,
      status: nextStatus,
      unitsUsed,
      quotaExhausted: false,
    };
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      // Preserve cursor so the next day resumes cleanly without marking channel broken.
      await updateChannelCursorAndTimestamp(db, channel.id, pageToken, now);
      const totalEligible = await countEligibleVideos(db, channel.id);
      await writeIngestLog(db, {
        at: now,
        channelId: channel.id,
        job,
        units: unitsUsed,
        ok: false,
        message: `Quota exceeded during ${mode}; saved cursor to resume later (${err.source})`,
      });
      return {
        channelId: channel.id,
        mode,
        pagesFetched,
        videosChecked,
        videosEligibleInRun,
        totalEligible,
        completed: false,
        nextCursor: pageToken,
        status: channel.status,
        unitsUsed,
        quotaExhausted: true,
        error: err.message,
      };
    }

    const message = redactApiKey(err instanceof Error ? err.message : String(err));
    const totalEligible = await countEligibleVideos(db, channel.id);
    const nextStatus: ChannelStatus = channel.status === 'live' ? 'live' : 'error';
    const nextAttemptCount = (channel.attempt_count ?? 0) + 1;
    const backoffMs = computeBackoffMs(nextAttemptCount);
    await updateChannelAfterIngest(db, {
      channelId: channel.id,
      status: nextStatus,
      eligibleCount: totalEligible,
      ingestCursor: pageToken,
      completed: false,
      now,
      attemptCount: nextAttemptCount,
      nextAttemptAt: now + backoffMs,
    });
    await writeIngestLog(db, {
      at: now,
      channelId: channel.id,
      job,
      units: unitsUsed,
      ok: false,
      message: `Error during ${mode} (attempt ${nextAttemptCount}, backoff ${Math.round(backoffMs / MS_PER_MINUTE)}m): ${message}`,
    });
    return {
      channelId: channel.id,
      mode,
      pagesFetched,
      videosChecked,
      videosEligibleInRun,
      totalEligible,
      completed: false,
      nextCursor: pageToken,
      status: nextStatus,
      unitsUsed,
      quotaExhausted: false,
      error: message,
    };
  }
}

/**
 * Scheduled cron (every 10 min, "*\/10 * * * *"): ingests the N stalest enabled channels (default 1 on Free plan).
 */
export async function ingestTick(
  db: D1Database,
  client: YouTubeClient,
  configInput?: IngestConfig | IngestEnvVars,
): Promise<IngestTickResult> {
  const config: IngestConfig =
    configInput && 'classify' in configInput ? configInput : resolveIngestConfig(configInput);

  const channels = await selectStaleChannels(db, config.batchSize, config.now());
  const channelsProcessed: ChannelIngestResult[] = [];
  let totalUnitsUsed = 0;
  let quotaExhausted = false;

  for (const channel of channels) {
    const job = channel.refresh_requested_at != null ? 'manual_refresh' : 'ingest';
    const result = await ingestChannel(db, client, channel, config, job);
    channelsProcessed.push(result);
    totalUnitsUsed += result.unitsUsed;
    if (result.quotaExhausted) {
      quotaExhausted = true;
      break;
    }
  }

  return { channelsProcessed, totalUnitsUsed, quotaExhausted };
}

/**
 * Scheduled cron `30 3 * * *` (UTC): enforces the YouTube 30-day data storage rule (§5.2 / §5.6),
 * revalidates videos >25 days old plus flagged (`report_count > 0`) videos, deletes videos that
 * are expired/private/removed/non-embeddable, and refreshes stale channel metadata.
 */
export async function refreshTick(
  db: D1Database,
  client: YouTubeClient,
  configInput?: IngestConfig | IngestEnvVars,
): Promise<RefreshTickResult> {
  const config: IngestConfig =
    configInput && 'classify' in configInput ? configInput : resolveIngestConfig(configInput);

  const now = config.now();
  const staleBeforeMs = now - config.refreshStaleDays * MS_PER_DAY;
  const expireBeforeMs = now - config.refreshExpireDays * MS_PER_DAY;

  const affectedChannels = new Set<string>();
  let videosChecked = 0;
  let videosUpdated = 0;
  let videosDeleted = 0;
  let channelsRefreshed = 0;
  let channelsMissing = 0;
  let unitsUsed = 0;
  let quotaExhausted = false;
  let errorMessage: string | undefined;

  // Step 1: Always delete rows past day 30 FIRST (even if quota is exhausted today).
  const expired = await deleteExpiredVideos(db, expireBeforeMs);
  const expiredDeleted = expired.deletedCount;
  for (const cid of expired.affectedChannelIds) {
    affectedChannels.add(cid);
  }

  try {
    // Step 2: Revalidate flagged (report_count > 0) and stale (>25d) videos.
    const candidates = await selectVideosForRefresh(db, staleBeforeMs, config.refreshMaxVideos);
    for (let i = 0; i < candidates.length; i += 50) {
      const batch = candidates.slice(i, i + 50);
      const ids = batch.map((c) => c.id);
      const channelByVideoId = new Map(batch.map((c) => [c.id, c.channel_id]));

      const fetched = await client.getVideos(ids);
      unitsUsed += 1;
      const fetchedMap = new Map(fetched.map((v) => [v.id, v]));

      const toDelete: string[] = [];
      const toUpdate: VideoUpsertRow[] = [];

      for (const id of ids) {
        const channelId = channelByVideoId.get(id)!;
        affectedChannels.add(channelId);
        const video = fetchedMap.get(id);
        videosChecked += 1;

        if (!video) {
          // Removed or turned private (invisible to API)
          toDelete.push(id);
          continue;
        }

        const result = classify(video, config.classify);
        if (result.reason === 'not_public' || result.reason === 'not_embeddable') {
          toDelete.push(id);
          continue;
        }

        toUpdate.push(toUpsertRow(video, channelId, config, now, true));
      }

      if (toDelete.length > 0) {
        videosDeleted += await deleteVideosByIds(db, toDelete);
      }
      if (toUpdate.length > 0) {
        await upsertVideos(db, toUpdate, { forceTouchCheckedAt: true });
        videosUpdated += toUpdate.length;
      }
    }

    // Step 3: Refresh stale channel metadata (>25d).
    const staleChannels = await selectStaleChannelsForMetadataRefresh(
      db,
      staleBeforeMs,
      config.refreshMaxChannels,
    );
    for (const ch of staleChannels) {
      const fresh = await client.getChannelById(ch.id);
      unitsUsed += 1;
      if (!fresh) {
        channelsMissing += 1;
        await updateChannelAfterIngest(db, {
          channelId: ch.id,
          status: 'error',
          eligibleCount: ch.eligible_count,
          ingestCursor: ch.ingest_cursor,
          completed: false,
          now,
        });
      } else {
        await updateChannelMetadata(db, fresh, now);
        channelsRefreshed += 1;
      }
    }
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      quotaExhausted = true;
      errorMessage = err.message;
    } else {
      errorMessage = redactApiKey(err instanceof Error ? err.message : String(err));
    }
  }

  // Step 4: Recompute eligible_count and status for every channel touched by deletions/updates.
  for (const channelId of affectedChannels) {
    await recomputeChannelStatus(db, channelId, config.minEligibleVideos, now);
  }

  await writeIngestLog(db, {
    at: now,
    channelId: null,
    job: 'refresh',
    units: unitsUsed,
    ok: !errorMessage,
    message: errorMessage
      ? `Refresh stopped early (${errorMessage}): expiredDeleted=${expiredDeleted}, checked=${videosChecked}, updated=${videosUpdated}, deleted=${videosDeleted}`
      : `expiredDeleted=${expiredDeleted}, checked=${videosChecked}, updated=${videosUpdated}, deleted=${videosDeleted}, channelsRefreshed=${channelsRefreshed}, channelsMissing=${channelsMissing}`,
  });

  return {
    expiredDeleted,
    videosChecked,
    videosUpdated,
    videosDeleted,
    channelsRefreshed,
    channelsMissing,
    unitsUsed,
    quotaExhausted,
    error: errorMessage,
  };
}

export interface ScheduledIngestEnv extends IngestEnvVars {
  DB: D1Database;
  YOUTUBE_API_KEY?: string;
}

/** Convenience entry for `worker/index.ts` cron `*\/10 * * * *`. */
export async function runScheduledIngest(
  env: ScheduledIngestEnv,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): Promise<IngestTickResult | null> {
  if (!env.YOUTUBE_API_KEY) {
    console.warn('Skipping ingestTick: YOUTUBE_API_KEY is not configured');
    return null;
  }
  const config = resolveIngestConfig(env);
  const client = new YouTubeClient({
    apiKey: env.YOUTUBE_API_KEY,
    quota: new D1QuotaLedger(env.DB, config.dailyQuotaStop),
    fetchFn,
  });
  return ingestTick(env.DB, client, config);
}

/** Convenience entry for `worker/index.ts` cron `30 3 * * *`. */
export async function runScheduledRefresh(
  env: ScheduledIngestEnv,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): Promise<RefreshTickResult | null> {
  if (!env.YOUTUBE_API_KEY) {
    console.warn('Skipping refreshTick: YOUTUBE_API_KEY is not configured');
    return null;
  }
  const config = resolveIngestConfig(env);
  const client = new YouTubeClient({
    apiKey: env.YOUTUBE_API_KEY,
    quota: new D1QuotaLedger(env.DB, config.dailyQuotaStop),
    fetchFn,
  });
  return refreshTick(env.DB, client, config);
}

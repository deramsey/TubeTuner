import type { ClassifyConfig } from '../youtube';

export const MS_PER_MINUTE = 60_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;

/** Exponential backoff schedule for failing channels (10m, 30m, 2h, 6h cap; TT-G10). */
export const INGEST_BACKOFF_SCHEDULE_MS = [
  10 * MS_PER_MINUTE,
  30 * MS_PER_MINUTE,
  2 * MS_PER_HOUR,
  6 * MS_PER_HOUR,
] as const;

export function computeBackoffMs(attemptCount: number): number {
  if (!Number.isFinite(attemptCount) || attemptCount <= 0) return 0;
  const idx = Math.min(Math.floor(attemptCount) - 1, INGEST_BACKOFF_SCHEDULE_MS.length - 1);
  return INGEST_BACKOFF_SCHEDULE_MS[idx]!;
}

export interface IngestEnvVars {
  REGION?: string;
  MIN_DURATION_SEC?: string | number;
  MAX_DURATION_SEC?: string | number;
  MIN_ELIGIBLE_VIDEOS?: string | number;
  MAX_VIDEOS_PER_CHANNEL?: string | number;
  INGEST_BATCH_SIZE?: string | number;
  INGEST_MAX_PAGES_PER_TICK?: string | number;
  DAILY_QUOTA_STOP?: string | number;
  REFRESH_STALE_DAYS?: string | number;
  REFRESH_EXPIRE_DAYS?: string | number;
  REFRESH_MAX_VIDEOS?: string | number;
  REFRESH_MAX_CHANNELS?: string | number;
  VIDEO_TOUCH_MIN_AGE_DAYS?: string | number;
}

export interface IngestConfig {
  classify: ClassifyConfig;
  minEligibleVideos: number;
  maxVideosPerChannel: number;
  batchSize: number;
  /** Cap playlist pages per channel per tick to stay inside Workers Free 50 subrequest / 50 D1 query limits. */
  maxPagesPerTick: number;
  dailyQuotaStop: number;
  refreshStaleDays: number;
  refreshExpireDays: number;
  refreshMaxVideos: number;
  refreshMaxChannels: number;
  /** Skip rewriting last_checked_at when an unchanged video was checked more recently than this (default 7d; TT-G11). */
  lastCheckedMinAgeMs: number;
  now: () => number;
}

function parsePositiveInt(value: string | number | undefined, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return fallback;
}

export function resolveIngestConfig(
  env: IngestEnvVars = {},
  overrides: Partial<IngestConfig> = {},
): IngestConfig {
  const base: IngestConfig = {
    classify: {
      region: (env.REGION ?? 'US').toUpperCase(),
      minDurationSec: parsePositiveInt(env.MIN_DURATION_SEC, 181),
      maxDurationSec: parsePositiveInt(env.MAX_DURATION_SEC, 7_200),
    },
    minEligibleVideos: parsePositiveInt(env.MIN_ELIGIBLE_VIDEOS, 25),
    maxVideosPerChannel: parsePositiveInt(env.MAX_VIDEOS_PER_CHANNEL, 500),
    batchSize: parsePositiveInt(env.INGEST_BATCH_SIZE, 1),
    maxPagesPerTick: parsePositiveInt(env.INGEST_MAX_PAGES_PER_TICK, 5),
    dailyQuotaStop: parsePositiveInt(env.DAILY_QUOTA_STOP, 8_000),
    refreshStaleDays: parsePositiveInt(env.REFRESH_STALE_DAYS, 25),
    refreshExpireDays: parsePositiveInt(env.REFRESH_EXPIRE_DAYS, 30),
    refreshMaxVideos: parsePositiveInt(env.REFRESH_MAX_VIDEOS, 150),
    refreshMaxChannels: parsePositiveInt(env.REFRESH_MAX_CHANNELS, 5),
    lastCheckedMinAgeMs: parsePositiveInt(env.VIDEO_TOUCH_MIN_AGE_DAYS, 7) * MS_PER_DAY,
    now: () => Date.now(),
  };

  return {
    ...base,
    ...overrides,
    classify: {
      ...base.classify,
      ...overrides.classify,
    },
  };
}

export interface Bindings {
  DB: D1Database;
  CACHE: KVNamespace;
  REGION: string;
  MIN_DURATION_SEC: string;
  MAX_DURATION_SEC: string;
  MIN_ELIGIBLE_VIDEOS: string;
  MAX_VIDEOS_PER_CHANNEL: string;
  INGEST_BATCH_SIZE: string;
  DAILY_QUOTA_STOP: string;
  SCHEDULE_SALT: string;
  YOUTUBE_API_KEY?: string;
  ADMIN_TOKEN?: string;
  SESSION_SECRET?: string;
}

export type WorkerEnv = { Bindings: Bindings };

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
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE channel_genres (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  genre_slug TEXT NOT NULL REFERENCES genres(slug),
  PRIMARY KEY (channel_id, genre_slug)
);
CREATE TABLE videos (
  id TEXT PRIMARY KEY, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  title TEXT NOT NULL, thumbnail_url TEXT, duration_sec INTEGER NOT NULL,
  published_at INTEGER, eligible INTEGER NOT NULL, exclude_reason TEXT,
  report_count INTEGER NOT NULL DEFAULT 0,
  last_checked_at INTEGER NOT NULL
);
CREATE INDEX idx_videos_channel_eligible ON videos(channel_id, eligible);
CREATE INDEX idx_videos_checked ON videos(last_checked_at);
CREATE TABLE ingest_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, channel_id TEXT,
  job TEXT NOT NULL, units INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL, message TEXT
);
CREATE TABLE quota_ledger (day TEXT PRIMARY KEY, units INTEGER NOT NULL DEFAULT 0);

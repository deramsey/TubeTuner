CREATE TABLE lineup_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO lineup_revision (id) VALUES (1);

CREATE TABLE video_report_limits (
  ip_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
CREATE INDEX idx_video_report_limits_window ON video_report_limits(window_start);

CREATE TABLE channel_previews (
  channel_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  handle TEXT,
  avatar_url TEXT,
  uploads_playlist_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE channel_refresh_requests (
  channel_id TEXT PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
  requested_at INTEGER NOT NULL
);
CREATE INDEX idx_channel_refresh_requested ON channel_refresh_requests(requested_at);

-- Additive backoff columns so failing channels never starve the ingest queue (TT-G10).
ALTER TABLE channels ADD COLUMN last_attempt_at INTEGER;
ALTER TABLE channels ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channels ADD COLUMN next_attempt_at INTEGER;
CREATE INDEX idx_channels_next_attempt ON channels(enabled, next_attempt_at);

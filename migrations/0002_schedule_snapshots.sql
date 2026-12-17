-- The unique key chooses one snapshot when cold Workers race across KV locations.
CREATE TABLE schedule_snapshots (
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, day)
);
CREATE INDEX idx_schedule_snapshots_expiry ON schedule_snapshots(expires_at);

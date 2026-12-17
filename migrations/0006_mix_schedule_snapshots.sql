-- Mix IDs are derived from genres. Creator snapshots retain their existing channel foreign key.
CREATE TABLE mix_schedule_snapshots (
  channel_id TEXT NOT NULL,
  day TEXT NOT NULL,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, day)
);
CREATE INDEX idx_mix_schedule_snapshots_expiry ON mix_schedule_snapshots(expires_at);

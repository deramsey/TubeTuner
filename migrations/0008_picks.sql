CREATE TABLE picks_channels (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE CHECK (number BETWEEN 9001 AND 9099),
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  starts_on TEXT,
  ends_on TEXT,
  loop_epoch INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on)
);

CREATE TABLE picks_videos (
  channel_id TEXT NOT NULL REFERENCES picks_channels(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  video_id TEXT NOT NULL,
  title TEXT,
  duration_sec INTEGER CHECK (duration_sec IS NULL OR duration_sec > 0),
  thumbnail_url TEXT,
  creator_channel_id TEXT,
  creator_title TEXT,
  embeddable INTEGER NOT NULL DEFAULT 0,
  checked_at INTEGER NOT NULL,
  reason TEXT,
  PRIMARY KEY (channel_id, position),
  UNIQUE (channel_id, video_id)
);
CREATE INDEX idx_picks_videos_refresh ON picks_videos(checked_at, video_id);
CREATE INDEX idx_picks_videos_video ON picks_videos(video_id);

CREATE TRIGGER picks_number_insert BEFORE INSERT ON picks_channels
WHEN EXISTS (SELECT 1 FROM channels WHERE number = NEW.number)
  OR EXISTS (SELECT 1 FROM genres WHERE NEW.number BETWEEN number_block AND number_block + 99)
BEGIN
  SELECT RAISE(ABORT, 'PICKS_NUMBER_IN_USE');
END;

CREATE TRIGGER picks_number_update BEFORE UPDATE OF number ON picks_channels
WHEN EXISTS (SELECT 1 FROM channels WHERE number = NEW.number)
  OR EXISTS (SELECT 1 FROM genres WHERE NEW.number BETWEEN number_block AND number_block + 99)
BEGIN
  SELECT RAISE(ABORT, 'PICKS_NUMBER_IN_USE');
END;

CREATE TRIGGER creator_picks_number_insert BEFORE INSERT ON channels
WHEN EXISTS (SELECT 1 FROM picks_channels WHERE number = NEW.number)
BEGIN
  SELECT RAISE(ABORT, 'PICKS_NUMBER_IN_USE');
END;

CREATE TRIGGER creator_picks_number_update BEFORE UPDATE OF number ON channels
WHEN EXISTS (SELECT 1 FROM picks_channels WHERE number = NEW.number)
BEGIN
  SELECT RAISE(ABORT, 'PICKS_NUMBER_IN_USE');
END;

CREATE TRIGGER genre_picks_block_insert BEFORE INSERT ON genres
WHEN EXISTS (SELECT 1 FROM picks_channels WHERE number BETWEEN NEW.number_block AND NEW.number_block + 99)
BEGIN
  SELECT RAISE(ABORT, 'PICKS_NUMBER_IN_USE');
END;

CREATE TRIGGER genre_picks_block_update BEFORE UPDATE OF number_block ON genres
WHEN NEW.number_block <> OLD.number_block
  AND EXISTS (SELECT 1 FROM picks_channels WHERE number BETWEEN NEW.number_block AND NEW.number_block + 99)
BEGIN
  SELECT RAISE(ABORT, 'PICKS_NUMBER_IN_USE');
END;

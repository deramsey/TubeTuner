ALTER TABLE genres ADD COLUMN mix_revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE videos ADD COLUMN mix_playback_blocked INTEGER NOT NULL DEFAULT 0;

-- Admin mutations invalidate inside their existing transaction. This trigger covers ingest
-- and refresh status transitions without another write on ordinary channel ingestion.
CREATE TRIGGER invalidate_mixes_after_live_exit
AFTER UPDATE OF status ON channels
WHEN OLD.status = 'live' AND NEW.status <> 'live' AND OLD.enabled = 1 AND NEW.enabled = 1
BEGIN
  UPDATE genres SET mix_revision = mix_revision + 1
  WHERE slug = OLD.primary_genre
     OR slug IN (SELECT genre_slug FROM channel_genres WHERE channel_id = OLD.id);

  DELETE FROM mix_schedule_snapshots
  WHERE day IN (date('now'), date('now', '+1 day'))
    AND channel_id IN (
      SELECT 'mix:' || OLD.primary_genre
      UNION
      SELECT 'mix:' || genre_slug FROM channel_genres WHERE channel_id = OLD.id
    );

  UPDATE lineup_revision SET revision = revision + 1 WHERE id = 1;
END;

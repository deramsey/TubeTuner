CREATE INDEX idx_ingest_log_missing_youtube_key
ON ingest_log(at)
WHERE ok = 0 AND message = 'YOUTUBE_API_KEY not configured';

export function IngestWarning({ warnings }: { warnings?: string[] }) {
  if (!warnings?.includes('missingYouTubeKey')) return null;

  return (
    <div className="admin-ingest-warning" role="alert">
      <strong>YouTube API key is missing.</strong>
      <p>Scheduled ingest and refresh are paused. Add <code>YOUTUBE_API_KEY</code> to the Worker runtime secrets.</p>
    </div>
  );
}

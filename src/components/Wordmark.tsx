export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`cw-wordmark ${compact ? 'cw-wordmark--compact' : ''}`} aria-label="CouchWave">
      <span className="cw-wordmark__mark" aria-hidden="true"><i /><i /></span>
      <span>Couch<span>Wave</span></span>
    </div>
  );
}

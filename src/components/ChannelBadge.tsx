import type { CSSProperties } from 'react';
import { resolveIcon } from '../../shared/icons';

function GenreIcon({ icon }: { icon?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={resolveIcon(icon).path} />
    </svg>
  );
}

export function ChannelBadge({ number, title, accent, avatarUrl, mix = false, genreIcon }: { number: number; title: string; accent: string; avatarUrl?: string; mix?: boolean; genreIcon?: string }) {
  return (
    <div className="cw-channel-badge" style={{ '--channel-accent': accent } as CSSProperties}>
      {mix
        ? <span className="cw-channel-badge__fallback cw-channel-badge__genre"><GenreIcon icon={genreIcon} /></span>
        : avatarUrl ? <img src={avatarUrl} alt="" /> : <span aria-hidden="true" className="cw-channel-badge__fallback">{title.slice(0, 1)}</span>}
      <span className="cw-channel-badge__number">{number}</span>
    </div>
  );
}

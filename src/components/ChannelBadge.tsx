import type { CSSProperties } from 'react';

export function ChannelBadge({ number, title, accent, avatarUrl }: { number: number; title: string; accent: string; avatarUrl?: string }) {
  return (
    <div className="cw-channel-badge" style={{ '--channel-accent': accent } as CSSProperties}>
      {avatarUrl ? <img src={avatarUrl} alt="" /> : <span aria-hidden="true" className="cw-channel-badge__fallback">{title.slice(0, 1)}</span>}
      <span className="cw-channel-badge__number">{number}</span>
    </div>
  );
}

import type { CSSProperties } from 'react';

function GenreIcon({ icon }: { icon?: string }) {
  const paths: Record<string, string> = {
    atom: 'M12 12h.01 M12 2c2.8 0 5 4.5 5 10s-2.2 10-5 10-5-4.5-5-10S9.2 2 12 2z M3.3 7c1.4-2.4 6.4-2.1 10.7.7s6.7 7.3 5.3 9.7-6.4 2.1-10.7-.7S1.9 9.4 3.3 7z M20.7 7c-1.4-2.4-6.4-2.1-10.7.7S3.3 15 4.7 17.4s6.4 2.1 10.7-.7S22.1 9.4 20.7 7z',
    cpu: 'M8 3v3m4-3v3m4-3v3M8 18v3m4-3v3m4-3v3M3 8h3m-3 4h3m-3 4h3m12-8h3m-3 4h3m-3 4h3M6 6h12v12H6z M9 9h6v6H9z',
    gamepad: 'M7 8h10c2 0 3 2 4 6s0 5-2 5l-4-3H9l-4 3c-2 0-3-1-2-5s2-6 4-6z M7 12h4m-2-2v4m7-2h.01m2 2h.01',
    smile: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M8 10h.01M16 10h.01M8 14c2 3 6 3 8 0',
    fork: 'M5 3v6c0 2 3 2 3 0V3m-1.5 0v18M15 3c-2 3-2 8 1 8h2M18 3v18',
    compass: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M16 8l-2 6-6 2 2-6z',
    hammer: 'M14 4l3-2 5 5-3 3-2-2-9 12-3-3L17 6z',
    landmark: 'M3 9l9-6 9 6z M5 10v8m5-8v8m4-8v8m5-8v8M3 19h18M2 22h20',
    car: 'M4 16l1-5 2-4h10l2 4 1 5v3h-3v-2H7v2H4z M5 11h14 M7 14h.01M17 14h.01',
    palette: 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.5 1.5 0 0 1 1-2.8h2a4 4 0 0 0 4-4C21 6 17 3 12 3z M7 11h.01M9 7h.01M14 7h.01M17 10h.01',
  };
  const aliases: Record<string, string> = { chip: 'cpu', 'gamepad-2': 'gamepad', laugh: 'smile', utensils: 'fork' };
  const key = icon ? (aliases[icon] ?? icon) : '';
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[key] ?? paths.atom} />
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

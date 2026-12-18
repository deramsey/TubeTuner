type WatchIconName = 'up' | 'down' | 'star' | 'guide' | 'sound' | 'muted' | 'fullscreen' | 'watch' | 'browse' | 'search';

const paths: Record<WatchIconName, string> = {
  watch: 'M3 5h18v12H3z M8 21h8 M12 17v4',
  browse: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  search: 'M15 15l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  guide: 'M4 5h16v14H4z M4 10h16 M4 15h16 M10 5v14',
  sound: 'M4 10v4h4l5 4V6l-5 4z M16 9a4 4 0 010 6 M18 6a8 8 0 010 12',
  muted: 'M4 10v4h4l5 4V6l-5 4z M17 10l4 4m0-4l-4 4',
  fullscreen: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
};

export function WatchIcon({ name, filled = false }: { name: WatchIconName; filled?: boolean }) {
  return <svg className="watch-icon" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

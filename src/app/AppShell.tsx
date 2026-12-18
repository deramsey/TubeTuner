import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { IconButton, Wordmark } from '../components';
import { WatchIcon } from '../components/WatchIcon';
import { finderSearch, isWatchPath, navigationSearch, WATCH_SEARCH_BUTTON_ID } from '../lib/watchNavigation';
import { readLocal } from '../lib/storage';

const sections = [
  { pathname: '/guide', label: 'Guide', icon: 'guide' },
  { pathname: '/browse', label: 'Browse', icon: 'browse' },
  { pathname: '/favorites', label: 'Favorites', icon: 'star' },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const contentRef = useRef<HTMLDivElement>(null);
  const watching = isWatchPath(location.pathname);
  const search = navigationSearch(location.search);
  const to = (pathname: string) => ({ pathname, search });
  const savedWatchPath = () => {
    const last = readLocal<number>('lastChannel', 101);
    return Number.isSafeInteger(last) && last > 0 ? `/c/${last}` : '/c/101';
  };

  const openSearch = () => {
    // The URL can change before the previous route finishes rendering.
    const { pathname, search } = window.location;
    const onWatch = isWatchPath(pathname);
    navigate({ pathname: onWatch ? pathname : savedWatchPath(), search: finderSearch(search, onWatch) }, { replace: onWatch });
  };

  // Channel changes within Watch keep the current scroll position.
  const screen = watching ? '/' : location.pathname;
  useLayoutEffect(() => { contentRef.current?.scrollTo({ top: 0 }); }, [screen]);

  return (
    <div className="cw-app">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="cw-shell-header">
        <Link to={to('/')} aria-label="CouchWave home"><Wordmark compact /></Link>
        <div className="cw-shell-actions">
          <nav className="cw-shell-nav" aria-label="Primary navigation">
            {sections.map(({ pathname, label }) => <NavLink key={pathname} to={to(pathname)}>{label}</NavLink>)}
          </nav>
          <IconButton id={WATCH_SEARCH_BUTTON_ID} label="Search channels" onClick={openSearch}><WatchIcon name="search" /></IconButton>
        </div>
      </header>
      <nav className="cw-mobile-tabs" aria-label="Primary navigation">
        <Link to={to(watching ? location.pathname : savedWatchPath())} aria-current={watching ? 'page' : undefined}>
          <WatchIcon name="watch" />
          <span>Watch</span>
        </Link>
        {sections.map(({ pathname, label, icon }) => (
          <NavLink key={pathname} to={to(pathname)}>
            <WatchIcon name={icon} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="cw-shell-content" ref={contentRef}>
        <main id="main-content" className="cw-shell-main" tabIndex={-1}>{children}</main>
        <footer className="cw-footer">
          <span>Powered by YouTube embeds</span>
          <span>Not affiliated with YouTube</span>
          <nav aria-label="Legal">
            <NavLink to={to('/about')}>About</NavLink>
            <NavLink to={to('/terms')}>Terms</NavLink>
            <NavLink to={to('/privacy')}>Privacy</NavLink>
            <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a>
          </nav>
        </footer>
      </div>
    </div>
  );
}

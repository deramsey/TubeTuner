import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Wordmark } from '../components';

export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const to = (pathname: string) => ({ pathname, search: location.search });
  return (
    <div className="cw-app">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="cw-shell-header">
        <NavLink to={to('/')} aria-label="CouchWave home"><Wordmark compact /></NavLink>
        <nav className="cw-shell-nav" aria-label="Primary navigation">
          <NavLink to={to('/guide')}>Guide</NavLink>
          <NavLink to={to('/browse')}>Browse</NavLink>
        </nav>
      </header>
      <main id="main-content" className="cw-shell-main">{children}</main>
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
  );
}

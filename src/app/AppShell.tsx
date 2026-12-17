import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Wordmark } from '../components';

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="cw-app">
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="cw-shell-header">
        <NavLink to="/" aria-label="CouchWave home"><Wordmark compact /></NavLink>
        <nav className="cw-shell-nav" aria-label="Primary navigation">
          <NavLink to="/guide">Guide</NavLink>
          <NavLink to="/browse">Browse</NavLink>
        </nav>
      </header>
      <main id="main-content" className="cw-shell-main">{children}</main>
    </div>
  );
}

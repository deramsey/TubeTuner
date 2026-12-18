import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isWatchPath, navigationSearch, WATCH_SEARCH_BUTTON_ID } from '../lib/watchNavigation';

export function useWatchFinder() {
  const location = useLocation();
  const navigate = useNavigate();
  const [finderOpen, setFinderOpen] = useState(false);
  const finderButtonRef = useRef<HTMLButtonElement>(null);
  const openedFromHeader = useRef(false);
  const consumedKey = useRef<string | null>(null);
  const watching = isWatchPath(location.pathname);
  const finderRequested = watching && new URLSearchParams(location.search).get('find') === '1';

  useEffect(() => { if (!watching) setFinderOpen(false); }, [watching]);

  useEffect(() => {
    if (!finderRequested || consumedKey.current === location.key) return;
    consumedKey.current = location.key;
    openedFromHeader.current = true;
    setFinderOpen((open) => !open);
    navigate({ pathname: location.pathname, search: navigationSearch(location.search), hash: location.hash }, { replace: true });
  }, [finderRequested, location.hash, location.key, location.pathname, location.search, navigate]);

  const openFinder = () => {
    openedFromHeader.current = false;
    setFinderOpen(true);
  };
  const closeFinder = () => {
    setFinderOpen(false);
    requestAnimationFrame(() => {
      const button = finderButtonRef.current;
      if (!openedFromHeader.current && button?.getClientRects().length) button.focus();
      else document.getElementById(WATCH_SEARCH_BUTTON_ID)?.focus();
    });
  };
  return { finderOpen, finderRequested, finderButtonRef, openFinder, closeFinder };
}

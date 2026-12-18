import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isWatchPath, navigationSearch, WATCH_SEARCH_BUTTON_ID } from '../lib/watchNavigation';

export function useWatchFinder() {
  const location = useLocation();
  const navigate = useNavigate();
  const watching = isWatchPath(location.pathname);
  const [finder, setFinder] = useState({ open: false, watching });
  if (finder.watching !== watching) setFinder({ open: false, watching });
  const finderButtonRef = useRef<HTMLButtonElement>(null);
  const openedFromHeader = useRef(false);
  const consumedKey = useRef<string | null>(null);
  const request = new URLSearchParams(location.search).get('find');
  const finderRequested = watching && (request === '1' || request === 'toggle');

  useEffect(() => {
    if (!finderRequested || consumedKey.current === location.key) return;
    consumedKey.current = location.key;
    openedFromHeader.current = true;
    setFinder((current) => ({ ...current, open: request === '1' || !current.open }));
    navigate({ pathname: location.pathname, search: navigationSearch(location.search), hash: location.hash }, { replace: true });
  }, [finderRequested, location.hash, location.key, location.pathname, location.search, navigate, request]);

  const openFinder = () => {
    openedFromHeader.current = false;
    setFinder({ open: true, watching });
  };
  const closeFinder = () => {
    setFinder({ open: false, watching });
    requestAnimationFrame(() => {
      const button = finderButtonRef.current;
      if (!openedFromHeader.current && button?.getClientRects().length) button.focus();
      else document.getElementById(WATCH_SEARCH_BUTTON_ID)?.focus();
    });
  };
  return { finderOpen: watching && finder.open, finderRequested, finderButtonRef, openFinder, closeFinder };
}

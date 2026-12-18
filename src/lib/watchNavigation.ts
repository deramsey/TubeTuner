export const WATCH_SEARCH_BUTTON_ID = 'watch-search-button';

export function isWatchPath(pathname: string) {
  return pathname === '/' || /^\/c\/[^/]+\/?$/.test(pathname);
}

export function navigationSearch(search: string) {
  const params = new URLSearchParams(search);
  if (!params.has('find')) return search;
  params.delete('find');
  const remaining = params.toString();
  return remaining ? `?${remaining}` : '';
}

export function finderSearch(search: string) {
  const params = new URLSearchParams(search);
  params.set('find', '1');
  return `?${params}`;
}

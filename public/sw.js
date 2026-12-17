/* global self, caches, fetch, URL, Response, console */
// Bump the version when offline.html, fonts, or icons change.
const CACHE = 'couchwave-static-v1';
const PREFIX = 'couchwave-static-';
const OFFLINE = '/offline.html';
const ICONS = new Set(['/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/favicon.svg', '/favicon.ico']);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => {
      const response = await (await caches.open(CACHE)).match(OFFLINE);
      if (!response) return Response.error();
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers });
    }));
    return;
  }

  if (!url.pathname.startsWith('/assets/') && !url.pathname.startsWith('/fonts/') && !ICONS.has(url.pathname)) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      await cache.put(request, response.clone()).catch((error) => console.error('Could not cache asset:', error));
    }
    return response;
  }));
});

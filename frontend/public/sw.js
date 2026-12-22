/*
 * Keeps the app's own files, a small set of posters and one offline page.
 * Nothing under /api/ is ever read from or written to a cache: those answers belong to a signed-in person.
 */
const SHELL = 'cinemind-shell-v1';
const POSTERS = 'cinemind-posters-v1';
const MAX_POSTERS = 150;
const MAX_FILES = 200;

async function keepOfflinePage() {
  const cache = await caches.open(SHELL);
  const page = await fetch('/offline', { cache: 'reload' });
  if (!page.ok) throw new Error('The offline page is missing');
  const html = await page.clone().text();
  // The file names change with every build, so they are read from the page itself.
  const files = [...new Set(html.match(/\/_next\/static\/[^"'\\\s?)]+/g) ?? [])];
  await cache.put('/offline', page);
  await Promise.allSettled(files.map((f) => cache.add(f)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(keepOfflinePage().then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('cinemind-') && n !== SHELL && n !== POSTERS).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cache, max) {
  const keys = (await cache.keys()).filter((r) => !r.url.endsWith('/offline'));
  await Promise.all(keys.slice(0, Math.max(0, keys.length - max)).map((k) => cache.delete(k)));
}
async function cacheFirst(event, name, max, load) {
  const cache = await caches.open(name);
  const hit = await cache.match(event.request);
  if (hit) return hit;
  const res = await load();
  if (res.ok) event.waitUntil(cache.put(event.request, res.clone()).then(() => trim(cache, max)));
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || (url.origin === self.location.origin && url.pathname.startsWith('/api/'))) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await (await caches.open(SHELL)).match('/offline')) ?? Response.error()));
  } else if (url.origin === self.location.origin && url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(event, SHELL, MAX_FILES, () => fetch(request)));
  } else if (url.hostname === 'image.tmdb.org' && url.pathname.startsWith('/t/p/w') && request.destination === 'image') {
    // Asked for with CORS, because browsers charge far more storage for responses they cannot inspect.
    event.respondWith(cacheFirst(event, POSTERS, MAX_POSTERS, () => fetch(url.href, { mode: 'cors', credentials: 'omit' })).catch(() => fetch(request)));
  }
});

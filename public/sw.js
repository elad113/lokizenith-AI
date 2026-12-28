/* Lokizenith service worker — offline shell + runtime caching.
 *
 * Strategies:
 *  - Precache (install): app shell + enterprise / power-hub assets.
 *    Each URL is cached individually with its own catch, so a missing
 *    optional asset (e.g. power-hub not deployed yet) never fails install.
 *  - Navigations: network-first, falling back to the cached page,
 *    then the cached home page, then /offline.html.
 *  - Static assets (css/js/images/fonts): stale-while-revalidate.
 *  - /api/: never cached — except GET *state endpoints, which are
 *    network-first with a cached fallback (auth/session/user/admin
 *    endpoints are always excluded, as are no-store/private responses).
 *  - Non-GET and cross-origin requests are left untouched.
 *
 * Bump SW_VERSION to invalidate every cache on the next visit.
 */

const SW_VERSION = 'v3-2026-12-28';
const CACHE_PREFIX = 'lokizenith-';
const PRECACHE_CACHE = `${CACHE_PREFIX}precache-${SW_VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}runtime-${SW_VERSION}`;
const STATE_CACHE = `${CACHE_PREFIX}state-${SW_VERSION}`;
const CURRENT_CACHES = [PRECACHE_CACHE, RUNTIME_CACHE, STATE_CACHE];

const OFFLINE_URL = '/offline.html';

// Only the offline shell is precached. Feature bundles (Enterprise, Power
// Hub, Science AI, Meetings, Admin) load lazily on first use and are then
// runtime-cached; precaching them taxed every first visit.
const PRECACHE_URLS = [
  '/',
  OFFLINE_URL,
  '/media/icon-192.png',
  '/media/icon-512.png',
];

const STATIC_EXTENSIONS =
  /\.(?:css|js|mjs|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot)$/i;
const STATIC_DESTINATIONS = new Set(['style', 'script', 'image', 'font', 'worker']);

/* ------------------------------------------------------------------ */
/* Lifecycle                                                          */
/* ------------------------------------------------------------------ */

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PRECACHE_CACHE);
      // Individual adds with a catch each: one 404 must not sink the rest
      // (cache.addAll is all-or-nothing, so it is deliberately not used).
      await Promise.all(
        PRECACHE_URLS.map((url) =>
          cache.add(url).catch((err) => {
            console.warn(`[sw ${SW_VERSION}] precache skipped ${url}:`, err);
          })
        )
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Drop caches from older versions of this worker.
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && !CURRENT_CACHES.includes(key))
          .map((key) => caches.delete(key))
      );
      // Faster navigations where supported; harmless elsewhere.
      if (self.registration.navigationPreload) {
        try {
          await self.registration.navigationPreload.enable();
        } catch (_) {
          /* navigation preload is best-effort */
        }
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data.type === 'GET_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ type: 'SW_VERSION', version: SW_VERSION });
  }
});

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

function isCacheable(response) {
  if (!response || !response.ok || response.status !== 200) return false;
  const cacheControl = (response.headers.get('Cache-Control') || '').toLowerCase();
  return !cacheControl.includes('no-store') && !cacheControl.includes('private');
}

async function putInCache(cacheName, request, response) {
  if (!isCacheable(response)) return;
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone());
  } catch (_) {
    /* quota / opaque / range responses: caching is best-effort */
  }
}

function isStateEndpoint(pathname) {
  if (!pathname.startsWith('/api/')) return false;
  // Never persist anything identity- or session-shaped.
  if (/(?:auth|session|token|login|logout|me|user|account|admin)/i.test(pathname)) {
    return false;
  }
  return pathname === '/api/state' || pathname.endsWith('/state');
}

function isStaticAsset(request, url) {
  return STATIC_DESTINATIONS.has(request.destination) || STATIC_EXTENSIONS.test(url.pathname);
}

/* ------------------------------------------------------------------ */
/* Strategies                                                         */
/* ------------------------------------------------------------------ */

// Network-first for page navigations; offline fallback chain:
// exact cached page -> cached home -> offline page.
async function handleNavigation(event) {
  const { request } = event;
  try {
    const preload = event.preloadResponse ? await event.preloadResponse : null;
    const response = preload || (await fetch(request));
    if (isCacheable(response)) {
      event.waitUntil(putInCache(RUNTIME_CACHE, request, response));
    }
    return response;
  } catch (_) {
    const cachedPage = await caches.match(request, { ignoreSearch: true });
    if (cachedPage) return cachedPage;
    const cachedHome = await caches.match('/', { ignoreSearch: true });
    if (cachedHome) return cachedHome;
    const offline = await caches.match(OFFLINE_URL, { ignoreSearch: true });
    if (offline) return offline;
    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

// Stale-while-revalidate for static assets. ignoreSearch lets a
// precached /enterprise.css serve a versioned /enterprise.css?v=11
// request offline, while the fresh copy replaces it in the background.
async function handleStaticAsset(event) {
  const { request } = event;
  const cached = await caches.match(request, { ignoreSearch: true });

  // Versioned (?v=...) and hashed (/assets/) URLs are immutable: serve from
  // cache with no background revalidation request at all.
  const url = new URL(request.url);
  if (cached && (url.searchParams.has('v') || url.pathname.startsWith('/assets/'))) {
    return cached;
  }

  const network = fetch(request)
    .then((response) => {
      if (isCacheable(response)) {
        event.waitUntil(putInCache(RUNTIME_CACHE, request, response));
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(network); // revalidate in the background
    return cached;
  }
  const response = await network;
  if (response) return response;
  return new Response('', { status: 504, statusText: 'Offline and not cached' });
}

// Network-first for the optional GET state endpoints, so the UI can
// show last-known state offline instead of breaking outright.
async function handleState(event) {
  const { request } = event;
  try {
    const response = await fetch(request);
    if (isCacheable(response)) {
      event.waitUntil(putInCache(STATE_CACHE, request, response));
    }
    return response;
  } catch (_) {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    return new Response(JSON.stringify({ offline: true, error: 'offline' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
}

// Anything else same-origin: network-first, cached copy as a last resort.
async function handleDefault(event) {
  const { request } = event;
  try {
    const response = await fetch(request);
    if (isCacheable(response)) {
      event.waitUntil(putInCache(RUNTIME_CACHE, request, response));
    }
    return response;
  } catch (_) {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

/* ------------------------------------------------------------------ */
/* Fetch routing                                                      */
/* ------------------------------------------------------------------ */

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only GET is ever intercepted; writes go straight to the network.
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }

  // Cross-origin (CDNs, APIs of other services): leave untouched.
  if (url.origin !== self.location.origin) return;

  // API: no caching at all, except the optional GET state endpoints.
  if (url.pathname.startsWith('/api/')) {
    if (isStateEndpoint(url.pathname)) {
      event.respondWith(handleState(event));
    }
    return;
  }

  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(handleNavigation(event));
    return;
  }

  if (isStaticAsset(request, url)) {
    event.respondWith(handleStaticAsset(event));
    return;
  }

  event.respondWith(handleDefault(event));
});

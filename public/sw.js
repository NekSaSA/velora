const CACHE_NAME = 'velora-shell-v2';
const APP_SHELL = [
  './',
  './index.html',
  './mobile.html',
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Never intercept byte-range requests so iOS WebKit <audio> streaming never breaks
  if (request.headers.has('range')) return;

  const url = new URL(request.url);

  // Bypass all cross-origin audio/API requests
  if (url.origin !== self.location.origin) return;

  // Bypass /api/ requests
  if (url.pathname.includes('/api/')) return;

  // Network-first for navigation HTML with cache fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then(
            (cached) =>
              cached ||
              caches.match(url.pathname.endsWith('mobile.html') ? './mobile.html' : './index.html') ||
              caches.match('./'),
          ),
        ),
    );
    return;
  }

  // Cache-first with network populate for same-origin app shell & ./assets/*
  const isAsset = url.pathname.includes('/assets/');
  const isShell = APP_SHELL.some((entry) => {
    const resolved = new URL(entry, self.registration.scope).pathname;
    return url.pathname === resolved;
  });

  if (isShell) {
    // Stale-while-revalidate so manifest/icons refresh cleanly across releases
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          const network = fetch(request)
            .then((response) => {
              if (response.ok && response.status === 200) {
                cache.put(request, response.clone());
              }
              return response;
            })
            .catch(() => cached);
          return cached || network;
        }),
      ),
    );
    return;
  }

  if (isAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
  }
});

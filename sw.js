const CACHE_NAME = 'vfr-planner-shell-v4';
const SHELL_ASSETS = [
  './',
  './index.html',
  './flight.html',
  './links.html',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          SHELL_ASSETS.map((asset) =>
            cache.add(new Request(asset, { cache: 'reload' }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('vfr-planner-shell-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isPwaStatic =
    url.pathname.endsWith('.webmanifest') || url.pathname.includes('/icons/');
  if (isPwaStatic) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then(async (res) => {
            if (res && res.ok) {
              const cache = await caches.open(CACHE_NAME);
              cache.put(request, res.clone());
            }
            return res;
          })
      )
    );
    return;
  }

  const isHtmlOrNav =
    request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('.html');

  if (!isHtmlOrNav) return;

  const cleanKeyUrl = new URL(url.pathname, url.origin).href;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);

      try {
        const networkRes = await fetch(request, { signal: controller.signal });
        clearTimeout(timeoutId);
        if (networkRes && networkRes.ok) {
          cache.put(cleanKeyUrl, networkRes.clone());
        }
        return networkRes;
      } catch {
        clearTimeout(timeoutId);
        return (
          (await cache.match(cleanKeyUrl, { ignoreSearch: true })) ||
          (await cache.match('./index.html')) ||
          (await cache.match('./flight.html')) ||
          Response.error()
        );
      }
    })()
  );
});

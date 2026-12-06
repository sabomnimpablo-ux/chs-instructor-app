const CACHE_NAME = 'chs-instructor-pwa-v9';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/app.js',
  './js/storage.js',
  './js/sound.js',
  './js/belts.js',
  './js/mockData.js',
  './js/api.js',
  './js/offlineQueue.js',
  './js/views/asistencia.js',
  './js/views/caja.js',
  './js/views/info.js',
  './js/views/examen.js',
  './js/views/stock.js',
  './js/views/hoy.js',
  './assets/CHS_web_optimized.png',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        // Revalidación silenciosa en segundo plano para mantener actualizado el shell
        fetch(req)
          .then((netRes) => {
            if (netRes && netRes.ok) {
              caches.open(CACHE_NAME).then((c) => c.put(req, netRes.clone()));
            }
          })
          .catch(() => {});
        return cached;
      }

      return fetch(req)
        .then((netRes) => {
          if (netRes && netRes.ok) {
            const copy = netRes.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return netRes;
        })
        .catch(() => {
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('', { status: 503, statusText: 'Offline' });
        });
    })
  );
});

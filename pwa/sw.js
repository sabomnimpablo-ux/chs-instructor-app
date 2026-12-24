const CACHE_NAME = 'chs-instructor-pwa-v57';

const APP_SHELL = [
  './',
  './manifest.json',
  './css/styles.css',
  './js/app.js',
  './js/i18n.js',
  './js/installPrompt.js',
  './js/profile.js',
  './js/storage.js',
  './js/sound.js',
  './js/belts.js',
  './js/mockData.js',
  './js/api.js',
  './js/offlineQueue.js',
  './js/syncPanel.js',
  './js/whatsapp.js',
  './js/asdBonifico.js',
  './js/catalogAdmin.js',
  './js/contextualAi.js',
  './js/dojangProfileModal.js',
  './js/examExport.js',
  './js/paymentPlansModal.js',
  './js/photoImport.js',
  './js/quickStudentModal.js',
  './js/quickStockModal.js',
  './js/spreadsheetParser.js',
  './js/stockHelpers.js',
  './js/studentDuplicates.js',
  './js/studentImportModal.js',
  './js/viewFilters.js',
  './js/views/inicio.js',
  './js/views/asistencia.js',
  './js/views/caja.js',
  './js/views/info.js',
  './js/views/examen.js',
  './js/views/stock.js',
  './js/views/hoy.js',
  './js/views/ia.js',
  './js/views/jarvisLive.js',
  './js/vendor/genai-live.bundle.js',
  './js/views/mendoza.js',
  './js/views/internacional.js',
  './js/views/volanteo.js',
  './js/views/mas.js',
  './js/views/herramientas.js',
  './assets/CHS_web_optimized.png',
  './assets/catalog/dobok.jpg',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

function cleanResponse(res) {
  if (!res || !res.redirected) return res;
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: new Headers(res.headers)
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const entry of APP_SHELL) {
        try {
          const res = await fetch(entry, { cache: 'reload' });
          if (res && res.ok) {
            await cache.put(entry, cleanResponse(res));
          }
        } catch (_) {}
      }
    })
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
  if (url.pathname.startsWith('/f/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch('./', { cache: 'no-cache' })
        .then(async (netRes) => {
          const cleaned = cleanResponse(netRes);
          if (cleaned && cleaned.ok) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put('./', cleaned.clone());
          }
          return cleaned;
        })
        .catch(async () => {
          const cached = await caches.match('./');
          if (cached) return cleanResponse(cached);
          return new Response('', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) {
        fetch(req)
          .then((netRes) => {
            if (netRes && netRes.ok) {
              const cleaned = cleanResponse(netRes);
              caches.open(CACHE_NAME).then((c) => c.put(req, cleaned.clone()));
            }
          })
          .catch(() => {});
        return cleanResponse(cached);
      }

      return fetch(req)
        .then((netRes) => {
          const cleaned = cleanResponse(netRes);
          if (cleaned && cleaned.ok) {
            const copy = cleaned.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return cleaned;
        })
        .catch(() => new Response('', { status: 503, statusText: 'Offline' }));
    })
  );
});

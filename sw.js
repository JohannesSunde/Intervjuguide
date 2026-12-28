const CACHE = 'intervjuguide-v2';

const SHELL = [
  './',
  './index.html',
  './css/styles.css',
  './js/app.js',
  './js/storage.js',
  './js/model.js',
  './js/langflow.js',
  './js/markdown.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './assets/figma/fieldwork-mark.svg',
  './assets/figma/chevron.svg',
  './assets/figma/trash.svg',
  './assets/figma/plus.svg',
  './assets/figma/file-workspace.svg',
  './assets/figma/upload.svg',
  './assets/figma/rerun.svg',
  './assets/figma/file-preview.svg',
  './assets/figma/download.svg',
  './assets/figma/plus-new-project.svg',
  './assets/figma/file-delete.svg',
  './assets/figma/alert.svg',
  './assets/figma/trash-delete.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(request, cacheKey) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      try {
        await cache.put(cacheKey, response.clone());
      } catch {
        // A cache quota error must not replace a fresh network response.
      }
    }
    return response;
  } catch (error) {
    const cached = await cache.match(cacheKey) ?? await caches.match(request);
    if (cached) {
      return cached;
    }
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(
      networkFirst(event.request, './index.html').catch(async () => {
        const cached = await caches.match('./');
        return cached ?? Response.error();
      }),
    );
    return;
  }

  event.respondWith(
    networkFirst(event.request, event.request).catch(() => Response.error()),
  );
});

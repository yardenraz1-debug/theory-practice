// Offline cache. Network first, so updates reach the phone as soon as it is online;
// the cached copy is used only when the phone is offline.
const CACHE = 'theory-practice-v5-1';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'practice.css',
  'explain.css',
  'config.js',
  'questions.json',
  'sync.js',
  'app.js',
  'manifest.webmanifest',
  'icon.svg',
  'images/574.jpg',
  'images/907.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((c) => c.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

// Offline cache. Network first, so updates reach the phone as soon as it is online;
// the cached copy is used only when the phone is offline.
const CACHE = 'theory-practice-v5-2';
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
  // cache: 'reload' skips the browser's own HTTP cache, so a new version never
  // stores an old copy of a file.
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
  );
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
  // Files from this site are always checked with the server (cache: 'no-cache'), because
  // GitHub Pages lets browsers keep files for 10 minutes, which made updates arrive late.
  const sameSite = new URL(event.request.url).origin === self.location.origin;
  let request = event.request;
  if (sameSite) {
    // A page load cannot be copied with new options, so it is rebuilt from its address.
    request = event.request.mode === 'navigate'
      ? new Request(event.request.url, { cache: 'no-cache' })
      : new Request(event.request, { cache: 'no-cache' });
  }
  event.respondWith(
    fetch(request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((c) => c.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});

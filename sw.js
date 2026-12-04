// Offline cache. Network first, so updates reach the phone as soon as it is online;
// the cached copy is used only when the phone is offline.
const CACHE = 'theory-practice-v6-5';
const SHELL = [
  './',
  'index.html',
  'fonts.css',
  'styles.css',
  'config.js',
  'questions.json',
  'sync.js',
  'app.js',
  'manifest.webmanifest',
  'icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'icons/badge-96.png',
  'images/574.jpg',
  'images/907.jpg',
  'fonts/frank-ruhl-libre-hebrew-500-normal.woff2',
  'fonts/frank-ruhl-libre-hebrew-700-normal.woff2',
  'fonts/frank-ruhl-libre-latin-500-normal.woff2',
  'fonts/frank-ruhl-libre-latin-700-normal.woff2',
  'fonts/fredoka-hebrew-400-normal.woff2',
  'fonts/fredoka-hebrew-600-normal.woff2',
  'fonts/fredoka-hebrew-700-normal.woff2',
  'fonts/fredoka-latin-400-normal.woff2',
  'fonts/fredoka-latin-600-normal.woff2',
  'fonts/fredoka-latin-700-normal.woff2',
  'fonts/heebo-hebrew-400-normal.woff2',
  'fonts/heebo-hebrew-600-normal.woff2',
  'fonts/heebo-hebrew-700-normal.woff2',
  'fonts/heebo-latin-400-normal.woff2',
  'fonts/heebo-latin-600-normal.woff2',
  'fonts/heebo-latin-700-normal.woff2',
  'fonts/rubik-hebrew-400-normal.woff2',
  'fonts/rubik-hebrew-600-normal.woff2',
  'fonts/rubik-hebrew-700-normal.woff2',
  'fonts/rubik-latin-400-normal.woff2',
  'fonts/rubik-latin-600-normal.woff2',
  'fonts/rubik-latin-700-normal.woff2',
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

// Reminder notifications sent by the server (Supabase function theory-reminders).
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'למידת תאוריה', {
      body: data.body || '',
      icon: 'icons/icon-192.png',
      // Small icon in the status bar: white on transparent, as Android expects.
      badge: 'icons/badge-96.png',
      tag: data.tag || 'theory-reminder',
      renotify: true,
      lang: 'he',
      dir: 'rtl',
      data: { url: data.url || './' },
    })
  );
});

// Tapping the notification opens the app (or brings it to the front).
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) return c.focus();
      }
      return self.clients.openWindow(url);
    })
  );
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

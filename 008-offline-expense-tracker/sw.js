// Service worker: precache the app shell so the tracker opens with no network.
// Bump VERSION whenever a shell file changes so clients pick up the new copy.
const VERSION = 'v1';
const SHELL = [
  './', 'index.html', 'app.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'src/categories.js', 'src/csv.js', 'src/dates.js', 'src/money.js', 'src/parse.js', 'src/sample.js', 'src/store.js', 'src/summary.js',
];
const SHELL_CACHE = `shell-${VERSION}`;
const FONT_CACHE = 'fonts';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // Network first for same-origin so updates land when online; cache when offline.
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(req, copy)); }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit ?? (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))),
    );
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    // Fonts: cache first; the app falls back to system fonts if they never loaded.
    e.respondWith(caches.open(FONT_CACHE).then(async (c) => (await c.match(req)) ?? fetch(req).then((res) => { c.put(req, res.clone()); return res; })));
  }
});

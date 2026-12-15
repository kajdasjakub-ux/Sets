const CACHE = 'sets-v45';
const FILES = ['./', 'icon.png', 'manifest.json'];

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

// Other sites under the same github.io address share this storage, so only old Sets copies go.
self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sets-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The saved copy opens at once, also with a weak signal in the gym, and is refreshed in the
// background for the next time. no-cache skips the browser's own copy (GitHub Pages lets it
// keep files for 10 minutes).
self.addEventListener('fetch', (ev) => {
  const path = (url) => new URL(url, self.registration.scope).href.split(/[?#]/)[0].replace(/index\.html$/, '');
  const file = FILES.find((f) => path(f) === path(ev.request.url));
  if (ev.request.method !== 'GET' || !file) return;
  const opened = caches.open(CACHE);
  const refreshed = fetch(ev.request, { cache: 'no-cache' }).then(async (res) => {
    // keep only good answers, so a 404 never replaces the working copy
    if (res.ok) await (await opened).put(file, res.clone());
    return res;
  });
  ev.waitUntil(refreshed.catch(() => {}));
  ev.respondWith(opened.then((c) => c.match(file)).then((saved) => saved || refreshed));
});

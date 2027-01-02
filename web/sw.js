// Lets the website start without a connection. The network always comes first, the copy is only used if it does not answer.
const NAME = 'talk-picker', FILES = ['./', 'web.js', 'player.js', 'event.json', 'schedule.json', 'notes.json', 'workshops.json', 'fonts/fonts.css'];

self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url), home = new URL(self.registration.scope);
  // Google, the CCC and the pages of single talks are left alone.
  if (e.request.method !== 'GET' || url.origin !== home.origin || !url.pathname.startsWith(home.pathname) || url.pathname.startsWith(`${home.pathname}t/`)) return;
  e.respondWith((async () => {
    const cache = await caches.open(NAME), old = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then(async r => { if (r.ok) await cache.put(url.origin + url.pathname, r.clone()); return r });
    if (!old) return fresh;
    const late = new Promise(done => { setTimeout(done, 5000, old) });
    return Promise.race([fresh.catch(() => old), late]);
  })());
});

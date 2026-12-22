// Lets the installed planner (Windows, Chrome or Edge "Install app") open without a connection.
// Network first: online, every file comes fresh from the server as before, so updates show at once and
// nothing is slowed; a copy is kept, and used only when the network fails. Only the planner's own files
// (this folder) are kept, one copy per file whatever its ?v= stamp. Sky images and other sites are left
// alone: they need the internet anyway.
const CACHE = 'planner-offline-1';
const HERE = new URL('./', self.location).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(HERE)) return;
  if (new URL(req.url).pathname === '/__atp-folder') return; // a picture from a folder, handed over by the Android app
  if (req.url.startsWith(HERE + 'star-catalogue/')) return; // kept by the planner itself, not copied again here
  const key = req.url.split('?')[0].split('#')[0];
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}));
      }
      return res;
    } catch (err) {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(key) ?? (req.mode === 'navigate' ? await cache.match(HERE) : undefined);
      if (hit) return hit;
      throw err;
    }
  })());
});

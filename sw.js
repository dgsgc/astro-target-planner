// Lets the installed planner (Windows, Chrome or Edge "Install app") open without a connection.
// Network first: online, every file comes from the server (the page itself checked fresh each time),
// so updates show at once; a copy is kept, and used only when the network fails. Only the planner's own files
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
  // The page itself is checked with the server every time (a quick "not changed" when it hasn't),
  // so an update shows at once instead of after GitHub's 10-minute cache. Its scripts and styles
  // carry a version stamp (added when the site is published), so they can be kept as normal.
  const page = req.mode === 'navigate' || key.endsWith('.html') || key === HERE;
  e.respondWith((async () => {
    try {
      let res = page ? await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : await fetch(req);
      if (page && res.redirected) res = await fetch(req); // a navigation can't take a redirected answer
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

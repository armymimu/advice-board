const CACHE = 'price-board-v1';
const SHELL = ['./', 'app.js', 'styles.css'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
});

// While the host wakes up it can answer with its own loading page, which must never replace our copy.
async function isOurs(request, res) {
  const isHtml = (res.headers.get('content-type') || '').includes('text/html');
  if (request.mode !== 'navigate') return !isHtml;
  return isHtml && (await res.text()).includes('src="app.js"');
}

// Open instantly from the phone's own copy, then refresh that copy for next time.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('.json')) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then(async (res) => {
      if (res.ok && await isOurs(e.request, res.clone())) await cache.put(e.request, res.clone());
      return res;
    });
    if (!cached) return fresh;
    e.waitUntil(fresh.catch(() => {}));
    return cached;
  }));
});

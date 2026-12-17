// Economía · service worker: shell cache-first y datos siempre red-primero sin duplicados.
const CACHE = 'economia-v7';
const SHELL = ['./', 'index.html', 'styles.css?v=7', 'app.js?v=7', 'manifest.webmanifest', 'icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function redPrimero(req, clave, fallbacks = []) {
  const cache = await caches.open(CACHE);
  try {
    const r = await fetch(req, { cache: 'no-cache' });
    if (r.ok) {
      await cache.put(clave, r.clone());
      return r;
    }
    for (const f of [clave, ...fallbacks]) {
      const hit = await cache.match(f, { ignoreSearch: true });
      if (hit) return hit;
    }
    return r;
  } catch {
    for (const f of [clave, ...fallbacks]) {
      const hit = await cache.match(f, { ignoreSearch: true });
      if (hit) return hit;
    }
    throw new Error('Sin conexión ni copia en caché');
  }
}

async function cachePrimero(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) await cache.put(req, r.clone());
  return r;
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  if (/\/data\/[^/]+\.json$/.test(url.pathname)) {
    const key = new Request(url.origin + url.pathname);
    e.respondWith(redPrimero(e.request, key));
    return;
  }

  if (e.request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) {
    e.respondWith(redPrimero(e.request, e.request, ['./', 'index.html']));
    return;
  }

  e.respondWith(cachePrimero(e.request));
});

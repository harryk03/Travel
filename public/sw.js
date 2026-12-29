// Offline support. Trip data itself is cached by the app in localStorage; Supabase calls are never cached here.
// - Pages: network first, but use the saved copy after a few seconds so weak signal doesn't leave a blank screen.
// - /assets/*: Vite gives these unique names per build, so a saved copy is always right (cache first).
// - Map: tiles are saved as you look at the map, so areas you've already viewed still show offline.
const CACHE = 'trip-hq-v3'; // unchanged so updating this file keeps what's saved
const TILES = 'trip-hq-tiles-v1';
const MAX_TILES = 1500;
// "Download for offline" on the recs page saves into these (see src/lib/offline.ts, same names). They're never
// trimmed, and they're kept across updates; older versions of them are cleared.
const OFFLINE_MAP = 'trip-hq-offline-map-v2';
const OFFLINE = ['trip-hq-offline-app-v2', 'trip-hq-offline-recs-v2', OFFLINE_MAP];
const TIMEOUT_MS = 3500;

// Saves the page plus the scripts, styles and fonts it needs, so the app opens offline from the first visit.
async function saveAppShell() {
  const c = await caches.open(CACHE);
  const res = await fetch('/index.html', { cache: 'no-store' });
  if (!res.ok) throw new Error('page not saved');
  const html = await res.clone().text();
  await c.put('/index.html', res);
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  for (const css of assets.filter((a) => a.endsWith('.css'))) {
    const r = await fetch(css).catch(() => null);
    if (!r || !r.ok) continue;
    const text = await r.clone().text();
    await c.put(css, r);
    for (const m of text.matchAll(/url\(["']?(\/assets\/[^"')]+)["']?\)/g)) assets.push(m[1]);
  }
  await Promise.all([...new Set(assets)].map((a) => c.match(a, { ignoreVary: true }).then((hit) => hit || c.add(a).catch(() => {}))));
}

self.addEventListener('install', (e) => {
  e.waitUntil(saveAppShell().catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Only drop older saved copies once this version has its own page saved (else keep them as the offline fallback).
    if (await (await caches.open(CACHE)).match('/index.html')) {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE && k !== TILES && !OFFLINE.includes(k)).map((k) => caches.delete(k)));
    }
    await self.clients.claim();
  })());
});

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (err) => { clearTimeout(t); reject(err); });
  });
}

// Network first; if it fails or is slow, use a saved copy. A late network answer still refreshes the cache.
// preferCache: look there first for the saved copy (the downloaded map, so its style and tile list match its tiles).
function networkFirst(req, cacheName, key, preferCache) {
  const net = fetch(req).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(cacheName).then((c) => c.put(key, copy));
    }
    return res;
  });
  return withTimeout(net, TIMEOUT_MS).catch(async () => {
    const preferred = preferCache ? await (await caches.open(preferCache)).match(key, { ignoreVary: true }) : null;
    const hit = preferred || await caches.match(key, { ignoreVary: true });
    return hit || net; // nothing saved: keep waiting for the network
  });
}

let tileWrites = 0;

async function cacheFirst(req, cacheName, trim) {
  const hit = await caches.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    const copy = res.clone();
    caches.open(cacheName).then(async (c) => {
      await c.put(req, copy);
      if (trim && ++tileWrites % 50 === 0) {
        const keys = await c.keys(); // oldest first
        if (keys.length > MAX_TILES) await Promise.all(keys.slice(0, keys.length - MAX_TILES).map((k) => c.delete(k)));
      }
    });
  }
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'tiles.openfreemap.org') {
    // Tiles, map fonts and icons have file endings and versioned addresses; styles and tile lists can change in place.
    const fixed = !url.pathname.startsWith('/styles/') && /\.[a-z0-9]+$/i.test(url.pathname);
    e.respondWith(fixed ? cacheFirst(req, TILES, true) : networkFirst(req, TILES, req.url, OFFLINE_MAP));
    return;
  }

  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') e.respondWith(networkFirst(req, CACHE, '/index.html'));
  else if (url.pathname.startsWith('/assets/')) e.respondWith(cacheFirst(req, CACHE, false));
  else e.respondWith(networkFirst(req, CACHE, req));
});

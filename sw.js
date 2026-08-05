/* ═══════════════════════════════════════════════════════
   Service Worker — SIRF SQL.js ka WASM engine cache karta hai
   ═══════════════════════════════════════════════════════
   Ye file (613KB) kabhi nahi badalti (SQL.js library version
   fixed hai), isliye ise permanently cache karna safe hai —
   pehli baar download hone ke baad phir kabhi network nahi
   jayegi.

   Baaki app files (index.html, js/*.js) YAHAN CACHE NAHI
   hoti — wo hamesha fresh network se aani chahiye, warna
   naye updates (GitHub Pages push) users tak nahi pahunchenge.

   Agar kabhi SQL.js library upgrade karni ho, CACHE_NAME ka
   version number badha dein (v1 → v2) — purana cache khud
   discard ho jayega aur nayi file dobara download hogi.
   ═══════════════════════════════════════════════════════ */
const CACHE_NAME = 'dm-wasm-cache-v1';
const CACHE_URLS = [
  'assets/js/sql-wasm.wasm',
  'assets/js/sql-wasm.min.js'
];

self.addEventListener('install', function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(function (cache) { return cache.addAll(CACHE_URLS); })
      .catch(function (e) { console.warn('[SW] precache fail:', e); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(
        names.filter(function (n) { return n !== CACHE_NAME; })
             .map(function (n) { return caches.delete(n); })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', function (event) {
  const url = event.request.url;
  const isWasmAsset = CACHE_URLS.some(function (path) { return url.indexOf(path) !== -1; });
  if (!isWasmAsset) return; // baaki sab requests normal (network) se guzarein

  event.respondWith(
    caches.match(event.request).then(function (cached) {
      if (cached) return cached; // ── cache-hit — network call hi nahi hui ──
      return fetch(event.request).then(function (resp) {
        const clone = resp.clone();
        caches.open(CACHE_NAME).then(function (cache) { cache.put(event.request, clone); });
        return resp;
      });
    })
  );
});

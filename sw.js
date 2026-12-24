/* Keeps the last copy of the page and its prices, so Trading Lab still opens with no connection.
 * The network always comes first: the saved copy is used only when it can't be reached.
 * Saved copies are marked with an x-saved-copy header, so the page can say how old its prices are. */
'use strict';
const CACHE = 'trading-lab-v1';
const FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

// Enough to open the page and test a robot. Other prices are kept once they have been looked at.
const SHELL = ['./', 'css/styles.css', 'data/manifest.json', 'data/SPY.json', 'js/vendor/lightweight-charts-4.2.3.js',
  ...['core', 'alpaca', 'finnhub', 'notice', 'charts', 'exam', 'builder', 'app', 'portfolio', 'game', 'live', 'tuner-worker'].map(f => `js/${f}.js`)];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url), here = url.origin === self.location.origin;
  // live/ says whether the daily robot is on, so an old copy would mislead.
  if (req.method !== 'GET' || (!here && !FONTS.test(req.url)) || (here && url.pathname.includes('/live/'))) return;
  // Price files carry ?v=<date>; keep one copy of each.
  const key = here ? url.origin + url.pathname : req.url;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') e.waitUntil(cache.put(key, res.clone()).catch(() => { /* storage full: carry on without a copy */ }));
      return res;
    } catch (err) {
      const saved = await cache.match(key);
      if (!saved) throw err;
      if (saved.type === 'opaque') return saved; // the font stylesheet: can't be rebuilt, and needs no mark
      const headers = new Headers(saved.headers);
      headers.set('x-saved-copy', '1');
      return new Response(saved.body, { status: saved.status, statusText: saved.statusText, headers });
    }
  })());
});

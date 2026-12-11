/* GroundPlot service worker.
   Caches the app shell + CDN libraries so the app reopens instantly / offline
   (map TILES stay network-only — a cache of tiles would balloon fast).
   NOTE: service workers require HTTPS (or localhost); from file:// this never registers. */

'use strict';

const CACHE = 'groundplot-v56';
const TILE_CACHE = 'groundplot-tiles-v1';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  // CDN libraries — cached individually below so one failure doesn't abort install
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/exifr/7.1.3/full.umd.min.js',
  'https://cdn.jsdelivr.net/npm/html2canvas-pro@2.6.6/dist/html2canvas-pro.min.js', // Send PDF builder
  'https://fonts.googleapis.com/css2?family=Archivo:wght@500;600;700&family=IBM+Plex+Mono:wght@400;600&family=Inter:wght@400;500;600&display=swap'
];

/* hosts we must never cache (map tiles) */
const TILE_HOSTS = [
  'server.arcgisonline.com',
  'tile.openstreetmap.org'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache =>
      // cache each item individually; Promise.allSettled so a single CDN
      // hiccup doesn't fail the whole install
      Promise.allSettled(SHELL.map(url => cache.add(url)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== TILE_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Offline groundwork: the app can ask us to pre-cache an area's tiles.
self.addEventListener('message', event => {
  const d = event.data || {};
  if (d.type === 'CACHE_TILES' && Array.isArray(d.urls)) {
    event.waitUntil(
      caches.open(TILE_CACHE)
        .then(c => Promise.allSettled(d.urls.map(u =>
          // CORS first so cached tiles can be drawn into an offline Send PDF;
          // opaque no-cors copy only if the tile server refuses CORS
          fetch(new Request(u, { mode: 'cors' }))
            .then(res => res.ok ? res : Promise.reject(new Error('tile ' + res.status)))
            .catch(() => fetch(new Request(u, { mode: 'no-cors' })))
            .then(res => c.put(u, res))
        )))
        .then(results => {
          const ok = results.filter(r => r.status === 'fulfilled').length;
          if (event.source) event.source.postMessage({ type: 'TILES_CACHED', ok, total: d.urls.length });
        })
    );
  }
  if (d.type === 'CLEAR_TILES') event.waitUntil(caches.delete(TILE_CACHE));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Map tiles: network first; fall back to the offline tile cache
  // (populated on request via the CACHE_TILES message below).
  if (TILE_HOSTS.some(h => url.hostname.endsWith(h))) {
    event.respondWith(
      fetch(req).catch(() => caches.open(TILE_CACHE).then(c => c.match(req)).then(hit => hit || Response.error()))
    );
    return;
  }

  // App shell + libraries: cache-first, then network (and stash a copy).
  event.respondWith(
    caches.match(req, { ignoreSearch: url.origin === self.location.origin }).then(hit => {
      if (hit) return hit;
      return fetch(req).then(res => {
        if (res && res.ok && (res.type === 'basic' || res.type === 'cors')) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    }).catch(() =>
      // offline navigation fallback → cached shell
      req.mode === 'navigate' ? caches.match('./index.html') : Response.error()
    )
  );
});

// MonthWise service worker — offline app shell.
// Bump VERSION whenever you deploy so phones pick up the new files.
const VERSION = 'monthwise-v1';
const SHELL = [
  './', './index.html', './config.js', './store.js', './manifest.json',
  './assets/logo-full.png', './assets/logo-full-white.png', './assets/logo-mark.png',
  './assets/icon-192.png', './assets/icon-512.png', './assets/favicon-32.png',
];
const CDN = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !CDN.includes(url.hostname)) return;        // never cache API / Supabase / Stripe
  if (sameOrigin && /\.mp4$/.test(url.pathname)) return;           // let the browser stream the intro video
  if (req.mode === 'navigate' || (sameOrigin && /\.(html|js|json)$/.test(url.pathname))) {
    // Network first for app code so updates land immediately; cache as offline fallback.
    e.respondWith(fetch(req).then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res; })
      .catch(() => caches.match(req).then(r => r || caches.match('./index.html'))));
    return;
  }
  // Cache first for images, fonts and versioned CDN libraries.
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return res;
  })));
});

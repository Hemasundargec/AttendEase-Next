// Minimal service worker: lets the app install and shows a friendly page when offline.
// It never caches API calls or pages, so attendance numbers are always live.
const CACHE = 'attendease-offline-v1'
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.add('/offline.html')).then(() => self.skipWaiting())) })
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())) })
self.addEventListener('fetch', (e) => {
  const r = e.request
  if (r.mode !== 'navigate' || new URL(r.url).origin !== self.location.origin) return
  e.respondWith(fetch(r).catch(() => caches.match('/offline.html')))
})

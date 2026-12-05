'use strict';
const cacheName = 'kisaki-vertical-materials-v1';
const files = ['./','./index.html','./demo.html',...[1,2,3,4,5,6,8,9].map(n => './page-' + n + '.png')];
self.addEventListener('install', event => event.waitUntil(
  caches.open(cacheName).then(cache => cache.addAll(files)).then(() => self.skipWaiting())
));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(event.request, {ignoreSearch:true}) || Response.error();
  }));
});

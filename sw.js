// Keeps the app installable. It stores nothing: every request goes to the network as usual (the dashboards hold salary
// data and must never be cached on the phone).
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) { e.respondWith(fetch(e.request)); });

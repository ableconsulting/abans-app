// Keeps the app installable. It stores nothing: every request goes to the network as usual (the dashboards hold salary
// data and must never be cached on the phone).
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
// Only the app's own files pass through here; Google sign-in and Drive requests go straight to Google.
self.addEventListener('fetch', function (e) { if (new URL(e.request.url).origin === self.location.origin) e.respondWith(fetch(e.request)); });

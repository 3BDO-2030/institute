/* العنوان القديم: الخدمة دي بتشيل نفسها وتمسح الكاش، وبعدها أي فتحة للتطبيق
   بتروح للعنوان الجديد. بتتنشر على العنوان القديم قبل ما يتقفل. */
var NEW_URL = '__NEW_URL__';

self.addEventListener('install', function () { self.skipWaiting(); });

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.registration.unregister(); })
      .then(function () { return self.clients.claim(); })
      .then(function () { return self.clients.matchAll({ type: 'window' }); })
      .then(function (list) {
        list.forEach(function (c) {
          if (NEW_URL && NEW_URL.indexOf('__NEW') !== 0 && c.navigate) c.navigate(NEW_URL);
        });
      })
  );
});

self.addEventListener('fetch', function (e) {
  e.respondWith(fetch(e.request).catch(function () { return Response.redirect(NEW_URL, 302); }));
});

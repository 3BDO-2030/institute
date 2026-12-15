/* نظام المعهد — service worker
   بيحفظ هيكل التطبيق على الجهاز عشان يفتح من غير نت.
   نداءات الـAPI رايحة لجوجل (أصل تاني) ومش بتتعرض هنا خالص. */
var V = 'mahad-v17';
var SHELL = [
  './', './index.html', './app.js', './app.css',
  './manifest.json', './font-ar.woff', './icon-192.png', './icon-512.png',
  './design/identity.css', './design/tokens.css', './design/ui.css',
  './design/fonts/amiri-arabic-700.woff2'
];

/* فتح التطبيق على شبكة بتعلّق: من غير سقف وقت، الهيكل المحفوظ بيستنى الشبكة
   للأبد والشاشة بتفضل فاضية. بعد 8 ثواني بنرجع للكاش — التطبيق أسرع من الشبكة. */
var NAV_TIMEOUT_MS = 8000;
function navFetch(req) {
  return new Promise(function (resolve, reject) {
    var done = false;
    var t = setTimeout(function () {
      if (done) return; done = true; reject(new Error('nav timeout'));
    }, NAV_TIMEOUT_MS);
    fetch(req).then(function (r) {
      if (done) return; done = true; clearTimeout(t); resolve(r);
    }, function (e) {
      if (done) return; done = true; clearTimeout(t); reject(e);
    });
  });
}

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(V).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        return c.add(u).catch(function () { });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      navFetch(req).then(function (r) {
        /* رد خطأ من السيرفر (502/504 من شبكة الموبايل) مش تطبيق: بنرجّع الكاش.
           قبل كده كان الرد بيتعرض زي ما هو، فالشاشة كانت بتستبدل التطبيق بصفحة خطأ. */
        if (!r || !r.ok) throw new Error('bad status ' + (r && r.status));
        var copy = r.clone();
        caches.open(V).then(function (c) { c.put('./index.html', copy); });
        return r;
      }).catch(function () {
        return caches.match('./index.html').then(function (hit) {
          return hit || caches.match('./');
        }).then(function (hit) {
          return hit || new Response('', { status: 503, headers: { 'content-type': 'text/plain' } });
        });
      })
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (r) {
        if (r && r.ok && r.type === 'basic') {
          var copy = r.clone();
          caches.open(V).then(function (c) { c.put(req, copy); });
        }
        return r;
      });
    })
  );
});

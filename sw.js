/* نظام المعهد — service worker
   بيحفظ هيكل التطبيق على الجهاز عشان يفتح من غير نت.
   نداءات الـAPI رايحة لجوجل (أصل تاني) ومش بتتعرض هنا خالص. */
var V = 'mahad-v20';
var SHELL = [
  './', './index.html', './app.js', './app.css',
  './manifest.json', './font-ar.woff2', './icon-192.png',
  './design/identity.css'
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

/* نفس فكرة navFetch لملفات الهيكل، بس بسقف أقصر: ملف صغير على شبكة بطيئة
   ما يستاهلش يقعد الشاشة مستنية، والكاش موجود كبديل */
var FILE_TIMEOUT_MS = 5000;
function fileFetch(req) {
  return new Promise(function (resolve, reject) {
    var done = false;
    var t = setTimeout(function () {
      if (done) return; done = true; reject(new Error('file timeout'));
    }, FILE_TIMEOUT_MS);
    fetch(req).then(function (r) {
      if (done) return; done = true; clearTimeout(t);
      if (!r || !r.ok) { reject(new Error('bad status ' + (r && r.status))); return; }
      if (r.type === 'basic') {
        var copy = r.clone();
        caches.open(V).then(function (c) { c.put(req, copy); }).catch(function () { });
      }
      resolve(r);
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

  /* ملفات الهيكل: الشبكة الأول (بسقف وقت) والكاش لو الشبكة وقعت أو اتأخرت.
     قبل كده كانت الكاش الأول، فأي نشر بيغيّر app.js من غير ما يرفع رقم النسخة
     كان بيوصل HTML جديد مع app.js قديم — نصّ تطبيق. دلوقتي الاتنين من نفس النشر. */
  e.respondWith(
    fileFetch(req).catch(function () {
      return caches.match(req).then(function (hit) {
        return hit || new Response('', { status: 504, headers: { 'content-type': 'text/plain' } });
      });
    })
  );
});

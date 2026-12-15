/* ============================================================
   نظام المعهد — نسخة الأوفلاين (PWA)
   الواجهة بتشتغل من على GitHub Pages، والبيانات من نفس سكريبت
   جوجل القديم عن طريق باب الـAPI (Api.gs). مفيش أي سيرفر جديد
   ومفيش أي داتا على أي مكان غير جهاز المستخدم.
   ============================================================ */
(function () {
  'use strict';

  /* ===== 1. إعدادات ===== */
  var API_BASE = 'https://script.google.com/macros/s/AKfycbxa8OOA-Dz3U6feXwz5yqQuM6C-8TGjPtBpI0AokM-eNZDP2LzNWPXo-_1l2DrzxnLD/exec';
  var SESSION_MS = 6 * 60 * 60 * 1000;   /* نفس مدة جلسة السكريبت */
  var DB_NAME = 'mahad-offline';
  var ENC_V = 1;   /* إصدار تشفير البيانات على الجهاز */
  /* مفاتيح بتتخزن زي ما هي: بصمة كلمة السر، مؤشرات القفل، ومفتاح الجهاز */
  var PLAIN_KEYS = { session: 1, verifier: 1, lastOwner: 1, unlockFails: 1, lockout: 1, encV: 1, dkey: 1 };

  /* ===== 2. أدوات صغيرة ===== */
  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function uid() { return 'op' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }

  /* ===== خصوصية وملكية البيانات =====
     كل حاجة بتتحفظ على الجهاز بتتخزن تحت اسم صاحب الحساب، والرقم القومي
     بيتخزن مقنّع، والإيصالات والمدفوعات مش بتتحفظ خالص. */
  function ck(k) { return 'u:' + (S.owner || '-') + ':' + k; }
  function maskNid(n) {
    var d = String(n == null ? '' : n).replace(/[^0-9]/g, '');
    if (!d) return '';
    if (d.length < 8) return '••••';
    return d.slice(0, 3) + '•••••••' + d.slice(-4);
  }
  function sanitizeRow(r) {
    return {
      code: r.code || '', name: r.name || '', nid: maskNid(r.nid), phone: r.phone || '',
      gov: r.gov || '', group: r.group || '', verify: r.verify || '',
      notes: r.notes || '', type: r.type || '', pay: r.pay || ''
    };
  }
  function sanitizeFile(f) {
    if (!f) return null;
    return {
      student: sanitizeRow(f.student || {}),
      docs: (f.docs || []).map(function (d) { return { code: d.code, name: d.name, status: d.status }; }),
      missing: f.missing || []
    };
  }
  function fingerprint(r) {
    return [r.name, r.phone, r.gov, r.group, r.notes, r.type]
      .map(function (x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim(); }).join('|');
  }
  var EDIT_FIELDS = ['name', 'phone', 'gov', 'group', 'type', 'notes'];
  function val(x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim(); }
  /* الحقول اللي اتغيّرت فعلاً بين اللي المستخدم شافه واللي حفظه */
  function changedFields(data, snap) {
    if (!snap) return [];
    return EDIT_FIELDS.filter(function (f) { return val(data && data[f]) !== val(snap[f]); });
  }
  function wipeUser(owner, keepOutbox) {
    if (!owner) return Promise.resolve();
    return db().then(function (d) {
      return new Promise(function (res) {
        var t = d.transaction('kv', 'readwrite'), st = t.objectStore('kv');
        var q = st.getAllKeys();
        q.onsuccess = function () {
          (q.result || []).forEach(function (k) {
            if (String(k).indexOf('u:' + owner + ':') !== 0) return;
            if (keepOutbox && k === 'u:' + owner + ':outbox') return;
            st.delete(k);
          });
        };
        t.oncomplete = function () { res(true); };
        t.onerror = function () { res(false); };
      });
    });
  }
  function fmt(ts) {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString('ar-EG', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return new Date(ts).toLocaleString(); }
  }
  function since(ts) {
    if (!ts) return 'لسه ما حصلش تحديث';
    var m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'دلوقتي';
    if (m < 60) return 'من ' + m + ' دقيقة';
    var h = Math.round(m / 60);
    if (h < 24) return 'من ' + h + ' ساعة';
    return 'من ' + Math.round(h / 24) + ' يوم';
  }
  /* سنة دراسية زي 2026-2027 لازم تتعرض من الشمال لليمين جوه النص العربي */
  function fixYears(s) {
    return String(s == null ? '' : s).replace(/(\d{4})\s*-\s*(\d{4})/g, '<span dir="ltr">$1-$2</span>');
  }
  var toastT = null;
  /* تطبيع عربي للبحث: همزات وألف مقصورة وتاء مربوطة وتشكيل */
  function normAr(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ').trim().toLowerCase();
  }
  /* فشل الحفظ على الجهاز لازم يتقال في نفس اللحظة. رسالة «اتحفظ» كانت بتطلع
     قبل ما نتأكد من الكتابة، فكانت بتوعد بحاجة مش موجودة. */
  function saveFail(e) {
    var n = String((e && e.name) || '');
    var m = String((e && e.message) || '');
    var quota = /quota/i.test(n) || /quota/i.test(m);
    toast(quota ? 'مفيش مساحة على الجهاز — التعديل ده مش اتحفظ' : ('مش اتحفظ على الجهاز' + (m ? ' — ' + m : '')), true);
  }
  function toast(msg, bad) {
    var el = $('#toast');
    el.textContent = msg;
    el.className = 'toast' + (bad ? ' bad' : '');
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(function () { el.hidden = true; }, 3800);
  }

  /* ===== 3. التخزين على الجهاز (IndexedDB) ===== */
  var _db = null;
  function db() {
    if (_db) return Promise.resolve(_db);
    return new Promise(function (res, rej) {
      var q = indexedDB.open(DB_NAME, 1);
      q.onupgradeneeded = function () {
        var d = q.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'k' });
      };
      q.onsuccess = function () { _db = q.result; res(_db); };
      q.onerror = function () { rej(q.error); };
    });
  }
  /* ===== 3b. تشفير البيانات على الجهاز =====
     مفتاحين: مفتاح من كلمة السر (S.key) لملفات الطلبة والتوكن، ومفتاح الجهاز
     (S.dkey) للطابور بس، عشان كلمة سر منسية ما تضيّعش تعديلات لسه ما اتزامنت.
     المفتاح بيتحسب وقت الفتح ويفضل في الذاكرة بس — مش بيتخزن. */
  function isEnc(v) { return !!(v && typeof v === 'object' && v.__e === 1 && v.iv && v.ct); }
  function isQueueKey(k) { return /:outbox$|:op:/.test(String(k)); }
  function needKey(k) {
    if (PLAIN_KEYS[k]) return null;
    return isQueueKey(k) ? S.dkey : S.key;
  }
  function aadFor(k) { return new TextEncoder().encode('mahad|' + ENC_V + '|' + String(k)); }
  function encVal(k, v, key) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var pt = new TextEncoder().encode(JSON.stringify(v));
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: aadFor(k) }, key, pt).then(function (ct) {
      return { __e: ENC_V, iv: b64(iv), ct: b64(ct) };
    });
  }
  function decVal(k, rec, key) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv), additionalData: aadFor(k) }, key, unb64(rec.ct))
      .then(function (pt) { return JSON.parse(new TextDecoder().decode(pt)); });
  }
  function deviceKey() {
    if (S.dkey) return Promise.resolve(S.dkey);
    return kvGet('dkey').then(function (r) {
      if (r && r.v && r.v.type === 'secret') { S.dkey = r.v; return S.dkey; }
      return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']).then(function (k) {
        S.dkey = k;
        return kvPut('dkey', k).then(function () { return k; });
      });
    });
  }
  function kvGet(k) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction('kv', 'readonly').objectStore('kv').get(k);
        t.onsuccess = function () { res(t.result || null); };
        t.onerror = function () { rej(t.error); };
      });
    }).then(function (row) {
      if (!row) return null;
      var key = needKey(k);
      if (!key || !isEnc(row.v)) return row;                 /* نص عادي قديم أو مفتاح مش موجود */
      return decVal(k, row.v, key).then(function (v) { return { k: k, v: v }; })
        .catch(function () { S.encErr = true; return null; });
    });
  }
  function kvPut(k, v) {
    var key = needKey(k);
    if (!PLAIN_KEYS[k] && !key) return Promise.resolve(false);   /* مقفول: مفيش مفتاح في الذاكرة */
    var prep = key ? encVal(k, v, key) : Promise.resolve(v);
    return prep.then(function (rec) {
      return db().then(function (d) {
        return new Promise(function (res, rej) {
          var t = d.transaction('kv', 'readwrite').objectStore('kv').put({ k: k, v: rec });
          t.onsuccess = function () { res(true); };
          t.onerror = function () { rej(t.error); };
        });
      });
    });
  }
  /* ترقية مرة واحدة: أي حاجة قديمة مكتوبة نص عادي بتتشفّر عند أول فتح بالمفتاح */
  function migrateEnc() {
    return kvGet('encV').then(function (r) {
      if (r && r.v) return true;
      return db().then(function (d) {
        return new Promise(function (res) {
          var t = d.transaction('kv', 'readonly').objectStore('kv').getAll();
          t.onsuccess = function () { res(t.result || []); };
          t.onerror = function () { res([]); };
        });
      }).then(function (rows) {
        var chain = Promise.resolve();
        rows.forEach(function (row) {
          if (isEnc(row.v) || PLAIN_KEYS[row.k]) return;
          if (String(row.k).indexOf('u:' + S.owner + ':') !== 0 && row.k !== 'tok') return;
          chain = chain.then(function () { return kvPut(row.k, row.v); });
        });
        return chain;
      }).then(function () { return kvPut('encV', 1); }).catch(function () { return false; });
    });
  }
  function kvDel(k) {
    return db().then(function (d) {
      return new Promise(function (res) {
        var t = d.transaction('kv', 'readwrite').objectStore('kv').delete(k);
        t.onsuccess = function () { res(true); };
        t.onerror = function () { res(false); };
      });
    });
  }
  function kvClear() {
    return db().then(function (d) {
      return new Promise(function (res) {
        var t = d.transaction('kv', 'readwrite').objectStore('kv').clear();
        t.onsuccess = function () { res(true); };
        t.onerror = function () { res(false); };
      });
    });
  }

  /* ===== 4. الاتصال بالسكريبت =====
     script.google.com مش بيرجّع Access-Control-Allow-Origin، فالمتصفح
     مش بيقدر يقرا رد fetch عادي. الحل:
     - القراءة: <script src> (JSONP) — المتصفح بيسمح بيه دايمًا.
     - الكتابة: POST مش مقروء (no-cors) وبعدين بنسأل عن النتيجة بـopId. */
  function jsonp(params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var name = 'cb' + Math.random().toString(36).slice(2);
      var url = API_BASE + '?p=api&fn=' + encodeURIComponent(params.fn) + '&cb=' + name;
      if (params.token) url += '&token=' + encodeURIComponent(params.token);
      if (params.args && params.args.length) url += '&args=' + encodeURIComponent(JSON.stringify(params.args));
      if (params.opId) url += '&opId=' + encodeURIComponent(params.opId);
      if (params.ofn) url += '&ofn=' + encodeURIComponent(params.ofn);
      if (params.uh) url += '&uh=' + encodeURIComponent(params.uh);
      var s = document.createElement('script');
      var done = false;
      var t = setTimeout(function () { S.netFail = true; finish(new Error('انتهت مدة الاتصال بالسيرفر')); }, timeoutMs || 12000);
      function finish(err, data) {
        if (done) return;
        done = true;
        clearTimeout(t);
        try { delete window[name]; } catch (e) { window[name] = undefined; }
        if (s.parentNode) s.parentNode.removeChild(s);
        if (err) reject(err); else resolve(data);
      }
      window[name] = function (data) { finish(null, data); };
      s.onerror = function () { S.netFail = true; finish(new Error('مفيش اتصال بالسيرفر')); };
      s.src = url;
      document.head.appendChild(s);
    });
  }

  function tokenFp(token) {
    /* بصمة التوكن (SHA-256 أول 8 بايت) — البوابة بتقارنها عشان محدش يقرا
       نتيجة عملية مش بتاعته. البصمة نفسها مش سر: مش بتفتح حاجة لوحدها. */
    if (!token) return Promise.resolve('');
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(token))).then(function (h) {
      var b = new Uint8Array(h), o = '';
      for (var i = 0; i < 8; i++) o += ('0' + b[i].toString(16)).slice(-2);
      return o;
    }).catch(function () { return ''; });
  }

  function postCall(fn, token, args, deadlineMs, opId) {
    opId = opId || uid();
    var uh = '';
    return tokenFp(token).then(function (fp) {
      uh = fp;
      var body = JSON.stringify({ fn: fn, token: token || '', args: args || [], opId: opId, uh: fp });
      return fetch(API_BASE + '?p=api', {
        method: 'POST',
        mode: 'no-cors',
        cache: 'no-store',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: body
      });
    }).then(function () {
      var deadline = Date.now() + (deadlineMs || 15000);
      var wait = 600;
      function poll() {
        if (Date.now() > deadline) throw new Error('السيرفر ما ردّش في الوقت — البند هيتعاد');
        return sleep(wait).then(function () {
          wait = Math.min(wait + 300, 2200);
          return jsonp({ fn: 'opResult', opId: opId, ofn: fn, uh: uh }, 8000).catch(function () { return null; });
        }).then(function (r) {
          if (r && r.state === 'done') return r;
          return poll();
        });
      }
      return poll();
    });
  }

  function unwrap(r) {
    if (!r || typeof r !== 'object') throw new Error('رد غير مفهوم من السيرفر');
    if (!r.ok) {
      var e = new Error(r.error || 'حصل خطأ');
      e.session = /الجلسة/.test(String(r.error || ''));
      throw e;
    }
    return r.result;
  }
  /* القراءة بقت بتمشي على نفس مسار POST: التوكن في جسم الطلب، مش في رابط.
     الرابط الوحيد اللي بيتنادى بعد كده هو opResult برقم العملية بس. */
  /* القراءة لسه على مسار الرابط: البوابة مش بتقبل قراءة على POST، ولما تقبلها
     بترجّع صفحة HTML مش JSON، فالتحويل لـPOST لوحده هيبطّأ كل قراءة للضعف
     من غير ما يشيل التوكن من الرابط. التغيير الصح على السيرفر — تحت. */
  /* قراءة على POST: التوكن في جسم الطلب، والرد JSON في نفس النداء.
     أول نداء بعد أي نشر ممكن يفشل (تحويل بارد من غير هيدرز CORS) — بنعيد
     مرة واحدة بس قبل ما نعتبر البوابة واقفة. */
  /* قراءة ليها سقف وقت. من غير السقف ده، نداء على شبكة بتعلّق (عمود واحد إشارة)
     بيسيب الشاشة على «بيحدّث البيانات…» للأبد، ومفيش طريقة للخروج غير إعادة التحميل. */
  var READ_TIMEOUT_MS = 12000;
  function fetchWithTimeout(url, opts, ms) {
    if (typeof AbortController !== 'function') {
      return Promise.race([fetch(url, opts), sleep(ms).then(function () {
        var e = new Error('انتهت مدة الاتصال بالسيرفر'); e.timeout = true; throw e;
      })]);
    }
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, ms);
    var o = {}; for (var k in opts) o[k] = opts[k];
    o.signal = ctl.signal;
    return fetch(url, o).then(function (r) { clearTimeout(timer); return r; }, function (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') { var t = new Error('انتهت مدة الاتصال بالسيرفر'); t.timeout = true; throw t; }
      throw e;
    });
  }
  /* نوعين فشل مختلفين، وكل واحد ليه رد مختلف:
     - الشبكة ساقطة أو بترفض: netFail = true، والتطبيق يبقى أوفلاين ويوري آخر بيانات.
     - السيرفر رد برد مقطوع أو مش مفهوم: netFail ما يتغيّرش، والتطبيق يفضل أونلاين
       ويوري رسالة خطأ، عشان رد وحش واحد ما يقفلش التطبيق على وضع الأوفلاين. */
  function postJson(fn, token, args, isRetry) {
    var body = JSON.stringify({ fn: fn, token: token || '', args: args || [] });
    return fetchWithTimeout(API_BASE + '?p=api', {
      method: 'POST', mode: 'cors', cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body
    }, READ_TIMEOUT_MS).then(function (res) { return res.text(); }).then(function (t) {
      var d = null;
      try { d = JSON.parse(t); } catch (e) { d = null; }
      if (!d || typeof d !== 'object') {
        var bad = new Error('رد ناقص من السيرفر');
        bad.bad = true;
        throw bad;
      }
      return d;
    }).catch(function (e) {
      /* مش بنعيد المحاولة على المهلة: الانتظار اتنين وعشرين ثانية أسوأ من رسالة بعد اتناشر */
      if (!isRetry && !e.bad && !e.timeout) return sleep(700).then(function () { return postJson(fn, token, args, true); });
      if (!e.bad) S.netFail = true;
      throw e;
    });
  }

  function apiRead(fn, args) {
    return postJson(fn, S.token || '', args || []).then(function (r) {
      S.netFail = false;
      return unwrap(r);
    });
  }

  /* أوفلاين = مفيش نت من الجهاز، أو آخر محاولة اتصال فشلت */
  function isOff() { return !navigator.onLine || !!S.netFail; }
  function apiWrite(fn, args, token, opId) {
    return postCall(fn, token === undefined ? (S.token || '') : token, args || [], 0, opId).then(unwrap);
  }

  /* ===== 5. الحالة ===== */
  var S = {
    session: null, verifier: null, cohorts: [], lastSync: 0,
    offline: !navigator.onLine, syncErr: '', busy: false, netFail: false,
    pending: null, view: null,
    owner: '', lastOwner: '', outbox: [], flushing: false, locked: false, hiddenAt: 0,
    openedAt: Date.now(), copyCount: 0,
    key: null, dkey: null, token: '', legacyToken: '', lockout: null, encErr: false, hideQueueCard: false
  };

  /* ===== 6. الدخول ===== */
  function b64(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  }
  function unb64(s) {
    var bin = atob(s), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }
  var PBKDF2_ITER = 600000;          /* كان 150 ألف — أبطأ في التخمين على جهاز مسروق */
  /* 512 بت من نفس الاستخراج: أول 32 بايت هي بصمة كلمة السر بالحرف زي الأول
     (PBKDF2 بيرجّع نفس البلوك الأول سواء طلبت 256 أو 512)، وآخر 32 بايت
     هي مفتاح تشفير البيانات. استخراج واحد بس، مش اتنين. */
  function derive2(pass, saltB64, iter) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']).then(function (k) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', salt: unb64(saltB64), iterations: iter || PBKDF2_ITER, hash: 'SHA-256' }, k, 512);
    }).then(function (bits) {
      var b = new Uint8Array(bits);
      return crypto.subtle.importKey('raw', b.slice(32, 64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
        .then(function (key) { return { hash: b64(b.slice(0, 32)), key: key }; });
    });
  }
  function makeVerifier(user, pass) {
    /* نفس المستخدم = نفس الملح، عشان كلمة السر ما اتغيرتش يبقى المفتاح ما اتغيرش
       والطابور اللي على الجهاز يفضل موثّق. الملح بيتغير مع تغيير كلمة السر. */
    var keep = (S.verifier && S.verifier.user === user && S.verifier.salt) ? S.verifier.salt : '';
    var salt = keep || b64(crypto.getRandomValues(new Uint8Array(16)));
    return derive2(pass, salt, PBKDF2_ITER).then(function (d) {
      return { v: { user: user, salt: salt, hash: d.hash, iter: PBKDF2_ITER, at: Date.now() }, key: d.key };
    });
  }
  function checkVerifier(user, pass) {
    var v = S.verifier;
    if (!v || v.user !== user) return Promise.resolve({ ok: false });
    return derive2(pass, v.salt, v.iter || 150000).then(function (d) { return { ok: d.hash === v.hash, key: d.key }; });
  }

  /* ===== القفل: بعد 10 محاولات غلط بنمسح كل حاجة على الجهاز ===== */
  var LOCK_TRIES = 10;
  function bumpUnlockFail() {
    return kvGet('unlockFails').then(function (r) {
      var n = (r ? (r.v || 0) : 0) + 1;
      return kvPut('unlockFails', n).then(function () { return n; });
    });
  }
  function clearUnlockFail() { return kvDel('unlockFails'); }
  function nukeDevice(owner) {
    var me = owner || S.owner;
    return wipeUser(me, false).then(function () { return kvDel('session'); })
      .then(function () { return kvDel('tok'); })
      .then(function () { return kvDel('verifier'); })
      .then(function () { return kvDel('lockout'); })
      .then(function () { return kvDel('unlockFails'); })
      .then(function () {
        S.session = null; S.verifier = null; S.cohorts = []; S.outbox = []; S.lastSync = 0; S.locked = false;
      });
  }

  /* القفل بيشتغل لو الجلسة المحفوظة خلص وقتها، أو بعد دقايق في الخلفية، أو بالزرار */
  function shouldLock() {
    if (!S.session) return false;
    if (S.session.exp && Date.now() > S.session.exp) return true;
    return !!S.locked;
  }
  /* مقفول = مفيش مفتاح في الذاكرة (فالبيانات مشفّرة ومش مقروءة)، أو قفل صريح.
     ده اللي بيخلي القفل يعيش بعد إعادة تحميل الصفحة أو ما النظام يقتل التطبيق. */
  function lockedNow() {
    if (!S.session) return false;
    if (!S.key) return true;
    return shouldLock();
  }

  function lockNow(reason) {
    S.locked = true;
    S.key = null; S.token = null;            /* المفتاح بيتشال من الذاكرة */
    S.cohorts = []; S.outbox = []; S.copyCount = 0; S.session && (S.session.exp = S.session.exp);
    render();
    if (reason) toast(reason);
  }

  function unlock(pass) {
    return checkVerifier(S.owner, pass).then(function (r) {
      if (!r.ok) return failUnlock();
      S.key = r.key;
      return adoptToken().then(function () {
        S.locked = false;
        S.lockout = null;
        S.session = S.session || {};
        S.session.exp = Date.now() + SESSION_MS;   /* جلسة محلية جديدة */
        return Promise.all([clearUnlockFail(), kvDel('lockout'), kvPut('session', S.session), deviceKey()])
          .then(function () { return S.token ? kvPut('tok', S.token) : true; })   /* ترحيل توكن قديم مشفّر */
          .then(function () { return loadOutbox(); })
          .then(function () { return migrateEnc(); })
          .then(function () { return reloadCache(); })
          .then(function () {
            render();
            /* بعد الفتح: نفس اللي كان بيحصل عند التشغيل — تحديث ودفع الطابور */
            if (navigator.onLine) return syncAll().then(function () { return flushOutbox(); });
          });
      });
    });
  }

  /* المحاولات الغلط: مفيش مسح صامت. بعد 10 محاولات بنقفل المحاولات نفسها،
     وبنعرض تصدير الطابور الأول، والمسح بيبقى قرار المستخدم بإيده. */
  function failUnlock() {
    return bumpUnlockFail().then(function (n) {
      if (n >= LOCK_TRIES) {
        return deviceKey().then(function () { return loadOutbox(); })
          .then(function () { return kvPut('lockout', { at: Date.now(), tries: n }); })
          .then(function () { S.lockout = { at: Date.now(), tries: n }; render(); });
      }
      throw new Error('كلمة السر غلط — فاضل ' + (LOCK_TRIES - n) + ' محاولة');
    });
  }

  /* التوكن بيتخزن مشفّر لوحده (tok)؛ سجل الجلسة نفسه مافيهوش توكن،
     فمفتاحه الوحيد هو كلمة السر وقت الفتح. */
  function saveSession(r) {
    S.token = r.token || '';
    S.session = {
      owner: S.owner, user: S.owner, name: r.name || '', role: r.role || '',
      areas: r.areas || [], pa: !!r.pa, ro: !!r.ro, exp: Date.now() + SESSION_MS
    };
    return kvPut('tok', S.token)
      .then(function () { return kvPut('session', S.session); })
      .then(function () { return kvPut('lastOwner', S.owner); });
  }
  function adoptToken() {
    if (S.token) return Promise.resolve(S.token);
    if (S.legacyToken) { S.token = S.legacyToken; S.legacyToken = ''; return Promise.resolve(S.token); }
    return kvGet('tok').then(function (r) { S.token = (r && r.v) || ''; return S.token; });
  }

  /* تبديل الحساب: بنمسح بيانات الحساب القديم من الجهاز (ومابنمسحش طابور
     تعديلاته، عشان مايتلغيش، لكن مش هيتشاف ولا هيتبعت من حساب تاني) */
  function switchOwner(user) {
    var u = String(user || '').trim();
    var prev = S.owner;
    S.owner = u;
    if (prev && prev !== u) {
      return wipeUser(prev, true).then(function () { S.outbox = []; S.cohorts = []; S.lastSync = 0; });
    }
    return Promise.resolve();
  }

  function loginOnline(user, pass) {
    return switchOwner(user).then(function () {
      return apiWrite('login', [user, pass], '');
    }).then(function (r) {
      if (r && r.token) {
        return makeVerifier(user, pass).then(function (m) {
          S.verifier = m.v;
          S.key = m.key;
          return kvPut('verifier', m.v);
        }).then(function () { return deviceKey(); })
          .then(function () { return saveSession(r); })
          .then(function () { return loadOutbox(); })
          .then(function () { return migrateEnc(); })
          .then(function () { return { token: true }; });
      }
      if (r && r.request) {
        S.pending = { id: r.request, email: r.email || '', state: r.state || 'pending', user: user };
        return { otp: true };
      }
      throw new Error((r && r.error) || 'تعذر الدخول');
    });
  }

  function loginOffline(user, pass) {
    return switchOwner(user).then(function () { return checkVerifier(user, pass); }).then(function (r) {
      if (!r.ok) throw new Error('كلمة السر غلط — أوفلاين بنتحقق من آخر دخول على الجهاز');
      S.key = r.key;
      S.session = S.session || {};
      return adoptToken().then(function () { return deviceKey(); })
        .then(function () { return loadOutbox(); })
        .then(function () { return migrateEnc(); })
        .then(function () { return reloadCache(); })
        .then(function () { return true; });
    });
  }

  /* الخروج: بيمسح بيانات الحساب من الجهاز. لو فيه تعديلات لسه ما اتزامنت،
     المستخدم لازم يختار: يزامنها، أو يحتفظ بيها على الجهاز، أو يمسحها. */
  function logout(opts) {
    opts = opts || {};
    var me = S.owner;
    /* أي بند لسه محتاج إرسال أو قرار بيوقف الخروج — مش «المستني» بس.
       البند المرفوض بيتشال مع بيانات الحساب، فلو مش هنقول للمستخدم، يبقى بنضيّع شغله. */
    var waiting = activeItems();
    if (waiting.length && !opts.mode) {
      var pend = waiting.filter(function (it) { return it.state === 'pending' || it.state === 'sending'; }).length;
      var rest = waiting.length - pend;
      showModal('عندك ' + waiting.length + ' تعديل لسه ما اتزامن',
        '<p class="muted">' +
        (pend ? pend + ' مستني المزامنة' : '') + (pend && rest ? ' · ' : '') +
        (rest ? rest + ' محتاج قرار منك (تعارض أو مرفوض)' : '') +
        '</p><p class="muted">لو خرجت دلوقتي، التعديلات دي مش هتتبعت للسيرفر ومش هتلاقيها تاني.</p>',
        [
          { label: 'زامن دلوقتي', primary: true, run: function () { if (isOff()) { toast('محتاج نت للمزامنة', true); } else { flushOutbox().then(function () { if (!activeCount()) logout({ mode: 'keep' }); else { render(); toast('فيه بنود محتاجة قرارك قبل الخروج', true); } }); } } },
          { label: 'صدّرها في ملف', run: function () { if (exportQueue()) { toast('اتنزل الملف — احتفظ بيه'); setTimeout(function () { logout({}); }, 700); } } },
          { label: 'احتفظ بيها على الجهاز', run: function () { logout({ mode: 'keep' }); } },
          { label: 'امسحها واخرج', run: function () { logout({ mode: 'discard' }); } }
        ]);
      return Promise.resolve();
    }
    var p = S.session ? apiWrite('logout', []).catch(function () { }) : Promise.resolve();
    return p.then(function () { return wipeUser(me, opts.mode === 'keep'); }).then(function () {
      return kvDel('session');
    }).then(function () { return kvDel('tok'); }).then(function () { return kvDel('verifier'); }).then(function () {
      S.session = null; S.verifier = null; S.cohorts = []; S.lastSync = 0; S.outbox = [];
      S.lastOwner = me;
      go('#/login');
      toast(opts.mode === 'keep' ? 'خرجت — تعديلاتك محفوظة على الجهاز' : 'تم الخروج ومسح البيانات المحفوظة');
    });
  }

  /* ===== 7. المزامنة ===== */
  function syncAll() {
    if (!S.token || lockedNow()) return Promise.resolve();
    S.busy = true; S.syncErr = ''; S.netFail = false;   /* محاولة جديدة = نجرّب الشبكة من جديد */
    render();
    return apiRead('getCohorts').then(function (cohorts) {
      S.cohorts = cohorts || [];
      return kvPut(ck('cohorts'), { data: S.cohorts, at: Date.now() });
    }).then(function () {
      return Promise.all(S.cohorts.map(function (c) {
        return apiRead('getStudents', [c.key]).then(function (st) {
          var safe = { label: st.label, count: st.count, verified: st.verified,
            groups: st.groups || [], govs: st.govs || [],
            rows: (st.rows || []).map(sanitizeRow) };
          return kvPut(ck('students:' + c.key), { data: safe, at: Date.now() });
        }).then(function () {
          return apiRead('getDocsScreen', [c.key]).then(function (d) {
            var safeDocs = { label: d.label, students: d.students, docs: d.docs, total: d.total,
              delivered: d.delivered, pct: d.pct, perDoc: d.perDoc, missing: d.missing };
            return kvPut(ck('docs:' + c.key), { data: safeDocs, at: Date.now() });
          }).catch(function () { });
        }).catch(function (e) { S.syncErr = e.message || 'تعذر تحديث ' + c.label; });
      }));
    }).then(function () {
      S.lastSync = Date.now();
      return kvPut(ck('lastSync'), { data: S.lastSync, at: S.lastSync });
    }).catch(function (e) {
      S.syncErr = e.message || 'تعذر التحديث';
      if (e.session) S.session = null;
    }).then(function () {
      S.busy = false;
      render();
    });
  }

  function loadLocal() {
    return Promise.all([
      kvGet('session'), kvGet('verifier'), kvGet('lastOwner')
    ]).then(function (r) {
      S.session = r[0] ? r[0].v : null;
      S.verifier = r[1] ? r[1].v : null;
      S.lastOwner = r[2] ? (r[2].v || '') : '';
      S.owner = (S.session && S.session.owner) || S.lastOwner || '';
      /* توكن قديم مكتوب نص عادي في سجل الجلسة: بيتشال ويستقر مشفّر عند أول فتح */
      S.legacyToken = (S.session && S.session.token) || '';
      if (S.session && S.session.token) { delete S.session.token; }
      S.token = '';                        /* مفيش مفتاح قبل كلمة السر، فمفيش توكن */
      return kvGet('lockout').then(function (lo) { S.lockout = lo ? lo.v : null; })
        .then(function () { return kvGet('dkey'); })
        .then(function (dk) { if (dk && dk.v && dk.v.type === 'secret') S.dkey = dk.v; })
        .then(function () { return reloadCache(); });
    });
  }
  function reloadCache() {
    return Promise.all([kvGet(ck('cohorts')), kvGet(ck('lastSync')), kvGet(ck('copyLog'))]).then(function (x) {
      S.cohorts = x[0] ? (x[0].v.data || []) : [];
      S.lastSync = x[1] ? (x[1].v.data || 0) : 0;
      S.copyCount = x[2] && x[2].v ? x[2].v.length : 0;
    });
  }

  function getStudents(cohortKey) {
    return kvGet(ck('students:' + cohortKey)).then(function (r) { return r ? r.v.data : null; });
  }
  function getSessions(cohortKey) {
    return kvGet(ck('sessions:' + cohortKey)).then(function (r) { return r ? r.v.data : null; });
  }
  function loadSessions(cohortKey) {
    return getSessions(cohortKey).then(function (cached) {
      if (isOff() || !S.session) return cached;
      return apiRead('getSessions', [cohortKey]).then(function (d) {
        var safe = (d || []).map(function (x) { return { code: x.code, date: x.date }; });
        return kvPut(ck('sessions:' + cohortKey), { data: safe, at: Date.now() }).then(function () { return safe; });
      }).catch(function () { return cached; });
    });
  }
  function getAtt(cohortKey, session) {
    return kvGet(ck('att:' + cohortKey + ':' + session)).then(function (r) { return r ? r.v.data : null; });
  }
  function loadAtt(cohortKey, session) {
    return getAtt(cohortKey, session).then(function (cached) {
      if (isOff() || !S.session) return cached;
      return apiRead('getAttendance', [cohortKey, session]).then(function (d) {
        var safe = {
          session: d.session, date: d.date,
          rows: (d.rows || []).map(function (x) { return { code: x.code, name: x.name, status: x.status }; })
        };
        return kvPut(ck('att:' + cohortKey + ':' + session), { data: safe, at: Date.now() }).then(function () { return safe; });
      }).catch(function () { return cached; });
    });
  }
  function pendingAtt(cohortKey, session) {
    return myItems().filter(function (it) {
      return it.kind === 'att' && it.cohort === cohortKey && it.session === session && it.state !== 'done';
    })[0] || null;
  }

  function getDocs(cohortKey) {
    return kvGet(ck('docs:' + cohortKey)).then(function (r) { return r ? r.v.data : null; });
  }
  function getFile(cohortKey, code) {
    return kvGet(ck('file:' + cohortKey + '|' + code)).then(function (r) { return r ? r.v : null; });
  }
  function loadFile(cohortKey, code) {
    return getFile(cohortKey, code).then(function (cached) {
      if (isOff() || !S.session) return cached ? cached.data : null;
      return apiRead('getStudentFile', [cohortKey, code]).then(function (f) {
        var safe = sanitizeFile(f);
        return kvPut(ck('file:' + cohortKey + '|' + code), { data: safe, at: Date.now() })
          .then(function () { return safe; });   /* المقنّع هو اللي بيرجع، زي الكاش بالحرف */
      }).catch(function () { return cached ? cached.data : null; });
    });
  }

  /* ===== 7b. طابور التعديلات (كتابة أوفلاين) =====
     البند سجل لوحده، والفهرس سجل صغير بأرقام البنود. قبل كده كان الطابور كله
     سجل واحد مشفّر، فأي بايت تالف فيه كان بيضيّع الطابور كله من غير ما يبان —
     ولا كان فيه طريقة تعرف إن حاجة ضاعت. */
  var OUTBOX_SCHEMA = 2;
  function opKey(id) { return ck('op:' + id); }

  /* قراية مجموعة مفاتيح في معاملة واحدة، والتلف بيتحسب لكل بند لوحده */
  function kvGetMany(keys) {
    if (!keys.length) return Promise.resolve([]);
    return db().then(function (d) {
      return new Promise(function (res) {
        /* المعاملة هي اللي بتبلّغ بالانتهاء، مش المخزن — لو استنى على المخزن
           الوعد ما بيتقفلش أبداً والتطبيق يفضل معلّق على شاشة القفل. */
        var tx = d.transaction('kv', 'readonly');
        var store = tx.objectStore('kv');
        var out = {};
        keys.forEach(function (k) {
          var q = store.get(k);
          q.onsuccess = function () { if (q.result) out[k] = q.result; };
        });
        tx.oncomplete = function () { res(out); };
        tx.onerror = function () { res(out); };
        tx.onabort = function () { res(out); };
      });
    }).then(function (rows) {
      return Promise.all(keys.map(function (k) {
        var row = rows[k];
        if (!row) return null;
        var key = needKey(k);
        if (!key || !isEnc(row.v)) return { k: k, v: row.v };
        return decVal(k, row.v, key).then(function (v) { return { k: k, v: v }; })
          .catch(function () { return { k: k, damaged: true }; });
      }));
    });
  }

  function damagedItem(id, msg) {
    return { opId: id, owner: S.owner, kind: 'unknown', at: Date.now(), state: 'damaged', msg: msg || 'البند ده اتخزن تالف ومش ممكن يتقرأ' };
  }

  function readQueue() {
    return kvGet(ck('outbox')).then(function (r) {
      var ids = (r && Array.isArray(r.v)) ? r.v : [];
      if (ids.length && typeof ids[0] === 'object') {
        /* شكل قديم لسه ما اترحّلش: بنتعامل معاه كبنود لحد ما الترحيل يخلص */
        return ids;
      }
      return kvGetMany(ids.map(opKey)).then(function (rows) {
        var items = [];
        rows.forEach(function (row, i) {
          var id = ids[i];
          if (!row) return;                                  /* الفهرس بيشاور على بند مش موجود */
          if (row.damaged) { items.push(damagedItem(id)); return; }
          var it = row.v;
          if (!it || it.opId !== id) { items.push(damagedItem(id, 'بند مش مطابق لرقمه')); return; }
          items.push(it);
        });
        return items;
      });
    });
  }

  /* أي بند اتكتب قبل ما الفهرس يتكتب بيتلمّ هنا — عشان مايفضلش منسي على الجهاز */
  function reconcileQueue() {
    return db().then(function (d) {
      return new Promise(function (res) {
        var t = d.transaction('kv', 'readonly').objectStore('kv').getAllKeys();
        t.onsuccess = function () { res(t.result || []); };
        t.onerror = function () { res([]); };
      });
    }).then(function (all) {
      var pre = 'u:' + S.owner + ':op:';
      var have = {};
      (S.outbox || []).forEach(function (it) { have[it.opId] = 1; });
      var orphan = all.filter(function (k) {
        return String(k).indexOf(pre) === 0 && !have[String(k).slice(pre.length)];
      }).map(function (k) { return String(k).slice(pre.length); });
      if (!orphan.length) return S.outbox;
      return kvGetMany(orphan.map(opKey)).then(function (rows) {
        rows.forEach(function (row, i) {
          if (!row) return;
          if (row.damaged) { S.outbox.push(damagedItem(orphan[i])); return; }
          if (row.v && row.v.opId === orphan[i]) S.outbox.push(row.v);
        });
        return saveOutbox();
      });
    });
  }

  /* ترحيل الطابور: بند بند، وبعدين الفهرس، وبعدين علامة الإصدار.
     الترتيب ده بيخلي الترحيل يتكرر بأمان لو الجهاز مات في النص. */
  function migrateQueue() {
    return kvGet(ck('outbox')).then(function (r) {
      var arr = (r && Array.isArray(r.v)) ? r.v : null;
      if (!arr) return kvPut(ck('schema'), OUTBOX_SCHEMA);
      if (arr.length && typeof arr[0] === 'string') return kvPut(ck('schema'), OUTBOX_SCHEMA);
      var chain = Promise.resolve();
      arr.forEach(function (it) {
        if (!it || !it.opId) return;
        chain = chain.then(function () { return kvPut(opKey(it.opId), it); });
      });
      return chain
        .then(function () { return kvPut(ck('outbox'), arr.map(function (it) { return it.opId; })); })
        .then(function () { return kvPut(ck('schema'), OUTBOX_SCHEMA); });
    }).catch(function () { return false; });
  }

  function loadOutbox() {
    return kvGet(ck('schema')).then(function (r) {
      var v = r ? (Number(r.v) || 0) : 0;
      return v < OUTBOX_SCHEMA ? migrateQueue() : null;
    }).then(function () { return readQueue(); }).then(function (items) {
      S.outbox = items || [];
      return reconcileQueue();
    }).then(function () { return S.outbox; });
  }

  function saveItem(it) {
    if (!it || !it.opId) return Promise.resolve(false);
    return kvPut(opKey(it.opId), it);
  }
  function saveOutbox() {
    return kvPut(ck('outbox'), (S.outbox || []).map(function (it) { return it.opId; }));
  }

  /* ===== 7b-2. ختم بنود الطابور =====
     كل بند بيتختم بمفتاح كلمة السر (مش مفتاح الجهاز): AES-GCM على بصمة البند.
     أي حد يقدر يكتب في IndexedDB — سكربت من نفس الأصل أو حد على الجهاز — يقدر
     يزرع بند، بس مش يقدر يعمل ختم صالح، فالبند المزوّر بيترفض ومبيتبعتش.
     السجل نفسه لسه متشفّر بمفتاح الجهاز، عشان التصدير وقت القفل يشتغل. */
  function itemCore(it) {
    var o = {
      k: it.kind || '', o: it.owner || '', c: it.cohort || '', cd: it.code || '',
      dc: it.docCode || '', r: it.received == null ? null : !!it.received, s: it.session || '',
      b: it.base == null ? null : it.base, d: it.data || null, rc: it.records || null
    };
    /* الصورة اللي المستخدم شافها وقت الفتح. بتتختم بس لو موجودة، عشان بنود
       الطابور القديمة (قبل الترقية) تفضل ختمها صالح. */
    if (it.snapshot) { o.sn = it.snapshot; }
    return JSON.stringify(o);
  }
  function sealItem(it) {
    if (!S.key) return Promise.resolve(it);
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var aad = new TextEncoder().encode('op|' + it.opId);
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(itemCore(it))).then(function (h) {
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: aad }, S.key, h);
    }).then(function (ct) {
      it.sig = b64(iv) + '.' + b64(ct);
      return it;
    }).catch(function () { it.sig = ''; return it; });
  }
  function sealOk(it) {
    if (!S.key) return Promise.resolve(true);          /* مقفول: مش بنرفض ومش بنبعت */
    var p = String(it.sig || '').split('.');
    if (p.length !== 2 || !p[0] || !p[1]) return Promise.resolve(false);
    var aad = new TextEncoder().encode('op|' + it.opId);
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(itemCore(it))).then(function (h) {
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(p[0]), additionalData: aad }, S.key, unb64(p[1]))
        .then(function (pt) { return b64(pt) === b64(h); })
        .catch(function () { return false; });
    }).catch(function () { return false; });
  }
  function myItems() { return (S.outbox || []).filter(function (it) { return it.owner === S.owner; }); }
  function isWaiting(it) { return it.state === 'pending' || it.state === 'sending'; }
  /* كل بند لسه محتاج قرار أو إرسال — أي حالة غير «خلص» بتتحسب */
  function activeItems() { return myItems().filter(function (it) { return it.state !== 'done'; }); }
  function activeCount() { return activeItems().length; }
  function pendingCount() { return myItems().filter(isWaiting).length; }
  function conflictItems() { return myItems().filter(function (it) { return it.state === 'conflict'; }); }
  function blockedItems() { return myItems().filter(function (it) { return it.state === 'blocked'; }); }
  function unverifiedItems() { return myItems().filter(function (it) { return it.state === 'unverified'; }); }

  /* تعديل طالب: البند بيحمل اللي المستخدم شافه وقت الفتح (snapshot) واللي حفظه،
     والمقارنة بتحصل حقل بحقل وقت الإرسال — فاتنين عدّلوا حقلين مختلفين مبيتصادموش.
     ولو نفس الطالب اتعدّل تاني قبل ما يتبعت، البند بيتحدّث بدل ما يتكرر. */
  function queueEdit(cohort, code, data, snapshot, label) {
    var prev = myItems().filter(function (x) {
      return x.kind === 'update' && x.cohort === cohort && x.code === code &&
        (x.state === 'pending' || x.state === 'sending');
    })[0];
    if (prev) {
      prev.data = data; prev.label = label; prev.at = Date.now();
      return sealItem(prev).then(function () { return saveItem(prev); }).then(saveOutbox).then(function () {
        if (!isOff() && S.token && !lockedNow()) return flushOutbox();
      });
    }
    var it = {
      opId: uid(), owner: S.owner, kind: 'update', cohort: cohort, code: code,
      base: snapshot ? fingerprint(snapshot) : '', data: data,
      snapshot: snapshot || null, label: label, at: Date.now(), state: 'pending', msg: ''
    };
    S.outbox.push(it);
    return sealItem(it).then(function () { return saveItem(it); }).then(saveOutbox).then(function () {
      if (!isOff() && S.token && !lockedNow()) return flushOutbox();
    }).catch(function (e) {
      /* مساحة الجهاز مليانة: التعديل ما اتحفظش، فما ينفعش نقول «اتحفظ» */
      S.outbox = S.outbox.filter(function (x) { return x !== it; });
      toast('التعديل ما اتحفظش على الجهاز — المساحة مليانة. فضّي مساحة وجرب تاني', true);
      throw e;
    });
  }

  /* ===== 7c. عمليات تانية في الطابور: إضافة، حذف، مستند ===== */
  function tempCode() { return 'NEW-' + uid().slice(-5).toUpperCase(); }
  function isTemp(code) { return String(code || '').indexOf('NEW-') === 0; }

  function queueOp(kind, obj) {
    /* الحضور: سجل واحد لكل محاضرة على الجهاز. حفظين قبل الإرسال بيتحولوا لبند
       واحد، عشان البند التاني ما يتصادمش مع اللي قبله من نفس الجهاز. */
    if (kind === 'att') {
      var prev = myItems().filter(function (x) {
        return x.kind === 'att' && x.cohort === obj.cohort && x.session === obj.session &&
          (x.state === 'pending' || x.state === 'sending');
      })[0];
      if (prev) {
        var map = {};
        (prev.records || []).forEach(function (r) { map[r.code] = r; });
        (obj.records || []).forEach(function (r) { map[r.code] = r; });
        prev.records = Object.keys(map).map(function (c) { return map[c]; });
        prev.label = obj.label; prev.at = Date.now();
        return sealItem(prev).then(function () { return saveItem(prev); }).then(saveOutbox).then(function () {
          if (!isOff() && S.token && !lockedNow()) return flushOutbox();
        });
      }
    }
    var it = Object.assign({ opId: uid(), owner: S.owner, kind: kind, at: Date.now(), state: 'pending', msg: '' }, obj);
    S.outbox.push(it);
    return sealItem(it).then(function () { return saveItem(it); }).then(saveOutbox).then(function () {
      if (!isOff() && S.token && !lockedNow()) return flushOutbox();
    }).catch(function (e) {
      S.outbox = S.outbox.filter(function (x) { return x !== it; });
      toast('التعديل ما اتحفظش على الجهاز — المساحة مليانة. فضّي مساحة وجرب تاني', true);
      throw e;
    });
  }

  function opsFor(cohort, code) {
    return myItems().filter(function (it) { return it.cohort === cohort && it.code === code && it.state !== 'done'; });
  }
  function pendingCreates(cohort) {
    return myItems().filter(function (it) { return it.kind === 'create' && it.cohort === cohort && it.state !== 'done'; });
  }
  function pendingDeletes(cohort) {
    return myItems().filter(function (it) { return it.kind === 'delete' && it.cohort === cohort && it.state !== 'done'; });
  }
  function pendingDoc(cohort, code, docCode) {
    var l = myItems().filter(function (it) {
      return it.kind === 'doc' && it.cohort === cohort && it.code === code && it.docCode === docCode && it.state !== 'done';
    });
    return l.length ? l[l.length - 1] : null;
  }

  function flushOutbox(force) {
    if (S.flushing || !S.token || isOff() || lockedNow()) return Promise.resolve();
    S.flushing = true;
    var chain = Promise.resolve();
    /* المحاولة اليدوية بتعدّي التباعد: الموظف دوس «زامن دلوقتي» يبقى عايز يجرب
       دلوقتي، مش يستنى المؤقت. المحاولة التلقائية بتحترم nextTry عشان ما تحرقش النت */
    myItems().filter(function (it) {
      if (it.state !== 'pending') return false;
      if (force) { it.nextTry = 0; it.attempts = 0; return true; }
      return !it.nextTry || it.nextTry <= Date.now();
    }).forEach(function (it) {
      chain = chain.then(function () {
        if (it.state !== 'pending') return null;      /* اتبعت من مسار تاني في نفس اللحظة */
        return sealOk(it).then(function (ok) {
          if (!ok) { it.state = 'unverified'; it.msg = 'البند ده مش موثّق من التطبيق — مش هيتبعت'; return null; }
          it.state = 'sending';                        /* قفل البند عشان ما يتبعتش مرتين */
          return flushOne(it);
        });
      });
    });
    return chain.then(function () {
      S.flushing = false;
      /* أي بند فضل «بيتبعت» من غير نتيجة يرجع مستني، ما يضيعش */
      S.outbox.forEach(function (it) { if (it.state === 'sending') it.state = 'pending'; });
      /* اللي اتزامن بيتشال من الطابور، وسجله بيتشال من الجهاز، عشان ما يتراكمش */
      S.outbox.filter(function (it) { return it.state === 'done'; }).forEach(function (it) {
        kvDel(opKey(it.opId));
      });
      S.outbox = S.outbox.filter(function (it) { return it.state !== 'done'; });
      var bad = S.outbox.filter(function (it) { return it.owner === S.owner && it.state === 'unverified'; }).length;
      if (bad) toast('فيه ' + bad + ' بند في الطابور مش موثّق ومش هيتبعت — بص على الرئيسية', true);
      return saveOutbox();
    })
      .then(function () { if (!isOff()) return syncAll(); })
      .catch(function () {
        S.flushing = false;
        /* لو السلسلة وقعت، البنود اللي في نص الإرسال ترجع مستنية وتفضل ظاهرة */
        S.outbox.forEach(function (it) { if (it.state === 'sending') it.state = 'pending'; });
        saveOutbox();
      });
  }

  /* حضور محاضرة: بنقارن اللي اتسجّل على السيرفر باللي كان وقت الفتح، والاختلاف بيتعرض مش بيتكتب فوقه */
  function flushAtt(it) {
    return apiRead('getAttendance', [it.cohort, it.session]).then(function (cur) {
      var map = {};
      (cur.rows || []).forEach(function (r) { map[r.code] = r.status || ''; });
      var recs = it.records || [];
      for (var i = 0; i < recs.length; i++) {
        var was = it.base ? it.base[recs[i].code] : null;
        var now = map[recs[i].code] || '';
        if (was != null && was !== now) {
          it.state = 'conflict';
          it.server = { code: recs[i].code, name: recs[i].name || '', was: was, now: now };
          it.msg = 'حد تاني سجّل حضور ' + (recs[i].name || recs[i].code) + ' قبل كده';
          return;
        }
      }
      return apiWrite('saveAttendance', [it.cohort, it.session, recs], undefined, it.opId).then(function (r) {
        if (r && r.ok === false) { it.state = 'blocked'; it.msg = (r.errors || [r.error || 'مرفوض']).join(' · '); return; }
        it.state = 'done';
      });
    }).catch(netErr(it));
  }

  function flushSimple(it, call) {
    return call().then(function (r) {
      if (r && r.ok === false) { it.state = 'blocked'; it.msg = (r.errors || [r.error || 'مرفوض']).join(' · '); return; }
      it.state = 'done';
    }).catch(netErr(it));
  }

  function netErr(it) {
    return function (e) {
      var m = String((e && e.message) || '');
      if (/انتهت الجلسة/.test(m)) {
        /* الجلسة خلصت: البند يفضل مستني، والموظف لازم يشوف شاشة الدخول
           تاني بدل ما يفضل واقف على فورم مش هينفع يحفظ منه */
        it.state = 'pending'; it.msg = m;
        S.session = null;
        return saveItem(it).then(function () { render(); });
      }
      if (/مفيش اتصال|انتهت مدة الاتصال|Failed to fetch|NetworkError|ما ردّش في الوقت|رد غير مفهوم|رد ناقص|مفيش نتيجة|\b5\d\d\b/.test(m)) {
        /* إعادة المحاولة بتباعد متزايد: محاولة ورا التانية من غير فواصل بتستهلك
           نت وجهاز، و50 محاولة مش هتحل حاجة المحاولة الأولى ماحلّتهاش */
        it.state = 'pending';
        it.attempts = (it.attempts || 0) + 1;
        it.nextTry = Date.now() + Math.min(Math.pow(2, it.attempts) * 15000, 30 * 60000);
        it.msg = m;
        return saveItem(it);
      }
      it.state = 'blocked'; it.msg = m || 'مرفوض من السيرفر';
      return saveItem(it);
    };
  }

  /* إضافة طالب: الكود بييجي من السيرفر، والعمليات اللي بعده بتاخده */
  function flushCreate(it) {
    return apiWrite('addStudent', [it.cohort, it.data], undefined, it.opId).then(function (r) {
      if (r && r.ok === false) { it.state = 'blocked'; it.msg = (r.errors || [r.error || 'مرفوض']).join(' · '); return; }
      var code = r && (r.code || r.studentCode || (r.student && r.student.code));
      if (!code) { it.state = 'blocked'; it.msg = 'السيرفر ما رجّعش كود للطالب — الطالب لسه في الطابور'; return; }
      var old = it.code;
      return Promise.all(S.outbox.filter(function (x) { return x !== it && x.code === old; }).map(function (x) {
        return sealOk(x).then(function (ok) {
          x.code = code;
          if (ok) return sealItem(x);
          x.sig = '';
          return null;
        });
      })).then(function () {
        it.code = code;
        it.state = 'done';
      });
    }).catch(netErr(it));
  }

  function sendUpdate(it, cur, payload) {
    /* الأساس بيتبعت دايماً، ومتحسوب من الصف اللي اتقرأ في نفس اللحظة — مفيش
       إرسال بأساس فاضي، لأن ده بيلغي فحص السيرفر من غير ما حد ياخد باله. */
    return apiWrite('apiSyncUpdate', [it.cohort, it.code, fingerprint(cur), payload], undefined, it.opId).then(function (r) {
      if (r && r.conflict) {
        it.state = 'conflict'; it.conflicts = null;
        it.server = sanitizeRow(r.current || {});
        it.msg = 'حد تاني عدّل الطالب ده';
        return saveItem(it);
      }
      if (r && r.ok === false) { it.state = 'blocked'; it.msg = (r.errors || ['مرفوض']).join(' · '); return saveItem(it); }
      it.state = 'done';
    });
  }

  function flushOne(it) {
    if (it.kind === 'create') return flushCreate(it);
    if (it.kind === 'delete') return flushSimple(it, function () { return apiWrite('deleteStudent', [it.cohort, it.code], undefined, it.opId); });
    if (it.kind === 'doc') return flushSimple(it, function () { return apiWrite('setDoc', [it.cohort, it.code, it.docCode, !!it.received], undefined, it.opId); });
    if (it.kind === 'att') return flushAtt(it);
    if (it.kind !== 'update') return Promise.resolve();
    return apiRead('getStudentFile', [it.cohort, it.code]).then(function (f) {
      if (!f || !f.student) { it.state = 'blocked'; it.msg = 'الطالب مش موجود على السيرفر'; return saveItem(it); }
      var cur = sanitizeRow(f.student);
      var snap = it.snapshot || null;
      if (!snap) {
        /* بند قديم أو طالب لسه ما اتاخدش كوده: مقارنة الصف كله زي الأول */
        if (it.base && fingerprint(cur) !== it.base) {
          it.state = 'conflict'; it.server = cur; it.conflicts = null;
          it.msg = 'حد تاني عدّل الطالب ده بعد ما فتحته';
          return saveItem(it);
        }
        return sendUpdate(it, cur, it.data);
      }
      var changed = changedFields(it.data, snap);
      var conf = [];
      changed.forEach(function (x) {
        if (val(cur[x]) !== val(snap[x])) conf.push({ f: x, mine: val(it.data[x]), theirs: val(cur[x]) });
      });
      if (conf.length) {
        it.state = 'conflict'; it.conflicts = conf; it.server = cur;
        it.msg = 'حد تاني عدّل ' + conf.map(function (c) { return fieldAr(c.f); }).join(' و') + ' بعد ما فتحت الملف';
        return saveItem(it);
      }
      var payload = {};
      EDIT_FIELDS.forEach(function (x) {
        payload[x] = changed.indexOf(x) >= 0 ? val(it.data[x]) : val(cur[x]);
      });
      return sendUpdate(it, cur, payload);
    }).catch(netErr(it));
  }

  /* ===== 7c-2. تصدير الطابور واسترجاعه =====
     كل بند في الطابور بيتحوّل لنداء البوابة بنفس شكله بالحرف، فالملف اللي
     بيتصدّر هو نفسه اللي البوابة تقبله، ونفسه اللي التطبيق يقدر يستورده تاني. */
  function queueCalls() {
    return myItems().filter(function (it) { return it.state !== 'done'; }).map(function (it) {
      if (it.kind === 'update') return { fn: 'apiSyncUpdate', args: [it.cohort, it.code, it.base || '', it.data], label: it.label, at: it.at, opId: it.opId, sealed: !!it.sig };
      if (it.kind === 'create') return { fn: 'addStudent', args: [it.cohort, it.data], label: it.label, at: it.at, opId: it.opId };
      if (it.kind === 'delete') return { fn: 'deleteStudent', args: [it.cohort, it.code], label: it.label, at: it.at, opId: it.opId };
      if (it.kind === 'doc') return { fn: 'setDoc', args: [it.cohort, it.code, it.docCode, !!it.received], label: it.label, at: it.at, opId: it.opId };
      if (it.kind === 'att') return { fn: 'saveAttendance', args: [it.cohort, it.session, it.records], base: it.base || null, label: it.label, at: it.at, opId: it.opId };
      return null;
    }).filter(Boolean);
  }
  function exportQueue() {
    var ops = queueCalls();
    if (!ops.length) { toast('مفيش تعديلات لسه ما اتزامنت', true); return false; }
    var pack = {
      v: 1, kind: 'mahad-outbox', at: new Date().toISOString(), owner: S.owner,
      how: 'كل بند في ops نداء جاهز للبوابة: POST ' + API_BASE + '?p=api بالجسم {"fn":..,"token":..,"args":..}. ونفس الملف بيتستورد من التطبيق.',
      ops: ops
    };
    var blob = new Blob([JSON.stringify(pack, null, 1)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'mahad-outbox-' + String(S.owner || 'user').replace(/[^\w-]/g, '_') + '-' +
      new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (e) {} }, 5000);
    return true;
  }
  function importQueue(text) {
    var pack = null;
    try { pack = JSON.parse(text); } catch (e) { pack = null; }
    if (!pack || pack.kind !== 'mahad-outbox' || !pack.ops || !pack.ops.length) {
      toast('الملف مش ملف طابور صالح', true); return Promise.resolve(0);
    }
    var allowed = { apiSyncUpdate: 1, addStudent: 1, deleteStudent: 1, setDoc: 1, saveAttendance: 1 };
    var n = 0, skipped = 0;
    pack.ops.forEach(function (op) {
      if (!op || !allowed[op.fn] || !op.args || !op.args.length) return;
      /* رقم العملية بيتفضل زي ما هو: البوابة بتتعرّف على العملية برقمها، فلو
         ولّدنا رقم جديد بنلغي الحماية من التكرار اللي اتعملت للسيرفر. */
      var opId = (typeof op.opId === 'string' && op.opId) ? op.opId : uid();
      if (findItem(opId)) { skipped++; return; }        /* نفس الملف اتستورد قبل كده */
      var it = { opId: opId, owner: S.owner, at: Date.now(), state: 'pending', msg: '', label: op.label || op.fn, imported: true };
      if (op.fn === 'apiSyncUpdate') { it.kind = 'update'; it.cohort = op.args[0]; it.code = op.args[1]; it.base = op.args[2] || ''; it.data = op.args[3] || {}; }
      else if (op.fn === 'addStudent') { it.kind = 'create'; it.cohort = op.args[0]; it.code = tempCode(); it.data = op.args[1] || {}; }
      else if (op.fn === 'deleteStudent') { it.kind = 'delete'; it.cohort = op.args[0]; it.code = op.args[1]; }
      else if (op.fn === 'setDoc') { it.kind = 'doc'; it.cohort = op.args[0]; it.code = op.args[1]; it.docCode = op.args[2]; it.received = !!op.args[3]; }
      else if (op.fn === 'saveAttendance') {
        it.kind = 'att'; it.cohort = op.args[0]; it.session = op.args[1]; it.records = op.args[2] || [];
        /* الأساس بيرجع مع الملف: من غيره البند المستورد بيكتب فوق حضور حد تاني
           من غير ما يلاحظ التعارض */
        it.base = (op.base && typeof op.base === 'object') ? op.base : null;
      }
      S.outbox.push(it); n++;
    });
    return Promise.all(S.outbox.filter(function (it) { return it.imported; }).map(sealItem))
      .then(saveOutbox)
      .then(function () { if (!isOff() && S.token && !lockedNow()) return flushOutbox(); })
      .then(function () {
        if (skipped) toast(skipped + ' بند كانوا في الطابور بالفعل — ماتكرروش', true);
        render();
        return n;
      });
  }
  function pickQueueFile() {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () { importQueue(String(rd.result || '')).then(function (n) { toast(n ? 'اتضاف ' + n + ' تعديل للطابور' : 'مفيش حاجة اتضافت', !n); }); };
      rd.readAsText(f);
    };
    inp.click();
  }

  /* ===== 7d. منع النسخ والتصوير ===== */
  function dataScreen() {
    if (!S.session || lockedNow()) return false;
    var r = route();
    return r.name === 'home' || r.name === 'students' || r.name === 'student' || r.name === 'edit' || r.name === 'new';
  }

  function wmText() {
    var who = (S.session && (S.session.name || S.session.owner)) || '';
    return who + ' · ' + fmt(S.openedAt);
  }

  function paintWatermark() {
    var el = document.getElementById('wm');
    if (!el) return;
    if (!dataScreen()) { el.hidden = true; return; }
    el.hidden = false;
    var txt = wmText();
    if (el.getAttribute('data-t') === txt) return;
    el.setAttribute('data-t', txt);
    var c = document.createElement('canvas');
    c.width = 440; c.height = 240;
    var g = c.getContext('2d');
    g.font = '600 15px "NotoUI", system-ui, sans-serif';
    g.fillStyle = 'rgba(26,51,89,.11)';
    g.translate(220, 120);
    g.rotate(-18 * Math.PI / 180);
    g.textAlign = 'center';
    g.fillText(txt, 0, 0);
    el.style.backgroundImage = 'url(' + c.toDataURL() + ')';
  }

  function logCopy(kind) {
    S.copyCount = (S.copyCount || 0) + 1;
    kvGet(ck('copyLog')).then(function (r) {
      var a = (r && r.v) || [];
      a.push({ at: Date.now(), kind: kind, screen: route().name });
      if (a.length > 50) a = a.slice(a.length - 50);
      return kvPut(ck('copyLog'), a);
    }).catch(function () {});
  }

  function wireNoCopy() {
    document.addEventListener('contextmenu', function (e) {
      if (!dataScreen()) return;
      e.preventDefault(); logCopy('context');
    });
    document.addEventListener('copy', function (e) {
      if (!dataScreen()) return;
      e.preventDefault(); logCopy('copy'); toast('النسخ ممنوع على بيانات الطلبة', true);
    });
    document.addEventListener('cut', function (e) {
      if (!dataScreen()) return;
      e.preventDefault(); logCopy('cut');
    });
    document.addEventListener('selectstart', function (e) {
      if (!dataScreen()) return;
      var t = e.target && e.target.tagName;
      if (t === 'INPUT' || t === 'TEXTAREA') return;
      e.preventDefault();
    });
    window.addEventListener('blur', function () {
      var a = document.getElementById('app');
      if (a && S.session) a.classList.add('blurred');
    });
    window.addEventListener('focus', function () {
      var a = document.getElementById('app');
      if (a) a.classList.remove('blurred');
    });
    document.addEventListener('visibilitychange', function () {
      var a = document.getElementById('app');
      if (!a) return;
      if (document.hidden && S.session) a.classList.add('blurred');
      else a.classList.remove('blurred');
    });
    window.addEventListener('beforeprint', function () { logCopy('print'); });
  }

  /* ===== 8. الشاشات ===== */
  function showModal(title, body, actions) {
    var el = document.getElementById('modal');
    if (!el) return;
    el.innerHTML = '<div class="mbox"><h3>' + esc(title) + '</h3><div class="mbody">' + body + '</div>' +
      '<div class="mact">' + actions.map(function (a, i) {
        return '<button class="btn' + (a.primary ? ' primary' : '') + '" data-i="' + i + '">' + esc(a.label) + '</button>';
      }).join('') + '</div></div>';
    el.hidden = false;
    Array.prototype.forEach.call(el.querySelectorAll('.mact button'), function (b) {
      b.onclick = function () {
        el.hidden = true; el.innerHTML = '';
        actions[+b.getAttribute('data-i')].run();
      };
    });
  }
  function go(hash) {
    if (location.hash === hash) render(); else location.hash = hash;
  }
  function route() {
    var h = (location.hash || '#/home').replace(/^#\/?/, '');
    var p = h.split('/');
    return { name: p[0] || 'home', a: p[1] || '', b: decodeURIComponent(p[2] || '') };
  }

  function hdr(sub) { $('#hdrSub').textContent = sub || 'نظام إدارة الطلبة'; }
  function hdrHtml(html) { $('#hdrSub').innerHTML = html; }

  function netBar() {
    var el = $('#net');
    if (isOff()) {
      el.hidden = false;
      el.className = 'net';
      el.textContent = 'أوفلاين — بتشوف آخر بيانات محفوظة (' + since(S.lastSync) + ')';
    } else if (S.busy) {
      el.hidden = false; el.className = 'net online';
      el.textContent = 'بيحدّث البيانات…';
    } else if (S.syncErr) {
      /* فشل والشبكة شغالة: نقول اللي حصل، وما نقولش أوفلاين */
      el.hidden = false; el.className = 'net warn';
      el.textContent = S.syncErr + ' — جرّب تحديث تاني';
    } else {
      el.hidden = true;
    }
  }

  function viewLogin(err) {
    hdr('تسجيل الدخول');
    var canOffline = !!S.verifier && isOff();
    var html = '' +
      '<div class="login">' +
      '<div class="brand"><h2>لوحة إدارة معهد التمريض</h2>' +
      '<p>معهد التمريض ببرج نور الحمص</p>' +
      '<p class="dua">صلِّ على النبيّ ﷺ</p></div>' +
      '<div class="card">' +
      (err ? '<div class="err">' + esc(err) + '</div>' : '') +
      '<label class="fld">اسم الدخول<input id="lu" autocomplete="username" inputmode="text"></label>' +
      '<label class="fld">كلمة السر<input id="lp" type="password" autocomplete="current-password"></label>' +
      '<button class="btn primary block" id="lb">دخول</button>' +
      (isOff()
        ? (S.verifier
          ? '<div class="note">مفيش نت دلوقتي. تقدر تدخل بكلمة السر بتاعت آخر دخول على الجهاز، وتشوف آخر بيانات محفوظة.</div>'
          : '<div class="note warn">مفيش نت، ومفيش دخول محفوظ على الجهاز ده. أول دخول لازم يكون والنت شغال.</div>')
        : '') +
      '</div>' +
      '<p class="foot">تطوير: عبدالله محمود</p>' +
      '</div>';
    $('#app').innerHTML = html;
    var lu = $('#lu'), lp = $('#lp'), lb = $('#lb');
    if (S.verifier && S.verifier.user) lu.value = S.verifier.user;
    function submit() {
      var u = lu.value.trim(), p = lp.value;
      if (!u || !p) { toast('اكتب اسم الدخول وكلمة السر', true); return; }
      lb.disabled = true; lb.textContent = 'بيدخل…';
      /* لو الجهاز متصل بنحاول أونلاين الأول، ولو الشبكة فشلت بنرجع للأوفلاين */
      var run;
      if (navigator.onLine) {
        run = loginOnline(u, p).then(function (r) {
          S.netFail = false;
          if (r.otp) { go('#/otp'); return; }
          return syncAll().then(function () { go('#/home'); });
        }).catch(function (e) {
          var m = String((e && e.message) || '');
          if (/مفيش اتصال|انتهت مدة الاتصال/.test(m) && S.verifier) {
            return loginOffline(u, p).then(function () { go('#/home'); });
          }
          throw e;
        });
      } else {
        run = loginOffline(u, p).then(function () { go('#/home'); });
      }
      run.catch(function (e) {
        lb.disabled = false; lb.textContent = 'دخول';
        if (e.session) { S.session = null; }
        viewLogin(e.message || 'تعذر الدخول');
      });
    }
    lb.onclick = submit;
    lp.onkeydown = function (e) { if (e.key === 'Enter') submit(); };
    lu.onkeydown = function (e) { if (e.key === 'Enter') lp.focus(); };
  }

  function viewLock(err) {
    hdr('مقفول');
    var n = (S.outbox || []).filter(function (it) { return it.state !== 'done'; }).length;
    function wipeModal() {
      showModal('مسح بيانات الجهاز',
        '<p>هيتشال كل حاجة محفوظة على الجهاز: قايمة الطلبة' +
        (n ? '، و' + esc(n) + ' تعديل لسه ما اتزامن' : '') + '.</p>' +
        (n ? '<p class="muted">التعديلات اللي ما اتزامنت مش هترجع بعد المسح. صدّرهم في ملف الأول لو محتاجهم.</p>' : ''),
        [
          { label: 'رجوع', run: function () {} },
          { label: n ? 'صدّر التعديلات' : 'مسح', primary: !n, run: function () { if (n && exportQueue()) toast('اتنزل الملف — احتفظ بيه'); } },
          { label: 'امسح دلوقتي', run: function () { nukeDevice().then(function () { S.lockout = null; go('#/login'); toast('اتمسحت البيانات من الجهاز'); }); } }
        ]);
    }
    if (S.lockout) {
      $('#app').innerHTML = '' +
        '<div class="login"><div class="card">' +
        '<h2>التطبيق مقفول</h2>' +
        '<p class="muted" style="margin-bottom:12px">اتقفل بعد ' + esc(LOCK_TRIES) + ' محاولات كلمة سر غلط. مفيش حاجة اتمسحت لوحدها.</p>' +
        (n
          ? '<p class="err">عندك ' + esc(n) + ' تعديل لسه ما اتزامن. صدّرهم في ملف قبل أي مسح — تقدر تستورد الملف تاني من التطبيق، أو يتبعت للبوابة زي ما هو.</p>' +
            '<button class="btn primary block" id="lke">صدّر التعديلات (' + esc(n) + ')</button>'
          : '<p class="muted">مفيش تعديلات لسه ما اتزامنت على الجهاز ده.</p>') +
        '<button class="btn ghost block" id="lkw">مسح بيانات الجهاز</button>' +
        '</div></div>';
      var lke = $('#lke');
      if (lke) lke.onclick = function () { if (exportQueue()) toast('اتنزل الملف — احتفظ بيه'); };
      $('#lkw').onclick = wipeModal;
      return;
    }
    $('#app').innerHTML = '' +
      '<div class="login"><div class="card">' +
      '<h2>التطبيق مقفول</h2>' +
      '<p class="muted" style="margin-bottom:12px">اكتب كلمة السر عشان ترجع للبيانات المحفوظة على الجهاز.</p>' +
      (err ? '<div class="err">' + esc(err) + '</div>' : '') +
      '<label class="fld">كلمة السر<input id="lk" type="password" autocomplete="current-password"></label>' +
      '<button class="btn primary block" id="lbk">فتح</button>' +
      '<button class="btn ghost block" id="lko">خروج · مسح البيانات</button>' +
      '</div></div>';
    var go1 = function () {
      var p = $('#lk').value;
      if (!p) { toast('اكتب كلمة السر', true); return; }
      /* الفتح بياخد وقت (استخراج المفتاح من كلمة السر) — الزرار لازم يبان شغال،
         مش يبهت ويسكت. الشاشة نفسها ما بتتجمّدش، بس الصمت بيبان كأنه عطل. */
      var b = $('#lbk');
      b.disabled = true; b.textContent = 'بيفتح…'; b.setAttribute('aria-busy', 'true');
      unlock(p).catch(function (e) {
        b.disabled = false; b.textContent = 'فتح'; b.removeAttribute('aria-busy');
        viewLock(e.message);
      });
    };
    $('#lbk').onclick = go1;
    $('#lk').onkeydown = function (e) { if (e.key === 'Enter') go1(); };
    $('#lko').onclick = wipeModal;
  }

  function viewOtp(err) {
    hdr('تأكيد الدخول');
    var p = S.pending || {};
    $('#app').innerHTML = '' +
      '<div class="login"><div class="card">' +
      '<h2>كود التأكيد</h2>' +
      (err ? '<div class="err">' + esc(err) + '</div>' : '') +
      '<p class="muted">' + (p.state === 'sent'
        ? 'اتبعت كود 6 أرقام على البريد ' + esc(p.email || '')
        : 'الطلب مستني موافقة مدير النظام. لما يتوافق هيوصلك كود على البريد ' + esc(p.email || '')) + '</p>' +
      '<label class="fld">الكود<input id="oc" inputmode="numeric" maxlength="6" autocomplete="one-time-code" style="text-align:center;letter-spacing:6px;font-size:20px"></label>' +
      '<button class="btn primary block" id="ob">تأكيد</button>' +
      '<button class="btn ghost block" id="os">أعد التحقق من حالة الطلب</button>' +
      '<button class="btn ghost block" id="oback">رجوع</button>' +
      '</div></div>';
    function verify() {
      var c = ($('#oc').value || '').replace(/\D/g, '');
      if (c.length !== 6) { toast('الكود 6 أرقام', true); return; }
      $('#ob').disabled = true;
      apiWrite('verifyOtp', [p.id, c], '').then(function (r) {
        if (r && r.token) {
          return saveSession(r).then(function () { S.pending = null; return syncAll(); }).then(function () { go('#/home'); });
        }
        throw new Error((r && r.error) || 'الكود غلط');
      }).catch(function (e) { $('#ob').disabled = false; viewOtp(e.message); });
    }
    function recheck() {
      apiWrite('checkRequest', [p.id], '').then(function (r) {
        if (r && r.state) p.state = (r.state === 'sent') ? 'sent' : r.state;
        if (r && r.state === 'rejected') { S.pending = null; go('#/login'); toast('الطلب اترفض', true); return; }
        viewOtp(r && r.error ? r.error : '');
      }).catch(function (e) { toast(e.message, true); });
    }
    $('#ob').onclick = verify;
    $('#os').onclick = recheck;
    $('#oback').onclick = function () { S.pending = null; go('#/login'); };
  }

  /* ===== بطاقة الطابور =====
     كل بند بيتعرض حسب نوعه وبأي شكل بيانات. مفيش بند — تالف، ناقص الحقول، أو من
     نسخة قديمة — يقدر يوقف الشاشة: الحقول الغايبة بتظهر فاضية، والبند اللي مش
     مفهوم بيتعرض كبند تالف مع قرار للمستخدم. */
  var FIELD_AR = { name: 'الاسم', phone: 'تليفون ولي الأمر', gov: 'المحافظة', group: 'الجروب', type: 'نوع الطالب', notes: 'ملاحظات' };
  function fieldAr(f) { return FIELD_AR[f] || String(f == null ? '' : f); }
  function kindAr(it) {
    var k = (it && it.kind) || '';
    return k === 'create' ? 'طالب جديد' : k === 'delete' ? 'حذف طالب'
      : k === 'doc' ? 'مستند' : k === 'att' ? 'حضور' : k === 'update' ? 'تعديل بيانات' : 'بند';
  }
  function itTitle(it) {
    it = it || {};
    var t = it.label ? String(it.label) : '';
    if (!t) t = kindAr(it) + (it.code ? ' — ' + it.code : (it.session ? ' — ' + it.session : ''));
    return t;
  }
  function ageNote(it) {
    it = it || {};
    var days = Math.floor((Date.now() - (it.at || Date.now())) / 86400000);
    var bits = [];
    if (it.attempts) bits.push('محاولة ' + it.attempts);
    if (days >= 1) bits.push('من ' + days + ' يوم');
    /* الموظف واقف قدام «مستني» ومحتاج يعرف يستنى ولا يدوس «زامن دلوقتي».
       من غير السطر ده مفيش طريقة يعرف غير إنه يخمّن. */
    var wait = retryNote(it);
    if (wait) bits.push(wait);
    return bits.join(' · ');
  }
  function retryNote(it) {
    var left = Number((it || {}).nextTry || 0) - Date.now();
    if (!left || left <= 0) return '';
    var mins = Math.ceil(left / 60000);
    if (mins <= 1) return 'هيتبعت تاني بعد أقل من دقيقة';
    if (mins < 60) return 'هيتبعت تاني بعد ' + mins + ' دقيقة';
    return 'هيتبعت تاني بعد ' + Math.ceil(mins / 60) + ' ساعة';
  }
  /* سطور التعارض: نص عادي (بيتعمله escape وقت العرض) */
  function conflictLines(it) {
    it = it || {};
    var out = [];
    if (it.conflicts && it.conflicts.length) {
      it.conflicts.forEach(function (c) {
        out.push(fieldAr(c.f) + ' — انت: ' + (c.mine || '—') + ' · السيرفر: ' + (c.theirs || '—'));
      });
      return out;
    }
    if (it.kind === 'att' && it.server && typeof it.server === 'object' && ('was' in it.server || 'now' in it.server)) {
      out.push((it.server.name || it.server.code || '') + ' — انت: ' + (it.server.was || '—') + ' · السيرفر: ' + (it.server.now || '—'));
      return out;
    }
    if (it.data && it.server && typeof it.server === 'object') {
      ['name', 'phone', 'gov', 'group', 'type', 'notes'].forEach(function (f) {
        var mine = it.data[f], theirs = it.server[f];
        if (mine != null && theirs != null && String(mine) !== String(theirs)) {
          out.push(fieldAr(f) + ' — انت: ' + (mine || '—') + ' · السيرفر: ' + (theirs || '—'));
        }
      });
    }
    if (!out.length) out.push('حد تاني عدّل نفس السجل قبل ما تعدّله');
    return out;
  }
  function qBtns(acts) {
    if (!acts || !acts.length) return '';
    return '<div class="bar" style="margin-top:8px">' + acts.map(function (a) {
      return '<button class="mini" data-act="' + esc(a.act) + '" data-op="' + esc(a.op || '') + '">' + esc(a.label) + '</button>';
    }).join('') + '</div>';
  }
  function qItem(it, pill, cls, lines, acts) {
    var body = (lines || []).filter(function (l) { return !!l; }).map(function (l) {
      return '<div class="muted">' + esc(l) + '</div>';
    }).join('');
    return '<div class="docrow" style="display:block">' +
      '<div><b>' + esc(itTitle(it)) + '</b> <span class="pill ' + cls + '">' + esc(pill) + '</span></div>' +
      body + qBtns(acts) + '</div>';
  }
  function pendingCard() {
    if (S.hideQueueCard) return '';
    var mine = activeItems();
    if (!mine.length) return '';
    var pend = mine.filter(isWaiting);
    var conf = mine.filter(function (it) { return it.state === 'conflict'; });
    var blk = mine.filter(function (it) { return it.state === 'blocked' || it.state === 'stuck'; });
    var unv = mine.filter(function (it) { return it.state === 'unverified'; });
    var dmg = mine.filter(function (it) { return it.state === 'damaged'; });
    var out = '<div class="card"><h2>مستني المزامنة</h2>';
    if (pend.length) {
      out += '<div class="strip">التعديل محفوظ على الجهاز وهيتبعت أول ما الاتصال يرجع.</div>' +
        '<div class="muted">' + pend.length + ' تعديل مستني المزامنة.</div>' +
        pend.map(function (it) {
          return qItem(it, 'مستني', 'p-warn', [ageNote(it)], []);
        }).join('') +
        '<button class="btn primary" id="btnFlush" style="margin-top:10px">زامن دلوقتي</button>' +
        '<button class="btn" id="btnExp" style="margin-top:10px">صدّر التعديلات (ملف)</button>';
    }
    if (conf.length) {
      out += '<h3 style="color:var(--bad)">تعارض — حد تاني عدّل نفس السجل</h3>' +
        conf.map(function (it) {
          return qItem(it, 'تعارض', 'p-bad', conflictLines(it), [
            { act: 'take', op: it.opId, label: 'استخدم نسختي' },
            { act: 'drop', op: it.opId, label: 'سيب نسخة السيرفر' }
          ]);
        }).join('');
    }
    if (blk.length) {
      out += '<h3 style="color:var(--bad)">مرفوض من السيرفر</h3>' +
        blk.map(function (it) {
          return qItem(it, 'مرفوض', 'p-bad', [it.msg || 'مرفوض'], [
            { act: 'retry', op: it.opId, label: 'أعد المحاولة' },
            { act: 'drop', op: it.opId, label: 'امسح البند' }
          ]);
        }).join('');
    }
    if (unv.length) {
      out += '<h3 style="color:var(--bad)">بند مش موثّق — مش هيتبعت</h3>' +
        '<div class="muted">البند ده اتكتب في الطابور من برّه التطبيق، أو بكلمة سر تانية. لو انت اللي عملته، وثّقه وابعته.</div>' +
        unv.map(function (it) {
          return qItem(it, 'مش موثّق', 'p-bad', [it.msg || ''], [
            { act: 'vouch', op: it.opId, label: 'وثّق وابعت' },
            { act: 'drop', op: it.opId, label: 'امسح البند' }
          ]);
        }).join('');
    }
    if (dmg.length) {
      out += '<h3 style="color:var(--bad)">بنود تالفة — مش مقروءة</h3>' +
        dmg.map(function (it) {
          return qItem(it, 'تالف', 'p-bad', ['البند ده اتخزن بشكل تالف ومش ممكن يتقرأ. امسحه عشان مايفضلش عالق.'], [
            { act: 'drop', op: it.opId, label: 'امسح البند' }
          ]);
        }).join('');
    }
    out += '<button class="btn" id="btnExp" style="margin-top:10px">صدّر التعديلات (ملف)</button>';
    return out + '</div>';
  }

  /* ===== قرارات الطابور =====
     تفويض واحد على مستوى الصفحة: بيشتغل مع أي إعادة رسم، ومفيش زرار بند بيضيع
     لو الشاشة اترسمت تاني. ومفيش بند بيتشال من غير قرار صريح من المستخدم. */
  function findItem(id) {
    var l = (S.outbox || []).filter(function (x) { return x.opId === id; });
    return l.length ? l[0] : null;
  }
  function dropItem(it) {
    S.outbox = (S.outbox || []).filter(function (x) { return x.opId !== it.opId; });
    return kvDel(opKey(it.opId)).then(saveOutbox).then(function () { render(); });
  }
  function confirmDrop(it) {
    showModal('مسح البند من الطابور',
      '<p>' + esc(itTitle(it)) + '</p>' +
      '<p class="muted">البند ده هيتشال من الجهاز ومش هيتبعت للسيرفر.</p>',
      [{ label: 'رجوع', run: function () { } },
       { label: 'امسح البند', primary: true, run: function () { dropItem(it).then(function () { toast('اتمسح البند'); }); } }]);
  }
  function resolveTake(it) {
    if (it.conflicts && it.conflicts.length) {
      /* نسختي في الحقول اللي اختلفت بس — والباقي بيفضل زي ما هو على السيرفر.
         الأساس اللي المزامنة بتقارن بيه هو snapshot (مش it.base، اللي بيبقى بصمة
         نصية)، فبنحرّك الحقول اللي اتاخدت من السيرفر جوه الـsnapshot. قبل كده
         كان بيكتب على نص، فـ«استخدم نسختي» كانت بترمي ومتعملش حاجة. */
      it.snapshot = (it.snapshot && typeof it.snapshot === 'object') ? Object.assign({}, it.snapshot) : {};
      it.conflicts.forEach(function (c) { it.snapshot[c.f] = c.theirs; });
      it.conflicts = null;
    } else if (it.kind === 'att' && it.server && it.server.code) {
      it.base = (it.base && typeof it.base === 'object') ? it.base : {};
      it.base[it.server.code] = it.server.now;
    } else if (it.server && typeof it.server === 'object') {
      it.base = fingerprint(it.server);      /* بند قديم: الأساس بقى نسخة السيرفر */
    }
    it.state = 'pending'; it.server = null; it.msg = ''; it.attempts = 0; it.nextTry = 0;
    /* الختم بيتحسب على محتوى البند: أي تغيير في الأساس أو البيانات لازم يتختم تاني */
    return sealItem(it).then(function () { return saveItem(it); }).then(saveOutbox)
      .then(function () { render(); return flushOutbox(); });
  }
  function actOnQueue(act, opId) {
    if (act === 'export') { if (exportQueue()) toast('اتنزل الملف — احتفظ بيه'); return; }
    var it = findItem(opId);
    if (!it) { render(); return; }
    if (act === 'drop') { confirmDrop(it); return; }
    if (act === 'retry') {
      it.state = 'pending'; it.msg = ''; it.attempts = 0; it.nextTry = 0;
      saveItem(it).then(saveOutbox).then(function () { render(); return flushOutbox(); });
      return;
    }
    if (act === 'vouch') {
      it.state = 'pending'; it.msg = '';
      saveItem(it).then(saveOutbox).then(function () { render(); return flushOutbox(); });
      return;
    }
    if (act === 'take') { resolveTake(it); return; }
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    var b = t && t.closest ? t.closest('[data-act]') : null;
    if (!b) return;
    e.preventDefault();
    actOnQueue(b.getAttribute('data-act'), b.getAttribute('data-op'));
  });

  function viewHome() {
    hdr(S.session ? (S.session.name || 'الرئيسية') : 'الرئيسية');
    if (!S.session) { go('#/login'); return; }
    var cards = S.cohorts.map(function (c) {
      var short = String(c.label || '').replace(/\s*\d{4}\s*-\s*\d{4}\s*/, '').trim() || c.label;
      return '<button data-k="' + esc(c.key) + '">' +
        '<span class="coh-n">' + esc(c.count != null ? c.count : '—') + '</span>' +
        '<span class="coh-t"><b>' + esc(short) + '</b><i dir="ltr">' + esc(c.year || '') + '</i></span>' +
        '<span class="chev">›</span></button>';
    }).join('');
    var initial = String(S.session.name || 'م').trim().charAt(0);
    $('#app').innerHTML = '' +
      '<div class="hello">' +
      '<div class="avatar">' + esc(initial) + '</div>' +
      '<div class="who"><b>' + esc(S.session.name || '') + '</b><span>' + esc(S.session.role || '') + '</span></div>' +
      '<span class="dot' + (isOff() ? ' off' : '') + '" title="' + (isOff() ? 'أوفلاين' : 'متصل') + '"></span>' +
      '</div>' +
      '<div class="syncbar">' +
      '<span>' + (isOff() ? 'بيانات محفوظة' : 'آخر تحديث') + ' · ' + esc(since(S.lastSync)) + '</span>' +
      '<button class="linkbtn" id="btnSync"' + (S.busy ? ' disabled' : '') + '>' +
        (S.busy ? 'بيحدّث…' : (isOff() || S.syncErr ? 'حاول تاني' : 'تحديث')) + '</button>' +
      '</div>' +
      (S.syncErr && !isOff() ? '<div class="err">' + esc(S.syncErr) + '</div>' : '') +
      (S.queueErr ? '<div class="err">فيه تعديلات في الطابور مش مقروءة — ممكن تكون تلفت. الباقي شغال.</div>' : '') +
      pendingCard() +
      (S.cohorts.length
        ? '<div class="cohort">' + cards + '</div>'
        : '<div class="card"><div class="empty">' + (S.encErr
            ? 'البيانات المحفوظة على الجهاز مش مقروءة — شكلها تلفت.<br>محتاج نت عشان تتحدث من السيرفر من جديد.'
            : 'مفيش فرق محفوظة على الجهاز.<br>اتصل بالنت واعمل تحديث.') + '</div></div>') +
      '<div class="actions">' +
      '<button class="btn" id="btnLock">قفل</button>' +
      '<button class="btn" id="btnOut">خروج</button>' +
      '<button class="btn" id="btnImp">استيراد تعديلات</button>' +
      '</div>' +
      (S.copyCount ? '<p class="foot" style="color:#8a6a1f">محاولات نسخ على الجهاز: ' + esc(S.copyCount) + '</p>' : '') +
      '<p class="foot">البيانات على الجهاز ده بس، والرقم القومي مقنّع</p>';
    Array.prototype.forEach.call(document.querySelectorAll('.cohort button'), function (b) {
      b.onclick = function () { go('#/students/' + b.getAttribute('data-k')); };
    });
    $('#btnSync').onclick = function () {
      S.netFail = false; S.syncErr = '';                 /* الزرار متاح دايمًا: محاولة يدوية */
      render();
      syncAll().then(function () { return flushOutbox(); });
    };
    var bf = $('#btnFlush');
    if (bf) bf.onclick = function () {
      /* محاولة يدوية: بنجرّب الشبكة من جديد بدل ما الزرار يفضل ميت */
      S.netFail = false; S.syncErr = '';
      syncAll().then(function () { return flushOutbox(true); });
    };
    var be = $('#btnExp');
    if (be) be.onclick = function () { if (exportQueue()) toast('اتنزل الملف — احتفظ بيه'); };
    var bi = $('#btnImp');
    if (bi) bi.onclick = pickQueueFile;
    $('#btnLock').onclick = function () { lockNow('اتقفل'); };
    $('#btnOut').onclick = function () { logout({}); };
  }

  function viewStudents(cohortKey) {
    var c = S.cohorts.filter(function (x) { return x.key === cohortKey; })[0] || { label: 'الفرقة', key: cohortKey };
    hdrHtml(fixYears(esc(c.label)));
    $('#app').innerHTML = '<div class="card"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
    getStudents(cohortKey).then(function (data) {
      if (!data) {
        $('#app').innerHTML = '<button class="back" onclick="history.back()">‹ رجوع</button>' +
          '<div class="card"><div class="empty">مفيش بيانات محفوظة للفرقة دي.<br>افتح النت واعمل تحديث.</div></div>';
        return;
      }
      var rows = data.rows || [];
      var html = '' +
        '<button class="back" id="bk">‹ رجوع</button>' +
        '<div class="bar"><span class="chip">' + esc(rows.length) + ' طالب</span>' +
        '<span class="chip">مكتمل: ' + esc(data.verified != null ? data.verified : '—') + '</span>' +
        (isOff() ? '<span class="chip">محفوظ</span>' : '') + '</div>' +
        '<input class="search" id="q" placeholder="ابحث بالاسم أو الكود أو الرقم القومي" autocomplete="off">' +
        '<div class="bar" style="margin-bottom:10px"><button class="btn primary" id="btnAdd">＋ إضافة طالب</button>' +
        '<button class="btn" id="btnAtt">الحضور</button></div>' +
        '<div class="list" id="list"></div>';
      $('#app').innerHTML = html;
      $('#bk').onclick = function () { go('#/home'); };
      $('#btnAdd').onclick = function () { go('#/new/' + cohortKey); };
      $('#btnAtt').onclick = function () { go('#/sessions/' + cohortKey); };
      function paint(filter) {
        var f = normAr(filter);
        var dels = pendingDeletes(cohortKey).map(function (x) { return x.code; });
        var adds = pendingCreates(cohortKey).map(function (x) {
          return { code: x.code, name: (x.data && x.data.name) || 'طالب جديد', nid: (x.data && x.data.nid) || '',
                   phone: (x.data && x.data.phone) || '', temp: true, verify: '' };
        });
        rows = rows.filter(function (r) { return dels.indexOf(r.code) < 0; }).concat(adds);
        var out = rows.filter(function (r) {
          if (!f) return true;
          return normAr(r.name + ' ' + r.code + ' ' + r.nid + ' ' + r.phone).indexOf(f) >= 0;
        });
        var shown = out.slice(0, 400);
        $('#list').innerHTML = shown.length ? shown.map(function (r) {
          var pill = r.temp ? '<span class="pill p-warn">قيد الإضافة</span>'
            : (r.verify === 'مكتمل' ? '<span class="pill p-ok">مكتمل</span>'
            : (r.verify ? '<span class="pill p-warn">' + esc(r.verify) + '</span>' : '<span class="pill p-off">—</span>'));
          var meta = (r.group || r.gov)
            ? '<span class="meta">' + esc(r.group || '—') + '<i>' + esc(r.gov || '—') + '</i></span>'
            : '<span class="meta"></span>';
          return '<div class="item" data-code="' + esc(r.code) + '">' +
            '<div class="nm"><b>' + esc(r.name) + '</b><span class="mono">' + esc(r.temp ? 'لسه ما اتاخدش كود' : r.code) + '</span></div>' +
            meta + pill + '<span class="go">‹</span></div>';
        }).join('') : '<div class="empty">مفيش نتيجة</div>';
        if (out.length > shown.length) {
          $('#list').innerHTML += '<div class="muted" style="text-align:center;padding:8px">بيبان أول ' + shown.length + ' من ' + out.length + ' — اكتب في البحث</div>';
        }
        Array.prototype.forEach.call(document.querySelectorAll('#list .item'), function (el) {
          el.onclick = function () { go('#/student/' + cohortKey + '/' + encodeURIComponent(el.getAttribute('data-code'))); };
        });
      }
      paint('');
      $('#q').oninput = function (e) { paint(e.target.value); };
    });
  }

  function viewStudent(cohortKey, code) {
    hdr('ملف الطالب');
    $('#app').innerHTML = '<div class="card"><div class="skel"></div><div class="skel"></div></div>';
    var tempIt = isTemp(code) ? pendingCreates(cohortKey).filter(function (x) { return x.code === code; })[0] : null;
    if (tempIt) {
      var d0 = tempIt.data || {};
      renderStudent(cohortKey, code, {
        name: d0.name, nid: d0.nid || '', phone: d0.phone || '', gov: d0.gov || '',
        group: d0.group || '', type: d0.type || '', notes: d0.notes || '', code: code, verify: ''
      }, null, null, tempIt);
      return;
    }
    Promise.all([getStudents(cohortKey), getDocs(cohortKey), loadFile(cohortKey, code)]).then(function (r) {
      var list = r[0], docs = r[1], file = r[2];
      var st = (file && file.student) || ((list && list.rows || []).filter(function (x) { return x.code === code; })[0]);
      renderStudent(cohortKey, code, st, docs, file, null);
    });
  }

  function renderStudent(cohortKey, code, st, docs, file, tempIt) {
      if (!st) {
        $('#app').innerHTML = '<button class="back" id="bk">‹ رجوع</button><div class="card"><div class="empty">الطالب مش موجود في البيانات المحفوظة.</div></div>';
        $('#bk').onclick = function () { go('#/students/' + cohortKey); };
        return;
      }
      /* تعديل محفوظ على الجهاز ولسه ما اتبعتش: نعرض قيمته ونقول إنها مستنية */
      var pend = myItems().filter(function (it) {
        return it.kind === 'update' && it.cohort === cohortKey && it.code === code && isWaiting(it);
      })[0];
      if (pend) {
        st = Object.assign({}, st, {
          name: pend.data.name || st.name, phone: pend.data.phone || '', gov: pend.data.gov || '',
          group: pend.data.group || '', type: pend.data.type || st.type, notes: pend.data.notes || ''
        });
      }
      var docRows = '';
      if (file && file.docs && file.docs.length) {
        docRows = file.docs.map(function (d) {
          var p = pendingDoc(cohortKey, code, d.code);
          var ok = p ? !!p.received : d.status === 'مستلم';
          return '<button class="docrow" data-doc="' + esc(d.code) + '" data-ok="' + (ok ? '1' : '0') + '">' +
            '<span>' + esc(d.name) + (p ? ' <i class="tagpend">هيتبعت</i>' : '') + '</span>' +
            (ok ? '<span class="pill p-ok">مستلم</span>' : '<span class="pill p-bad">ناقص</span>') + '</button>';
        }).join('');
      } else if (docs && docs.perDoc) {
        var miss = (docs.missing || []).filter(function (m) { return m.code === code; })[0];
        var missNames = miss ? miss.missing : [];
        docRows = docs.perDoc.map(function (d) {
          var p = d.code ? pendingDoc(cohortKey, code, d.code) : null;
          var isMiss = p ? !p.received : (missNames.indexOf(d.name) >= 0);
          if (d.code) {
            return '<button class="docrow" data-doc="' + esc(d.code) + '" data-ok="' + (isMiss ? '0' : '1') + '">' +
              '<span>' + esc(d.name) + (p ? ' <i class="tagpend">هيتبعت</i>' : '') + '</span>' +
              (isMiss ? '<span class="pill p-bad">ناقص</span>' : '<span class="pill p-ok">مستلم</span>') + '</button>';
          }
          return '<div class="docrow"><span>' + esc(d.name) + '</span>' +
            (isMiss ? '<span class="pill p-bad">ناقص</span>' : '<span class="pill p-ok">مستلم</span>') + '</div>';
        }).join('') + '<div class="muted" style="margin-top:8px">حالة المستندات من آخر تحديث للمستندات' +
          (file ? '' : ' — افتح النت لتحميل ملف الطالب كامل') + '.</div>';
      } else {
        docRows = '<div class="muted">ملف المستندات مش محفوظ على الجهاز.</div>';
      }
      var payRows = '';
      if (file && file.payments && file.payments.length) {
        payRows = file.payments.map(function (p) {
          return '<div class="docrow"><span>' + esc(p.itemName || p.item || p.name || 'سداد') + '</span><span class="mono">' + esc(p.amount || '') + '</span></div>';
        }).join('');
      }
      $('#app').innerHTML = '' +
        '<button class="back" id="bk">‹ رجوع</button>' +
        '<div class="bar" style="margin-bottom:10px"><button class="btn primary" id="btnEdit">تعديل البيانات</button>' +
        (tempIt ? '' : '<button class="btn" id="btnDel">حذف</button>') + '</div>' +
        '<div class="card">' +
        '<h2 style="font-size:15px;margin-bottom:8px">' + esc(st.name) + '</h2>' +
        (tempIt ? '<div class="pendstrip">طالب جديد محفوظ على الجهاز — هيتبعت ويتاخد كود لما النت يرجع</div>' : '') +
        (pend ? '<div class="pendstrip">تعديل محفوظ على الجهاز — هيتبعت لما النت يرجع</div>' : '') +
        '<div class="bar">' + (isTemp(code)
          ? '<span class="chip">لسه ما اتاخدش كود</span>'
          : '<span class="chip mono">' + esc(st.code) + '</span>') +
        (st.verify === 'مكتمل' ? '<span class="pill p-ok">مكتمل</span>' : (st.verify ? '<span class="pill p-warn">' + esc(st.verify) + '</span>' : '')) +
        (isOff() ? '<span class="chip">أوفلاين</span>' : '') + '</div>' +
        '<div class="kv">' +
        '<div><span>الرقم القومي</span><b class="mono">' + esc(st.nid || '—') + '</b>' +
        (String(st.nid || '').indexOf('•') >= 0 ? '<span style="display:block;font-size:10px;color:var(--muted)">مقنّع — الكامل وقت الاتصال</span>' : '') + '</div>' +
        '<div><span>تليفون ولي الأمر</span><b class="mono">' + esc(st.phone || '—') + '</b></div>' +
        '<div><span>المحافظة</span><b>' + esc(st.gov || '—') + '</b></div>' +
        '<div><span>الجروب</span><b>' + esc(st.group || '—') + '</b></div>' +
        '<div><span>نوع الطالب</span><b>' + esc(st.type || '—') + '</b></div>' +
        '<div><span>حالة السداد</span><b>' + esc(st.pay || '—') + '</b></div>' +
        '</div>' +
        (st.notes ? '<div class="note">' + esc(st.notes) + '</div>' : '') +
        '</div>' +
        '<div class="card"><h3>المستندات</h3>' + docRows + '</div>' +
        (payRows ? '<div class="card"><h3>المدفوعات</h3>' + payRows + '</div>' : '') +
        '<p class="foot">البيانات من آخر تحديث: ' + esc(fmt(S.lastSync)) + '</p>';
      $('#bk').onclick = function () { go('#/students/' + cohortKey); };
      Array.prototype.forEach.call(document.querySelectorAll('.docrow[data-doc]'), function (b) {
        b.onclick = function () {
          var docCode = b.getAttribute('data-doc');
          var nowOk = b.getAttribute('data-ok') === '1';
          queueOp('doc', { cohort: cohortKey, code: code, docCode: docCode, received: !nowOk,
                           label: (st.name || '') + ' — ' + (nowOk ? 'إلغاء مستند' : 'تسليم مستند') }).then(function () {
            toast('اتحفظ — ' + (isOff() ? 'هيتبعت لما النت يرجع' : 'بيتبعت للسيرفر'));
            render();
          }).catch(saveFail);
        };
      });
      $('#btnEdit').onclick = function () { go('#/edit/' + cohortKey + '/' + encodeURIComponent(code)); };
      if (tempIt) {
        $('#btnEdit').onclick = function () { go('#/edit/' + cohortKey + '/' + encodeURIComponent(code)); };
      }
      var bd = $('#btnDel');
      if (bd) bd.onclick = function () {
        showModal('حذف الطالب', '<p>هيتشال من القايمة على الجهاز، والحذف هيتبعت للسيرفر لما النت يرجع.</p><p class="muted">' + esc(st.name) + '</p>', [
          { label: 'رجوع', run: function () {} },
          { label: 'حذف', primary: true, run: function () {
              queueOp('delete', { cohort: cohortKey, code: code, label: (st.name || '') + ' — ' + code }).then(function () {
                toast('اتحفظ الحذف — ' + (isOff() ? 'هيتبعت لما النت يرجع' : 'بيتبعت للسيرفر'));
                go('#/students/' + cohortKey);
              }).catch(saveFail);
            } }
        ]);
      };
  }

  function viewSessions(cohortKey) {
    var c = S.cohorts.filter(function (x) { return x.key === cohortKey; })[0] || { label: 'الفرقة' };
    hdr('محاضرات ' + String(c.label || '').replace(/\s*\d{4}\s*-\s*\d{4}\s*/, ''));
    $('#app').innerHTML = '<div class="card"><div class="skel"></div><div class="skel"></div></div>';
    loadSessions(cohortKey).then(function (list) {
      var html = '<button class="back" id="bk">‹ رجوع</button>';
      if (!list || !list.length) {
        html += '<div class="card"><div class="empty">مفيش محاضرات محفوظة للفرقة دي.<br>افتح النت واعمل تحديث.</div></div>';
      } else {
        html += '<div class="bar"><span class="chip">' + esc(list.length) + ' محاضرة</span>' + (isOff() ? '<span class="chip">محفوظ</span>' : '') + '</div>' +
          '<div class="list">' + list.map(function (x) {
            var p = pendingAtt(cohortKey, x.code);
            return '<div class="item" data-s="' + esc(x.code) + '">' +
              '<div class="nm"><b>' + esc(x.code) + '</b><span>' + esc(x.date || '') + '</span></div>' +
              (p ? '<span class="pill p-warn">هيتبعت</span>' : '') + '<span class="go">‹</span></div>';
          }).join('') + '</div>';
      }
      $('#app').innerHTML = html;
      $('#bk').onclick = function () { go('#/students/' + cohortKey); };
      Array.prototype.forEach.call(document.querySelectorAll('.item[data-s]'), function (el) {
        el.onclick = function () { go('#/att/' + cohortKey + '/' + encodeURIComponent(el.getAttribute('data-s'))); };
      });
    });
  }

  function viewAtt(cohortKey, session) {
    hdr('تسجيل الحضور');
    $('#app').innerHTML = '<div class="card"><div class="skel"></div><div class="skel"></div></div>';
    loadAtt(cohortKey, session).then(function (d) {
      var rows = (d && d.rows) || [];
      if (!rows.length) {
        $('#app').innerHTML = '<button class="back" id="bk">‹ رجوع</button><div class="card"><div class="empty">مفيش بيانات حضور محفوظة للمحاضرة دي.<br>افتح النت واعمل تحديث.</div></div>';
        $('#bk').onclick = function () { go('#/sessions/' + cohortKey); };
        return;
      }
      var base = {};
      rows.forEach(function (r) { base[r.code] = r.status || ''; });
      var draft = {};
      rows.forEach(function (r) { draft[r.code] = r.status || ''; });
      var p = pendingAtt(cohortKey, session);
      if (p) (p.records || []).forEach(function (r) { draft[r.code] = r.status; });

      function counts() {
        var a = 0, b = 0, c = 0;
        rows.forEach(function (r) { var v = draft[r.code]; if (v === 'حاضر') a++; else if (v === 'متأخر') b++; else if (v === 'غايب') c++; });
        return { p: a, l: b, a: c };
      }
      function paint(f) {
        var q = normAr(f || '');
        var list = rows.filter(function (r) { return !q || normAr(r.name + ' ' + r.code).indexOf(q) >= 0; });
        var k = counts();
        $('#attList').innerHTML = list.map(function (r) {
          var v = draft[r.code];
          return '<div class="attrow">' +
            '<div class="nm"><b>' + esc(r.name) + '</b><span class="mono">' + esc(r.code) + '</span></div>' +
            '<div class="attbtns">' +
            ['حاضر', 'متأخر', 'غايب'].map(function (st) {
              return '<button class="attb' + (v === st ? ' on' : '') + '" data-c="' + esc(r.code) + '" data-st="' + st + '">' + st + '</button>';
            }).join('') + '</div></div>';
        }).join('') || '<div class="empty">مفيش نتيجة</div>';
        $('#attCount').textContent = 'حاضر ' + k.p + ' · متأخر ' + k.l + ' · غايب ' + k.a;
        Array.prototype.forEach.call(document.querySelectorAll('.attb'), function (b) {
          b.onclick = function () {
            draft[b.getAttribute('data-c')] = b.getAttribute('data-st');
            paint($('#q').value);
          };
        });
      }

      $('#app').innerHTML = '' +
        '<button class="back" id="bk">‹ رجوع</button>' +
        '<div class="card tight">' +
        (p ? '<div class="pendstrip">حضور محفوظ على الجهاز — هيتبعت لما النت يرجع</div>' : '') +
        '<div class="bar"><span class="chip mono" dir="ltr">' + esc(session) + '</span>' +
        '<span class="chip mono" dir="ltr">' + esc((d && d.date) || '') + '</span></div>' +
        '<div class="bar" style="margin-top:8px"><span class="muted" id="attCount"></span></div>' +
        '</div>' +
        '<input class="search" id="q" placeholder="ابحث بالاسم أو الكود" autocomplete="off">' +
        '<div class="bar" style="margin-bottom:10px"><button class="btn" id="btnAll">الكل حاضر</button><button class="btn" id="btnPrint">طباعة الشيت</button></div>' +
        '<div class="attlist" id="attList"></div>' +
        '<div class="bar" style="margin-top:12px"><button class="btn primary block" id="btnSave">حفظ الحضور</button></div>';

      paint('');
      $('#bk').onclick = function () { go('#/sessions/' + cohortKey); };
      $('#q').oninput = function (e) { paint(e.target.value); };
      $('#btnAll').onclick = function () { rows.forEach(function (r) { draft[r.code] = 'حاضر'; }); paint($('#q').value); };
      $('#btnPrint').onclick = function () {
        window.__attPrint = { cohort: cohortKey, session: session, date: (d && d.date) || '', rows: rows.map(function (r) { return { name: r.name, code: r.code, status: draft[r.code] || '' }; }) };
        go('#/attprint/' + cohortKey + '/' + encodeURIComponent(session));
      };
      $('#btnSave').onclick = function () {
        var recs = rows.filter(function (r) { return (draft[r.code] || '') && draft[r.code] !== (base[r.code] || ''); })
          .map(function (r) { return { code: r.code, name: r.name, status: draft[r.code] }; });
        if (!recs.length) { toast('مفيش تغيير', true); return; }
        queueOp('att', { cohort: cohortKey, session: session, records: recs, base: base, label: session + ' — ' + recs.length + ' طالب' }).then(function () {
          toast('اتحفظ — ' + (isOff() ? 'هيتبعت لما النت يرجع' : 'بيتبعت للسيرفر'));
          go('#/sessions/' + cohortKey);
        }).catch(saveFail);
      };
    });
  }

  function viewAttPrint(cohortKey, session) {
    var d = window.__attPrint || { rows: [] };
    var c = S.cohorts.filter(function (x) { return x.key === cohortKey; })[0] || {};
    document.body.classList.add('printsheet');
    $('#app').innerHTML = '' +
      '<button class="back noprint" id="bk">‹ رجوع</button>' +
      '<div class="bar noprint" style="margin-bottom:10px"><button class="btn primary" id="btnDoPrint">طباعة</button></div>' +
      '<div class="sheet">' +
      '<h2>كشف حضور</h2>' +
      '<div class="sheetmeta">' + esc(c.label || '') + ' · محاضرة ' + esc(session) + ' · ' + esc(d.date || '') + '</div>' +
      '<table><thead><tr><th>#</th><th>الكود</th><th>الاسم</th><th>الحالة</th><th>التوقيع</th></tr></thead><tbody>' +
      (d.rows || []).map(function (r, i) {
        return '<tr><td>' + (i + 1) + '</td><td class="mono">' + esc(r.code) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.status || '') + '</td><td></td></tr>';
      }).join('') +
      '</tbody></table>' +
      '<div class="sheetfoot">توقيع المدرّس: ____________________</div>' +
      '</div>';
    $('#bk').onclick = function () { document.body.classList.remove('printsheet'); go('#/att/' + cohortKey + '/' + encodeURIComponent(session)); };
    $('#btnDoPrint').onclick = function () { logCopy('print'); window.print(); };
  }

  function viewNew(cohortKey) {
    hdr('إضافة طالب');
    var c = S.cohorts.filter(function (x) { return x.key === cohortKey; })[0] || {};
    $('#app').innerHTML = '' +
      '<button class="back" id="bk">‹ رجوع</button>' +
      '<div class="card">' +
      '<h2>طالب جديد</h2>' +
      '<p class="muted" style="margin-bottom:12px">' + esc(c.label || '') + ' — الكود بيتاخد من السيرفر وقت الإرسال، مش من هنا.</p>' +
      '<label class="fld">الاسم<input id="nName"></label>' +
      '<label class="fld">الرقم القومي<input id="nNid" inputmode="numeric" maxlength="14"></label>' +
      '<label class="fld">تليفون ولي الأمر<input id="nPhone" inputmode="tel"></label>' +
      '<label class="fld">المحافظة<input id="nGov"></label>' +
      '<label class="fld">الجروب<input id="nGroup"></label>' +
      '<label class="fld">نوع الطالب<input id="nType" value="عادي"></label>' +
      '<label class="fld">ملاحظات<input id="nNotes"></label>' +
      '<button class="btn primary block" id="nSave">حفظ الطالب</button>' +
      '<div class="note">' + (isOff() ? 'مفيش نت — الطالب هيتحفظ على الجهاز، ويتاخد كوده من السيرفر لما النت يرجع.' : 'الطالب هيتبعت للسيرفر فورًا، والكود هييجي منه.') + '</div>' +
      '</div>';
    $('#bk').onclick = function () { go('#/students/' + cohortKey); };
    $('#nSave').onclick = function () {
      var d = {
        name: $('#nName').value.trim(), nid: $('#nNid').value.replace(/\D/g, ''),
        phone: $('#nPhone').value.trim(), gov: $('#nGov').value.trim(),
        group: $('#nGroup').value.trim(), type: $('#nType').value.trim(), notes: $('#nNotes').value.trim()
      };
      if (!d.name) { toast('الاسم مطلوب', true); return; }
      if (d.nid && d.nid.length !== 14) { toast('الرقم القومي 14 رقم', true); return; }
      var tc = tempCode();
      queueOp('create', { cohort: cohortKey, code: tc, data: d, label: d.name + ' — طالب جديد' }).then(function () {
        toast('اتحفظ — ' + (isOff() ? 'هيتبعت لما النت يرجع' : 'بيتبعت للسيرفر'));
        go('#/student/' + cohortKey + '/' + encodeURIComponent(tc));
      }).catch(saveFail);
    };
  }

  function viewEdit(cohortKey, code) {
    hdr('تعديل بيانات الطالب');
    var tempIt = isTemp(code) ? pendingCreates(cohortKey).filter(function (x) { return x.code === code; })[0] : null;
    if (tempIt) {
      var d0 = tempIt.data || {};
      editForm(cohortKey, code, {
        name: d0.name || '', phone: d0.phone || '', gov: d0.gov || '',
        group: d0.group || '', type: d0.type || '', notes: d0.notes || ''
      }, '');
      return;
    }
    /* الأساس بيتاخد من نفس القراءة اللي المزامنة بتقارن بيها (ملف الطالب)، مش من
       صف قائمة الطلاب — الصفين ممكن يختلفوا في حقل واحد فيبقى كل تعديل «تعارض» */
    Promise.all([getStudents(cohortKey), loadFile(cohortKey, code)]).then(function (r) {
      var data = r[0], file = r[1];
      var row = (file && file.student) ||
        ((data && data.rows) || []).filter(function (x) { return x.code === code; })[0];
      if (!row) {
        $('#app').innerHTML = '<button class="back" id="bk">‹ رجوع</button><div class="card"><div class="empty">الطالب مش موجود في البيانات المحفوظة.</div></div>';
        $('#bk').onclick = function () { go('#/students/' + cohortKey); };
        return;
      }
      /* التعديل بيتقارن بملف الطالب على السيرفر. لو الملف مش محفوظ على الجهاز
         مفيش أساس للمقارنة، والتعديل يبقى بلا حماية من التعارض — فبنقوله
         بصراحة بدل ما نفتح فورم ونخفّض الحماية من غير ما حد يعرف. */
      if (!file || !file.student) {
        $('#app').innerHTML = '<button class="back" id="bk">‹ رجوع</button>' +
          '<div class="card"><div class="empty">مش قادر أفتح التعديل: ملف الطالب مش محفوظ على الجهاز.<br>' +
          'افتح النت واعمل تحديث، وبعدها عدّل.</div></div>';
        $('#bk').onclick = function () { go('#/student/' + cohortKey + '/' + encodeURIComponent(code)); };
        return;
      }
      editForm(cohortKey, code, row, row);
    });
  }

  function editForm(cohortKey, code, row, snap) {
      $('#app').innerHTML = '' +
        '<button class="back" id="bk">‹ رجوع</button>' +
        '<div class="card">' +
        '<h2>' + esc(row.name) + '</h2>' +
        '<p class="muted" style="margin-bottom:12px">الرقم القومي والكود بيتعدلوا من النظام الأصلي بس.</p>' +
        '<label class="fld">الاسم<input id="fName" value="' + esc(row.name) + '"></label>' +
        '<label class="fld">تليفون ولي الأمر<input id="fPhone" value="' + esc(row.phone) + '" inputmode="tel"></label>' +
        '<label class="fld">المحافظة<input id="fGov" value="' + esc(row.gov) + '"></label>' +
        '<label class="fld">الجروب<input id="fGroup" value="' + esc(row.group) + '"></label>' +
        '<label class="fld">نوع الطالب<input id="fType" value="' + esc(row.type) + '"></label>' +
        '<label class="fld">ملاحظات<input id="fNotes" value="' + esc(row.notes) + '"></label>' +
        '<button class="btn primary block" id="fSave">حفظ</button>' +
        '<div class="note">' + (isOff() ? 'مفيش نت — التعديل هيتحفظ على الجهاز ويتزامن لما النت يرجع.' : 'التعديل هيتبعت للسيرفر فورًا بعد الحفظ.') + '</div>' +
        '</div>';
      $('#bk').onclick = function () { go('#/student/' + cohortKey + '/' + encodeURIComponent(code)); };
      $('#fSave').onclick = function () {
        var d = {
          name: $('#fName').value.trim(), phone: $('#fPhone').value.trim(),
          gov: $('#fGov').value.trim(), group: $('#fGroup').value.trim(),
          type: $('#fType').value.trim(), notes: $('#fNotes').value.trim()
        };
        if (!d.name) { toast('الاسم مطلوب', true); return; }
        var label = d.name + ' — ' + code;
        queueEdit(cohortKey, code, d, (snap && typeof snap === 'object') ? snap : null, label).then(function () {
          toast('اتحفظ — ' + (isOff() ? 'هيتزامن لما النت يرجع' : 'بيتبعت للسيرفر'));
          go('#/student/' + cohortKey + '/' + encodeURIComponent(code));
        }).catch(saveFail);
      };
  }

  /* حارس العرض: أي خطأ في رسم أي شاشة ميفضلش يحبس التطبيق.
     المستخدم لازم يقدر يوصل للرئيسية ويصدّر طابوره في كل الأحوال. */
  function safeScreen(e) {
    var msg = String((e && e.message) || e || '');
    $('#app').innerHTML = '<div class="login"><div class="card">' +
      '<h2>حصل خطأ في العرض</h2>' +
      '<p class="muted">الشاشة اللي طلبتها مش قادرة تتعرض. التعديلات المحفوظة على الجهاز زي ما هي.</p>' +
      '<div class="err">' + esc(msg) + '</div>' +
      '<button class="btn primary block" id="sfHome">افتح الرئيسية من غير بطاقة الطابور</button>' +
      '<button class="btn block" id="sfExp">صدّر التعديلات (ملف)</button>' +
      '</div></div>';
    var h = $('#sfHome');
    if (h) h.onclick = function () { S.hideQueueCard = true; go('#/home'); };
    var x = $('#sfExp');
    if (x) x.onclick = function () { if (exportQueue()) toast('اتنزل الملف — احتفظ بيه'); };
  }
  function render() {
    try { paint(); } catch (e) { try { safeScreen(e); } catch (e2) { } }
  }
  function paint() {
    netBar();
    document.body.classList.toggle('nocopy', dataScreen());
    if (S.session && lockedNow()) return viewLock();
    if (!S.session) {
      var r = route();
      if (r.name === 'otp' && S.pending) return viewOtp();
      return viewLogin();
    }
    var t = route();
    if (t.name === 'students' && t.a) return viewStudents(t.a);
    if (t.name === 'student' && t.a && t.b) return viewStudent(t.a, t.b);
    if (t.name === 'edit' && t.a && t.b) return viewEdit(t.a, t.b);
    if (t.name === 'new' && t.a) return viewNew(t.a);
    if (t.name === 'sessions' && t.a) return viewSessions(t.a);
    if (t.name === 'att' && t.a && t.b) return viewAtt(t.a, t.b);
    if (t.name === 'attprint' && t.a && t.b) return viewAttPrint(t.a, t.b);
    return viewHome();
  }

  /* ===== 9. التشغيل ===== */
  window.addEventListener('hashchange', function () { paintWatermark(); render(); });
  window.addEventListener('online', function () { S.netFail = false; netBar(); if (S.session && !lockedNow()) syncAll().then(function () { return flushOutbox(); }); else render(); });
  window.addEventListener('offline', function () { netBar(); render(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { S.hiddenAt = Date.now(); return; }
    var away = S.hiddenAt ? Date.now() - S.hiddenAt : 0;
    if (S.session && S.verifier && away > 3 * 60 * 1000) { lockNow(null); }
    S.hiddenAt = 0;
  });

  wireNoCopy();
  loadLocal().then(function () {
    if (!location.hash) location.hash = S.session ? '#/home' : '#/login';
    render();
    paintWatermark();
    if (S.session && navigator.onLine) syncAll().then(function () { return flushOutbox(); });
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        reg.addEventListener('updatefound', function () {
          var nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', function () {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              toast('فيه تحديث للنسخة — اقفل وافتح التطبيق');
            }
          });
        });
      }).catch(function () { });
    }
  });
})();

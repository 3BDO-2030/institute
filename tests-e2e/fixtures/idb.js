'use strict';
/* Direct access to the app's IndexedDB, used only to set up a damaged or
   full-device state that a staff member could not create by hand. */

const DB = 'mahad-offline';

function withStore(page, mode, fn, arg) {
  return page.evaluate(function (o) {
    return new Promise(function (res, rej) {
      const q = indexedDB.open(o.db, 1);
      q.onupgradeneeded = function () {
        const d = q.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv', { keyPath: 'k' });
      };
      q.onerror = function () { rej(String(q.error)); };
      q.onsuccess = function () {
        const d = q.result;
        let t, st;
        try {
          t = d.transaction('kv', o.mode);
          st = t.objectStore('kv');
        } catch (e) { rej(String(e)); return; }
        const out = (function () {
          if (o.op === 'put') return st.put({ k: o.key, v: o.value });
          if (o.op === 'get') return st.get(o.key);
          if (o.op === 'keys') return st.getAllKeys();
          if (o.op === 'del') return st.delete(o.key);
          throw new Error('bad op');
        })();
        t.oncomplete = function () {
          d.close();
          res(o.op === 'get' ? (out.result ? out.result.v : null) : (o.op === 'keys' ? out.result : true));
        };
        t.onerror = function () { d.close(); rej(String(t.error)); };
        t.onabort = function () { d.close(); rej(String(t.error || 'aborted')); };
      };
    });
  }, { db: DB, mode: mode, op: fn, key: arg && arg.key, value: arg && arg.value });
}

async function idbPut(page, key, value) { return withStore(page, 'readwrite', 'put', { key: key, value: value }); }
async function idbGet(page, key) { return withStore(page, 'readonly', 'get', { key: key }); }
async function idbKeys(page) { return withStore(page, 'readonly', 'keys'); }
async function idbDel(page, key) { return withStore(page, 'readwrite', 'del', { key: key }); }

/* The account name the app keys its data under, read from the plaintext session row. */
async function ownerOf(page) {
  const s = await idbGet(page, 'session');
  return s && s.owner ? s.owner : null;
}

module.exports = { idbPut, idbGet, idbKeys, idbDel, ownerOf, DB };

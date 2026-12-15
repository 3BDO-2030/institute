'use strict';
/* Stub of the Google Apps Script bridge (Api.gs), written from the contract the
   app itself uses:

     read  : POST  <exec>?p=api   body {fn, token, args}        -> {ok, result|error}
     write : POST  <exec>?p=api   body {fn, token, args, opId, uh}   (no-cors, unreadable)
             then poll GET <exec>?p=api&fn=opResult&opId=..&cb=<jsonp callback>
                  -> <cb>({state:'pending'}) until <cb>({state:'done', ok, result|error})

   Nothing here is the real gateway. It exists so the app can be driven headless
   without touching the institute's live script. */

const EXEC_RE = /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/;

const SESSION_ERROR = 'انتهت الجلسة — سجّل الدخول تاني';

function clone(x) { return JSON.parse(JSON.stringify(x)); }

function makeWorld(roster) {
  const world = {
    mode: 'ok',                 // ok | offline | http500 | html | slow
    slowMs: 2500,
    token: 'TESTTOKEN-1',
    user: null,
    sessionExpired: false,      // every call answers with the session error
    conflictCodes: [],          // apiSyncUpdate for these codes answers {conflict:true}
    attServerChange: null,      // {session, code, status} applied before a save is checked
    roster: clone(roster),
    docs: {},
    nextCode: 900,
    ops: {},                    // opId -> {ok, result, error, at}
    calls: [],                  // {fn, args, token, opId, uh, method, at}
    requests: { total: 0, byFn: {} }
  };
  Object.keys(world.roster).forEach(function (k) {
    world.docs[k] = {};
    world.roster[k].students.forEach(function (s) {
      world.docs[k][s.code] = {};
      world.roster[k].docs.forEach(function (d, i) { world.docs[k][s.code][d.code] = i === 0; });
    });
  });
  return world;
}

function countCall(world, entry) {
  world.calls.push(entry);
  world.requests.total++;
  const k = entry.fn || 'unknown';
  world.requests.byFn[k] = (world.requests.byFn[k] || 0) + 1;
}

function findStudent(world, cohort, code) {
  const c = world.roster[cohort];
  if (!c) return null;
  return c.students.filter(function (s) { return s.code === code; })[0] || null;
}

function docScreen(world, cohort) {
  const c = world.roster[cohort];
  const perDoc = c.docs.map(function (d) { return { code: d.code, name: d.name }; });
  const missing = [];
  let delivered = 0;
  c.students.forEach(function (s) {
    const st = world.docs[cohort][s.code] || {};
    const miss = c.docs.filter(function (d) { return !st[d.code]; }).map(function (d) { return d.name; });
    if (miss.length) missing.push({ code: s.code, missing: miss });
    delivered += c.docs.length - miss.length;
  });
  const total = c.students.length * c.docs.length;
  return {
    label: c.label, students: c.students.length, docs: c.docs.length,
    total: total, delivered: delivered,
    pct: total ? Math.round(delivered * 100 / total) : 0,
    perDoc: perDoc, missing: missing
  };
}

function readResult(world, fn, args) {
  const r = world.roster;
  if (fn === 'getCohorts') {
    return Object.keys(r).map(function (k) {
      return { key: k, label: r[k].label, year: r[k].year, count: r[k].students.length };
    });
  }
  if (fn === 'getStudents') {
    const c = r[args[0]];
    if (!c) throw new Error('الفرقة مش موجودة');
    return {
      label: c.label, count: c.students.length,
      verified: c.students.filter(function (s) { return s.verify === 'مكتمل'; }).length,
      groups: uniq(c.students.map(function (s) { return s.group; })),
      govs: uniq(c.students.map(function (s) { return s.gov; })),
      rows: c.students.map(clone)
    };
  }
  if (fn === 'getDocsScreen') {
    if (!r[args[0]]) throw new Error('الفرقة مش موجودة');
    return docScreen(world, args[0]);
  }
  if (fn === 'getStudentFile') {
    const s = findStudent(world, args[0], args[1]);
    if (!s) throw new Error('الطالب مش موجود');
    const st = world.docs[args[0]][args[1]] || {};
    return {
      student: clone(s),
      docs: r[args[0]].docs.map(function (d) {
        return { code: d.code, name: d.name, status: st[d.code] ? 'مستلم' : 'ناقص' };
      }),
      missing: [], payments: []
    };
  }
  if (fn === 'getSessions') {
    if (!r[args[0]]) throw new Error('الفرقة مش موجودة');
    return clone(r[args[0]].sessions);
  }
  if (fn === 'getAttendance') {
    const c = r[args[0]];
    if (!c) throw new Error('الفرقة مش موجودة');
    const rows = c.attendance[args[1]];
    if (!rows) throw new Error('المحاضرة مش موجودة');
    const date = (c.sessions.filter(function (s) { return s.code === args[1]; })[0] || {}).date || '';
    return { session: args[1], date: date, rows: clone(rows) };
  }
  throw new Error('دالة غير معروفة: ' + fn);
}

function uniq(a) {
  const seen = {}, out = [];
  a.forEach(function (x) { if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
  return out;
}

/* Apply one write to the stub's world. Returns {ok, result} or {ok:false,error}. */
function applyWrite(world, fn, args) {
  const r = world.roster;
  if (fn === 'login') {
    if (args[0] !== 'staff.test' || args[1] !== 'Passw0rd-test-1234') {
      return { ok: false, error: 'اسم الدخول أو كلمة السر غلط' };
    }
    world.user = args[0];
    return { ok: true, result: { token: world.token, name: 'موظف تجريبي', role: 'إدارة', areas: ['students'], pa: false, ro: false } };
  }
  if (fn === 'logout') { world.user = null; return { ok: true, result: { ok: true } }; }
  if (fn === 'addStudent') {
    const c = r[args[0]];
    if (!c) return { ok: false, error: 'الفرقة مش موجودة' };
    const code = 'TEST-' + (world.nextCode++);
    const s = Object.assign({ code: code, verify: '', pay: '' }, args[1]);
    c.students.push(s);
    world.docs[args[0]][code] = {};
    c.docs.forEach(function (d) { world.docs[args[0]][code][d.code] = false; });
    return { ok: true, result: { code: code } };
  }
  if (fn === 'deleteStudent') {
    const c = r[args[0]];
    if (!c) return { ok: false, error: 'الفرقة مش موجودة' };
    c.students = c.students.filter(function (s) { return s.code !== args[1]; });
    return { ok: true, result: { ok: true } };
  }
  if (fn === 'setDoc') {
    const st = world.docs[args[0]] && world.docs[args[0]][args[1]];
    if (!st) return { ok: false, error: 'الطالب مش موجود' };
    st[args[2]] = !!args[3];
    return { ok: true, result: { ok: true } };
  }
  if (fn === 'apiSyncUpdate') {
    const s = findStudent(world, args[0], args[1]);
    if (!s) return { ok: false, error: 'الطالب مش موجود' };
    if (world.conflictCodes.indexOf(args[1]) >= 0) {
      world.conflictCodes = world.conflictCodes.filter(function (c) { return c !== args[1]; });
      return { ok: true, result: { conflict: true, current: clone(s) } };
    }
    Object.assign(s, args[3] || {});
    return { ok: true, result: { ok: true } };
  }
  if (fn === 'saveAttendance') {
    const c = r[args[0]];
    if (!c) return { ok: false, error: 'الفرقة مش موجودة' };
    const rows = c.attendance[args[1]];
    if (!rows) return { ok: false, error: 'المحاضرة مش موجودة' };
    (args[2] || []).forEach(function (rec) {
      const row = rows.filter(function (x) { return x.code === rec.code; })[0];
      if (row) row.status = rec.status;
    });
    return { ok: true, result: { ok: true } };
  }
  return { ok: false, error: 'دالة غير معروفة: ' + fn };
}

const READ_FNS = ['getCohorts', 'getStudents', 'getDocsScreen', 'getStudentFile', 'getSessions', 'getAttendance'];

function corsHeaders(extra) {
  return Object.assign({
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'cache-control': 'no-store'
  }, extra || {});
}

function attachBridge(context, world) {
  context.route(EXEC_RE, async function (route, request) {
    const url = new URL(request.url());
    const method = request.method();
    let body = {};
    if (method === 'POST') {
      try { body = JSON.parse(request.postData() || '{}'); } catch (e) { body = {}; }
    }
    const fn = method === 'POST' ? body.fn : url.searchParams.get('fn');
    const token = method === 'POST' ? body.token : url.searchParams.get('token');

    countCall(world, {
      fn: fn, method: method, token: token || '', opId: body.opId || url.searchParams.get('opId') || '',
      uh: body.uh || url.searchParams.get('uh') || '', args: body.args || null, at: Date.now()
    });

    if (world.mode === 'offline') {
      await route.abort('internetdisconnected');
      return;
    }
    if (world.mode === 'http500') {
      await route.fulfill({ status: 500, headers: corsHeaders({ 'content-type': 'text/plain; charset=utf-8' }), body: 'Internal Server Error' });
      return;
    }
    if (world.mode === 'html') {
      await route.fulfill({
        status: 200, headers: corsHeaders({ 'content-type': 'text/html; charset=utf-8' }),
        body: '<!doctype html><html><head><title>Sign in</title></head><body><div>حسابك مش مسموح له يفتح الملف ده</div></body></html>'
      });
      return;
    }
    if (world.mode === 'slow') await new Promise(function (r) { setTimeout(r, world.slowMs); });

    /* --- write polling (JSONP) --- */
    if (method === 'GET' && fn === 'opResult') {
      const opId = url.searchParams.get('opId');
      const cb = url.searchParams.get('cb') || 'cb';
      const rec = world.ops[opId];
      let payload = { state: 'pending' };
      if (rec) {
        payload = rec.error
          ? { state: 'done', ok: false, error: rec.error }
          : { state: 'done', ok: true, result: rec.result };
      }
      await route.fulfill({
        status: 200, headers: corsHeaders({ 'content-type': 'application/javascript; charset=utf-8' }),
        body: '/*stub*/' + cb + '(' + JSON.stringify(payload) + ');'
      });
      return;
    }

    /* --- writes --- */
    if (method === 'POST' && !READ_FNS.includes(fn)) {
      const opId = body.opId;
      if (world.sessionExpired) {
        world.ops[opId] = { error: SESSION_ERROR };
      } else {
        const out = applyWrite(world, fn, body.args || []);
        world.ops[opId] = out.ok ? { result: out.result } : { error: out.error };
      }
      await route.fulfill({ status: 200, headers: corsHeaders({ 'content-type': 'text/plain' }), body: 'ok' });
      return;
    }

    /* --- reads --- */
    if (world.sessionExpired || (token && token !== world.token)) {
      await route.fulfill({
        status: 200, headers: corsHeaders({ 'content-type': 'application/json; charset=utf-8' }),
        body: JSON.stringify({ ok: false, error: SESSION_ERROR })
      });
      return;
    }
    let payload;
    try {
      payload = { ok: true, result: readResult(world, fn, body.args || []) };
    } catch (e) {
      payload = { ok: false, error: e.message };
    }
    if (method === 'GET') {
      /* JSONP read, kept for the old path */
      const cb = url.searchParams.get('cb') || 'cb';
      await route.fulfill({ status: 200, headers: corsHeaders({ 'content-type': 'application/javascript; charset=utf-8' }), body: cb + '(' + JSON.stringify(payload) + ');' });
      return;
    }
    await route.fulfill({ status: 200, headers: corsHeaders({ 'content-type': 'application/json; charset=utf-8' }), body: JSON.stringify(payload) });
  });
}

module.exports = { makeWorld, attachBridge, EXEC_RE, SESSION_ERROR };

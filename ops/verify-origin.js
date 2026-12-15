#!/usr/bin/env node
/* Checks a deployed origin for the offline institute app.

   usage: node ops/verify-origin.js https://example.com/path/
          PLAYWRIGHT_PATH=/path/to/node_modules/playwright node ops/verify-origin.js ...

   Checks that the app loads, the shell renders, the manifest and icon are
   served, the service worker is active, a reload works with no network, and
   none of the test files are served. Exits non-zero if any check fails, so it
   can gate a hosting move. Run it against the old origin before the move and
   against the new one after. */
'use strict';

function loadPlaywright() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_PATH) candidates.push(process.env.PLAYWRIGHT_PATH);
  candidates.push('playwright');
  for (const c of candidates) {
    try { return require(c); } catch (e) { /* try the next one */ }
  }
  console.error('playwright is not installed here.');
  console.error('Run: npm i playwright && npx playwright install chromium');
  console.error('or set PLAYWRIGHT_PATH to a directory that contains the playwright package.');
  process.exit(2);
}

const { chromium } = loadPlaywright();

const BASE = process.argv[2];
if (!BASE) {
  console.error('usage: node ops/verify-origin.js <url>');
  process.exit(2);
}
const base = BASE.endsWith('/') ? BASE : BASE + '/';

/* The shell is Arabic; these words appear on the login screen and in the app. */
const SHELL_RE = /معهد|نظام|دخول/;

/* These must never be reachable from the published origin. */
const TEST_PATHS = [
  'tests-e2e/fixtures/data.js',
  'tests-e2e/package.json',
  'tests-e2e/README.md',
  'tests-e2e/specs/flows.spec.js',
  'tests-e2e/fixtures/server.js'
];

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

function withTimeout(promise, ms, fallback) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms))
  ]);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    const res = await page.goto(base, { waitUntil: 'load', timeout: 30000 });
    check('the app loads', !!res && res.status() === 200, 'status ' + (res ? res.status() : 'no response'));

    const text = (await page.innerText('body')).trim();
    check('the shell renders the app', SHELL_RE.test(text), (text.split('\n')[0] || '(empty)').slice(0, 80));

    const man = await ctx.request.get(new URL('manifest.json', base).href);
    let manOk = man.status() === 200;
    let manName = '';
    if (manOk) {
      try {
        const j = await man.json();
        manName = String(j.name || '');
        manOk = manName.length > 0;
      } catch (e) { manOk = false; }
    }
    check('the manifest is served', manOk, manName.slice(0, 60) || 'status ' + man.status());

    const icon = await ctx.request.get(new URL('icon-192.png', base).href);
    check('the icon is served', icon.status() === 200, 'status ' + icon.status());

    const swState = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'unsupported';
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      /* ready resolves as soon as a worker is active, which can still be the
         brief 'activating' moment. Wait for 'activated' before judging it. */
      const deadline = Date.now() + 20000;
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        sleep(20000).then(() => null)
      ]);
      if (!reg) return 'no registration';
      while (Date.now() < deadline) {
        if (reg.active && reg.active.state === 'activated') return 'activated';
        await sleep(150);
      }
      return reg.active ? reg.active.state : 'no worker';
    });
    check('the service worker is active', swState === 'activated', swState);

    await ctx.setOffline(true);
    let offlineText = '';
    try {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
      offlineText = (await page.innerText('body')).trim();
    } catch (e) {
      offlineText = 'reload failed: ' + String(e.message || e).split('\n')[0];
    } finally {
      await ctx.setOffline(false);
    }
    check('a reload works with no network', SHELL_RE.test(offlineText), (offlineText.split('\n')[0] || '(empty)').slice(0, 80));

    for (const p of TEST_PATHS) {
      const r = await ctx.request.get(new URL(p, base).href);
      check('not served: ' + p, r.status() === 404, 'status ' + r.status());
    }
  } finally {
    await browser.close();
  }

  console.log('\n' + pass + '/' + (pass + fail) + ' checks passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('verify-origin failed: ' + (e && e.message ? e.message : e));
  process.exit(2);
});

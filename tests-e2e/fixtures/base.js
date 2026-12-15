'use strict';
const { test: base, expect } = require('playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer } = require('./server');
const { makeWorld, attachBridge } = require('./bridge');
const { roster, USER } = require('./data');

const REPO = path.resolve(__dirname, '../..');
const SKIP_TOP = ['.git', 'node_modules', 'tests-e2e'];

function copyBuild(dest) {
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(REPO, dest, {
    recursive: true,
    filter: function (src) {
      const rel = path.relative(REPO, src);
      if (!rel) return true;
      return SKIP_TOP.indexOf(rel.split(path.sep)[0]) < 0;
    }
  });
}

const test = base.extend({
  world: async ({}, use) => { await use(makeWorld(roster())); },

  /* A private copy of the build, served over http://127.0.0.1 so the service
     worker is allowed to run (localhost counts as a secure origin). */
  server: [async ({}, use) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahad-build-'));
    copyBuild(dir);
    const srv = await startServer(dir);
    try {
      await use(srv);
    } finally {
      await srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, { scope: 'test' }],

  context: async ({ context, world }, use) => {
    await attachBridge(context, world);
    await use(context);
  }
});

/* ---------- helpers a staff member's session goes through ---------- */

async function openApp(page, server) {
  await page.goto(server.url + '/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app')).toContainText('لوحة إدارة معهد التمريض', { timeout: 20000 });
}

async function login(page, creds, opts) {
  const c = creds || USER;
  await page.fill('#lu', c.user);
  await page.fill('#lp', c.pass);
  await page.click('#lb');
  /* the app comes back on the screen it was on, so only the login form leaving
     is a reliable sign that the sign-in worked */
  await expect(page.locator('#lu'), 'the sign-in did not go through').toHaveCount(0, { timeout: 40000 });
  if (!opts || opts.home !== false) {
    await expect(page.locator('.cohort button').first()).toBeVisible({ timeout: 40000 });
  }
}

async function signIn(page, server, creds) {
  await openApp(page, server);
  await login(page, creds);
}

async function openCohort(page, key) {
  await page.click('.cohort button[data-k="' + key + '"]');
  await expect(page.locator('#list .item').first()).toBeVisible({ timeout: 15000 });
}

async function openStudent(page, code) {
  await page.click('#list .item[data-code="' + code + '"]');
  await expect(page.locator('#btnEdit')).toBeVisible({ timeout: 15000 });
}

async function waitForServiceWorker(page) {
  await page.waitForFunction(async function () {
    if (!('serviceWorker' in navigator)) return false;
    /* controller, not just active: until the worker controls this page a
       reload goes straight to the network and the cache is never exercised */
    if (!navigator.serviceWorker.controller) return false;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.active) return false;
    const keys = await caches.keys();
    if (!keys.length) return false;
    const c = await caches.open(keys[0]);
    const hit = await c.match(new URL('app.js', location.href).href);
    return !!hit;
  }, null, { timeout: 30000 });
}

async function goOffline(context, world) {
  world.mode = 'offline';
  await context.setOffline(true);
}

async function goOnline(context, world) {
  world.mode = 'ok';
  await context.setOffline(false);
}

async function exportQueue(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.click('#btnExp')
  ]);
  const file = await download.path();
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function importQueue(page, filePath) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 15000 }),
    page.click('#btnImp')
  ]);
  await chooser.setFiles(filePath);
}

/* Uncaught exceptions in the page. A staff member cannot see these, so any
   entry here is a failure the app hid from them. */
function collectPageErrors(page) {
  const errs = [];
  page.on('pageerror', function (e) { errs.push(String((e && e.message) || e)); });
  return errs;
}

async function shot(page, testInfo, name) {
  const dir = path.join(__dirname, '..', 'screens', testInfo.project.name);
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name + '.png'), fullPage: true });
}

module.exports = {
  test, expect, USER, REPO,
  openApp, login, signIn, openCohort, openStudent,
  waitForServiceWorker, goOffline, goOnline, exportQueue, importQueue, shot, collectPageErrors
};

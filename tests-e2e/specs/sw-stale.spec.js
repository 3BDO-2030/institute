'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect, waitForServiceWorker } = require('../fixtures/base');

/* A deploy that changes the app but leaves sw.js byte-identical. This is the
   normal case for a one-file fix: GitHub Pages publishes it, and the question
   is whether the phone that is already open ever sees it. */

async function cachedApp(page) {
  return page.evaluate(async function () {
    const keys = await caches.keys();
    if (!keys.length) return '';
    const c = await caches.open(keys[0]);
    const r = await c.match(new URL('app.js', location.href).href);
    return r ? await r.text() : '';
  });
}

test.describe('a new build reaching a device that already has the app', () => {

  test('app.js that changed without a cache-version bump reaches the device', async ({ page, server }) => {
    const appJs = path.join(server.root, 'app.js');
    const idx = path.join(server.root, 'index.html');

    /* build 1 */
    fs.appendFileSync(appJs, '\nwindow.__BUILD_TAG = "first";\n');
    fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace('</head>', '<meta name="build" content="first"></head>'));

    await page.goto(server.url + '/', { waitUntil: 'domcontentloaded' });
    await waitForServiceWorker(page);

    /* wait until the cached copy really is build 1, so the test cannot race the install */
    await expect.poll(async () => (await cachedApp(page)).includes('"first"'), { timeout: 20000 }).toBe(true);
    expect(await page.evaluate(() => window.__BUILD_TAG)).toBe('first');

    /* build 2: app.js and index.html change, sw.js does not */
    fs.appendFileSync(appJs, '\nwindow.__BUILD_TAG = "second";\n');
    fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace('content="first"', 'content="second"'));

    await page.reload({ waitUntil: 'domcontentloaded' });
    const meta = await page.evaluate(() => (document.querySelector('meta[name="build"]') || {}).content);
    const tag = await page.evaluate(() => window.__BUILD_TAG);

    expect(meta, 'index.html came from the network and is the new build').toBe('second');
    expect(tag, 'the new app.js reached the device (the bug is here when it says first)').toBe('second');
  });

  test('bumping the cache version does deliver the new build', async ({ page, server }) => {
    const appJs = path.join(server.root, 'app.js');
    const swJs = path.join(server.root, 'sw.js');

    fs.appendFileSync(appJs, '\nwindow.__BUILD_TAG = "first";\n');
    await page.goto(server.url + '/', { waitUntil: 'domcontentloaded' });
    await waitForServiceWorker(page);
    await expect.poll(async () => (await cachedApp(page)).includes('"first"'), { timeout: 20000 }).toBe(true);

    /* the release process they actually use: change the file and bump V */
    fs.appendFileSync(appJs, '\nwindow.__BUILD_TAG = "second";\n');
    fs.writeFileSync(swJs, fs.readFileSync(swJs, 'utf8').replace(/var V = '[^']+'/, "var V = 'mahad-v16-test'"));

    await page.reload({ waitUntil: 'domcontentloaded' });
    /* the new worker installs and fills its own cache */
    await expect.poll(async () => page.evaluate(async () => (await caches.keys()).join(',')), { timeout: 30000 })
      .toContain('mahad-v16-test');
    await page.reload({ waitUntil: 'domcontentloaded' });

    expect(await page.evaluate(() => window.__BUILD_TAG), 'after a version bump the new app.js arrives').toBe('second');
  });
});

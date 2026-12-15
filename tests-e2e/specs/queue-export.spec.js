'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect, signIn, openCohort, exportQueue, importQueue } = require('../fixtures/base');
const { attachBridge } = require('../fixtures/bridge');

/* Exporting a queue is what a staff member does when they move devices or save
   their work. If the export drops the base an attendance item was opened
   against, the import silently writes over whatever a colleague recorded in the
   meantime — the protection against overwriting disappears at exactly the
   moment the edit travels. This drives that path end to end: export from one
   device, import on another, someone else changes the register in between, and
   the import must raise a conflict rather than write. */

test.describe('a queue that travels keeps its protection', () => {

  test('an imported attendance item still raises a conflict instead of overwriting', async ({ page, server, world, browser }) => {
    /* device A: take a register offline and export it */
    await signIn(page, server);
    await openCohort(page, 'C1');
    await page.click('#btnAtt');
    await page.click('.item[data-s="SES-01"]');
    await expect(page.locator('#btnSave')).toBeVisible({ timeout: 20000 });

    world.mode = 'offline';
    await page.context().setOffline(true);
    await page.locator('.attb[data-c="TEST-001"][data-st="حاضر"]').first().click();
    await page.click('#btnSave');
    await page.waitForTimeout(1500);
    /* the export button lives on the home queue card */
    await page.evaluate(function () { location.hash = '#/home'; });
    await expect(page.locator('#app')).toContainText('مستني المزامنة', { timeout: 20000 });

    const pack = await exportQueue(page);
    const att = pack.ops.filter(function (o) { return o.fn === 'saveAttendance'; })[0];
    expect(att, 'the register is in the exported queue').toBeTruthy();
    expect(att.base, 'the export carries the base the register was opened against').toBeTruthy();
    expect(typeof att.base, 'the base is the per-student map, not a fingerprint string').toBe('object');

    const file = path.join(os.tmpdir(), 'mahad-att-outbox.json');
    fs.writeFileSync(file, JSON.stringify(pack));

    /* the colleague records the same student on the server while the file is
       in transit */
    world.mode = 'ok';
    const rows = world.roster.C1.attendance['SES-01'];
    rows.filter(function (r) { return r.code === 'TEST-001'; })[0].status = 'غايب';

    /* device B: same account, online, imports and flushes */
    const ctxB = await browser.newContext({ channel: 'chrome', viewport: { width: 412, height: 839 } });
    await attachBridge(ctxB, world);
    const pageB = await ctxB.newPage();
    try {
      await signIn(pageB, server);
      await importQueue(pageB, file);
      await pageB.waitForTimeout(4000);

      const after = world.roster.C1.attendance['SES-01'].filter(function (r) { return r.code === 'TEST-001'; })[0];
      expect(after.status, 'the imported register did not overwrite the colleague').toBe('غايب');
      const text = await pageB.locator('body').innerText();
      expect(text, 'the staff member is told there is a conflict to resolve').toContain('تعارض');
    } finally {
      await ctxB.close();
    }
  });
});

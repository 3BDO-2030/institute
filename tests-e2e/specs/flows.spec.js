'use strict';
const { test, expect, signIn, openCohort, openStudent, exportQueue, importQueue, goOffline } = require('../fixtures/base');
const { idbDel, ownerOf } = require('../fixtures/idb');
const { attachBridge } = require('../fixtures/bridge');
const { USER } = require('../fixtures/data');
const path = require('path');
const fs = require('fs');
const os = require('os');

test.describe('the flows a staff member does', () => {

  test('signs in and lands on the cohort list', async ({ page, server, world }) => {
    await signIn(page, server);
    await expect(page.locator('.cohort button')).toHaveCount(2);
    await expect(page.locator('.who b')).toContainText('موظف تجريبي');

    expect(world.calls.filter(c => c.fn === 'login').length, 'login posted once').toBe(1);
    const reads = world.calls.filter(c => c.fn === 'getCohorts' || c.fn === 'getStudents');
    expect(reads.length, 'roster was read from the bridge').toBeGreaterThan(0);
    for (const r of reads) expect(r.token, 'every read carries the session token').toBe(world.token);
  });

  test('opens a cohort and sees the roster', async ({ page, server }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await expect(page.locator('#list .item')).toHaveCount(3);
    await expect(page.locator('#app')).toContainText('طالب تجريبي واحد');
    await expect(page.locator('#app')).toContainText('TEST-002');
  });

  test('searches by name, by code, and clears back to the full roster', async ({ page, server }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await expect(page.locator('#list .item')).toHaveCount(3);

    await page.fill('#q', 'اثنان');
    await expect(page.locator('#list .item')).toHaveCount(1);
    await expect(page.locator('#list .item')).toContainText('TEST-002');

    await page.fill('#q', 'TEST-003');
    await expect(page.locator('#list .item')).toHaveCount(1);
    await expect(page.locator('#list .item')).toContainText('طالب تجريبي ثلاثة');

    /* Arabic spelling: typing without the hamza must still match "طالب" */
    await page.fill('#q', 'طالب تجريبي');
    await expect(page.locator('#list .item')).toHaveCount(2);

    await page.fill('#q', '');
    await expect(page.locator('#list .item')).toHaveCount(3);
  });

  test('opens a student record with the national id masked', async ({ page, server }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');
    await expect(page.locator('#app')).toContainText('طالب تجريبي واحد');
    await expect(page.locator('#app')).toContainText('TEST-001');
    await expect(page.locator('.kv')).toContainText('مقنّع');
    const full = await page.locator('#app').innerText();
    expect(full, 'the full national id is not on the screen').not.toContain('11111111111111');
  });

  test('edits a student online: saved, sent once, queue empty', async ({ page, server, world }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');

    await page.click('#btnEdit');
    await page.fill('#fName', 'طالب تجريبي واحد معدل');
    await page.fill('#fPhone', '01000000099');
    await page.click('#fSave');

    await expect(page.locator('#app')).toContainText('طالب تجريبي واحد معدل');

    const updates = world.calls.filter(c => c.fn === 'apiSyncUpdate');
    expect(updates.length, 'exactly one update reached the bridge').toBe(1);
    expect(updates[0].args[1]).toBe('TEST-001');
    expect(updates[0].args[3].name).toBe('طالب تجريبي واحد معدل');
    expect(updates[0].args[3].phone).toBe('01000000099');
    expect(updates[0].opId, 'the write carries an opId so a retry cannot double-apply').toBeTruthy();
    expect(updates[0].uh, 'the write carries the token fingerprint').toBeTruthy();

    const onServer = world.roster.C1.students.filter(s => s.code === 'TEST-001')[0];
    expect(onServer.name).toBe('طالب تجريبي واحد معدل');

    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app')).toContainText('الفرقة الأولى');
    await expect(page.locator('#app'), 'nothing left waiting to sync').not.toContainText('مستني المزامنة');
  });

  /* The base a queued edit compares against must come from the same read the
     flush compares with — the student file — not from the roster row. If those
     two ever disagree by one field, every ordinary edit comes back as a
     «تعارض» card and staff are told a colleague changed something nobody
     touched. This test saves with no server change at all: it must go straight
     to done, with no conflict card and no retry loop. */
  test('editing a student with no server change never raises a false conflict', async ({ page, server, world }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');

    await page.click('#btnEdit');
    await page.fill('#fPhone', '01000000777');
    await page.click('#fSave');

    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app'), 'no conflict card for an edit nobody else touched')
      .not.toContainText('تعارض');
    await expect(page.locator('#app'), 'the edit left the queue instead of waiting')
      .not.toContainText('مستني المزامنة');

    const onServer = world.roster.C1.students.filter(s => s.code === 'TEST-001')[0];
    expect(onServer.phone, 'the edit reached the server').toBe('01000000777');
    const updates = world.calls.filter(c => c.fn === 'apiSyncUpdate');
    expect(updates.length, 'exactly one update, not a retry loop').toBe(1);
  });

  /* The edit form compares against the student file from the server. Without
     that file there is no basis for the comparison, so the app must say so
     rather than open a form whose save silently has no conflict protection. */
  test('without the student file the app refuses to edit instead of editing blind', async ({ page, server, world, context }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');
    const owner = await ownerOf(page);
    expect(owner).toBeTruthy();
    await idbDel(page, 'u:' + owner + ':file:C1|TEST-001');

    await goOffline(context, world);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#lk')).toBeVisible({ timeout: 30000 });
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');
    /* the app restores the route it was on, so this lands on the record itself */
    await expect(page.locator('#btnEdit'), 'the record screen came back after unlock')
      .toBeVisible({ timeout: 30000 });
    await page.click('#btnEdit');

    await expect(page.locator('#app'), 'the reason is stated').toContainText('ملف الطالب مش محفوظ');
    await expect(page.locator('#fSave'), 'no form is opened without a basis to compare').toHaveCount(0);
  });

  test('saves an attendance register for one session', async ({ page, server, world }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await page.click('#btnAtt');
    await page.click('.item[data-s="SES-01"]');
    await expect(page.locator('.attb').first()).toBeVisible();

    await page.click('.attb[data-c="TEST-001"][data-st="حاضر"]');
    await page.click('.attb[data-c="TEST-002"][data-st="متأخر"]');
    await expect(page.locator('#attCount')).toContainText('حاضر 1');
    await expect(page.locator('#attCount')).toContainText('متأخر 1');

    await page.click('#btnSave');
    await expect(page.locator('.item[data-s="SES-01"]')).toBeVisible();

    const saves = world.calls.filter(c => c.fn === 'saveAttendance');
    expect(saves.length, 'the register was sent once').toBe(1);
    expect(saves[0].args[0]).toBe('C1');
    expect(saves[0].args[1]).toBe('SES-01');
    expect(saves[0].args[2]).toEqual([
      { code: 'TEST-001', name: 'طالب تجريبي واحد', status: 'حاضر' },
      { code: 'TEST-002', name: 'طالبة تجريبية اثنان', status: 'متأخر' }
    ]);

    const rows = world.roster.C1.attendance['SES-01'];
    expect(rows.filter(r => r.code === 'TEST-001')[0].status).toBe('حاضر');
    expect(rows.filter(r => r.code === 'TEST-002')[0].status).toBe('متأخر');
    expect(rows.filter(r => r.code === 'TEST-003')[0].status, 'untouched student keeps its status').toBe('غايب');
  });

  test('prints an attendance sheet with every student and the marked status', async ({ page, server }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await page.click('#btnAtt');
    await page.click('.item[data-s="SES-01"]');
    await expect(page.locator('.attb').first()).toBeVisible();
    await page.click('#btnAll');
    await page.click('.attb[data-c="TEST-002"][data-st="غايب"]');
    await page.click('#btnPrint');

    await expect(page.locator('.sheet')).toBeVisible();
    await expect(page.locator('.sheet tbody tr')).toHaveCount(3);
    await expect(page.locator('.sheet tbody')).toContainText('TEST-003');
    await expect(page.locator('.sheet tbody tr').nth(1)).toContainText('غايب');
    await expect(page.locator('.sheet')).toContainText('SES-01');

    /* print media: the sheet is what a printer gets */
    await page.emulateMedia({ media: 'print' });
    expect(await page.locator('.sheet').evaluate(el => getComputedStyle(el).display)).not.toBe('none');
    await page.emulateMedia({ media: 'screen' });
  });

  test('locks and unlocks without losing the cached roster', async ({ page, server }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await expect(page.locator('#list .item')).toHaveCount(3);
    await page.click('#bk');
    await page.click('#btnLock');

    await expect(page.locator('#lk')).toBeVisible();
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');

    await expect(page.locator('.cohort button').first()).toBeVisible({ timeout: 40000 });
    await openCohort(page, 'C1');
    await expect(page.locator('#list .item')).toHaveCount(3);
  });

  test('exports the queue from one device and imports it on another', async ({ page, server, world, browser }) => {
    /* device A: queue an edit while offline, then export it */
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-002');

    world.mode = 'offline';
    await page.context().setOffline(true);
    await page.click('#btnEdit');
    await page.fill('#fName', 'طالبة تجريبية اثنان معدلة');
    await page.click('#fSave');
    await expect(page.locator('#app')).toContainText('تعديل محفوظ على الجهاز');
    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app')).toContainText('مستني المزامنة');

    const pack = await exportQueue(page);
    expect(pack.kind).toBe('mahad-outbox');
    expect(pack.ops.length).toBe(1);
    expect(pack.ops[0].fn).toBe('apiSyncUpdate');
    expect(pack.ops[0].args[1]).toBe('TEST-002');
    expect(pack.ops[0].args[3].name).toBe('طالبة تجريبية اثنان معدلة');
    const file = path.join(os.tmpdir(), 'mahad-outbox-test.json');
    fs.writeFileSync(file, JSON.stringify(pack));

    /* device B: same account, online, imports the file and flushes */
    world.mode = 'ok';
    const ctxB = await browser.newContext({ channel: 'chrome', viewport: { width: 412, height: 839 } });
    await attachBridge(ctxB, world);
    const pageB = await ctxB.newPage();
    try {
      await signIn(pageB, server);
      const before = world.calls.filter(c => c.fn === 'apiSyncUpdate').length;
      await importQueue(pageB, file);

      await expect.poll(() => world.calls.filter(c => c.fn === 'apiSyncUpdate').length, { timeout: 30000 })
        .toBeGreaterThan(before);
      await expect.poll(() => world.roster.C1.students.filter(s => s.code === 'TEST-002')[0].name, { timeout: 30000 })
        .toBe('طالبة تجريبية اثنان معدلة');
    } finally {
      await ctxB.close();
    }
  });
});

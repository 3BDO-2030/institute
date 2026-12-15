'use strict';
const {
  test, expect, USER, signIn, openCohort, openStudent,
  waitForServiceWorker, goOffline, goOnline
} = require('../fixtures/base');

test.describe('working with no connection', () => {

  test('opens with no network, unlocks, and still shows the students', async ({ page, server, world, context }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await expect(page.locator('#list .item')).toHaveCount(3);
    await waitForServiceWorker(page);

    await goOffline(context, world);
    await page.reload({ waitUntil: 'domcontentloaded' });

    /* the reload must come from the service worker, and the app must ask for
       the password again before showing any student data */
    await expect(page.locator('#lk')).toBeVisible({ timeout: 30000 });
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');

    /* the app comes back on the screen it was on, from the device */
    await expect(page.locator('#list .item')).toHaveCount(3, { timeout: 60000 });
    await expect(page.locator('#app')).toContainText('طالب تجريبي واحد');
    await expect(page.locator('#net')).toContainText('أوفلاين');
    await page.click('#bk');
    await expect(page.locator('.cohort button')).toHaveCount(2);
  });

  test('edits offline and flushes once when the connection returns', async ({ page, server, world, context }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');

    await goOffline(context, world);
    await page.click('#btnEdit');
    await page.fill('#fPhone', '01000000123');
    await page.click('#fSave');

    await expect(page.locator('#app')).toContainText('تعديل محفوظ على الجهاز');
    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app')).toContainText('مستني المزامنة');
    expect(world.calls.filter(c => c.fn === 'apiSyncUpdate').length, 'nothing was sent while offline').toBe(0);

    await goOnline(context, world);
    await expect.poll(() => world.calls.filter(c => c.fn === 'apiSyncUpdate').length, { timeout: 40000 }).toBe(1);
    await expect.poll(() => world.roster.C1.students.filter(s => s.code === 'TEST-001')[0].phone, { timeout: 20000 })
      .toBe('01000000123');
    await expect(page.locator('#app'), 'the queue is empty again').not.toContainText('مستني المزامنة');

    /* and it is not sent a second time by the next sync */
    await page.click('#btnSync');
    await page.waitForTimeout(2000);
    expect(world.calls.filter(c => c.fn === 'apiSyncUpdate').length, 'no duplicate send').toBe(1);
  });

  test('adds a student offline, edits it, and both reach the server in order', async ({ page, server, world, context }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');

    await goOffline(context, world);
    await page.click('#btnAdd');
    await page.fill('#nName', 'طالب جديد تجريبي');
    await page.fill('#nNid', '11111111111199');
    await page.fill('#nPhone', '01000000777');
    await page.fill('#nGov', 'الدقهلية');
    await page.click('#nSave');

    await expect(page.locator('#app')).toContainText('لسه ما اتاخدش كود');
    const tempCode = decodeURIComponent(page.url().split('/').pop());
    expect(tempCode.startsWith('NEW-'), 'the app shows a temporary code, not a server code').toBe(true);

    /* the staff member notices a typo right away and fixes it, still offline */
    await page.click('#btnEdit');
    await page.fill('#fName', 'طالب جديد تجريبي معدل');
    await page.click('#fSave');
    await expect(page.locator('#app')).toContainText('طالب جديد تجريبي معدل');

    await goOnline(context, world);
    await expect.poll(() => {
      const s = world.roster.C1.students.filter(x => x.name === 'طالب جديد تجريبي معدل');
      return s.length;
    }, { timeout: 60000 }).toBe(1);

    const creates = world.calls.filter(c => c.fn === 'addStudent');
    const updates = world.calls.filter(c => c.fn === 'apiSyncUpdate');
    expect(creates.length, 'one create').toBe(1);
    expect(updates.length, 'the edit was sent after the create, not dropped').toBe(1);
    expect(updates[0].args[1], 'the edit is addressed to the real server code').toMatch(/^TEST-/);

    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app'), 'nothing left stuck in the queue').not.toContainText('بند مش موثّق');
    await expect(page.locator('#app')).not.toContainText('مستني المزامنة');
  });

  test('marks a document and deletes a student offline, then flushes', async ({ page, server, world, context }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');
    await expect(page.locator('.docrow[data-doc="DOC-1"]')).toBeVisible();

    await goOffline(context, world);
    await page.click('.docrow[data-doc="DOC-1"]');
    await expect(page.locator('.docrow[data-doc="DOC-1"]')).toContainText('هيتبعت');

    await page.click('#bk');
    await openStudent(page, 'TEST-003');
    await page.click('#btnDel');
    await page.locator('.mact button', { hasText: 'حذف' }).click();

    await expect(page.locator('#list .item[data-code="TEST-003"]'), 'the deleted student is gone from the list').toHaveCount(0);

    await goOnline(context, world);
    await expect.poll(() => world.calls.filter(c => c.fn === 'setDoc').length, { timeout: 40000 }).toBe(1);
    await expect.poll(() => world.calls.filter(c => c.fn === 'deleteStudent').length, { timeout: 40000 }).toBe(1);
    expect(world.docs.C1['TEST-001']['DOC-1'], 'the document is marked not received on the server').toBe(false);
    expect(world.roster.C1.students.some(s => s.code === 'TEST-003'), 'the student is deleted on the server').toBe(false);
  });

  test('takes a register offline and sends it when the connection returns', async ({ page, server, world, context }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await page.click('#btnAtt');
    await page.click('.item[data-s="SES-02"]');
    await expect(page.locator('.attb').first()).toBeVisible();

    await goOffline(context, world);
    await page.click('.attb[data-c="TEST-001"][data-st="حاضر"]');
    await page.click('.attb[data-c="TEST-003"][data-st="غايب"]');
    await page.click('#btnSave');
    await expect(page.locator('.item[data-s="SES-02"]')).toContainText('هيتبعت');

    await goOnline(context, world);
    await expect.poll(() => world.calls.filter(c => c.fn === 'saveAttendance').length, { timeout: 40000 }).toBe(1);
    const rows = world.roster.C1.attendance['SES-02'];
    expect(rows.filter(r => r.code === 'TEST-001')[0].status).toBe('حاضر');
    expect(rows.filter(r => r.code === 'TEST-003')[0].status).toBe('غايب');
  });
});

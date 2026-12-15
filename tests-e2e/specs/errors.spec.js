'use strict';
const {
  test, expect, USER, signIn, login, openCohort, openStudent,
  waitForServiceWorker, goOffline, goOnline, collectPageErrors
} = require('../fixtures/base');
const { idbPut, ownerOf } = require('../fixtures/idb');

test.describe('the states that break this kind of app', () => {

  test('a 500 from the bridge must not mark a saved edit as rejected', async ({ page, server, world }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');
    await page.click('#btnEdit');
    await page.fill('#fPhone', '01000000555');

    world.mode = 'http500';
    await page.click('#fSave');
    await page.waitForTimeout(4000);

    world.mode = 'ok';
    await page.click('#bk');
    await page.click('#bk');

    /* the edit was saved on the device and the server only hiccuped: it must
       still be waiting, not thrown away as rejected */
    await expect(page.locator('#app'), 'the edit is shown as rejected by the server').not.toContainText('اترفض على السيرفر');
    await expect(page.locator('#app')).toContainText('مستني المزامنة');

    await page.click('#btnFlush');
    await expect.poll(
      () => world.roster.C1.students.filter(s => s.code === 'TEST-001')[0].phone,
      { timeout: 40000 }
    ).toBe('01000000555');
  });

  /* A bad answer and a dead connection are two different facts and the banner
     must not merge them. An HTML page from the bridge means the server answered
     badly, not that the phone has no signal: saying «أوفلاين» there sends the
     staff member looking for signal they already have, and it is the same
     conflation that parked the whole app in offline mode on one garbled reply.
     The genuine network failure has its own test directly below — keep the two
     separate rather than fusing them back into one assertion. */
  test('an HTML page instead of JSON must not break the screen', async ({ page, server, world }) => {
    const errors = collectPageErrors(page);
    await signIn(page, server);
    await openCohort(page, 'C1');
    await page.click('#bk');

    world.mode = 'html';
    await page.click('#btnSync');
    await expect(page.locator('#net')).toContainText('رد ناقص من السيرفر', { timeout: 40000 });
    await expect(page.locator('#net'), 'a bad answer is not a dead connection').not.toContainText('أوفلاين');
    await expect(page.locator('#btnSync'), 'the retry control stays usable').toBeEnabled();

    /* the roster that was already on the device is still there */
    await expect(page.locator('.cohort button')).toHaveCount(2);
    await openCohort(page, 'C1');
    await expect(page.locator('#list .item')).toHaveCount(3);
    expect(errors, 'no uncaught exception reached the page').toEqual([]);
  });

  test('a dead connection says أوفلاين and still lets the staff member retry', async ({ page, server, world }) => {
    const errors = collectPageErrors(page);
    await signIn(page, server);
    await openCohort(page, 'C1');
    await page.click('#bk');

    world.mode = 'offline';                       /* the request rejects: no answer at all */
    await page.click('#btnSync');
    await expect(page.locator('#net')).toContainText('أوفلاين — بتشوف آخر بيانات محفوظة', { timeout: 40000 });
    await expect(page.locator('.cohort button'), 'the saved roster is still on screen').toHaveCount(2);
    await expect(page.locator('#btnSync'), 'the retry control is not disabled by being offline').toBeEnabled();

    world.mode = 'ok';
    await page.click('#btnSync');
    await expect(page.locator('#net')).not.toContainText('أوفلاين', { timeout: 40000 });
    expect(errors, 'no uncaught exception reached the page').toEqual([]);
  });

  test('a session that expires in the middle of an edit keeps the edit', async ({ page, server, world }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-002');
    await page.click('#btnEdit');
    await page.fill('#fName', 'طالبة تجريبية اثنان بعد الجلسة');

    world.sessionExpired = true;
    await page.click('#fSave');

    await expect(page.locator('#lu'), 'the app asks the user to sign in again').toBeVisible({ timeout: 60000 });

    world.sessionExpired = false;
    await login(page, null, { home: false });

    /* the queued edit must survive the sign-in */
    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app'), 'the edit is still waiting after signing in again').toContainText('مستني المزامنة');
    await page.click('#btnFlush');
    await expect.poll(
      () => world.roster.C1.students.filter(s => s.code === 'TEST-002')[0].name,
      { timeout: 60000 }
    ).toBe('طالبة تجريبية اثنان بعد الجلسة');
  });

  test('a full storage quota must not swallow the save silently', async ({ page, server, world }) => {
    await page.addInitScript(function () {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function () {
        if (window.__quotaFail) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return put.apply(this, arguments);
      };
    });
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');
    await page.click('#btnEdit');
    await page.fill('#fName', 'اسم مش هيتحفظ');

    await page.evaluate(function () { window.__quotaFail = true; });
    await page.click('#fSave');

    await expect(
      page.locator('#toast:not([hidden]), #app .err'),
      'the staff member was told the save could not be stored on the device'
    ).toContainText(/مساحة|فشل|تعذر|مش قادر|مش هيتحفظ|خطأ/, { timeout: 10000 });
  });

  test('a corrupt cached roster must be reported, not shown as an empty device', async ({ page, server, world, context }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await waitForServiceWorker(page);
    const owner = await ownerOf(page);
    expect(owner, 'the app stores its cache under the signed-in account').toBeTruthy();
    await idbPut(page, 'u:' + owner + ':cohorts', { __e: 1, iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAA' });

    await goOffline(context, world);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#lk')).toBeVisible({ timeout: 30000 });
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');

    /* the app comes back on the roster screen; home is the screen that needs
       the record that was damaged */
    await page.click('#bk');
    await expect(
      page.locator('#app'),
      'the app told the user the cached data could not be read'
    ).toContainText(/مقروء|تلف|مش سليم|تعذر|خطأ/, { timeout: 40000 });
  });

  test('a corrupt queue record must not trap the user on the lock screen', async ({ page, server, world }) => {
    await signIn(page, server);
    const owner = await ownerOf(page);
    expect(owner).toBeTruthy();
    await idbPut(page, 'u:' + owner + ':outbox', { notAList: true });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#lk')).toBeVisible({ timeout: 30000 });
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');

    await expect(page.locator('.cohort button').first(), 'the app opened after the correct password')
      .toBeVisible({ timeout: 40000 });
    const text = await page.locator('#app').innerText();
    expect(text, 'no internal error text is shown to the staff member').not.toMatch(/is not a function|undefined is not/);
  });

  test('a phone clock a day ahead must not lose the queue', async ({ page, server, world, context }) => {
    /* the phone's clock is one day ahead */
    await page.addInitScript(function () {
      const Real = Date;
      const skew = 24 * 60 * 60 * 1000;
      class Shifted extends Real {
        constructor() {
          const args = Array.prototype.slice.call(arguments);
          if (args.length) super(args[0], args[1], args[2], args[3], args[4], args[5], args[6]); else super(Real.now() + skew);
        }
        static now() { return Real.now() + skew; }
      }
      window.Date = Shifted;
    });

    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');
    await waitForServiceWorker(page);

    await goOffline(context, world);
    await page.click('#btnEdit');
    await page.fill('#fPhone', '01000000444');
    await page.click('#fSave');
    await expect(page.locator('#app')).toContainText('تعديل محفوظ على الجهاز');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#lk')).toBeVisible({ timeout: 30000 });
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');

    /* the app comes back on the screen it was on */
    await expect(page.locator('#app'), 'the queued edit is still waiting after the reload')
      .toContainText('تعديل محفوظ على الجهاز', { timeout: 60000 });
    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app')).toContainText('مستني المزامنة');

    await goOnline(context, world);
    await expect.poll(
      () => world.roster.C1.students.filter(s => s.code === 'TEST-001')[0].phone,
      { timeout: 40000 }
    ).toBe('01000000444');
  });
});

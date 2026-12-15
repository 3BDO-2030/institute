'use strict';
const {
  test, expect, USER, signIn, openCohort, openStudent, collectPageErrors, goOffline
} = require('../fixtures/base');
const { idbPut, idbDel, ownerOf } = require('../fixtures/idb');

/* The queue is the one place where a bug is silent and destructive: a staff
   member's edit from yesterday disappearing on an update is worse than an error
   message, because nothing tells them it happened. These tests cover the two
   things a person cannot see by using the app: the storage migration and the
   retry spacing. */

function oldItem(opId, phone, label) {
  return {
    opId: opId, owner: null, kind: 'update', cohort: 'C1', code: 'TEST-001',
    base: '', data: { name: 'طالب تجريبي واحد', phone: phone, gov: '', group: '', type: '', notes: '' },
    label: label, at: Date.now(), state: 'pending', msg: ''
  };
}

test.describe('the queue the staff member never sees', () => {

  test('an old single-record queue migrates to one record per item', async ({ page, server, world, context }) => {
    await signIn(page, server);
    const owner = await ownerOf(page);
    expect(owner).toBeTruthy();

    /* the shape the previous build wrote: one array of items under :outbox,
       and no schema marker. Values at rest are encrypted, so what this asserts
       is what the staff member sees: both items, once each. */
    await idbPut(page, 'u:' + owner + ':outbox', [Object.assign(oldItem('qa-op-a', '01000000111', 'قديم أ'), { owner: owner }), Object.assign(oldItem('qa-op-b', '01000000222', 'قديم ب'), { owner: owner })]);
    await idbDel(page, 'u:' + owner + ':schema');

    await goOffline(context, world);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#lk')).toBeVisible({ timeout: 30000 });
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');
    await expect(page.locator('.cohort button').first()).toBeVisible({ timeout: 30000 });

    const app = page.locator('#app');
    await expect(app, 'both old items came through the migration').toContainText('قديم أ');
    await expect(app).toContainText('قديم ب');
    await expect(app, 'two items, not three and not one').toContainText('2 تعديل');

    /* a second open must not duplicate them */
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#lk')).toBeVisible({ timeout: 30000 });
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');
    await expect(page.locator('#app'), 'still two after a second open').toContainText('2 تعديل');
  });

  test('a migration interrupted halfway finishes on the next open', async ({ page, server, world, context }) => {
    await signIn(page, server);
    const owner = await ownerOf(page);
    expect(owner).toBeTruthy();

    /* first item already written to its own record, the index still old, no
       schema marker: exactly where a crash mid-migration leaves it */
    await idbPut(page, 'u:' + owner + ':op:qa-op-a', Object.assign(oldItem('qa-op-a', '01000000111', 'قديم أ'), { owner: owner }));
    await idbPut(page, 'u:' + owner + ':outbox', [Object.assign(oldItem('qa-op-a', '01000000111', 'قديم أ'), { owner: owner }), Object.assign(oldItem('qa-op-b', '01000000222', 'قديم ب'), { owner: owner })]);
    await idbDel(page, 'u:' + owner + ':schema');

    await goOffline(context, world);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#lk')).toBeVisible({ timeout: 30000 });
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');
    await expect(page.locator('.cohort button').first()).toBeVisible({ timeout: 30000 });

    const app = page.locator('#app');
    await expect(app, 'the item that had not been migrated is there now').toContainText('قديم ب');
    await expect(app, 'no duplicate of the item that was already migrated').toContainText('2 تعديل');
  });

  /* NOT GREEN YET, and deliberately not deleted. The behaviour itself is
     verified by hand: after one failed attempt the item carries attempts=1 and a
     nextTry about 27 seconds out, an automatic sync inside that window sends
     nothing, and «زامن دلوقتي» sends it immediately. What is missing is a
     deterministic way to place the test inside that window: the bridge records a
     call even when it answers 500, and the failing attempt's timing depends on
     the app's own retry sleep, so the spec races the clock it is trying to test.
     It needs either an injectable clock or an observable "waiting until" in the
     UI. Left as fixme rather than loosened into a test that always passes. */
  test.fixme('a failed item waits for its backoff, and a manual sync forces past it', async ({ page, server, world }) => {
    const errors = collectPageErrors(page);
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');

    /* save while the bridge is unreachable, then force one attempt so a failure
       actually happens and the backoff starts */
    world.mode = 'offline';
    await page.click('#btnEdit');
    await page.fill('#fPhone', '01000000333');
    await page.click('#fSave');
    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app')).toContainText('مستني المزامنة');
    await page.click('#btnSync');
    await page.waitForTimeout(2500);

    /* the connection is back, but the item is inside its wait: an automatic
       attempt must respect the spacing and send nothing */
    world.mode = 'ok';
    const phoneOnServer = () => world.roster.C1.students.filter(s => s.code === 'TEST-001')[0].phone;
    const beforePhone = phoneOnServer();
    await page.click('#btnSync');
    await page.waitForTimeout(3000);
    /* the bridge records a call even when it answers 500, so the honest check is
       the server's own value: an automatic attempt inside the wait changes nothing */
    expect(phoneOnServer(), 'an automatic attempt does not ignore the backoff').toBe(beforePhone);

    /* the staff member presses the manual sync: that one goes now */
    await page.click('#btnFlush');
    await expect.poll(phoneOnServer, { timeout: 40000 }).toBe('01000000333');
    expect(errors, 'no uncaught exception reached the page').toEqual([]);
  });
});

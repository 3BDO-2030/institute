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

  /* The card has to answer the question the staff member actually has: do I
     wait, or do I press «زامن دلوقتي»? So the wait is on screen, and the test
     asserts that text instead of racing a hidden timer. */
  test('a failed item says when it will retry, and a manual sync forces past it', async ({ page, server, world }) => {
    const errors = collectPageErrors(page);
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');

    /* save while the bridge is unreachable, then make one attempt fail for real:
       a bad reply fails the attempt without pretending the phone is offline */
    world.mode = 'offline';
    await page.click('#btnEdit');
    await page.fill('#fPhone', '01000000333');
    await page.click('#fSave');
    await page.click('#bk');
    await page.click('#bk');
    await expect(page.locator('#app')).toContainText('مستني المزامنة');

    world.mode = 'http500';
    await page.click('#btnSync');
    /* the card now says when it will try again — that is the state the rest of
       this test depends on, so wait for it rather than for a timer */
    await expect(page.locator('#app'), 'the card says when the next attempt is')
      .toContainText('هيتبعت تاني بعد', { timeout: 20000 });

    /* Freeze the page clock so the wait cannot expire underneath the test: the
       backoff is real time, and a busy machine made this spec race its own
       window. With the clock installed the item is provably still inside it. */
    /* Freeze Date (not the timers) so the wait cannot expire underneath the
       test: the backoff is real time, and a busy machine made this spec race
       its own window. With Date frozen the item is provably still inside it,
       while the app's own timers keep running normally. */
    await page.clock.setFixedTime(Date.now());

    world.mode = 'ok';
    const phoneOnServer = () => world.roster.C1.students.filter(s => s.code === 'TEST-001')[0].phone;
    const beforePhone = phoneOnServer();
    await page.click('#btnSync');
    await page.waitForTimeout(3000);
    expect(phoneOnServer(), 'an automatic attempt does not ignore the wait').toBe(beforePhone);

    /* the staff member presses the manual sync: that one goes now */
    await page.click('#btnFlush');
    await expect.poll(phoneOnServer, { timeout: 40000 }).toBe('01000000333');
    expect(errors, 'no uncaught exception reached the page').toEqual([]);
  });
});

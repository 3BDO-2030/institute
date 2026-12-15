'use strict';
const { test, expect, signIn, openCohort, openStudent } = require('../fixtures/base');

/* The conflict card is the one message in this app that has to be believed. If
   it cries wolf on ordinary edits, staff stop reading it; if it hides which
   field changed, they cannot tell whose version to keep. This drives the
   per-field path end to end: one field changed by both sides, one field changed
   by neither, and «استخدم نسختي» merging only the field that actually clashed. */

test.describe('a real conflict on one field', () => {

  test('the card names the field that clashed and taking mine keeps the rest', async ({ page, server, world }) => {
    await signIn(page, server);
    await openCohort(page, 'C1');
    await openStudent(page, 'TEST-001');

    await page.click('#btnEdit');
    await page.fill('#fGov', 'القاهرة');            /* my change */
    await page.fill('#fPhone', '01000000777');       /* mine too, nobody else's */

    /* the colleague's change lands on the server while my form is open, and the
       write comes back as a conflict */
    /* no conflictCodes here: the conflict must come from the app's own
       compare-and-set against the row it read, which is the path a real
       colleague's edit takes. Arming the bridge's conflict answer as well would
       make the first write after «استخدم نسختي» fail too, and that is a
       different scenario. */
    const row = world.roster.C1.students.filter(s => s.code === 'TEST-001')[0];
    row.gov = 'الجيزة';

    await page.click('#fSave');
    await page.click('#bk');
    await page.click('#bk');

    const card = page.locator('#app');
    await expect(card, 'the conflict is shown, not swallowed').toContainText('تعارض');
    await expect(card, 'the field that clashed is named with both values')
      .toContainText('المحافظة — انت: القاهرة · السيرفر: الجيزة');

    await page.locator('[data-act="take"]').first().click();
    await expect.poll(
      () => world.roster.C1.students.filter(s => s.code === 'TEST-001')[0].gov,
      { timeout: 40000 }
    ).toBe('القاهرة');
    expect(world.roster.C1.students.filter(s => s.code === 'TEST-001')[0].phone,
      'the field that did not clash went through as mine').toBe('01000000777');
    await expect(page.locator('#app'), 'nothing left waiting after the resolution')
      .not.toContainText('تعارض');
  });
});

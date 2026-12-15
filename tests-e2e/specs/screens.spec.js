'use strict';
/* Walks every screen at the project's viewport and saves a screenshot.
   Used for the visual check: layout, clipping, Arabic shaping, watermark. */
const { test, signIn, openCohort, openStudent, shot, USER } = require('../fixtures/base');

test.describe('screens', () => {

  test('captures every screen', async ({ page, server }, testInfo) => {
    await signIn(page, server);
    await shot(page, testInfo, '01-home');

    await openCohort(page, 'C1');
    await shot(page, testInfo, '02-students');

    await page.fill('#q', 'تجريبي');
    await shot(page, testInfo, '03-search');
    await page.fill('#q', '');

    await openStudent(page, 'TEST-001');
    await shot(page, testInfo, '04-record');

    await page.click('#btnEdit');
    await shot(page, testInfo, '05-edit');
    await page.click('#bk');
    await page.click('#bk');

    await page.click('#btnAtt');
    await shot(page, testInfo, '06-sessions');
    await page.click('.item[data-s="SES-01"]');
    await page.click('.attb[data-c="TEST-001"][data-st="حاضر"]');
    await shot(page, testInfo, '07-attendance');

    await page.click('#btnPrint');
    await shot(page, testInfo, '08-print-sheet');
    await page.click('#bk');
    await page.click('#bk');
    await page.click('#bk');

    await page.click('#btnAdd');
    await shot(page, testInfo, '09-new-student');
    await page.click('#bk');
    await page.click('#bk');

    await page.click('#btnLock');
    await shot(page, testInfo, '10-lock');
    await page.fill('#lk', USER.pass);
    await page.click('#lbk');
  });
});

'use strict';
const { test, expect, signIn, openCohort, openStudent, collectPageErrors } = require('../fixtures/base');

const PHONE = ['chrome-android', 'iphone-safari-sim', 'phone-slow-3g'];

async function sideways(page) {
  return page.evaluate(function () {
    return { sw: document.documentElement.scrollWidth, iw: window.innerWidth };
  });
}

test.describe('the device matrix', () => {

  test('no screen scrolls sideways at this viewport', async ({ page, server }) => {
    await signIn(page, server);
    let m = await sideways(page);
    expect(m.sw, 'home scrolls sideways (' + m.sw + ' > ' + m.iw + ')').toBeLessThanOrEqual(m.iw + 1);

    await openCohort(page, 'C1');
    m = await sideways(page);
    expect(m.sw, 'students scrolls sideways (' + m.sw + ' > ' + m.iw + ')').toBeLessThanOrEqual(m.iw + 1);

    await openStudent(page, 'TEST-001');
    m = await sideways(page);
    expect(m.sw, 'record scrolls sideways (' + m.sw + ' > ' + m.iw + ')').toBeLessThanOrEqual(m.iw + 1);

    await page.click('#btnEdit');
    m = await sideways(page);
    expect(m.sw, 'edit scrolls sideways (' + m.sw + ' > ' + m.iw + ')').toBeLessThanOrEqual(m.iw + 1);
    await page.click('#bk');
    await page.click('#bk');

    await page.click('#btnAtt');
    await page.click('.item[data-s="SES-01"]');
    m = await sideways(page);
    expect(m.sw, 'attendance scrolls sideways (' + m.sw + ' > ' + m.iw + ')').toBeLessThanOrEqual(m.iw + 1);

    await page.click('#btnPrint');
    m = await sideways(page);
    expect(m.sw, 'print sheet scrolls sideways (' + m.sw + ' > ' + m.iw + ')').toBeLessThanOrEqual(m.iw + 1);
  });

  test('the controls a staff member taps are at least 44px tall', async ({ page, server }, testInfo) => {
    test.skip(PHONE.indexOf(testInfo.project.name) < 0, 'phone viewports only');
    await signIn(page, server);

    async function measure(label) {
      const bad = await page.evaluate(function () {
        const sel = '.btn, .attb, .item, .docrow';
        return Array.prototype.slice.call(document.querySelectorAll(sel))
          .filter(function (el) { return el.offsetParent !== null; })
          .map(function (el) {
            const r = el.getBoundingClientRect();
            return { text: (el.innerText || '').trim().slice(0, 24), h: Math.round(r.height) };
          })
          .filter(function (x) { return x.h > 0 && x.h < 44; });
      });
      expect(bad, label + ': tap targets under 44px ' + JSON.stringify(bad)).toEqual([]);
    }

    await measure('home');
    await openCohort(page, 'C1');
    await measure('students');
    await openStudent(page, 'TEST-001');
    await measure('record');
    await page.click('#bk');
    await page.click('#btnAtt');
    await page.click('.item[data-s="SES-01"]');
    await measure('attendance');
  });

  test('the core flow completes on a slow connection', async ({ page, server, world, context }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-slow-3g', 'slow-connection project only');
    const errors = collectPageErrors(page);

    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 400,
      downloadThroughput: 50 * 1024, uploadThroughput: 50 * 1024
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

    const t0 = Date.now();
    await signIn(page, server);
    await openCohort(page, 'C1');
    await page.fill('#q', 'تجريبي');
    await expect(page.locator('#list .item')).toHaveCount(3);
    await page.fill('#q', '');
    await openStudent(page, 'TEST-001');

    /* save while the bridge is unreachable, then let it come back */
    world.mode = 'offline';
    await page.click('#btnEdit');
    await page.fill('#fPhone', '01000000333');
    await page.click('#fSave');
    await expect(page.locator('#app')).toContainText('تعديل محفوظ على الجهاز');

    world.mode = 'ok';
    await page.click('#bk');
    await page.click('#bk');
    await page.click('#btnFlush');

    await expect.poll(
      () => world.roster.C1.students.filter(s => s.code === 'TEST-001')[0].phone,
      { timeout: 90000 }
    ).toBe('01000000333');

    const elapsed = Date.now() - t0;
    expect(errors, 'no uncaught exception under throttling').toEqual([]);
    expect(elapsed, 'the whole flow finished on a slow connection').toBeLessThan(180000);
    console.log('[slow-3g] flow took ' + Math.round(elapsed / 1000) + 's');
  });
});

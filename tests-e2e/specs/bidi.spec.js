'use strict';
const { test, expect, signIn, openCohort, openStudent } = require('../fixtures/base');

/* A date, a code, a phone number or an amount dropped into an Arabic line gets
   reordered by the bidi algorithm: «2026-12-15» reads as «15-12-2026», and it
   looks entirely plausible, so nobody reports it — they just read the wrong
   date. The fix is isolation; the check is not a screenshot. Walk every leaf
   element, take its tokens, and flag any token shaped like a code, a date or a
   time that is not isolated. This runs after every change instead of
   protecting only the screen where someone happened to notice. */

function walkBidi() {
  var CODE = /^(?:[A-Za-z]{1,}[A-Za-z0-9]*[-_][0-9]{1,}|[0-9]{2,}[-_][A-Za-z]{1,}[A-Za-z0-9]*)$/;
  var DATE = /^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4}|[0-9]{4}\/[0-9]{1,2}\/[0-9]{1,2})$/;
  var TIME = /^[0-9]{1,2}:[0-9]{2}(?::[0-9]{2})?$/;
  function isolated(el) {
    var cs = getComputedStyle(el);
    var ub = String(cs.unicodeBidi || '').toLowerCase();
    if (ub.indexOf('isolate') >= 0 || ub === 'plaintext') return true;
    if (cs.display === 'inline-block' && cs.direction === 'ltr') return true;
    if (el.closest('[dir="ltr"]')) return true;
    if (el.closest('.mono')) return true;
    return false;
  }
  var out = [];
  document.querySelectorAll('#app *, #net').forEach(function (el) {
    if (el.children.length) return;
    var text = String(el.textContent || '').trim();
    if (!text) return;
    if (isolated(el)) return;
    text.split(/\s+/).forEach(function (tok) {
      var t = tok.replace(/[()،,.:؛]+$/g, '').replace(/^[«»"'\[\]]+/g, '');
      if (!t) return;
      if (CODE.test(t) || DATE.test(t) || TIME.test(t)) {
        out.push({ token: t, tag: el.tagName.toLowerCase(), cls: String(el.className || ''), text: text.slice(0, 80) });
      }
    });
  });
  return out;
}

test.describe('bidi isolation of codes, dates and times', () => {

  test('the screens a staff member reads keep codes and dates isolated', async ({ page, server, world }) => {
    await signIn(page, server);
    const found = {};
    const collect = async (name) => {
      const list = await page.evaluate(walkBidi);
      if (list.length) found[name] = list.slice(0, 6);
    };

    await collect('home');

    await openCohort(page, 'C1');
    await collect('students');

    await openStudent(page, 'TEST-001');
    await collect('record');

    await page.click('#bk');                       /* back to the roster */
    await expect(page.locator('#btnAtt')).toBeVisible({ timeout: 20000 });
    await page.click('#btnAtt');
    await page.click('.item[data-s="SES-01"]');
    await expect(page.locator('#btnSave')).toBeVisible({ timeout: 20000 });
    await collect('attendance');

    await page.click('#btnPrint');
    await expect(page.locator('#btnDoPrint')).toBeVisible({ timeout: 20000 });
    await collect('attendance print sheet');

    expect(found, 'unisolated codes, dates or times: ' + JSON.stringify(found, null, 1)).toEqual({});
  });
});

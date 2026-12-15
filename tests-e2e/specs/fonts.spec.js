'use strict';
const { test, expect, signIn, openCohort, openStudent } = require('../fixtures/base');

/* A control with no explicit font-family takes the system font, and on a device
   whose system font has no Arabic glyphs the fallback draws a different word —
   «روح» rendered as «رج». That is not a clipped label and it is not a layout
   bug: it is a missing rule. This walks the real controls on the real screens
   and checks the computed stack, so a new button added anywhere cannot arrive
   broken. */

function walkFonts() {
  var STACK = ['noto ui', 'notoui', 'noto naskh arabic', 'noto sans arabic', 'tahoma'];
  var bad = [];
  var nodes = document.querySelectorAll('#app button, #app input, #app select, #app textarea, #app label, #app optgroup, #app option, #net button');
  nodes.forEach(function (el) {
    if (!el.offsetParent && el.tagName !== 'OPTION') return;      /* hidden: not on screen */
    if (el.closest('.mono')) return;                              /* codes: latin by design */
    var fam = String(getComputedStyle(el).fontFamily || '').toLowerCase();
    var ok = STACK.some(function (f) { return fam.indexOf(f) >= 0; });
    if (!ok) bad.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || ''), family: fam, text: String(el.textContent || el.value || '').slice(0, 40) });
  });
  return bad;
}

test.describe('every control is drawn in a font that has Arabic', () => {

  test('buttons, inputs and labels on the staff screens inherit the app font', async ({ page, server }) => {
    await signIn(page, server);
    const found = {};
    const collect = async (name) => {
      const list = await page.evaluate(walkFonts);
      if (list.length) found[name] = list.slice(0, 8);
    };

    await collect('home');
    await openCohort(page, 'C1');
    await collect('students');
    await openStudent(page, 'TEST-001');
    await collect('record');
    await page.click('#btnEdit');
    await expect(page.locator('#fSave')).toBeVisible({ timeout: 20000 });
    await collect('edit form');

    /* Today's markup survives because its controls sit inside containers that
       set inherit. The defect the design branch fixes is the *next* control
       added outside those containers, so probe with bare elements: an
       unclassed button, input and select, exactly what a new screen adds. */
    const probe = await page.evaluate(function () {
      var host = document.getElementById('app');
      host.insertAdjacentHTML('beforeend', '<div id="__probe"><button>روح</button><input value="x"><select><option>1</option></select></div>');
      var out = [];
      Array.prototype.forEach.call(document.querySelectorAll('#__probe button, #__probe input, #__probe select'), function (el) {
        out.push({ tag: el.tagName.toLowerCase(), family: String(getComputedStyle(el).fontFamily || '') });
      });
      var box = document.getElementById('__probe');
      if (box) box.remove();
      return out;
    });
    const wrong = probe.filter(function (p) { return !/noto ui|notoui|naskh|sans arabic|tahoma/i.test(p.family); });
    expect(wrong, 'a bare control would draw in a font without Arabic: ' + JSON.stringify(wrong)).toEqual([]);

    expect(found, 'controls drawing in a font without Arabic: ' + JSON.stringify(found, null, 1)).toEqual({});
  });
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const js = readFileSync(join(__dirname, '../chutro/js/utils.js'), 'utf8');

for (const coKyTruoc of [false, true]) {
  test(coKyTruoc ? 'Previous zero readings remain locked' : 'First opening readings are editable', async () => {
    const elements = {};
    const ctx = {
      document: {
        getElementById: id => elements[id] ??= { value: '', style: {} },
        querySelectorAll: () => [],
      },
      window: { bridge: { call: async () => ({
        phongId: 7, kyCuoc: coKyTruoc ? '2026-10' : '2026-11', coKyTruoc,
        dienCu: 0, dienMoi: 0, nuocCu: 0, nuocMoi: 0,
        giaDien: 3500, giaNuoc: 12000, hinhThucNuoc: 'Khoi', soNguoiNuoc: 0,
      }) } },
      toast: message => assert.fail(message),
    };
    elements['util-room'] = { value: '7' };
    elements['util-month'] = { value: '2026-11' };
    runInNewContext(js, ctx);
    await ctx.fillPreviousReading();
    assert.equal(elements['util-elec-old'].disabled, coKyTruoc);
    assert.equal(elements['util-water-old'].disabled, coKyTruoc);
    assert.equal(elements['util-elec-old'].value, 0);
    assert.equal(elements['util-water-old'].value, 0);
  });
}

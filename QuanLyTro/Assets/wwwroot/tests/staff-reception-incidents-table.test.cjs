const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

for (const role of ['letan', 'nhanvien']) {
  test(`${role}: incident table pages at the server and preserves role actions`, async () => {
    const body = { innerHTML: '', querySelector: () => body };
    const kpi = {};
    let options, refreshes = 0;
    const ctx = { document: { addEventListener() {}, getElementById: id => id === 'incident-body' ? body : kpi },
      window: { AppTables: { get: () => options ? { refresh: () => refreshes++ } : null,
        rows: (_, config) => { options = config; return {}; } },
        bridge: { call: async () => { throw Error('screen must not fetch the full incident list'); } } },
      esc: value => String(value ?? '').replaceAll('<', '&lt;').replaceAll('>', '&gt;'), toast() {} };
    runInNewContext(readFileSync(join(__dirname, `../${role}/main.js`), 'utf8'), ctx);
    await ctx.napSuCo();
    assert.ok(options, 'mount a paged table');
    assert.equal(options.action, 'SU_CO_LAY_THEO_KHU');
    assert.equal(options.keys.length, role === 'letan' ? 4 : 6);
    options.onData({ data: [], recordsTotal: 57, summary: { open: 43 } });
    assert.equal(kpi.textContent, '43');
    const row = { id: 9, soPhong: '101', mucDo: 'Cao', trangThai: 'Moi', coTheXuLy: true, moTa: '<script>' };
    assert.match(options.row(row), /&lt;script&gt;/);
    assert.equal(options.row(row).includes('Tiếp nhận'), role === 'nhanvien');
    assert.doesNotMatch(options.row({ ...row, mucDo: 'KhanCap' }), /Tiếp nhận|Hoàn tất/);
    assert.doesNotMatch(options.row({ ...row, coTheXuLy: false }), /Tiếp nhận|Hoàn tất/);
    await ctx.napSuCo();
    assert.equal(refreshes, 1);
  });
}

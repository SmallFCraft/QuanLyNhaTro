const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

for (const role of ['LeTan', 'NhanVien', 'QuanLy']) {
  test(`invoice paging retains payment permissions for ${role}`, async () => {
    const fields = { 'hoa_don-body': {}, 'inv-month': { value: '2026-12' }, 'inv-room': { value: '7' } };
    const calls = [];
    let options;
    const ctx = { document: { addEventListener() {}, getElementById: id => fields[id], querySelector: () => null },
      window: { AppTables: { get: () => null, bind() {}, rows: (_, config) => { options = config; return {}; } },
        bridge: { call: async (action, data) => { calls.push(action); if (action === 'PHAN_QUYEN_CUA_TOI') return { vaiTro: role, quyen: ['HOA_DON_THANH_TOAN'] }; if (action === 'PHONG_LAY_TAT_CA') return [{ id: 7, soPhong: 'A1' }]; throw new Error('screen fetched full invoice list'); } } },
      esc: value => String(value ?? ''), fmtMoney: String, toBillingMonth: value => value, toast() {} };
    runInNewContext(readFileSync(join(__dirname, '../chutro/js/hoa_don.js'), 'utf8'), ctx);
    await ctx.loadInvoices();
    assert.ok(options);
    assert.equal(options.action, 'HOA_DON_LAY_TAT_CA');
    assert.equal(options.filters().kyCuoc, '2026-12');
    assert.equal(options.filters().phongId, 7);
    assert.equal(options.keys.length, 8);
    const html = options.row({ id: 9, trangThai: 'ChuaThu' });
    assert.equal(html.includes('Thu tiền mặt'), role === 'LeTan');
    assert.equal(html.includes('QR chuyển khoản'), role === 'LeTan');
    assert.match(options.row({ id: 10, trangThai: 'DaThu', phuongThucThu: 'ChuyenKhoan' }), /Chuyển khoản/);
    assert.ok(!calls.includes('HOA_DON_LAY_TAT_CA'));
  });
}

for (const initial of ['', '2026-09']) {
  test(`invoice period defaults only when blank (${initial || 'empty'})`, async () => {
    const fields = { 'hoa_don-body': {}, 'inv-month': { value: initial }, 'inv-room': { value: '' } };
    let options;
    const ctx = {
      document: { addEventListener() {}, getElementById: id => fields[id] },
      window: { AppTables: { get: () => null, bind() {}, rows: (_, config) => { options = config; } },
        bridge: { call: async action => action === 'PHAN_QUYEN_CUA_TOI' ? { vaiTro: 'QuanLy', quyen: [] } : [] } },
      currentBillingMonth: () => '2026-12', toBillingMonth: value => value, toast() {}
    };
    runInNewContext(readFileSync(join(__dirname, '../chutro/js/hoa_don.js'), 'utf8'), ctx);
    await ctx.loadInvoices();
    assert.equal(fields['inv-month'].value, initial || '2026-12');
    assert.equal(options.filters().kyCuoc, initial || '2026-12');
    fields['inv-month'].value = '2026-08';
    await ctx.loadInvoices();
    assert.equal(options.filters().kyCuoc, '2026-08');
  });
}

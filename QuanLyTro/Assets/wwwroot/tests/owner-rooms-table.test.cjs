const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('owner rooms page on SQL and keep contract warnings without fetching all contracts', async () => {
  let options;
  const body = {};
  const fields = { 'room-search': { value: 'Khu A' }, 'room-trang_thai': { value: 'DaThue' }, 'cnt-phong': {} };
  const ctx = { document: { addEventListener() {}, body: { dataset: { role: 'ChuTro' } },
      getElementById: id => fields[id], querySelector: selector => selector.includes('tr.sel') ? null : body },
    window: { AppTables: { get: () => null, rows: (_, config) => { options = config; return {}; }, bind() {} },
      bridge: { call: () => { throw new Error('screen must not preload full lists'); } } },
    esc: value => String(value ?? '').replaceAll('<', '&lt;'), fmtMoney: String, toast() {} };
  runInNewContext(readFileSync(join(__dirname, '../chutro/js/phong.js'), 'utf8'), ctx);
  await ctx.loadRooms();
  assert.ok(options);
  assert.equal(options.action, 'PHONG_LAY_TAT_CA');
  assert.equal(options.filters().search, 'khu a');
  assert.equal(options.filters().trangThai, 'DaThue');
  assert.equal(options.keys.length, 7);
  options.onData({ data: [], recordsTotal: 57 });
  assert.equal(fields['cnt-phong'].textContent, 57);
  const base = { id: 1, soPhong: '101', tenKhuTro: '<Khu>', soNguoiHienTai: 1, trangThai: 'DaThue' };
  assert.match(options.row({ ...base, hopDongTrangThai: 'ChoNhanPhong' }), /Chờ nhận phòng/);
  assert.match(options.row(base), /Cần kiểm tra hợp đồng/);
  assert.doesNotMatch(options.row({ ...base, hopDongTrangThai: 'HieuLuc' }), /Cần kiểm tra hợp đồng|editRoom/);
  assert.match(options.row(base), /&lt;Khu>/);
});

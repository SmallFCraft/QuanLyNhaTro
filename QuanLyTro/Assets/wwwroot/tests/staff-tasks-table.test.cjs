const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('assigned tasks use server paging and keep viewing workflow actions', async () => {
  const body = { querySelector: () => body };
  const nodes = { 'ntab-viec': body, 'cnt-viec': {}, roleKpiPrimary: {} };
  let options;
  const ctx = { document: { addEventListener() {}, getElementById: id => nodes[id] },
    window: { bridge: { call: async () => { throw Error('no full task preload'); } }, AppTables: {
      get: () => null, rows: (_, config) => { options = config; return {}; }
    } }, esc: value => String(value ?? '').replaceAll('<', '&lt;'), fmtDate: String, toast() {} };
  runInNewContext(readFileSync(join(__dirname, '../nhanvien/main.js'), 'utf8'), ctx);
  await ctx.napViec();
  assert.ok(options);
  assert.equal(options.action, 'LICH_KIEM_TRA_CUA_TOI');
  assert.equal(options.keys.length, 6);
  options.onData({ recordsTotal: 57, data: [] });
  assert.equal(nodes['cnt-viec'].textContent, '57');
  assert.equal(nodes.roleKpiPrimary.textContent, '57');
  assert.match(options.row({ id: 2, trangThai: 'DaDuyet', hoTen: '<Khách>' }), /nhanViec\(2, this\).*Nhận việc dẫn xem/);
  assert.match(options.row({ id: 3, trangThai: 'DangLam' }), /hoanThanhViec\(3\)/);
  assert.doesNotMatch(options.row({ id: 4, trangThai: 'HoanThanh' }), /onclick=/);
  assert.match(options.row({ hoTen: '<Khách>' }), /&lt;Khách>/);
});

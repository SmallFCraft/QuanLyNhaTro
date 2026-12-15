const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('reception schedule filters at SQL and keeps global actionable counts', async () => {
  const body = { querySelector: () => body };
  const nodes = { 'ltab-lich': body, 'cnt-lich': {}, roleKpiPrimary: {}, roleKpiAssigned: {}, waitingCount: {} };
  let options, reloads = 0;
  const ctx = { document: { addEventListener() {}, querySelectorAll: () => [], getElementById: id => nodes[id] },
    window: { bridge: { call: async () => { throw Error('no full schedule preload'); } }, AppTables: {
      get: () => options ? { reload: () => reloads++ } : null, rows: (_, config) => { options = config; return {}; }
    } }, esc: String };
  runInNewContext(readFileSync(join(__dirname, '../letan/main.js'), 'utf8'), ctx);
  await ctx.napLich();
  assert.ok(options);
  assert.equal(options.action, 'LICH_KIEM_TRA_LAY');
  assert.equal(options.filters().actionable, true);
  options.onData({ summary: { actionable: 31, pending: 12, assigned: 24, waiting: 5 } });
  assert.equal(nodes['cnt-lich'].textContent, '31');
  assert.equal(nodes.roleKpiPrimary.textContent, '12');
  assert.equal(nodes.roleKpiAssigned.textContent, '24');
  assert.equal(nodes.waitingCount.textContent, '5');
  ctx.locLich('DaDuyet');
  assert.equal(options.filters().trangThai, 'DaDuyet');
  assert.equal(options.filters().actionable, false);
  ctx.locLich('tong');
  assert.equal(options.filters().trangThai, '');
  assert.equal(reloads, 2);
  ctx.locLich('ChoPhanHoi');
  assert.equal(options.filters().nhuCauThue, 'ChoPhanHoi');
  assert.equal(options.filters().trangThai, 'HoanThanh');
  assert.doesNotMatch(body.innerHTML, /Phụ trách/);
  assert.deepEqual([...options.keys], ['soPhong', 'hoTen', 'thoiGian', 'trangThai', '']);
  assert.match(options.row({ id: 8, datLichId: 70, trangThai: 'HoanThanh' }), /ghiNhanNhuCau\(70\)/);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');

test('bốn vai trò dùng chung thẻ KPI có icon', () => {
  for (const [role, count] of [['quanly', 4], ['congan', 4], ['letan', 3], ['nhanvien', 2]]) {
    const html = read(`${role}/index.html`);
    assert.equal([...html.matchAll(/class="kpi-icon-badge[^\"]*"/g)].length, count, role);
  }
  assert.match(read('quanly/index.html'), /id="managerRoomStatus"/);
});

for (const role of ['letan', 'nhanvien']) test(`${role}: KPI lấy số từ lịch và sự cố, lỗi xóa số cũ`, async () => {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '—', innerHTML: '', addEventListener() {}, querySelector() { return this; }, querySelectorAll: () => [] });
    return nodes.get(id);
  };
  let fail = false;
  const ctx = {
    document: { getElementById: get, querySelectorAll: () => [], addEventListener() {} },
    window: { bridge: { call: async action => {
      if (fail) throw new Error('offline');
      return action === 'SU_CO_LAY_THEO_KHU'
        ? [{ trangThai: 'Moi' }, { trangThai: 'DaXuLy' }, { trangThai: 'DangXuLy' }]
        : [{ trangThai: 'ChoDuyet' }, { trangThai: 'DaDuyet', nhanVienTen: 'A' }, { trangThai: 'DangLam' }];
    } } },
    esc: x => String(x ?? ''), fmtDate: () => '', toast() {},
  };
  ctx.window.AppTables = require(role === 'letan' ? './reception-schedule-harness.cjs' : './incident-table-harness.cjs')(ctx);
  runInNewContext(read(`${role}/main.js`), ctx);
  await ctx[role === 'letan' ? 'napLich' : 'napViec']();
  await ctx.napSuCo();
  assert.equal(String(get('roleKpiPrimary').textContent), role === 'letan' ? '1' : '3');
  if (role === 'letan') assert.equal(String(get('roleKpiAssigned').textContent), '2');
  assert.equal(String(get('roleKpiIncidents').textContent), '2');
  fail = true;
  await ctx[role === 'letan' ? 'napLich' : 'napViec']();
  await ctx.napSuCo();
  assert.equal(get('roleKpiPrimary').textContent, '—');
  assert.equal(get('roleKpiIncidents').textContent, '—');
});

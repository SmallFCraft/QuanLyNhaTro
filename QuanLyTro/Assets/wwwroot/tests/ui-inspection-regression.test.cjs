const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');

function invoices(month = '') {
  const fields = { 'hoa_don-body': {}, 'inv-month': { value: month } };
  let mounted = false;
  const ctx = { document: { getElementById: id => fields[id], addEventListener() {} },
    window: { bridge: { call: async action => action === 'PHAN_QUYEN_CUA_TOI' ? { vaiTro: 'QuanLy', quyen: [] } : [] },
      AppTables: { get: () => mounted ? { reload() {} } : null, rows() { mounted = true; return {}; }, bind() {} } },
    esc: value => String(value ?? '').replaceAll('<', '&lt;'), fmtMoney: String, toast() {} };
  runInNewContext(read('chutro/js/utils.js'), ctx);
  runInNewContext(read('chutro/js/hoa_don.js'), ctx);
  return { ctx, fields };
}

test('invoice starts at current local month but preserves explicitly cleared filter', async () => {
  const { ctx, fields } = invoices();
  await ctx.loadInvoices();
  assert.equal(fields['inv-month'].value, ctx.currentBillingMonth());
  fields['inv-month'].value = '';
  await ctx.loadInvoices();
  assert.equal(fields['inv-month'].value, '');
  assert.equal(ctx.invoiceFilters().kyCuoc, '');
});

test('invoice preserves selected month and identifies period on each row', async () => {
  const { ctx, fields } = invoices('2026-11');
  await ctx.loadInvoices();
  assert.equal(fields['inv-month'].value, '2026-11');
  assert.match(ctx.invoiceRow({ soPhong: 'M101', kyCuoc: '2026-11' }), /Kỳ: 2026-11/);
  assert.match(ctx.invoiceRow({ soPhong: 'M101', kyCuoc: '<script>' }), /&lt;script>/);
});

test('paid invoice with no payment method says not recorded without guessing', () => {
  const { ctx } = invoices();
  assert.match(ctx.invoiceRow({ trangThai: 'DaThu' }), /Chưa ghi nhận phương thức/);
  assert.equal(ctx.paymentMethodLabel('TienMat'), 'Tiền mặt');
  assert.equal(ctx.paymentMethodLabel('ChuyenKhoan'), 'Chuyển khoản');
});

for (const type of ['NhanPhong', 'ChuyenDen', 'ChuyenDi', 'TraPhong']) {
  test(`residence event ${type} places date in correct arrival or departure column`, () => {
    const ctx = { esc: String, fmtDateOnly: value => value || '—' };
    runInNewContext(read('congan/js/history.js'), ctx);
    const cells = [...ctx.historyRow({ loaiBienDong: type, ngayBienDong: '2026-12-12' }).matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1]);
    const departure = ['ChuyenDi', 'TraPhong'].includes(type);
    assert.equal(cells[3], departure ? '—' : '2026-12-12');
    assert.equal(cells[4], departure ? '2026-12-12' : '—');
  });
}

test('employee invoice count comes only from paged table', () => {
  assert.doesNotMatch(read('nhanvien/index.html'), /Tổng: 0 bản ghi/);
});

test('police statistics navigation has separate pane with unfiltered server totals', async () => {
  assert.match(read('congan/index.html'), /data-police-tab="statistics"/);
  assert.match(read('congan/index.html'), /id="ptab-statistics"/);
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, { hidden: false, textContent: '', innerHTML: '', value: '' }); return nodes.get(id); };
  const calls = [];
  const ctx = { document: { getElementById: get, querySelectorAll: () => [], addEventListener() {} }, esc: String, toast() {},
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data });
      return action === 'PHONG_LAY_TAT_CA' ? [{ trangThai: 'Trong' }, { trangThai: 'DaThue' }] : { summary: { total: 7, registered: 3 } };
    } } } };
  runInNewContext(read('congan/js/main.js'), ctx);
  await ctx.loadPoliceTab('statistics');
  const request = calls.find(c => c.action === 'XUAT_HO_SO_TAM_TRU');
  assert.equal(request?.data.table, true);
  assert.equal(request.data.length, 1);
  assert.equal(request.data.room, undefined);
  assert.equal(get('ptab-statistics').hidden, false);
  assert.match(get('police-statistics-body').innerHTML, />7<\/td>/);
  assert.match(get('police-statistics-body').innerHTML, />3<\/td>/);
  assert.match(get('police-statistics-body').innerHTML, />4<\/td>/);
});

test('document workspace explains missing read permission before requesting protected records', async () => {
  const calls = [], messages = [];
  const window = { bridge: { call: async action => { calls.push(action); return { vaiTro: 'QuanLy', quyen: [] }; } }, toast: message => messages.push(message) };
  const document = { querySelector: () => null, addEventListener() {}, get activeElement() { return null; }, createElement() { throw new Error('must stop before opening unauthorized workspace'); } };
  runInNewContext(read('shared/js/contract-documents.js'), { window, document });
  await window.ContractDocuments.open();
  assert.deepEqual(calls, ['PHAN_QUYEN_CUA_TOI']);
  assert.match(messages.join(' '), /chưa được cấp quyền xem tài liệu hợp đồng/);
});

test('revenue chart host grows with responsive SVG instead of fixed height overflow', () => {
  assert.match(read('chutro/chutro.css'), /#revenueLineChart\s*\{[^}]*height:\s*auto/);
});

test('every entry page declares local favicon', () => {
  for (const page of ['datlich.html', 'auth/index.html', ...['administrator', 'chutro', 'quanly', 'letan', 'nhanvien', 'khachthue', 'congan'].map(role => `${role}/index.html`)]) {
    assert.match(read(page), /rel="icon"[^>]*href="(?:\.\.\/)?assets\/logo\.png"/, page);
  }
});

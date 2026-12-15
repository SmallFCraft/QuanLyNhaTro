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

function ward(rooms, summary) {
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, { hidden: false, textContent: '', innerHTML: '', value: '' }); return nodes.get(id); };
  const calls = [];
  const ctx = { document: { getElementById: get, querySelectorAll: () => [], querySelector: () => null, addEventListener() {} }, toast() {},
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data });
      if (action === 'XUAT_HO_SO_TAM_TRU') return { summary };
      if (action !== 'PHONG_LAY_TAT_CA') throw Error('Yêu cầu ngoài phạm vi');
      if (!data.table) return rooms;
      return { start: data.start, recordsTotal: rooms.length, recordsFiltered: rooms.length, data: rooms.slice(data.start, data.start + data.length) };
    } } } };
  for (const file of ['shared/js/ui.js', 'shared/js/tables.js']) runInNewContext(read(file), ctx);
  ctx.document.addEventListener = (_, fn) => { ctx.initialize = fn; };
  runInNewContext(read('congan/js/main.js'), ctx);
  return { get, calls, ctx, load: () => ctx.loadPoliceTab('statistics') };
}

test('Thống kê phường tổng hợp cả khu qua trang 25, không áp dụng lọc công dân và không lấy toàn bộ hồ sơ', async () => {
  const rooms = Array.from({ length: 25 }, () => ({ khuTroId: 1, tenKhuTro: 'Khu A', trangThai: 'Trong' }));
  rooms.push({ khuTroId: 1, tenKhuTro: 'Khu A', trangThai: 'DaThue' }, { khuTroId: 2, tenKhuTro: 'Khu <B>', trangThai: 'BaoTri' });
  const { get, calls, load } = ward(rooms, { total: 7, registered: 3 });
  get('p-room-filter').value = '123';
  await load();
  const request = calls.find(c => c.action === 'XUAT_HO_SO_TAM_TRU');
  assert.deepEqual({ ...request.data }, { table: true, start: 0, length: 1 });
  assert.equal(get('ptab-statistics').hidden, false);
  assert.equal(get('police-statistics-report').hidden, false);
  assert.deepEqual(calls.filter(c => c.action === 'PHONG_LAY_TAT_CA').map(c => c.data.start), [0, 25]);
  assert.equal(String(get('stat-sites').textContent), '2');
  assert.equal(String(get('stat-residents').textContent), '7');
  assert.match(get('stat-submitted').textContent, /3.*42,9%/);
  assert.match(get('stat-pending').textContent, /4.*57,1%/);
  const cells = id => [...get(id).innerHTML.matchAll(/<t[hd]\b[^>]*>([^<]+)<\//g)].map(m => m[1]);
  assert.deepEqual(cells('police-statistics-body'), ['Khu A', '26', '1', '25', '0', 'Khu &lt;B&gt;', '1', '0', '0', '1']);
  assert.deepEqual(cells('police-statistics-total').slice(1), ['27', '1', '25', '1']);
});

test('Khi tự làm mới Thống kê phường chỉ tải các trang cần thiết, không tải lại danh sách phòng thô', async () => {
  const { ctx, calls, load } = ward([], { total: 0, registered: 0 });
  let refresh;
  ctx.window.location = { search: '' };
  ctx.URLSearchParams = URLSearchParams;
  ctx.renderCitizens = () => {};
  ctx.startAutoRefresh = fn => { refresh = fn; };
  ctx.initialize();
  await load();
  calls.length = 0;
  await refresh();
  assert.deepEqual(calls.map(({ action, data }) => [action, data.table]), [['PHONG_LAY_TAT_CA', true], ['XUAT_HO_SO_TAM_TRU', true]]);
});

test('Kết quả thống kê cũ không thay báo cáo mới hoặc làm danh sách phòng của tab khác bị cũ', async () => {
  const { ctx, load, get } = ward([{ id: 3, khuTroId: 4, tenKhuTro: 'Khu mới', soPhong: '102', trangThai: 'Trong' }], { total: 0, registered: 0 });
  let finish;
  const call = ctx.window.bridge.call;
  ctx.window.bridge.call = () => new Promise(resolve => { finish = resolve; });
  const first = load();
  ctx.window.bridge.call = call;
  await load();
  finish({ start: 0, recordsFiltered: 1, recordsTotal: 1, data: [{ khuTroId: 9, trangThai: 'Trong' }] });
  await first;
  assert.equal(String(get('stat-sites').textContent), '1');
  ctx.syncRoomDropdowns();
  assert.match(get('p-room-filter').innerHTML, /Khu mới · 102/);
  assert.doesNotMatch(get('p-room-filter').innerHTML, /Khu 9/);
});

test('Thống kê phường không tính phần trăm khi chưa có người và không để lại số cũ khi tải lỗi', async () => {
  const { get, ctx, load } = ward([], { total: 0, registered: 0 });
  await load();
  assert.match(get('police-statistics-body').innerHTML, /Chưa có phòng/);
  assert.equal(String(get('stat-sites').textContent), '0');
  for (const id of ['stat-submitted', 'stat-pending']) assert.equal(get(id).textContent, '0 (—)');
  ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
  await load();
  assert.equal(get('police-statistics-report').hidden, true);
  assert.match(get('police-statistics-status').textContent, /Mất kết nối/);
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

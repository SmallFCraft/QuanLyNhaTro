const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const source = file => readFileSync(join(__dirname, '..', file), 'utf8');

function shell(role, call) {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, { id, hidden: false, textContent: '', innerHTML: '', value: '', querySelector() { return this; }, querySelectorAll: () => [], classList: { toggle() {}, remove() {} } });
    return elements.get(id);
  };
  const ctx = { document: { getElementById: get, querySelectorAll: () => [], addEventListener() {} }, window: { bridge: { call } }, esc: s => String(s ?? ''), fmtDate: String, toast() {}, console };
  ctx.window.AppTables = require(role === 'letan' ? './reception-schedule-harness.cjs' : './incident-table-harness.cjs')(ctx);
  runInNewContext(source(`${role}/main.js`), ctx);
  return { ctx, get };
}

for (const [role, loader, tab] of [['letan', 'loadLeTanTab', 'schedule'], ['nhanvien', 'loadNhanVienTab', 'tasks']]) {
  test(`${role}: tab loader delegates loading to the table adapter`, async () => {
    let release, requests = 0;
    const pending = new Promise(resolve => { release = resolve; });
    const { ctx, get } = shell(role, () => { requests++; return pending; });
    await ctx[loader](tab);
    assert.equal(requests, 1, 'table starts one request without a full preload');
    const target = get(role === 'letan' ? 'ltab-lich' : 'ntab-viec');
    assert.doesNotMatch(target.innerHTML, /Khách kiểm thử/);
    release([{ id: 7, trangThai: 'ChoDuyet', hoTen: 'Khách kiểm thử' }]);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(target.innerHTML, /Khách kiểm thử/);
  });

  test(`${role}: failed loads replace loading or stale actions with an error`, async () => {
    const { ctx, get } = shell(role, async () => { throw Error('Mất kết nối máy chủ'); });
    await ctx[loader](tab);
    const html = get(role === 'letan' ? 'ltab-lich' : 'ntab-viec').innerHTML;
    assert.match(html, /Mất kết nối máy chủ/);
    assert.doesNotMatch(html, /onclick="(?:duyetLich|nhanViec)/);
  });
}

test('Shell tải đúng phiên bản script đã sửa, không dùng bản cache cũ', () => {
  // WebView2 giữ cache theo profile; script đổi nội dung mà không đổi ?v= thì client cũ vẫn chạy bản cũ.
  const version = (role, file) => source(`${role}/index.html`).match(new RegExp(`${file.replace('.', '\\.')}\\?v=(\\d+)"`))?.[1];
  assert.ok(Number(version('letan', 'main.js')) > 7, 'letan/main.js đổi luồng dẫn xem');
  assert.ok(Number(version('nhanvien', 'main.js')) > 8, 'nhanvien/main.js bỏ nút nhận việc');
  assert.ok(Number(version('quanly', 'rental-workflow.js')) > 3, 'quanly: rental-workflow.js thêm nút dẫn xem');
  assert.doesNotMatch(source('chutro/index.html'), /src="[^"]*rental-workflow\.js/);
});

test('Receptionist sees assigned employee, site, and can reject an approved appointment', async () => {
  const { ctx, get } = shell('letan', async action => action === 'LICH_KIEM_TRA_LAY'
    ? [{ id: 7, soPhong: '101', tenKhu: 'Khu B', trangThai: 'DaDuyet', nhanVienId: 4, nhanVienTen: 'Người được giao', thoiGian: '2026-12-10T09:00:00' }]
    : [{ id: 4, hoTen: 'Người được giao', chuyenMon: 'KyThuat' }]);
  await ctx.napLich();
  await ctx.locLich('DaDuyet');
  const html = get('ltab-lich').innerHTML;
  assert.match(html, /Khu B/);
  assert.match(html, /Người được giao/);
  assert.match(html, /tuChoiLich\(7\)/);
  assert.match(html, /<td data-label="Thao tác">/);
  assert.doesNotMatch(html, /<select/);
});

test('Lễ tân dùng một bảng lịch, không gắn bảng tiếp nhận thuê riêng', () => {
  const html = source('letan/index.html');
  assert.doesNotMatch(html, /id="rental-workflow"|src="[^\"]*rental-workflow\.js/);
  assert.match(html, /id="ltab-lich"/);
});

test('Lễ tân chỉ chuyển lịch đã xem xong và chưa chuyển, dùng ID đặt lịch không phải ID công việc', async () => {
  const rows = [
    { id: 7, datLichId: 42, trangThai: 'HoanThanh', daChuyenThue: false },
    { id: 8, datLichId: 43, trangThai: 'DangLam', daChuyenThue: false },
    { id: 9, datLichId: 44, trangThai: 'HoanThanh', daChuyenThue: true },
    { id: 10, datLichId: null, trangThai: 'HoanThanh', daChuyenThue: false },
  ].map(r => ({ ...r, thoiGian: '2026-12-10T09:00:00', hoTen: 'Khách', tenKhu: 'Khu B', soPhong: '101', ketQua: 'Đã xem phòng' }));
  const calls = [];
  const { ctx, get } = shell('letan', async (action, data) => {
    calls.push({ action, data });
    if (action === 'LICH_KIEM_TRA_LAY') return rows;
    if (action === 'DAT_LICH_CHUYEN_THUE') rows[0].daChuyenThue = true;
    return [];
  });
  await ctx.napLich();
  await ctx.locLich('tong');
  const html = get('ltab-lich').innerHTML;
  const handlers = [...html.matchAll(/onclick="(chuyenThue\([^\"]+\))"/g)].map(m => m[1]);
  assert.equal(handlers.length, 1);
  assert.match(handlers[0], /42/);
  assert.match(html, /Đã chuyển quản lý/);
  ctx.confirmDialog = async () => false;
  await ctx.chuyenThue(42);
  assert.equal(calls.filter(c => c.action === 'DAT_LICH_CHUYEN_THUE').length, 0);
  ctx.confirmDialog = async () => true;
  await ctx.chuyenThue(42);
  const sent = calls.find(c => c.action === 'DAT_LICH_CHUYEN_THUE');
  assert.equal(sent.data.datLichId, 42);
  assert.doesNotMatch(get('ltab-lich').innerHTML, /onclick="chuyenThue\(/);
});

test('Nhân viên thấy từng lịch được giao, kể cả nhiều lịch cùng phòng', async () => {
  const { ctx, get } = shell('nhanvien', async () => [
    { id: 7, phongId: 9, trangThai: 'HoanThanh', hoTen: 'Khách riêng', soDienThoai: '0909999999', ketQua: 'Đồng ý thuê', tenKhu: 'Khu A', soPhong: '101' },
    { id: 8, phongId: 9, tenKhu: 'Khu A', soPhong: '101' }
  ]);
  await ctx.napViec();
  const html = get('ntab-viec').innerHTML;
  assert.match(html, /Khu A/);
  assert.match(html, /Phụ trách kỹ thuật/);
  assert.match(html, /Khách riêng|0909999999|Đồng ý thuê|Đã xem phòng/);
  assert.doesNotMatch(html, /onclick="(?:nhanViec|hoanThanhViec)/);
  assert.equal(get('cnt-viec').textContent, '2');
});

test('Nhân viên ghi kết quả buổi xem, lễ tân không còn thao tác này', async () => {
  const { ctx } = shell('nhanvien', async () => []);
  let modal;
  ctx.openModal = value => { modal = value; };
  ctx.hoanThanhViec(7);
  const result = modal.fields.find(field => field.name === 'ketQua');
  assert.equal(result.type, 'textarea');
  assert.equal(result.required, true);
  assert.equal(typeof shell('letan', async () => []).ctx.hoanThanhViec, 'undefined');
});

test('Role shells enable shared icons and put the page heading before rental intake', () => {
  for (const role of ['chutro', 'quanly', 'letan', 'nhanvien', 'congan', 'khachthue']) {
    assert.match(source(`${role}/index.html`), /<body[^>]*class="[^"]*\bglass-role-compat\b/, role);
  }
  const quanLyHtml = source('quanly/index.html');
  assert.ok(quanLyHtml.indexOf('class="page-header"') < quanLyHtml.indexOf('id="rental-workflow"'), 'quanly');
});

test('Rental intake groups its title, description and refresh in the card header', async () => {
  const host = { dataset: { role: 'LeTan' }, innerHTML: '' };
  const ctx = { document: { getElementById: () => host, addEventListener() {} }, window: { bridge: { call: async () => [] } } };
  const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(source('shared/js/rental-workflow.js'), ctx);
  await ctx.window.RentalWorkflow.load();
    await ctx.window.AppTables.get(rentalBody)?.ready;
  assert.match(host.innerHTML, /class="card-header"><div><h2 class="card-title">/);
  assert.match(host.innerHTML, /class="page-subtitle"/);
  assert.match(host.innerHTML, /data-rental="refresh">[^<]*<\/button><\/div><div class="table-wrap">/);
});

test('Manager dashboard has its own vertical scroll area', () => {
  assert.match(source('quanly/quanly.css'), /\.shell-main\s*>\s*main\.content\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
});

test('Staff tasks and incident choices identify the site as well as room number', async () => {
  const { ctx, get } = shell('nhanvien', async action => action === 'LICH_KIEM_TRA_CUA_TOI'
    ? [{ id: 1, phongId: 9, soPhong: '101', tenKhu: 'Khu B', trangThai: 'DaDuyet', thoiGian: '2026-12-10T09:00:00' }] : []);
  let modal;
  ctx.openModal = value => { modal = value; };
  await ctx.napViec();
  assert.match(get('ntab-viec').innerHTML, /Khu B/);
  await ctx.openStaffIssueModal();
  assert.match(modal.fields[0].options[0].label, /Khu B.*101/);
});

test('History CSV sends the same room and event filters as the visible preview', async () => {
  const calls = [];
  const fields = { 'p-from': { value: '2026-12-01' }, 'p-to': { value: '2026-12-10' }, 'p-hist-room': { value: '101' }, 'p-hist-type': { value: 'TraPhong' } };
  const ctx = {
    document: { getElementById: id => fields[id], querySelector: () => null, createElement: () => ({ click() {} }) },
    window: { bridge: { call: async (action, data) => { calls.push({ action, ...data }); return []; } } },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, Blob: class {}, toast() {}, alertDialog() {},
  };
  runInNewContext(source('congan/js/history.js'), ctx);
  const filters = ctx.historyFilters();
  await ctx.exportHistory();
  assert.deepEqual(calls[0], { action: 'LICH_SU_CU_TRU_LAY', ...filters });
  assert.equal(calls[0].soPhong, '101');
  assert.equal(calls[0].loaiBienDong, 'TraPhong');
});

test('Auto-refresh pauses for either modal family, including focus on a dialog button', async () => {
  let tick, calls = 0, modal = '#appModal.open';
  const ctx = {
    document: {
      hidden: false, activeElement: { tagName: 'BUTTON' }, addEventListener() {},
      querySelector: selector => modal && selector.split(',').map(s => s.trim()).includes(modal) ? {} : null,
    },
    window: {}, setInterval: fn => { tick = fn; },
  };
  runInNewContext(source('shared/js/ui.js'), ctx);
  ctx.startAutoRefresh(async () => { calls++; });
  await tick();
  assert.equal(calls, 0, 'UIChrome dialog must pause refresh even when no input is focused');
  modal = '#modal-root .modal-back';
  await tick();
  assert.equal(calls, 0);
  modal = null;
  await tick();
  assert.equal(calls, 1, 'refresh resumes after the dialog closes');
});

test('Shared form blocks overlapping submits and exposes dialog semantics', async () => {
  const handlers = {};
  const button = { disabled: false, focus() {} };
  const nodes = { '[data-cancel]': { addEventListener() {}, focus() {} }, 'button[type="submit"]': button, 'form': { querySelectorAll: () => [], addEventListener: (type, fn) => { handlers[type] = fn; } } };
  let html = '', calls = 0, release;
  const back = { set innerHTML(value) { html = value; }, get innerHTML() { return html; }, className: '', addEventListener() {}, remove() {}, querySelector: selector => nodes[selector] || null, querySelectorAll: () => [nodes['[data-cancel]'], button] };
  const ctx = { document: { getElementById: () => ({ appendChild() {} }), createElement: () => back, activeElement: null, addEventListener() {}, removeEventListener() {} }, window: {}, FormData: class { forEach() {} }, setTimeout };
  runInNewContext(source('shared/js/ui.js'), ctx);
  ctx.openModal({ title: 'Báo sự cố', fields: [], onSubmit: () => { calls++; return new Promise(resolve => { release = resolve; }); } });
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  const event = { preventDefault() {}, target: nodes.form };
  const first = handlers.submit(event);
  const second = handlers.submit(event);
  assert.equal(calls, 1, 'one pending submit must produce only one operation');
  assert.equal(button.disabled, true);
  release();
  await Promise.all([first, second]);
});

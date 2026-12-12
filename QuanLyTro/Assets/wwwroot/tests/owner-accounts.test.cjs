const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const source = readFileSync(join(root, 'chutro/js/tai_khoan.js'), 'utf8');

const ROLE_LABELS = { ChuTro: 'Chủ trọ', QuanLy: 'Quản lý', LeTan: 'Lễ tân', NhanVien: 'Nhân viên', CongAn: 'Công an', KhachThue: 'Khách thuê' };
const staff = [
  { id: 1, vaiTro: 'ChuTro', hoTen: 'Chủ <A>', tenDangNhap: 'owner' },
  { id: 2, vaiTro: 'QuanLy', hoTen: 'Quản lý B', tenDangNhap: 'manager', khuTroId: 7 },
  { id: 3, vaiTro: 'NhanVien', hoTen: 'Nhân viên C', tenDangNhap: 'staff', chuyenMon: 'KyThuat' },
  { id: 4, vaiTro: 'LeTan', hoTen: 'Lễ tân D', tenDangNhap: 'reception' },
  { id: 5, vaiTro: 'CongAn', hoTen: 'Công an E', tenDangNhap: 'police' },
  { id: 6, vaiTro: 'KhachThue', hoTen: 'Khách thuê không lặp', tenDangNhap: 'tenant' },
];

// Máy chủ giả lập: loại Khách thuê, lọc từ khóa trên tên đăng nhập/họ tên/nhãn vai trò, rồi cắt trang.
function staffPage(rows, data) {
  let matched = data === undefined ? rows : rows.filter(a => a.vaiTro !== 'KhachThue');
  const unfilteredTotal = matched.length;
  const kw = (data?.search || data?.keyword || '').toLowerCase();
  if (kw) matched = matched.filter(a => `${a.tenDangNhap} ${a.hoTen} ${ROLE_LABELS[a.vaiTro] || ''}`.toLowerCase().includes(kw));
  const page = data?.table ? data.start / 25 + 1 : data?.page || 1, pageSize = data?.length || data?.pageSize || 100;
  return { page, pageSize, total: matched.length, unfilteredTotal,
    rows: matched.slice((page - 1) * pageSize, page * pageSize) };
}

function screen(rows = staff) {
  const els = { 'account-body': { innerHTML: '' }, 'account-count': {}, 'account-search': { value: '' } };
  const ctx = { document: { addEventListener() {}, getElementById: id => els[id] ?? null },
    window: { bridge: { call: async (action, data) => action === 'TAI_KHOAN_LAY_TAT_CA' ? staffPage(rows, data)
      : [{ id: 7, tenKhuTro: 'Khu A' }] } },
    escapeHtml: v => String(v ?? '').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    UIChrome: { openModal() {}, closeModal() {}, showToast() {} } };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  runInNewContext(source, ctx);
  return { ctx, els };
}

test('Bảng Staff không lặp tài khoản khách thuê và tìm được nhãn vai trò tiếng Việt', async () => {
  const { ctx, els } = screen();
  const calls = [];
  const call = ctx.window.bridge.call;
  ctx.window.bridge.call = (action, data) => { calls.push({ action, data }); return call(action, data); };
  await ctx.loadAccounts();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.find(c => c.action === 'TAI_KHOAN_LAY_TAT_CA').data.table, true);
  assert.doesNotMatch(els['account-body'].innerHTML, /Khách thuê không lặp/);
  assert.match(els['account-body'].innerHTML, /Chủ &lt;A&gt;/);
  assert.match(els['account-body'].innerHTML, /Công an E/);
  assert.match(els['account-body'].innerHTML, /Lễ tân D/);
  assert.equal(els['account-count'].textContent, '5');
  els['account-search'].value = 'quản lý';
  await ctx.loadStaffPage(); await new Promise(resolve => setImmediate(resolve)); // tìm kiếm chạy ở máy chủ theo nhãn vai trò
  assert.match(els['account-body'].innerHTML, /Quản lý B/);
  assert.doesNotMatch(els['account-body'].innerHTML, /Lễ tân D/);
  assert.doesNotMatch(els['account-body'].innerHTML, /Nhân viên C/);
  assert.equal(els['account-count'].textContent, '1/5');
});

test('Mục đóng thì không dựng dòng; mở ra phân trang 25 dòng và chuyển trang được', async () => {
  const accounts = Array.from({ length: 250 }, (_, i) => ({ id: i + 1, vaiTro: 'NhanVien', hoTen: 'NV ' + i, tenDangNhap: 'u' + i }));
  const els = { 'account-body': { innerHTML: '' }, 'account-count': {}, 'account-search': { value: '' },
    'group-staff': { open: false, addEventListener() {} } };
  const ctx = { document: { addEventListener() {}, getElementById: id => els[id] ?? null },
    window: { bridge: { call: async (action, data) => action === 'TAI_KHOAN_LAY_TAT_CA' ? staffPage(accounts, data) : [] } },
    escapeHtml: v => String(v ?? ''), UIChrome: { openModal() {}, closeModal() {}, showToast() {} } };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  runInNewContext(source, ctx);
  await ctx.loadAccounts();
  assert.match(els['account-body'].innerHTML, /Nhấn để mở danh sách/);
  els['group-staff'].open = true;
  ctx.renderAccounts();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((els['account-body'].innerHTML.match(/<tr/g) || []).length, 25, '25 dòng, bộ phân trang nằm ngoài tbody');
  assert.doesNotMatch(els['account-body'].innerHTML, /class="pager"/);
  await ctx.window.AppTables.get(els['account-body']).api.page(9).draw('page');
  assert.equal((els['account-body'].innerHTML.match(/<tr/g) || []).length, 25);
  assert.match(els['account-body'].innerHTML, /NV 249/);
});

test('Tìm kiếm ngay khi mở trang vẫn giữ khu trọ để sửa quản lý không gỡ nhầm', async () => {
  const els = { 'account-body': { innerHTML: '' }, 'account-count': {}, 'account-search': { value: '' },
    'group-staff': { open: true, addEventListener() {} } };
  const siteCalls = [];
  let modalHtml = '';
  const ctx = { document: { addEventListener() {}, getElementById: id => els[id] ?? null },
    window: { bridge: { call: async (action, data) => action === 'TAI_KHOAN_LAY_TAT_CA' ? staffPage(staff, data)
      : new Promise(resolve => siteCalls.push(() => resolve([{ id: 7, tenKhuTro: 'Khu A' }]))) } },
    escapeHtml: v => String(v ?? ''),
    UIChrome: { openModal: (title, html) => { modalHtml = html; }, closeModal() {}, showToast() {} } };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  runInNewContext(source, ctx);
  const initial = ctx.loadAccounts();
  els['account-search'].value = 'manager';
  const search = ctx.loadStaffPage(); // lượt tải đầu bị thay thế trước khi kịp trả khu trọ
  siteCalls.forEach(release => release());
  await Promise.all([initial, search]);
  assert.equal(runInNewContext('_sites.map(s => s.tenKhuTro).join()', ctx), 'Khu A');
  ctx.editAccount(2);
  assert.match(modalHtml, /<option value="7" selected>/);
});

test('Màn hình tài khoản: Staff một khối, Người thuê một khối chứa bộ lọc và hai bảng', () => {
  const html = readFileSync(join(root, 'chutro/index.html'), 'utf8');
  const pane = html.slice(html.indexOf('<div id="tab-tai_khoan"'), html.indexOf('<!-- PERMS'));
  assert.equal((pane.match(/<table\b/g) || []).length, 3, 'vẫn đủ ba bảng riêng');
  for (const id of ['staff-accounts-title', 'tenant-active-title', 'tenant-pending-title']) {
    assert.match(pane, new RegExp(`<section[^>]*aria-labelledby="${id}"`));
  }
  // Bộ lọc và hai bảng người thuê phải nằm chung một khối có tên, không đứng lửng giữa Staff và Đã thuê.
  const tenantStart = pane.indexOf('aria-labelledby="tenant-accounts-title"');
  const tenantEnd = pane.indexOf('</section>', pane.indexOf('id="group-pending"'));
  const tenantCard = pane.slice(tenantStart, tenantEnd);
  for (const part of ['id="tenant-room"', 'id="tenant-residence"', 'id="tenant-search"', 'id="group-active"', 'id="group-pending"']) {
    assert.ok(tenantCard.includes(part), part);
  }
  assert.doesNotMatch(tenantCard, /id="account-search"|id="group-staff"|addTenant\(/);
  assert.ok(tenantStart > pane.indexOf('id="group-staff"'), 'khối Staff đứng trước khối Người thuê');
  assert.ok(pane.indexOf('id="group-active"') < pane.indexOf('id="group-pending"'));
  assert.match(pane, /Staff/);
  assert.doesNotMatch(pane, /toolbar-note/, 'ghi chú mật khẩu đã nằm trong form thêm người thuê');
  assert.doesNotMatch(html, /src="js\/khach_thue\.js\?v=/);
});

test('Create form offers employee separately from reception', () => {
  const { ctx } = screen();
  let modal;
  ctx.openModal = options => { modal = options; };
  ctx.addStaffAccount();
  assert.deepEqual(Array.from(modal.fields.find(f => f.name === 'vaiTro').options, o => o.value), ['QuanLy', 'LeTan', 'NhanVien']);
});

test('Edit form keeps the existing employee role selected', async () => {
  const { ctx } = screen();
  let html;
  ctx.UIChrome.openModal = (_title, content) => { html = content; };
  runInNewContext('_accounts = [{ id: 3, hoTen: "Employee", vaiTro: "NhanVien", chuyenMon: "KyThuat" }]', ctx);
  await ctx.editAccount(3);
  assert.match(html, /<option value="NhanVien" selected>/);
});

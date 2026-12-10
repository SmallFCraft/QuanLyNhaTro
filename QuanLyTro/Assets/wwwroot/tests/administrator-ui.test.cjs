const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');

function admin() {
  const nodes = new Map();
  let ready;
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { value: '', hidden: false, listeners: {}, addEventListener(type, handler) { this.listeners[type] = handler; }, focus() {}, querySelector: () => null });
    return nodes.get(id);
  };
  const calls = [];
  let modal;
  const ctx = { document: { getElementById: get, addEventListener(type, handler) { if (type === 'DOMContentLoaded') ready = handler; }, querySelectorAll: () => [] },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data }); return { rows: [{ id: 9, tenDangNhap: 'staff', hoTen: '<Staff>', vaiTro: 'NhanVien', chuyenMon: 'KyThuat' }], page: 1, total: 1 }; } } },
    esc: s => String(s ?? '').replaceAll('<', '&lt;'), openModal: value => { modal = value; }, confirmDialog: async () => true,
    stopNhatKyAutoRefresh() {}, startNhatKyAutoRefresh() {}, loadNhatKy: async () => {}, loadPerms: async () => {}, loadCaiDat: async () => {} };
  runInNewContext(read('administrator/admin.js'), ctx);
  return { ctx, get, calls, modal: () => modal, start: () => ready() };
}

test('Administrator loads real bridge adapter and modal helpers before business scripts', () => {
  const html = read('administrator/index.html');
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1].split("?")[0]);
  for (const script of scripts) assert.ok(existsSync(join(root, 'administrator', script)), script);
  assert.ok(scripts.indexOf('../shared/js/chrome.js') > scripts.indexOf('../shared/js/bridge.js'));
  assert.ok(scripts.indexOf('../shared/js/ui.js') < scripts.indexOf('admin.js'));
  assert.match(html, /class="app-shell"/);
  assert.match(html, /class="sidebar"/);
  assert.match(html, /class="userbar"/);
  assert.match(html, /class="legacy-panes"/);
  assert.doesNotMatch(read('administrator/admin.css'), /--admin-(?:bg|surface|text|accent)/);
  const ctx = { window: {}, MutationObserver: class { observe() {} }, document: { addEventListener() {}, querySelectorAll: () => [] } };
  for (const path of scripts.filter(s => s.includes('/shared/'))) runInNewContext(read('administrator/' + path), ctx);
  assert.equal(typeof ctx.window.bridge.call, 'function');
  assert.equal(typeof ctx.openModal, 'function');
});

test('Administrator startup distinguishes first account, login and unavailable server', async () => {
  const view = admin();
  let required = true;
  view.ctx.window.bridge.call = async () => ({ ready: true, required });
  await view.ctx.checkAdminStatus();
  assert.equal(view.get('login-title').textContent, 'Tạo Administrator đầu tiên');
  assert.match(view.get('login-description').textContent, /không tạo lại CSDL/);
  assert.equal(view.get('confirmation-field').hidden, false);
  assert.equal(view.get('password').autocomplete, 'new-password');
  assert.equal(view.get('login-submit').disabled, false);
  required = false;
  await view.ctx.checkAdminStatus();
  assert.equal(view.get('login-title').textContent, 'Đăng nhập Administrator');
  assert.equal(view.get('confirmation-field').hidden, true);
  assert.equal(view.get('password').autocomplete, 'current-password');
  view.ctx.window.bridge.call = async () => ({ ready: false, message: 'Không kết nối được CSDL.' });
  await view.ctx.checkAdminStatus();
  assert.equal(view.get('login-submit').disabled, true);
  view.ctx.window.bridge.call = async () => { throw new Error('Server đang khởi động.'); };
  await view.ctx.checkAdminStatus();
  assert.equal(view.get('login-submit').disabled, true);
  assert.equal(view.get('confirmation-field').hidden, true);
  assert.equal(view.get('login-error').textContent, 'Server đang khởi động.');
});

test('Creating the first Administrator never logs in while the server status is unavailable', async () => {
  const view = admin();
  let created = false;
  view.ctx.window.bridge.call = async action => {
    view.calls.push({ action });
    if (action === 'ADMIN_SETUP') { created = true; return { ok: true }; }
    if (action === 'ADMIN_SETUP_STATUS') return created
      ? { ready: false, message: 'Server đã dừng.' }
      : { ready: true, required: true };
    return {};
  };
  view.start();
  await view.ctx.checkAdminStatus();
  await view.get('login-form').listeners.submit({ preventDefault() {} });
  assert.ok(created);
  assert.equal(view.calls.filter(c => c.action === 'DANG_NHAP').length, 0);
  assert.equal(view.get('login-submit').disabled, true);
});

test('Administrator initializes without a connection status footer', async () => {
  const view = admin();
  const get = view.ctx.document.getElementById;
  view.ctx.document.getElementById = id => ['server-state', 'retry-status'].includes(id) ? null : get(id);
  view.ctx.window.bridge.call = async () => ({ ready: true, required: true });
  await view.ctx.checkAdminStatus();
  view.start();
  await view.ctx.checkAdminStatus();
  assert.equal(view.get('login-submit').disabled, false);
  assert.equal(view.get('confirmation-field').hidden, false);
  assert.doesNotMatch(read('administrator/index.html'), /id="(?:server-state|retry-status)"/);
});

test('Admin account form preserves specialty and permits creation of the owner', async () => {
  const view = admin();
  view.ctx.adminAccountForm();
  assert.ok(view.modal().fields.find(f => f.name === 'vaiTro').options.some(o => o.value === 'ChuTro'));
  await view.ctx.loadAdminAccounts();
  assert.match(view.get('admin-accounts').innerHTML, /&lt;Staff>/);
  view.ctx.adminAccountForm({ id: 9, vaiTro: 'NhanVien', chuyenMon: 'KyThuat' });
  assert.equal(view.modal().fields.find(f => f.name === 'chuyenMon')?.value, 'KyThuat');
  assert.ok(!view.modal().fields.find(f => f.name === 'vaiTro').options.some(o => o.value === 'ChuTro'));
});

test('Landlord has oversight, not technical administration or daily write controls', () => {
  const html = read('chutro/index.html');
  assert.match(html, /<body[^>]*data-role="ChuTro"/);
  assert.doesNotMatch(html, /data-tab="(?:perms|cai_dat|nhat_ky)"|id="tab-(?:perms|cai_dat|nhat_ky)"/);
  assert.doesNotMatch(html, /onclick="(?:addRoom|editSelectedRoom|deleteSelectedRoom|createContract|addTenant|themNguoiOChung|xoaNguoiOChung|renewContract|recordDeposit|resendTerms|showContractQr)\(/);
  assert.doesNotMatch(html, /id="rental-workflow"|src="[^\"]*rental-workflow\.js/);
  assert.match(html, /onclick="addStaffAccount\(/);
});

test('Cash collection stays exclusive to reception even with a stale permission grant', async () => {
  for (const role of ['ChuTro', 'QuanLy', 'Administrator', 'LeTan']) {
    const ctx = { document: { addEventListener() {} }, window: { bridge: { call: async () => ({ vaiTro: role, quyen: ['HOA_DON_THANH_TOAN'] }) } } };
    runInNewContext(read('chutro/js/hoa_don.js'), ctx);
    await ctx.initInvoiceRole();
    assert.equal(ctx.canPayInvoice(), role === 'LeTan', role);
  }
});

test('Landlord sees tenant documents without tenant account mutation buttons', () => {
  const ctx = { document: { body: { dataset: { role: 'ChuTro' } }, getElementById: () => null }, esc: String, fmtDateOnly: String, tenantStatusTag: () => '' };
  runInNewContext(read('chutro/js/tai_khoan.js'), ctx);
  const html = ctx.tenantRow({ id: 1, phongId: 2, biKhoa: false });
  assert.match(html, /openTenantDocs/);
  assert.doesNotMatch(html, /(?:editTenant|moveTenant|checkoutTenant|deleteTenant|resetTenantPassword|lockAccount)\(/);
});

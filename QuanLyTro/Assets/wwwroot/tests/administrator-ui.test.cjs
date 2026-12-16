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
    if (!nodes.has(id)) nodes.set(id, { value: '', hidden: ['workspace', 'logout'].includes(id), classList: { remove() {} }, listeners: {}, addEventListener(type, handler) { this.listeners[type] = handler; }, focus() {}, querySelector: () => null });
    return nodes.get(id);
  };
  const calls = [];
  const emailLoads = [], emailResets = [];
  let modal;
  const ctx = { document: { getElementById: get, addEventListener(type, handler) { if (type === 'DOMContentLoaded') ready = handler; }, querySelectorAll: () => [] },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data }); return { rows: [{ id: 9, tenDangNhap: 'staff', hoTen: '<Staff>', vaiTro: 'NhanVien', chuyenMon: 'KyThuat' }], page: 1, total: 1 }; } } },
    esc: s => String(s ?? '').replaceAll('<', '&lt;'), openModal: value => { modal = value; }, confirmDialog: async () => true, toast() {},
    stopNhatKyAutoRefresh() {}, startNhatKyAutoRefresh() {}, loadNhatKy: async () => {}, loadPerms: async () => {}, loadCaiDat: async () => {},
    loadCauHinhEmail: async () => { emailLoads.push(1); }, resetCauHinhEmail() { emailResets.push(1); } };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  runInNewContext(read('administrator/admin.js'), ctx);
  const load = ctx.loadAdminAccounts;
  ctx.loadAdminAccounts = async () => { await load(); await ctx.window.AppTables.get(get('admin-accounts'))?.ready; };
  return { ctx, get, calls, modal: () => modal, start: () => ready(), emailLoads, emailResets };
}

test('Administrator loads real bridge adapter and modal helpers before business scripts', () => {
  const html = read('administrator/index.html');
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1].split("?")[0]);
  for (const script of scripts) assert.ok(existsSync(join(root, 'administrator', script)), script);
  assert.ok(scripts.indexOf('../shared/js/app-shell.js') > scripts.indexOf('../shared/js/bridge.js'));
  assert.ok(scripts.indexOf('../shared/js/ui.js') < scripts.indexOf('admin.js'));
  assert.match(html, /class="app-shell"/);
  assert.match(html, /class="sidebar"/);
  assert.match(html, /class="userbar"/);
  assert.match(html, /class="legacy-panes"/);
  assert.doesNotMatch(read('administrator/admin.css'), /--admin-(?:bg|surface|text|accent)/);
  const ctx = { window: {}, MutationObserver: class { observe() {} }, document: { addEventListener() {}, querySelectorAll: () => [] } };
  for (const path of scripts.filter(s => s.includes('/shared/') && !s.includes('/vendor/'))) runInNewContext(read('administrator/' + path), ctx);
  assert.equal(typeof ctx.window.bridge.call, 'function');
  assert.equal(typeof ctx.openModal, 'function');
});

test('Administrator destroys the account table and clears cached accounts on logout', async () => {
  const view = admin();
  await view.start();
  await view.ctx.loadAdminAccounts();
  assert.ok(view.ctx.window.AppTables.get(view.get('admin-accounts')));
  await view.get('logout').listeners.click();
  assert.equal(view.ctx.window.AppTables.get(view.get('admin-accounts')), undefined);
  assert.equal(runInNewContext('adminAccounts.length', view.ctx), 0);
  assert.equal(view.get('admin-accounts').innerHTML, '');
});

test('Administrator opens the email pane and clears the typed SMTP password on logout', async () => {
  const view = admin();
  await view.start();
  const panes = ['tab-email', 'tab-cai_dat', 'tab-nhat_ky', 'tab-accounts', 'tab-perms'].map(id => Object.assign(view.get(id), { id }));
  view.ctx.document.querySelectorAll = selector => selector.includes('#admin-panes') ? panes : [];
  await view.ctx.selectAdminPane('email');
  assert.equal(view.emailLoads.length, 1, 'Mở pane SMTP phải nạp cấu hình');
  assert.deepEqual(panes.map(pane => pane.hidden), [false, true, true, true, true]);
  await view.get('logout').listeners.click();
  assert.equal(view.emailResets.length, 1, 'Đăng xuất phải xoá ô mật khẩu SMTP');
});

test('Administrator still clears the SMTP pane when the logout request fails', async () => {
  const view = admin();
  await view.start();
  view.ctx.window.bridge.call = async action => {
    if (action === 'DANG_XUAT') throw new Error('Mất kết nối server.');
    return {};
  };
  await view.get('logout').listeners.click();
  assert.equal(view.emailResets.length, 1, 'Đăng xuất lỗi vẫn phải xoá ô mật khẩu SMTP và trạng thái bật/tắt');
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

test('Reload restores a verified Administrator session, but not after logout', async () => {
  let signedIn = true;
  const actions = [];
  const call = async action => {
    actions.push(action);
    if (action === 'ADMIN_SETUP_STATUS') return { ready: true, required: false };
    if (action === 'DANG_XUAT') { signedIn = false; return; }
    assert.equal(action, 'PHAN_QUYEN_CUA_TOI');
    if (!signedIn) throw new Error('Phiên không hợp lệ');
    return { vaiTro: 'Administrator' };
  };
  const view = admin();
  view.ctx.window.bridge.call = call;
  await view.start();
  assert.equal(view.get('workspace').hidden, false);
  assert.equal(view.get('login-panel').hidden, true);
  assert.equal(view.get('logout').hidden, false);
  const reloaded = admin();
  reloaded.ctx.window.bridge.call = call;
  await reloaded.start();
  assert.equal(reloaded.get('workspace').hidden, false);
  assert.equal(reloaded.get('login-panel').hidden, true);
  await reloaded.get('logout').listeners.click();
  assert.equal(reloaded.get('workspace').hidden, true);

  const loggedOut = admin();
  loggedOut.ctx.window.bridge.call = call;
  await loggedOut.start();
  assert.equal(loggedOut.get('workspace').hidden, true);
  assert.equal(loggedOut.get('login-panel').hidden, false);
  assert.equal(loggedOut.get('login-submit').disabled, false);
  assert.deepEqual(actions, ['ADMIN_SETUP_STATUS', 'PHAN_QUYEN_CUA_TOI', 'ADMIN_SETUP_STATUS', 'PHAN_QUYEN_CUA_TOI', 'DANG_XUAT', 'ADMIN_SETUP_STATUS', 'PHAN_QUYEN_CUA_TOI']);
});

test('Reload keeps the workspace hidden until the Administrator role is verified', async () => {
  const view = admin();
  let resolvePermissions;
  view.ctx.window.bridge.call = async action => action === 'ADMIN_SETUP_STATUS'
    ? { ready: true, required: false }
    : new Promise(resolve => { resolvePermissions = resolve; });
  const starting = view.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.get('login-submit').disabled, true);
  assert.equal(view.get('workspace').hidden, true);
  resolvePermissions({ vaiTro: 'ChuTro' });
  await starting;
  assert.equal(view.get('workspace').hidden, true);
  assert.equal(view.get('login-submit').disabled, false);
});

test('Session probe failures and non-Administrator responses leave normal login available', async () => {
  for (const permissions of [null, {}, { vaiTro: 'QuanLy' }, new Error('Phiên đã bị thu hồi')]) {
    const view = admin();
    view.ctx.window.bridge.call = async action => {
      view.calls.push({ action });
      if (action === 'ADMIN_SETUP_STATUS') return { ready: true, required: false };
      if (action === 'PHAN_QUYEN_CUA_TOI') {
        if (permissions instanceof Error) throw permissions;
        return permissions;
      }
      assert.equal(action, 'DANG_NHAP');
      return { vaiTro: 'Administrator' };
    };
    await view.start();
    assert.equal(view.get('workspace').hidden, true);
    assert.equal(view.get('logout').hidden, true);
    assert.equal(view.get('login-submit').disabled, false);
    await view.get('login-form').listeners.submit({ preventDefault() {} });
    assert.equal(view.get('workspace').hidden, false);
    assert.equal(view.get('login-panel').hidden, true);
    assert.deepEqual(view.calls.map(c => c.action), ['ADMIN_SETUP_STATUS', 'PHAN_QUYEN_CUA_TOI', 'DANG_NHAP']);
  }
});

test('Startup skips session probes during first setup or unavailable server', async () => {
  for (const state of [{ ready: true, required: true }, { ready: false, message: 'Server đã dừng.' }]) {
    const view = admin();
    view.ctx.window.bridge.call = async action => { view.calls.push({ action }); return state; };
    await view.start();
    assert.deepEqual(view.calls.map(c => c.action), ['ADMIN_SETUP_STATUS']);
    assert.equal(view.get('workspace').hidden, true);
    assert.equal(view.get('login-submit').disabled, !state.ready);
  }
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
  assert.equal(view.calls.find(c => c.action === 'TAI_KHOAN_LAY_TAT_CA').data.table, true);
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

test('Reconciliation follows the permission, cash collection stays reception-only', async () => {
  for (const role of ['ChuTro', 'QuanLy', 'Administrator', 'LeTan']) {
    const ctx = { document: { addEventListener() {} }, window: { bridge: { call: async () => ({ vaiTro: role, quyen: ['HOA_DON_THANH_TOAN', 'DOI_SOAT_CHAY'] }) } } };
    runInNewContext(read('chutro/js/hoa_don.js'), ctx);
    await ctx.initInvoiceRole();
    assert.equal(ctx.canPayInvoice(), role === 'LeTan', role);
    assert.equal(ctx.canReconcileInvoices(), true, role);
  }
  const noGrant = { document: { addEventListener() {} }, window: { bridge: { call: async () => ({ vaiTro: 'NhanVien', quyen: [] }) } } };
  runInNewContext(read('chutro/js/hoa_don.js'), noGrant);
  await noGrant.initInvoiceRole();
  assert.equal(noGrant.canReconcileInvoices(), false, 'NhanVien');
});

test('Landlord sees tenant documents without tenant account mutation buttons', () => {
  const ctx = { document: { body: { dataset: { role: 'ChuTro' } }, getElementById: () => null }, esc: String, fmtDateOnly: String, tenantStatusTag: () => '' };
  runInNewContext(read('chutro/js/tai_khoan.js'), ctx);
  const html = ctx.tenantRow({ id: 1, phongId: 2, biKhoa: false });
  assert.match(html, /openTenantDocs/);
  assert.doesNotMatch(html, /(?:editTenant|moveTenant|checkoutTenant|deleteTenant|resetTenantPassword|lockAccount)\(/);
});

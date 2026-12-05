const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const html = readFileSync(join(root, 'chutro/index.html'), 'utf8');
const main = readFileSync(join(root, 'chutro/js/main.js'), 'utf8');
// Trang Tài khoản gộp cả nhân viên và người thuê vào một mô-đun duy nhất.
const js = readFileSync(join(root, 'chutro/js/tai_khoan.js'), 'utf8');
const tenant = (id, hoTen, extra = {}) => ({
  id, hoTen, tenDangNhap: 'u' + id, cccd: '0'.repeat(8) + String(id).padStart(4, '0'),
  soDienThoai: '09000000' + String(id).padStart(2, '0'), daDangKyTamTru: false, contract: 'HieuLuc', ...extra
});
const rooms = [
  { id: 0, soPhong: null, tenants: [tenant(5, 'Chờ Một', { daDangKyTamTru: true })] },
  { id: 22, soPhong: 'P222', tenants: [tenant(4, 'Phòng Hai', { daDangKyTamTru: true })] },
  { id: 11, soPhong: 'P111', tenants: [tenant(1, 'An Một'), tenant(2, 'anh) X', { cccd: 'Binh9', soDienThoai: 'Binh8' })] },
  { id: 33, soPhong: 'P333', tenants: [tenant(6, 'An Chờ', { contract: 'ChoNhanPhong' })] },
  { id: 44, soPhong: 'P444', tenants: [tenant(7, 'Cần Kiểm Tra', { contract: 'ChamDut', daDangKyTamTru: true })] },
];

function contractByRoom(items) {
  const rank = s => (s === 'HieuLuc' ? 3 : s === 'ChoNhanPhong' ? 2 : s === 'ChamDut' ? 1 : 0);
  const byRoom = new Map();
  for (const c of items) {
    const pid = Number(c.phongId);
    if (rank(c.trangThai) > rank(byRoom.get(pid))) byRoom.set(pid, c.trangThai);
  }
  return byRoom;
}
const statusTag = (state, hasRoom) =>
  !hasRoom || state === 'ChoNhanPhong' ? '<span class="tag warn">Chờ nhận phòng</span>'
    : state === 'HieuLuc' ? '<span class="tag done">Đang thuê</span>'
      : '<span class="tag warn">Cần kiểm tra hợp đồng</span>';

async function screen({ searchFails = false, confirm = true } = {}) {
  const mk = () => ({ _html: '', get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }, textContent: '' });
  const els = {
    'account-body': mk(), 'account-count': mk(),
    'tenant-active-body': mk(), 'tenant-pending-body': mk(),
    'tenant-active-count': mk(), 'tenant-pending-count': mk(),
    'tenant-room': { value: '', options: [] }, 'tenant-residence': { value: '' }, 'tenant-search': { value: '' },
  };
  const calls = [], toasts = [], modals = [], confirms = [];
  let timer;
  const ctx = {
    document: { addEventListener() {}, getElementById: id => els[id] ?? null, querySelector: () => null },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data: structuredClone(data) });
      if (action === 'TAI_KHOAN_LAY_TAT_CA') return [
        ...rooms.flatMap(r => r.tenants).map(t => ({ id: t.id, tenDangNhap: t.tenDangNhap, hoTen: t.hoTen, vaiTro: 'KhachThue', biKhoa: false })),
        { id: 9, tenDangNhap: 'owner', hoTen: 'Chủ trọ', vaiTro: 'ChuTro', biKhoa: false }];
      if (action === 'KHU_TRO_LAY_TAT_CA') return [];
      if (action === 'PHONG_LAY_TAT_CA') return rooms.filter(r => r.id !== 0).map(r => ({ id: r.id, soPhong: r.soPhong }));
      if (action === 'KHACH_THUE_LAY_THEO_PHONG') return rooms.find(r => r.id === data.phongId)?.tenants ?? [];
      if (action === 'HOP_DONG_LAY_TAT_CA') {
        return rooms.flatMap(r => r.tenants.map(t => ({ phongId: r.id, trangThai: t.contract })));
      }
      if (action === 'KHACH_THUE_TIM_KIEM') {
        if (searchFails) throw Error('Mất kết nối');
        return data.keyword.toLowerCase() === 'an' ? [{ id: 1 }, { id: 6 }] : [];
      }
      return [];
    } } },
    toast: (message, kind) => toasts.push({ message, kind }), openModal: modal => modals.push(modal),
    confirmDialog: async msg => { confirms.push(msg); return confirm; },
    esc: value => String(value ?? ''), escapeHtml: value => String(value ?? ''), fmtDateOnly: () => '—',
    contractStatusByRoom: contractByRoom, tenantStatusTag: statusTag,
    setTimeout: fn => { timer = fn; return 1; }, clearTimeout: () => { timer = null; },
  };
  runInNewContext(js, ctx);
  await ctx.loadAccounts();
  await ctx.loadTenants();
  const ids = body => [...body.innerHTML.matchAll(/<tr data-id="(\d+)"/g)].map(m => Number(m[1])).sort((a, b) => a - b);
  return { ctx, els, calls, toasts, modals, confirms,
    async search(q) { els['tenant-search'].value = q; ctx.timKiemNguoiThue(q); if (timer) await timer(); },
    settle() { if (timer) return timer(); },
    shown() { return { active: ids(els['tenant-active-body']), pending: ids(els['tenant-pending-body']) }; },
    row(id) { return [...els['tenant-active-body'].innerHTML.matchAll(/<tr data-id="\d+"[\s\S]*?<\/tr>/g),
      ...els['tenant-pending-body'].innerHTML.matchAll(/<tr data-id="\d+"[\s\S]*?<\/tr>/g)]
      .map(m => m[0]).find(r => r.startsWith(`<tr data-id="${id}"`)); },
  };
}

test('Chủ trọ gộp ba bảng: Staff, Đã thuê (có phòng) và Chưa thuê (chưa có phòng)', async () => {
  assert.match(html, /<div id="tab-tai_khoan" hidden>/);
  assert.doesNotMatch(html, /id="tab-khach_thue"/);
  assert.doesNotMatch(html, /data-tab="khach_thue"/);
  assert.doesNotMatch(html, /src="js\/khach_thue\.js/);
  assert.match(main, /tai_khoan:\s*\(\)\s*=>\s*refreshAccountsPane\(\)/);
  const pane = html.slice(html.indexOf('<div id="tab-tai_khoan"'), html.indexOf('<!-- PERMS'));
  for (const body of ['account-body', 'tenant-active-body', 'tenant-pending-body']) {
    assert.ok(pane.includes(`id="${body}"`), body);
  }
  assert.match(pane, /<th>Tên đăng nhập<\/th><th>Họ tên<\/th><th>Vai trò<\/th>/);
  assert.equal((pane.match(/<th>Phòng \/ Trạng thái<\/th>/g) || []).length, 2, 'Hai bảng người thuê cùng cột phòng/trạng thái');

  const s = await screen();
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
  assert.equal(s.els['tenant-active-count'].textContent, 5);
  assert.equal(s.els['tenant-pending-count'].textContent, 1);
  assert.match(s.row(1), /Đang thuê/);
  assert.match(s.row(6), /Chờ nhận phòng/);
  assert.match(s.row(7), /Cần kiểm tra hợp đồng/);
  assert.match(s.row(5), /Chưa gán/);
  // Mọi hồ sơ nằm đúng một bảng, không lặp giữa hai bảng.
  assert.deepEqual([...s.shown().active, ...s.shown().pending].sort((a, b) => a - b), [1, 2, 4, 5, 6, 7]);
  // Staff không lặp tài khoản Khách thuê.
  assert.doesNotMatch(s.els['account-body'].innerHTML, /An Một/);
  assert.match(s.els['account-body'].innerHTML, /Chủ trọ/);
});

test('Bộ lọc phòng và tạm trú áp đồng thời cho hai bảng người thuê', async () => {
  const s = await screen();
  s.els['tenant-residence'].value = 'true'; s.ctx.renderTenantRows();
  assert.deepEqual(s.shown(), { active: [4, 7], pending: [5] });
  s.els['tenant-residence'].value = 'false'; s.ctx.renderTenantRows();
  assert.deepEqual(s.shown(), { active: [1, 2, 6], pending: [] });
  s.els['tenant-residence'].value = ''; s.els['tenant-room'].value = '22'; s.ctx.renderTenantRows();
  assert.deepEqual(s.shown(), { active: [4], pending: [] });
  s.els['tenant-room'].value = 'pending'; s.ctx.renderTenantRows();
  assert.deepEqual(s.shown(), { active: [], pending: [5] });
  assert.match(s.els['tenant-active-body'].innerHTML, /Không có người thuê phù hợp/);
  s.els['tenant-room'].value = '33'; s.ctx.renderTenantRows();
  assert.deepEqual(s.shown(), { active: [6], pending: [] });
});

test('Tìm kiếm máy chủ áp cho cả hai bảng, bỏ phản hồi cũ và giữ dữ liệu khi lỗi', async () => {
  const s = await screen();
  await s.search('An');
  assert.deepEqual(s.shown(), { active: [1, 6], pending: [] });
  await s.search('  ');
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
  await s.search('zzz');
  assert.deepEqual(s.shown(), { active: [], pending: [] });
  assert.match(s.els['tenant-active-body'].innerHTML, /Không có người thuê phù hợp/);
  assert.match(s.els['tenant-pending-body'].innerHTML, /Không có người thuê phù hợp/);

  let release;
  const call = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async (action, data) => action === 'KHACH_THUE_TIM_KIEM'
    ? new Promise(resolve => { release = () => resolve([{ id: 99 }]); }) : call(action, data);
  s.els['tenant-search'].value = 'cũ'; s.ctx.timKiemNguoiThue('cũ'); const stale = s.settle();
  s.els['tenant-search'].value = ''; s.ctx.timKiemNguoiThue(''); await s.settle();
  release(); await stale;
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
  s.ctx.window.bridge.call = call;

  const failing = await screen({ searchFails: true });
  await failing.search('An');
  assert.deepEqual(failing.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
  assert.match(failing.toasts.at(-1).message, /Mất kết nối/);
});

test('Thao tác từng dòng chỉ hiện đúng khả năng của hồ sơ', async () => {
  const s = await screen();
  const active = s.row(1);
  for (const fn of ['editTenant', 'moveTenant', 'checkoutTenant', 'resetTenantPassword', 'lockAccount', 'openTenantDocs']) {
    assert.ok(active.includes(`onclick="${fn}(1)"`), fn);
  }
  assert.doesNotMatch(active, /deleteTenant\(1\)/);

  const pendingNoRoom = s.row(5);
  for (const fn of ['editTenant', 'deleteTenant', 'resetTenantPassword', 'lockAccount', 'openTenantDocs']) {
    assert.ok(pendingNoRoom.includes(`onclick="${fn}(5)"`), fn);
  }
  assert.doesNotMatch(pendingNoRoom, /moveTenant\(5\)|checkoutTenant\(5\)/);

  const waitingWithRoom = s.row(6);
  assert.match(waitingWithRoom, /moveTenant\(6\)/);
  assert.match(waitingWithRoom, /checkoutTenant\(6\)/);
  assert.doesNotMatch(waitingWithRoom, /deleteTenant\(6\)/);
  assert.match(s.row(1), /aria-label="Xem hồ sơ tạm trú"/);
  assert.match(s.row(5), /tenant-meta/);
});

test('Trạng thái khóa của khách thuê lấy từ cùng danh sách tài khoản và có nút mở khóa', async () => {
  const s = await screen();
  runInNewContext('_accounts = [{ id: 1, tenDangNhap: "u1", hoTen: "An Một", vaiTro: "KhachThue", biKhoa: true, lyDoKhoa: "Nợ tiền" }]; renderTenantRows();', s.ctx);
  const row = s.row(1);
  assert.match(row, /Đã khóa/);
  assert.match(row, /Nợ tiền/);
  assert.match(row, /unlockAccount\(1\)/);
  assert.doesNotMatch(row, /onclick="lockAccount\(1\)"/);
});

test('Khóa và mở khóa dùng chung một luồng cho nhân viên và người thuê', async () => {
  const s = await screen();
  s.ctx.lockAccount(9);
  const lock = s.modals.at(-1);
  assert.match(lock.title, /Khóa tài khoản — Chủ trọ/);
  await lock.onSubmit({ lyDoKhoa: 'Nghỉ việc' });
  assert.deepEqual(s.calls.find(c => c.action === 'TAI_KHOAN_KHOA').data, { tenDangNhap: 'owner', lyDo: 'Nghỉ việc' });

  runInNewContext('_accounts = [{ id: 1, tenDangNhap: "u1", hoTen: "An Một", vaiTro: "KhachThue", biKhoa: true }]; renderTenantRows();', s.ctx);
  await s.ctx.unlockAccount(1);
  assert.match(s.confirms.at(-1), /Mở khóa tài khoản của An Một/);
  assert.deepEqual(s.calls.find(c => c.action === 'TAI_KHOAN_MO_KHOA').data, { tenDangNhap: 'u1' });
});

test('Sửa hồ sơ chặn trước khi gọi mạng và báo lỗi tải hồ sơ', async () => {
  const s = await screen();
  s.calls.length = 0;
  await s.ctx.editTenant(null);
  assert.equal(s.calls.length, 0);
  assert.match(s.toasts.at(-1).message, /chọn người thuê/);
  s.ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
  await s.ctx.editTenant(1);
  assert.deepEqual(s.toasts.at(-1), { message: 'Mất kết nối', kind: 'err' });
  assert.equal(s.modals.length, 0);
});

test('Tải lại tính lại kết quả tìm kiếm máy chủ theo hồ sơ mới', async () => {
  const s = await screen();
  await s.search('An');
  assert.deepEqual(s.shown(), { active: [1, 6], pending: [] });
  const call = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async (action, data) => action === 'KHACH_THUE_TIM_KIEM'
    ? [{ id: 2 }, { id: 7 }] : call(action, data);
  await s.ctx.loadTenants();
  assert.deepEqual(s.shown(), { active: [2, 7], pending: [] });
});

test('Nút hồ sơ và mở khóa có SVG hiển thị độc lập với font biểu tượng', async () => {
  const s = await screen();
  for (const [fn, label] of [['openTenantDocs', 'Xem hồ sơ tạm trú'], ['unlockAccount', 'Mở khóa tài khoản']]) {
    const button = s.ctx.tenantActionButton(fn, 1, label, fn === 'openTenantDocs' ? 'fa-folder-open' : 'fa-lock-open');
    assert.match(button, /<svg[^>]*aria-hidden="true"/);
    assert.ok(button.includes(`aria-label="${label}"`));
  }
});

test('Tải tài khoản lỗi thì báo lỗi ở bảng Staff và không đoán trạng thái khóa của người thuê', async () => {
  const s = await screen();
  const call = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async (action, data) => {
    if (action === 'TAI_KHOAN_LAY_TAT_CA') throw Error('Mất kết nối');
    return call(action, data);
  };
  await s.ctx.loadAccounts();
  assert.match(s.els['account-body'].innerHTML, /Không tải được tài khoản/);
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] }, 'bảng người thuê giữ nguyên khi tài khoản lỗi');
  const row = s.row(1);
  assert.doesNotMatch(row, /Hoạt động|Đã khóa/);
  assert.doesNotMatch(row, /aria-label="Khóa tài khoản đăng nhập"|aria-label="Mở khóa tài khoản"/);
  s.ctx.window.bridge.call = call;
  await s.ctx.loadAccounts();
  assert.match(s.els['account-body'].innerHTML, /Chủ trọ/);
  assert.match(s.row(1), /Hoạt động/);
});

test('Tải người thuê lỗi thì báo lỗi và không bị ghi đè thành bảng rỗng', async () => {
  const s = await screen();
  const call = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async action => {
    if (action === 'HOP_DONG_LAY_TAT_CA') throw Error('Mất kết nối');
    return call(action);
  };
  await s.ctx.loadTenants();
  assert.match(s.els['tenant-active-body'].innerHTML, /Không tải được người thuê/);
  assert.match(s.els['tenant-pending-body'].innerHTML, /Không tải được người thuê/);
  assert.match(s.toasts.at(-1).message, /Mất kết nối/);
  s.ctx.window.bridge.call = call;
  s.ctx.renderTenantRows();
  assert.match(s.els['tenant-active-body'].innerHTML, /Không tải được người thuê/, 'lần tải lỗi không được thay bằng bảng rỗng');
  await s.ctx.loadTenants();
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
});

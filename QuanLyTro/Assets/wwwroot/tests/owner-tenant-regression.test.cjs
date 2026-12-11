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
  soDienThoai: '09000000' + String(id).padStart(2, '0'), daDangKyTamTru: false, contract: 'HieuLuc', biKhoa: false, ...extra
});
const rooms = [
  { id: 0, soPhong: null, tenants: [tenant(5, 'Chờ Một', { daDangKyTamTru: true })] },
  { id: 22, soPhong: 'P222', tenants: [tenant(4, 'Phòng Hai', { daDangKyTamTru: true })] },
  { id: 11, soPhong: 'P111', tenants: [tenant(1, 'An Một'), tenant(2, 'anh) X', { cccd: 'Binh9', soDienThoai: 'Binh8' })] },
  { id: 33, soPhong: 'P333', tenants: [tenant(6, 'An Chờ', { contract: 'ChoNhanPhong' })] },
  { id: 44, soPhong: 'P444', tenants: [tenant(7, 'Cần Kiểm Tra', { contract: 'ChamDut', daDangKyTamTru: true })] },
];
const staff = [{ id: 9, tenDangNhap: 'owner', hoTen: 'Chủ trọ', vaiTro: 'ChuTro', biKhoa: false }];

const rank = s => (s === 'HieuLuc' ? 3 : s === 'ChoNhanPhong' ? 2 : s === 'ChamDut' ? 1 : 0);
function strongest(room) {
  let best = null;
  for (const t of room.tenants) if (rank(t.contract) > rank(best)) best = t.contract;
  return best;
}
const allTenants = () => rooms.flatMap(r => r.tenants.map(t => ({
  ...t, phongId: r.id === 0 ? null : r.id, soPhong: r.id === 0 ? null : r.soPhong, trangThaiHopDong: strongest(r)
})));

// Máy chủ giả lập hợp đồng KHACH_THUE_LAY_TRANG: lọc và cắt trang trước khi trả về.
function tenantPage(data) {
  let rows = allTenants().filter(t => data.loai === 'daThue' ? t.phongId != null : t.phongId == null);
  if (data.phongId !== undefined) rows = rows.filter(t => data.phongId === 0 ? t.phongId == null : t.phongId === data.phongId);
  if (data.tamTru !== undefined) rows = rows.filter(t => !!t.daDangKyTamTru === data.tamTru);
  if (data.search || data.keyword) {
    const kw = String(data.search || data.keyword).toLowerCase();
    rows = rows.filter(t => [t.hoTen, t.cccd, t.soDienThoai].some(v => String(v).toLowerCase().startsWith(kw)));
  }
  const start = data.start ?? (data.page - 1) * data.pageSize;
  return { page: data.page, pageSize: data.pageSize, total: rows.length, rows: rows.slice(start, start + (data.length || data.pageSize)) };
}

async function screen({ pageFails = false, confirm = true } = {}) {
  const mk = () => ({ _html: '', get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; }, textContent: '' });
  const els = {
    'account-body': mk(), 'account-count': mk(), 'account-search': { value: '' },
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
      if (action === 'TAI_KHOAN_LAY_TAT_CA') {
        if (data && (data.page || data.pageSize || data.keyword)) {
          const kw = (data.keyword || '').toLowerCase();
          const rows = staff.filter(a => !kw || `${a.tenDangNhap} ${a.hoTen}`.toLowerCase().includes(kw));
          return { page: 1, pageSize: data.pageSize, total: rows.length, unfilteredTotal: staff.length, rows };
        }
        return staff;
      }
      if (action === 'KHU_TRO_LAY_TAT_CA') return [];
      if (action === 'PHONG_LAY_TAT_CA') return rooms.filter(r => r.id !== 0)
        .map(r => ({ id: r.id, soPhong: r.soPhong, soNguoiHienTai: 1, soNguoiToiDa: 4 }));
      if (action === 'KHACH_THUE_LAY_THEO_PHONG') return rooms.find(r => r.id === data.phongId)?.tenants ?? [];
      if (action === 'KHACH_THUE_LAY_TRANG') {
        if (pageFails) throw Error('Mất kết nối');
        return structuredClone(tenantPage(data));
      }
      return [];
    } } },
    toast: (message, kind) => toasts.push({ message, kind }), openModal: modal => modals.push(modal),
    confirmDialog: async msg => { confirms.push(msg); return confirm; },
    esc: value => String(value ?? ''), escapeHtml: value => String(value ?? ''), fmtDateOnly: () => '—',
    tenantStatusTag: (state, hasRoom) =>
      !hasRoom || state === 'ChoNhanPhong' ? '<span class="tag warn">Chờ nhận phòng</span>'
        : state === 'HieuLuc' ? '<span class="tag done">Đang thuê</span>'
          : '<span class="tag warn">Cần kiểm tra hợp đồng</span>',
    setTimeout: fn => { timer = fn; return 1; }, clearTimeout: () => { timer = null; },
  };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  runInNewContext(js, ctx);
  await ctx.loadAccounts();
  await ctx.window.AppTables.get(els['account-body'])?.ready;
  await ctx.loadTenants();
  await new Promise(resolve => setImmediate(resolve));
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
  // Mỗi bảng đọc một trang từ máy chủ, không tự quét toàn bộ hồ sơ về máy.
  assert.ok(s.calls.some(c => c.action === 'KHACH_THUE_LAY_TRANG' && c.data.loai === 'daThue' && c.data.table && c.data.length === 25));
  assert.ok(s.calls.some(c => c.action === 'KHACH_THUE_LAY_TRANG' && c.data.loai === 'chuaThue'));
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
  assert.equal(s.els['tenant-active-count'].textContent, '5');
  assert.equal(s.els['tenant-pending-count'].textContent, '1');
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

test('Bộ lọc phòng và tạm trú hỏi lại máy chủ cho hai bảng người thuê', async () => {
  const s = await screen();
  s.els['tenant-residence'].value = 'true'; await s.ctx.filterTenants();
  assert.deepEqual(s.shown(), { active: [4, 7], pending: [5] });
  s.els['tenant-residence'].value = 'false'; await s.ctx.filterTenants();
  assert.deepEqual(s.shown(), { active: [1, 2, 6], pending: [] });
  s.els['tenant-residence'].value = ''; s.els['tenant-room'].value = '22'; await s.ctx.filterTenants();
  assert.deepEqual(s.shown(), { active: [4], pending: [] });
  s.els['tenant-room'].value = 'pending'; await s.ctx.filterTenants();
  assert.deepEqual(s.shown(), { active: [], pending: [5] });
  assert.match(s.els['tenant-active-body'].innerHTML, /Không có người thuê phù hợp/);
  s.els['tenant-room'].value = '33'; await s.ctx.filterTenants();
  assert.deepEqual(s.shown(), { active: [6], pending: [] });
  // Bộ lọc được gửi xuống máy chủ thay vì lọc trên trang hiện tại.
  const last = s.calls.filter(c => c.action === 'KHACH_THUE_LAY_TRANG').at(-1);
  assert.equal(last.data.phongId, 33);
});

test('Tìm kiếm máy chủ áp cho cả hai bảng và giữ kết quả mới nhất', async () => {
  const s = await screen();
  await s.search('An');
  // Tiền tố "an" khớp cả "An Một", "An Chờ" và "anh) X" — máy chủ so LIKE 'an%'.
  assert.deepEqual(s.shown(), { active: [1, 2, 6], pending: [] });
  await s.search('  ');
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
  await s.search('zzz');
  assert.deepEqual(s.shown(), { active: [], pending: [] });
  assert.match(s.els['tenant-active-body'].innerHTML, /Không có người thuê phù hợp/);

  const call = s.ctx.window.bridge.call;
  let release;
  s.ctx.window.bridge.call = (action, data) => {
    if (action === 'KHACH_THUE_LAY_TRANG' && !release) {
      return new Promise(resolve => { release = () => resolve({ page: 1, pageSize: 100, total: 1, rows: [{ ...allTenants()[0], id: 99 }] }); });
    }
    return call(action, data);
  };
  s.els['tenant-search'].value = '';
  const stale = s.ctx.reloadTenantTables();
  const fresh = s.ctx.reloadTenantTables();
  await fresh;
  release(); await stale;
  s.ctx.window.bridge.call = call;
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] }, 'phản hồi cũ không được ghi đè');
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

test('Trạng thái khóa của khách thuê đi kèm trang hồ sơ và có nút mở khóa', async () => {
  const s = await screen();
  const call = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async (action, data) => {
    const result = await call(action, data);
    if (action === 'KHACH_THUE_LAY_TRANG') result.rows = result.rows.map(t => t.id === 1 ? { ...t, biKhoa: true, lyDoKhoa: 'Nợ tiền' } : t);
    return result;
  };
  await s.ctx.reloadTenantTables();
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

  runInNewContext('_tenantRows.active = _tenantRows.active.map(t => t.id === 1 ? { ...t, biKhoa: true } : t);', s.ctx);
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

test('Tải lại gửi đúng bộ lọc đang chọn xuống máy chủ', async () => {
  const s = await screen();
  await s.search('An');
  assert.deepEqual(s.shown(), { active: [1, 2, 6], pending: [] });
  s.calls.length = 0;
  await s.ctx.loadTenants();
  const pageCalls = s.calls.filter(c => c.action === 'KHACH_THUE_LAY_TRANG');
  assert.ok(pageCalls.length >= 2);
  assert.ok(pageCalls.every(c => c.data.search === 'An' && c.data.start === 0));
});

test('Nút hồ sơ và mở khóa có SVG hiển thị độc lập với font biểu tượng', async () => {
  const s = await screen();
  for (const [fn, label] of [['openTenantDocs', 'Xem hồ sơ tạm trú'], ['unlockAccount', 'Mở khóa tài khoản']]) {
    const button = s.ctx.tenantActionButton(fn, 1, label, fn === 'openTenantDocs' ? 'fa-folder-open' : 'fa-lock-open');
    assert.match(button, /<svg[^>]*aria-hidden="true"/);
    assert.ok(button.includes(`aria-label="${label}"`));
  }
});

test('Tải tài khoản lỗi thì báo lỗi ở bảng Staff nhưng hồ sơ người thuê vẫn có trạng thái khóa', async () => {
  const s = await screen();
  const call = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async (action, data) => {
    if (action === 'TAI_KHOAN_LAY_TAT_CA') throw Error('Mất kết nối');
    return call(action, data);
  };
  await s.ctx.loadAccounts();
  assert.equal(s.els['account-body'].tableError, 'Mất kết nối');
  assert.match(s.els['account-body'].innerHTML, /Chủ trọ/, 'lỗi không xóa dữ liệu lần tải trước');
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] }, 'bảng người thuê giữ nguyên khi tài khoản lỗi');
  assert.match(s.row(1), /Hoạt động/, 'trạng thái khóa đi kèm trang hồ sơ, không phụ thuộc bảng Staff');
  s.ctx.window.bridge.call = call;
  await s.ctx.loadAccounts();
  assert.match(s.els['account-body'].innerHTML, /Chủ trọ/);
});

test('Tải người thuê lỗi thì báo lỗi và không bị ghi đè thành bảng rỗng', async () => {
  const s = await screen();
  const call = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async (action, data) => {
    if (action === 'KHACH_THUE_LAY_TRANG') throw Error('Mất kết nối');
    return call(action, data);
  };
  await s.ctx.loadTenants();
  assert.equal(s.els['tenant-active-body'].tableError, 'Mất kết nối');
  assert.equal(s.els['tenant-pending-body'].tableError, 'Mất kết nối');
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
  s.ctx.window.bridge.call = call;
  assert.equal(s.els['tenant-active-body'].tableError, 'Mất kết nối');
  await s.ctx.loadTenants();
  assert.deepEqual(s.shown(), { active: [1, 2, 4, 6, 7], pending: [5] });
});

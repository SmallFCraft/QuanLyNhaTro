const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const staffJs = readFileSync(join(root, 'nhanvien', 'main.js'), 'utf8');
const staffHtml = readFileSync(join(root, 'nhanvien', 'index.html'), 'utf8');
const managerJs = readFileSync(join(root, 'quanly', 'main.js'), 'utf8');
const managerHtml = readFileSync(join(root, 'quanly', 'index.html'), 'utf8');
const managerCss = readFileSync(join(root, 'quanly', 'quanly.css'), 'utf8');

function makeElement(id) {
  return {
    id, innerHTML: '', textContent: '', value: '', disabled: false, hidden: false,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, closest: () => null, querySelectorAll: () => [], querySelector() { return this; },
  };
}

function makeDocument(ids) {
  const els = {};
  for (const id of ids) els[id] = makeElement(id);
  return {
    els,
    getElementById: id => els[id] ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
}

const tasks = [
  { id: 1, phongId: 11, soPhong: 'A101', trangThai: 'DangLam' },
  { id: 2, phongId: 11, soPhong: 'A101', trangThai: 'DaDuyet' },
  { id: 3, phongId: 12, soPhong: 'A102', trangThai: 'HoanThanh' },
];

async function staffContext(taskRows) {
  const document = makeDocument(['incident-body', 'pname', 'cnt-viec', 'ntab-viec']);
  const modals = [];
  const calls = [];
  const toasts = [];
  const ctx = {
    document,
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data: structuredClone(data) });
      if (action === 'LICH_KIEM_TRA_CUA_TOI') return taskRows;
      return [];
    } } },
    openModal: options => { modals.push(options); return () => {}; },
    toast: (msg, kind) => toasts.push({ msg, kind }),
    esc: s => String(s ?? ''),
    startAutoRefresh() {},
    setInterval: () => 0,
    console,
  };
  const utilities = { window: {} };
  runInNewContext(readFileSync(join(root, 'shared/js/ui.js'), 'utf8'), utilities);
  ctx.esc = utilities.esc;
  ctx.window.AppTables = require('./incident-table-harness.cjs')(ctx);
  runInNewContext(staffJs, ctx);
  return { ctx, document, modals, calls, toasts };
}

test('Bảng hóa đơn Nhân viên nằm trong scope giao diện sáng', () => {
  assert.match(staffHtml, /<section id="pane-billing" hidden>[\s\S]*?<div id="tab-hoa_don" class="legacy-panes">[\s\S]*?<\/div>\s*<\/section>/);
});

test('Nhân viên chọn phòng từ việc được giao và gửi SU_CO_TAO kèm phongId số', async () => {
  const { ctx, modals, calls } = await staffContext(tasks);
  await ctx.openStaffIssueModal();
  assert.equal(modals.length, 1);
  const roomField = modals[0].fields.find(f => f.name === 'phongId');
  assert.equal(roomField?.type, 'select');
  assert.deepEqual(Array.from(roomField.options, o => o.value), ['11', '12']);

  await modals[0].onSubmit({ phongId: '12', mucDo: 'Cao', moTa: 'Hỏng đèn hành lang' });
  const sent = calls.find(c => c.action === 'SU_CO_TAO').data;
  assert.equal(sent.phongId, 12);
  assert.equal(typeof sent.phongId, 'number');
  assert.equal(sent.mucDo, 'Cao');
  assert.equal(sent.moTa, 'Hỏng đèn hành lang');
});

test('Nhân viên chưa được giao phòng nào thì báo lỗi rõ, không mở form thiếu phòng', async () => {
  const { ctx, modals, toasts } = await staffContext([]);
  await ctx.openStaffIssueModal();
  assert.equal(modals.length, 0);
  assert.match(toasts[0].msg, /chưa được giao phòng/);
});

test('Kỹ thuật thấy Tiếp nhận hoặc Hoàn tất đúng trạng thái và chỉ ở phòng được giao', async () => {
  const { ctx, document } = await staffContext(tasks);
  ctx.window.bridge.call = async () => [
    { id: 21, soPhong: '101', tenKhuTro: 'Khu A', mucDo: 'Cao', moTa: '<b>Hỏng điện</b>', trangThai: 'Moi', coTheXuLy: true },
    { id: 22, soPhong: '102', tenKhuTro: 'Khu B', mucDo: 'Thap', moTa: 'Rò nước', trangThai: 'DangXuLy', coTheXuLy: true },
    { id: 23, soPhong: '103', mucDo: 'Thap', moTa: 'Đã xong', trangThai: 'DaXuLy', ketQua: '<img src=x onerror=alert(1)>', coTheXuLy: true },
    { id: 24, soPhong: '104', mucDo: 'Thap', moTa: 'Báo cáo cũ ngoài phân công', trangThai: 'Moi', coTheXuLy: false },
  ];
  await ctx.napSuCo();
  const html = document.els['incident-body'].innerHTML;
  const action = /onclick="([^"]+)"[^>]*>(Tiếp nhận|Hoàn tất)<\/button>/g;
  const buttons = Array.from(html.matchAll(action));
  assert.deepEqual(buttons.map(match => match[2]), ['Tiếp nhận', 'Hoàn tất']);
  assert.match(buttons[0][1], /21/);
  assert.match(buttons[1][1], /22/);
  assert.match(html, /Khu A/);
  assert.match(html, /&lt;b&gt;Hỏng điện&lt;\/b&gt;/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img|<b>Hỏng điện/);
});

test('Nhân viên chỉ theo dõi sự cố khẩn cấp ở cả hai trạng thái chưa xử lý xong', async () => {
  const { ctx, document } = await staffContext(tasks);
  ctx.window.bridge.call = async () => ['Moi', 'DangXuLy'].map((trangThai, i) => ({
    id: i + 1, soPhong: '101', mucDo: 'KhanCap', moTa: 'Cần hỗ trợ ngay', trangThai, coTheXuLy: true,
  }));
  await ctx.napSuCo();
  const html = document.els['incident-body'].innerHTML;
  assert.doesNotMatch(html, /Tiếp nhận|Hoàn tất/);
  assert.match(html, /Quản lý khu hoặc Chủ trọ xử lý/);
});

test('Lễ tân phân biệt phòng cùng số; lỗi tải thay bảng cũ và cho thử lại', async () => {
  const document = makeDocument(['incident-body']);
  const ctx = { document, window: {} };
  runInNewContext(readFileSync(join(root, 'shared/js/ui.js'), 'utf8'), ctx);
  runInNewContext(readFileSync(join(root, 'letan/main.js'), 'utf8'), ctx);
  ctx.toast = () => {};
  const rows = ['Khu <A>', 'Khu B'].map(tenKhuTro => ({
    tenKhuTro, soPhong: '101', mucDo: 'KhanCap', trangThai: 'Moi', moTa: 'Dữ liệu cũ', taoLuc: '2026-12-08 15:00',
  }));
  const body = document.els['incident-body'];
  ctx.window.AppTables = require('./incident-table-harness.cjs')(ctx);
  ctx.window.bridge = { call: async () => rows };
  await ctx.napSuCo();
  const first = body.innerHTML;
  ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
  await ctx.napSuCo();
  assert.match(body.innerHTML, /Không tải được sự cố.*Mất kết nối.*Thử lại/);
  assert.doesNotMatch(body.innerHTML, /Dữ liệu cũ/);
  assert.match(first, /Khu &lt;A&gt;/);
  assert.match(first, /Khu B/);
  assert.match(first, /2026-12-08 15:00/);
});

test('Kỹ thuật tiếp nhận rồi ghi kết quả hoàn tất qua đúng action, không gọi quản lý duyệt', async () => {
  const { ctx, document, modals } = await staffContext(tasks);
  let status = 'Moi', result = '';
  const sent = [];
  ctx.window.bridge.call = async (action, data) => {
    sent.push({ action, data: structuredClone(data) });
    if (action === 'SU_CO_CAP_NHAT_TRANG_THAI') { status = data.trangThai; result = data.ketQua || ''; return { ok: true }; }
    if (action === 'SU_CO_LAY_THEO_KHU') return [{ id: 21, soPhong: '101', mucDo: 'Cao', moTa: 'Hỏng điện', trangThai: status, ketQua: result, coTheXuLy: true }];
    throw Error(`Action không thuộc luồng xử lý sự cố: ${action}`);
  };
  await ctx.napSuCo();
  const click = () => {
    const handler = document.els['incident-body'].innerHTML.match(/onclick="([^"]+)"[^>]*>(?:Tiếp nhận|Hoàn tất)<\/button>/)?.[1];
    assert.ok(handler, 'phải có thao tác xử lý tương ứng trạng thái');
    return runInNewContext(handler, ctx);
  };
  await click();
  assert.deepEqual(sent.find(call => call.action === 'SU_CO_CAP_NHAT_TRANG_THAI').data, { suCoId: 21, trangThai: 'DangXuLy' });
  assert.match(document.els['incident-body'].innerHTML, /Đang xử lý/);
  await click();
  assert.equal(modals.length, 1);
  assert.equal(modals[0].fields[0].name, 'ketQua');
  assert.equal(modals[0].fields[0].required, true);
  await modals[0].onSubmit({ ketQua: 'Đã thay cầu dao' });
  assert.deepEqual(sent.filter(call => call.action === 'SU_CO_CAP_NHAT_TRANG_THAI').map(call => call.data), [
    { suCoId: 21, trangThai: 'DangXuLy' }, { suCoId: 21, trangThai: 'DaXuLy', ketQua: 'Đã thay cầu dao' },
  ]);
  assert.match(document.els['incident-body'].innerHTML, /Đã xử lý/);
  assert.match(document.els['incident-body'].innerHTML, /Đã thay cầu dao/);
  assert.doesNotMatch(document.els['incident-body'].innerHTML, />Hoàn tất<\/button>/);
});

test('Lỗi xử lý không báo thành công; lỗi tải sự cố xóa thao tác cũ và cho thử lại', async () => {
  const { ctx, document, modals, toasts } = await staffContext(tasks);
  ctx.window.bridge.call = async () => [{ id: 21, soPhong: '101', mucDo: 'Cao', moTa: 'Hỏng điện', trangThai: 'DangXuLy', coTheXuLy: true }];
  await ctx.napSuCo();
  runInNewContext(document.els['incident-body'].innerHTML.match(/onclick="([^"]+)"[^>]*>Hoàn tất<\/button>/)?.[1] || '', ctx);
  assert.equal(modals.length, 1);
  ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
  await assert.rejects(modals[0].onSubmit({ ketQua: 'Đã thay cầu dao' }), /Mất kết nối/);
  assert.ok(toasts.every(toast => toast.kind !== 'ok'));
  await ctx.napSuCo();
  assert.match(document.els['incident-body'].innerHTML, /Mất kết nối/);
  assert.match(document.els['incident-body'].innerHTML, /Thử lại/);
  assert.doesNotMatch(document.els['incident-body'].innerHTML, />Hoàn tất<\/button>/);
});

test('Điều hướng Quản lý chỉ hiện màn được chọn, kể cả khi đổi qua Đề xuất và Sự cố', async () => {
  const main = { scrollTop: 80 };
  const panes = ['manager-overview', 'tab-phong', 'tab-khach_thue', 'manager-proposals', 'manager-incidents']
    .map((id, index) => ({ id, hidden: index !== 0, parentElement: main, querySelector: () => null }));
  const buttons = panes.map(pane => ({
    getAttribute: () => pane.id,
    classList: { toggle() {} },
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { delete this[name]; },
    addEventListener(event, listener) { this[event] = listener; },
  }));
  await managerContext(undefined, document => {
    const query = document.querySelectorAll;
    document.querySelectorAll = selector => selector === '.manager-pane' ? panes
      : selector === '.nav-btn[data-manager-pane]' ? buttons : query(selector);
    for (const pane of panes) document.els[pane.id] = pane;
  });
  for (const index of [1, 3, 4, 2, 4, 0]) {
    main.scrollTop = 80;
    await buttons[index].click?.();
    assert.deepEqual(panes.filter(pane => !pane.hidden).map(pane => pane.id), [panes[index].id]);
    assert.deepEqual(buttons.filter(b => b['aria-current'] === 'page'), [buttons[index]]);
    assert.equal(main.scrollTop, 0);
  }
});

test('Quản lý tải bảng đề xuất qua adapter theo trang 25 dòng', async () => {
  const { document, calls } = await managerContext(undefined, document => {
    document.els.managerProposalsBody = makeElement('managerProposalsBody');
  });
  const request = calls.find(call => call.action === 'DE_XUAT_LAY_TAT_CA');
  assert.equal(request.data.table, true);
  assert.equal(request.data.length, 25);
  assert.match(document.els.managerProposalsBody.innerHTML, /Kiểm tra mái nhà/);
  assert.match(document.els.managerProposalsBody.innerHTML, /Chờ duyệt/);
});

test('Mở Sự cố của Quản lý tải báo cáo mới thay vì giữ danh sách lúc đăng nhập', async () => {
  let button;
  const { ctx, document, calls } = await managerContext(undefined, document => {
    document.els.managerIncidentsList = makeElement('managerIncidentsList');
    document.els['manager-incidents'] = { id: 'manager-incidents', parentElement: { scrollTop: 0 }, querySelector: () => null };
    button = { getAttribute: () => 'manager-incidents', classList: { toggle() {} }, setAttribute() {},
      addEventListener(event, listener) { this[event] = listener; } };
    const query = document.querySelectorAll;
    document.querySelectorAll = selector => selector === '.nav-btn[data-manager-pane]' ? [button] : query(selector);
  });
  assert.match(document.els.managerIncidentsList.innerHTML, /Không có bản ghi/);
  ctx.window.bridge.call = async (action, data) => action === 'SU_CO_LAY_THEO_KHU'
    ? managerPage([{ id: 91, soPhong: 'A5', mucDo: 'Cao', trangThai: 'Moi', moTa: 'Báo cáo mới từ khách thuê' }], data)
    : action === 'KHU_TRO_LAY_TAT_CA' ? [{ id: 1, tenKhuTro: 'Khu A' }] : [];
  await button.click();
  assert.match(document.els.managerIncidentsList.innerHTML, /Báo cáo mới từ khách thuê/);
  const incidentCalls = calls.filter(call => call.action === 'SU_CO_LAY_THEO_KHU');
  assert.ok(incidentCalls.length);
  assert.ok(incidentCalls.every(call => call.data?.table && call.data.length === 25));
  assert.match(managerHtml, /class="tblwrap"[^>]*aria-label="Danh sách sự cố"[\s\S]*?<table class="tbl">[\s\S]*?<tbody id="managerIncidentsList">/);
  assert.match(document.els.managerIncidentsList.innerHTML, /<tr>[\s\S]*?<td>/);
  assert.doesNotMatch(document.els.managerIncidentsList.innerHTML, /<article/);
  assert.match(document.els.managerIncidentsList.innerHTML, /data-update-sc="91"/);
  ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
  await button.click();
  assert.match(document.els.managerIncidentsList.innerHTML, /role="alert"/);
});

const rooms = [
  { id: 5, soPhong: 'A5', giaThue: 2500000, soNguoiToiDa: 2, soNguoiHienTai: 1, trangThai: 'DaThue' },
  { id: 6, soPhong: 'A6', giaThue: 2000000, soNguoiToiDa: 1, soNguoiHienTai: 0, trangThai: 'Trong' },
];

const tenantsByRoom = {
  5: [{ id: 70, tenDangNhap: 'khach5', hoTen: 'Lê Văn Năm', cccd: '012345678901', ngaySinh: '1990-01-01', soDienThoai: '0900000005', queQuan: 'HN', phongId: 5, daDangKyTamTru: true }],
  6: [{ id: 71, tenDangNhap: 'khach6', hoTen: 'Trần Thị Sáu', cccd: '012345678902', ngaySinh: '1995-02-02', soDienThoai: '0900000006', queQuan: 'HP', phongId: 6, daDangKyTamTru: false }],
};

function managerPage(rows, params = {}) {
  if (!params.table) return rows;
  const search = String(params.search || '').toLocaleLowerCase('vi');
  const filtered = rows.filter(row => (!search || [row.soPhong, row.hoTen, row.cccd, row.soDienThoai].some(value => String(value || '').toLocaleLowerCase('vi').includes(search))) &&
    (!params.phongId || Number(row.phongId) === Number(params.phongId)) &&
    (params.tamTru == null || row.daDangKyTamTru === params.tamTru) &&
    (!params.trangThai || row.trangThai === params.trangThai));
  return { draw: params.draw, recordsTotal: rows.length, recordsFiltered: filtered.length, data: filtered.slice(params.start || 0, (params.start || 0) + 25) };
}
const managerTenantRows = () => Object.entries(tenantsByRoom).flatMap(([id, rows]) => rows.map(row => ({ ...row, soPhong: rooms.find(room => room.id === Number(id)).soPhong })));

async function managerContext(khus = [{ id: 1, tenKhuTro: 'Khu A' }], configure = () => {}, permissions = {
  vaiTro: 'QuanLy', khuTroId: 1, hoTro: ['PHONG_THEM', 'PHONG_CAP_NHAT', 'PHONG_XOA', 'KHACH_THUE_CAP_NHAT',
    'KHACH_THUE_CHUYEN_PHONG', 'KHACH_THUE_TRA_PHONG', 'KHACH_THUE_CAP_NHAT_TAM_TRU', 'TAI_KHOAN_DAT_LAI_MAT_KHAU'],
  quyen: ['PHONG_THEM', 'PHONG_CAP_NHAT', 'PHONG_XOA', 'KHACH_THUE_CAP_NHAT',
    'KHACH_THUE_CHUYEN_PHONG', 'KHACH_THUE_TRA_PHONG', 'KHACH_THUE_CAP_NHAT_TAM_TRU', 'TAI_KHOAN_DAT_LAI_MAT_KHAU'],
}) {
  const document = makeDocument(['phong-body', 'phong-count', 'room-search', 'room-trang_thai',
    'btn-add-room', 'btn-del-room', 'btn-edit-room',
    'manager-permissions-status', 'khach_thue-body', 'tenant-count', 'tenant-search', 'mgKpiKhu',
    'mgKpiPhong', 'mgKpiDangThue', 'mgKpiTrong', 'managerRoomGrid', 'btnManagerReportIssue']);
  const modals = [];
  const calls = [];
  const toasts = [];
  const scopeEls = Array.from({ length: 9 }, () => ({ textContent: '' }));
  document.querySelectorAll = selector => selector === '[data-manager-scope]' ? scopeEls : [];
  configure(document);
  const ctx = {
    document,
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data: structuredClone(data) });
      if (action === 'PHAN_QUYEN_CUA_TOI') {
        if (permissions instanceof Error) throw permissions;
        return permissions;
      }
      if (action === 'PHONG_LAY_TAT_CA') return managerPage(rooms, data);
      if (action === 'KHACH_THUE_LAY_THEO_PHONG') return managerPage(managerTenantRows(), data);
      if (action === 'KHU_TRO_LAY_TAT_CA') return khus;
      if (action === 'SU_CO_LAY_THEO_KHU') return managerPage([], data);
      if (action === 'DE_XUAT_LAY_TAT_CA') return managerPage([{ id: 4, loai: 'Khac', noiDung: 'Kiểm tra mái nhà', trangThai: 'ChoDuyet', phanHoi: '' }], data);
      return [];
    } } },
    openModal: options => { modals.push(options); return () => {}; },
    UIChrome: { showToast: msg => toasts.push(msg), openModal() {}, closeModal() {} },
    toast: (msg, kind) => toasts.push({ msg, kind }),
    startAutoRefresh() {},
    setInterval: () => 0,
    setTimeout,
    console,
  };
  // The role tests exercise templates/actions; tables.browser.js exercises the real DataTables lifecycle.
  const handles = new Map();
  ctx.window.AppTables = {
    get: body => handles.get(body), bind() {},
    rows(body, options) {
      let revision = 0;
      const hidden = new Set();
      const handle = { api: { column: index => ({ visible: value => {
        if (value) hidden.delete(index); else hidden.add(index);
        const header = body.closest?.('table')?.querySelector?.('thead th:last-child');
        if (header) header.hidden = !value;
      } }) }, refresh: async () => {
        const current = ++revision;
        try {
          const params = { table: true, draw: current, start: 0, length: 25, ...options.filters() };
          const result = await (options.load ? options.load(params) : ctx.window.bridge.call(options.action, params));
          if (current !== revision) return;
          assert.ok(!Array.isArray(result) && Array.isArray(result.data), 'table action must return a paged envelope');
          options.onData?.(result);
          body.innerHTML = result.data.map(options.row).map(html => html.replace(/<td\b[^]*?<\/td>/g,
            (() => { let index = 0; return cell => hidden.has(index++) ? '' : cell; })())).join('') ||
            '<tr><td>Không có bản ghi phù hợp với bộ lọc.</td></tr>';
          options.onDraw?.();
        } catch (error) {
          if (current !== revision) return;
          await options.onError?.(error);
          body.innerHTML = `<tr><td role="alert">Không tải được dữ liệu. ${error.message} Tải lại</td></tr>`;
        }
      } };
      handles.set(body, handle);
      handle.refresh();
      return handle;
    }
  };
  const utilities = { window: {} };
  runInNewContext(readFileSync(join(root, 'shared/js/ui.js'), 'utf8'), utilities);
  Object.assign(ctx, { esc: utilities.esc, fmtMoney: utilities.fmtMoney, fmtDateOnly: utilities.fmtDateOnly });
  let ready, refresh;
  ctx.startAutoRefresh = fn => { refresh = fn; };
  document.addEventListener = (event, fn) => { if (event === 'DOMContentLoaded') ready = fn; };
  ctx.window.location = { search: '' };
  ctx.URLSearchParams = URLSearchParams;
  runInNewContext(managerJs, ctx);
  await ready();
  await new Promise(resolve => setImmediate(resolve));
  for (const name of ['renderManagerRooms', 'renderManagerTenants']) {
    const render = ctx.window[name];
    ctx.window[name] = async (...args) => { await render(...args); await new Promise(resolve => setImmediate(resolve)); };
  }
  return { ctx, document, modals, calls, toasts, scopeEls, refresh };
}

test('Quản lý bỏ ô thao tác khi không được cấp quyền tương ứng', async () => {
  const { ctx, document } = await managerContext(undefined, () => {}, { ...managerPermissions, quyen: [] });
  const headers = {};
  for (const id of ['phong-body', 'khach_thue-body']) {
    headers[id] = { hidden: false };
    document.els[id].closest = () => ({ querySelector: () => headers[id] });
  }
  await ctx.window.renderManagerRooms();
  await ctx.window.renderManagerTenants();
  for (const [id, columns] of [['phong-body', 5], ['khach_thue-body', 4]]) {
    assert.equal(headers[id].hidden, true, id);
    const row = document.els[id].innerHTML.match(/<tr data-id[^]*?<\/tr>/)?.[0];
    assert.ok(row, id);
    assert.equal((row.match(/<td\b/g) || []).length, columns, id);
  }
});

test('Quản lý không hiển thị tên khu mẫu khi chưa tải dữ liệu', () => {
  assert.doesNotMatch(managerHtml, /Khu A|Scope:/);
  assert.match(managerHtml, /data-manager-scope/);
});

test('Quản lý không còn nút Thử lại quyền; mở lại tab là cách tải lại quyền', async () => {
  assert.doesNotMatch(managerHtml, /btn-permissions-retry|Thử lại quyền/);
  assert.doesNotMatch(managerJs, /btn-permissions-retry/);
});

test('Quản lý hiển thị tên khu từ server trên mọi nhãn phạm vi', async () => {
  const { scopeEls } = await managerContext([{ id: 8, tenKhuTro: 'Khu B <ven sông>' }]);
  assert.ok(scopeEls.every(el => el.textContent === 'Khu B <ven sông>'));
});

test('Quản lý xóa tên khu cũ khi hết phân công hoặc tải khu bị lỗi', async () => {
  const { ctx, scopeEls, document, refresh } = await managerContext([{ id: 8, tenKhuTro: 'Khu B' }]);
  ctx.window.bridge.call = async () => [];
  await refresh();
  assert.ok(scopeEls.every(el => el.textContent === 'Chưa được phân công khu'));
  assert.equal(document.els.mgKpiKhu.textContent, 0);
  ctx.window.bridge.call = async () => { throw new Error('Mất kết nối'); };
  await refresh();
  assert.ok(scopeEls.every(el => el.textContent === 'Chưa tải được khu phụ trách'));
  assert.equal(document.els.mgKpiKhu.textContent, '–');
});

test('Tổng quan không yêu cầu danh sách phòng khi máy chủ xác nhận chưa phân công khu', async () => {
  const { ctx, document, refresh, toasts } = await managerContext();
  assert.equal(document.els.mgKpiPhong.textContent, 2);
  assert.match(document.els.managerRoomGrid.innerHTML, /A5/);
  const calls = [];
  ctx.window.bridge.call = async action => {
    calls.push(action);
    if (action === 'PHONG_LAY_TAT_CA') throw new Error('Khong tim thay du lieu hoac khong co quyen truy cap.');
    return [];
  };
  await refresh();
  await refresh();
  assert.ok(!calls.includes('PHONG_LAY_TAT_CA'));
  assert.deepEqual(toasts, []);
  assert.equal(document.els.mgKpiPhong.textContent, '–');
  assert.match(document.els.managerRoomGrid.innerHTML, /chưa được phân công khu trọ/i);
  assert.doesNotMatch(document.els.managerRoomGrid.innerHTML, /A5/);
});

test('Tổng quan không nhầm lỗi tải phòng ở khu đã gán với thiếu phân công', async () => {
  const { ctx, document, refresh, toasts } = await managerContext();
  ctx.window.bridge.call = async action => {
    if (action === 'KHU_TRO_LAY_TAT_CA') return [{ id: 1, tenKhuTro: 'Khu A' }];
    if (action === 'PHONG_LAY_TAT_CA') throw new Error('Khong tim thay du lieu hoac khong co quyen truy cap.');
    return [];
  };
  await refresh();
  assert.equal(document.els.mgKpiPhong.textContent, '–');
  assert.match(document.els.managerRoomGrid.innerHTML, /Không tải được danh sách phòng/);
  assert.doesNotMatch(document.els.managerRoomGrid.innerHTML, /A5|chưa được phân công/i);
  assert.deepEqual(toasts, []);
});

test('Tổng quan vẫn tải phòng khi quyền xem khu bị tắt riêng', async () => {
  const { ctx, document, refresh } = await managerContext();
  ctx.window.bridge.call = async action => {
    if (action === 'KHU_TRO_LAY_TAT_CA') throw new Error('Khong tim thay du lieu hoac khong co quyen truy cap.');
    return action === 'PHONG_LAY_TAT_CA' ? [rooms[1]] : [];
  };
  await refresh();
  assert.equal(document.els.mgKpiKhu.textContent, '–');
  assert.equal(document.els.mgKpiPhong.textContent, 1);
  assert.match(document.els.managerRoomGrid.innerHTML, /A6/);
});

test('Tiếp nhận thuê phòng phân biệt thiếu phân công với lỗi tải và cho thử lại', async () => {
  const host = { dataset: { role: 'QuanLy' }, innerHTML: '' };
  const ctx = {
    document: { getElementById: () => host, addEventListener() {} },
    window: { bridge: {} },
    esc: String,
  };
  const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(readFileSync(join(root, 'shared/js/rental-workflow.js'), 'utf8'), ctx);
  for (const sites of [[], [{ id: 1 }], null]) {
    ctx.window.bridge.call = async action => {
      if (action === 'KHU_TRO_LAY_TAT_CA' && sites !== null) return sites;
      throw new Error('Khong tim thay du lieu hoac khong co quyen truy cap.');
    };
    await ctx.window.RentalWorkflow.load();
    await ctx.window.AppTables.get(rentalBody)?.ready;
    assert.match(rentalBody.tableError, sites?.length === 0 ? /chưa được phân công khu trọ/i : /Không tải được yêu cầu thuê phòng/);
    assert.match(host.innerHTML, /data-rental="refresh"/);
    assert.doesNotMatch(host.innerHTML, /Khong tim thay/);
  }
  ctx.window.bridge.call = async () => [];
  await ctx.window.RentalWorkflow.load();
    await ctx.window.AppTables.get(rentalBody)?.ready;
  assert.match(host.innerHTML, /Chưa có yêu cầu thuê/);
});

test('Phòng và người thuê chỉ có một chân bảng do bảng dùng chung hiển thị', () => {
  assert.doesNotMatch(managerHtml, /id="(?:phong|tenant)-count"/);
  for (const html of [managerHtml, readFileSync(join(root, 'letan/index.html'), 'utf8')])
    assert.doesNotMatch(html, /<div class="tblfoot">\s*<span><\/span>\s*<\/div>/);
});

test('Quản lý tải người thuê bằng một truy vấn phân trang, không gọi từng phòng', async () => {
  const { ctx, document, calls } = await managerContext();
  await ctx.window.renderManagerTenants();
  const tenantCalls = calls.filter(c => c.action === 'KHACH_THUE_LAY_THEO_PHONG');
  assert.equal(tenantCalls.length, 1);
  assert.equal(tenantCalls[0].data.table, true);
  assert.equal(tenantCalls[0].data.length, 25);
  assert.equal(tenantCalls[0].data.phongId, null);
  assert.ok(!tenantCalls.some(c => c.data.phongId === 0), 'không được gọi phongId=0 vì server trả khách chưa gán của mọi khu');
  assert.match(document.els['khach_thue-body'].innerHTML, /Lê Văn Năm/);
  assert.match(document.els['khach_thue-body'].innerHTML, /Trần Thị Sáu/);
  assert.match(document.els['khach_thue-body'].innerHTML, /A5/);
  assert.equal(document.els['tenant-count'].textContent, '', 'Bảng dùng chung đã có số đếm');
});

test('Đặt lại mật khẩu người thuê gửi tenDangNhap lấy từ dữ liệu đã tải, không gửi taiKhoanId', async () => {
  const { ctx, modals, calls } = await managerContext();
  await ctx.window.renderManagerTenants();
  ctx.window.resetTenantPasswordUI(70);
  assert.equal(modals.length, 1);
  await modals[0].onSubmit({ matKhauMoi: 'abcdef' });
  const sent = calls.find(c => c.action === 'TAI_KHOAN_DAT_LAI_MAT_KHAU').data;
  assert.deepEqual(sent, { tenDangNhap: 'khach5', matKhauMoi: 'abcdef' });
});

test('Quản lý chưa được gán khu có hướng dẫn khôi phục thay vì lỗi thô và số đếm bằng không', async () => {
  const { ctx, document } = await managerContext([]);
  ctx.window.bridge.call = async action => {
    if (action === 'KHU_TRO_LAY_TAT_CA') return [];
    throw new Error('Khong tim thay du lieu hoac khong co quyen truy cap.');
  };
  for (const [load, body, count] of [
    ['renderManagerRooms', 'phong-body', 'phong-count'],
    ['renderManagerTenants', 'khach_thue-body', 'tenant-count'],
  ]) {
    await ctx.window[load]();
    assert.match(document.els[body].innerHTML, /chưa được phân công khu trọ/i);
    assert.match(document.els[body].innerHTML, /Chủ trọ/);
    if (load === 'renderManagerTenants') assert.match(document.els[body].innerHTML, new RegExp(`onclick="${load}\\(\\)"`));
    assert.doesNotMatch(document.els[body].innerHTML, /Khong tim thay/);
    assert.notEqual(document.els[count].textContent, 'Tổng: 0 / 2 bản ghi');
  }
});

test('Lỗi tải không bị hiểu là chưa được phân công và không giữ hành động trên dữ liệu cũ', async () => {
  const { ctx, document, modals } = await managerContext();
  await ctx.window.renderManagerRooms();
  await ctx.window.renderManagerTenants();
  ctx.window.selectManagerRoom(5);
  ctx.window.bridge.call = async () => { throw new Error('Mất kết nối'); };
  await ctx.window.renderManagerRooms();
  await ctx.window.renderManagerTenants();
  for (const id of ['phong-body', 'khach_thue-body']) {
    assert.match(document.els[id].innerHTML, /Không tải được dữ liệu/);
    assert.doesNotMatch(document.els[id].innerHTML, /chưa được phân công/);
    assert.match(document.els[id].innerHTML, /Tải lại/);
  }
  assert.equal(document.els['btn-edit-room'].disabled, true);
  assert.equal(document.els['phong-count'].textContent, '', 'Không thêm thông báo lỗi thứ hai dưới bảng');
  assert.equal(document.els['tenant-count'].textContent, '', 'Không thêm thông báo lỗi thứ hai dưới bảng');
  ctx.window.editSelectedManagerRoom(5);
  ctx.window.resetTenantPasswordUI(70);
  assert.equal(modals.length, 0, 'không mở form từ cache đã lỗi');
});

test('Lỗi tải cũ không ghi đè danh sách phòng đã tải lại thành công', async () => {
  const { ctx, document } = await managerContext();
  let resolveScope;
  ctx.window.bridge.call = async action => {
    if (action === 'KHU_TRO_LAY_TAT_CA') return new Promise(resolve => { resolveScope = resolve; });
    throw new Error('Khong tim thay du lieu hoac khong co quyen truy cap.');
  };
  const first = ctx.window.renderManagerRooms();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof resolveScope, 'function');
  ctx.window.bridge.call = async (_, data) => managerPage(rooms, data);
  await ctx.window.renderManagerRooms();
  resolveScope([]);
  await first;
  assert.match(document.els['phong-body'].innerHTML, /A5/);
  assert.equal(document.els['phong-count'].textContent, '', 'Bảng dùng chung đã có số đếm');
});

test('Bộ lọc phòng không khớp không bị trình bày như khu chưa có phòng', async () => {
  const { ctx, document } = await managerContext();
  document.els['room-search'].value = 'không tồn tại';
  await ctx.window.renderManagerRooms();
  assert.match(document.els['phong-body'].innerHTML, /phù hợp.*bộ lọc/);
  assert.equal(document.els['phong-count'].textContent, '', 'Bảng dùng chung đã có số đếm');
});

test('Nút sửa trong dòng sửa đúng phòng vừa bấm, không phụ thuộc dòng đang chọn trước đó', async () => {
  const { ctx, document, modals } = await managerContext();
  await ctx.window.renderManagerRooms();
  assert.match(document.els['phong-body'].innerHTML, /editSelectedManagerRoom\(6\)/);
  ctx.window.editSelectedManagerRoom(6);
  assert.equal(modals.length, 1);
  assert.match(modals[0].title, /A6/);
  assert.equal(document.els['btn-edit-room'].disabled, false);
});

test('Tải lại thành công giữ lựa chọn phòng vẫn còn hiển thị', async () => {
  const { ctx, document } = await managerContext();
  await ctx.window.renderManagerRooms();
  ctx.window.selectManagerRoom(5);
  await ctx.window.renderManagerRooms();
  assert.equal(document.els['btn-edit-room'].disabled, false);
  assert.match(document.els['phong-body'].innerHTML, /data-id="5" class="sel"/);
});

test('Nút Sửa trên thanh công cụ tắt khi chưa chọn phòng và khi phòng đang chọn bị lọc khỏi bảng', async () => {
  const { ctx, document } = await managerContext();
  await ctx.window.renderManagerRooms();
  assert.equal(document.els['btn-edit-room'].disabled, true);
  ctx.window.selectManagerRoom(5, { parentNode: null, classList: { add() {}, remove() {} } });
  assert.equal(document.els['btn-edit-room'].disabled, false);
  document.els['room-search'].value = 'A6';
  await ctx.window.renderManagerRooms();
  assert.equal(document.els['btn-edit-room'].disabled, true);
});

test('Bộ lọc tạm trú kết hợp phòng và tìm kiếm; tài khoản khóa không hiện Hoạt động', async () => {
  const { ctx, document } = await managerContext(undefined, document => {
    for (const id of ['tenant-room', 'tenant-tam-tru']) document.els[id] = makeElement(id);
  });
  ctx.window.bridge.call = async (action, data) => action === 'PHONG_LAY_TAT_CA' ? rooms
    : action === 'KHACH_THUE_LAY_THEO_PHONG' ? managerPage(managerTenantRows().map(t => ({ ...t, biKhoa: t.id === 70, lyDoKhoa: '<b>Nợ</b>' })), data) : [];
  document.els['tenant-tam-tru'].value = 'true';
  document.els['tenant-search'].value = 'Năm';
  document.els['tenant-room'].value = '5';
  await ctx.window.renderManagerTenants();
  const html = document.els['khach_thue-body'].innerHTML;
  assert.match(html, /Lê Văn Năm/);
  assert.doesNotMatch(html, /Trần Thị Sáu|Hoạt động/);
  assert.match(html, /Đã khóa/);
  assert.doesNotMatch(html, /<b>Nợ<\/b>/);
  document.els['tenant-tam-tru'].value = 'false';
  await ctx.window.renderManagerTenants();
  assert.equal(document.els['tenant-count'].textContent, '', 'Bảng dùng chung đã có số đếm');
  assert.match(document.els['khach_thue-body'].innerHTML, /bộ lọc/);
  document.els['tenant-room'].value = '';
  document.els['tenant-search'].value = '';
  await ctx.window.renderManagerTenants();
  assert.match(document.els['khach_thue-body'].innerHTML, /Trần Thị Sáu/);
  assert.doesNotMatch(document.els['khach_thue-body'].innerHTML, /Lê Văn Năm/);
});

const managerPermissions = { vaiTro: 'QuanLy', khuTroId: 1,
  quyen: ['PHONG_THEM', 'PHONG_CAP_NHAT', 'PHONG_XOA', 'KHACH_THUE_CAP_NHAT', 'KHACH_THUE_CHUYEN_PHONG', 'KHACH_THUE_TRA_PHONG', 'KHACH_THUE_CAP_NHAT_TAM_TRU', 'TAI_KHOAN_DAT_LAI_MAT_KHAU'], hoTro: [] };

test('Quyền lỗi hoặc rỗng đóng mọi thao tác ghi, không suy quyền từ vai trò', async () => {
  for (const permission of [new Error('Mất kết nối'), { ...managerPermissions, quyen: [] }, { hanhDong: managerPermissions.quyen, khuTroId: 1 }]) {
    const { ctx, document, modals, calls } = await managerContext(undefined, () => {}, permission);
    await ctx.window.renderManagerRooms();
    await ctx.window.renderManagerTenants();
    ctx.window.selectManagerRoom(5);
    ctx.window.editSelectedManagerRoom(5);
    ctx.window.resetTenantPasswordUI(70);
    assert.equal(modals.length, 0);
    assert.equal(document.els['btn-edit-room'].hidden, true);
    assert.equal(document.els['btn-add-room'].hidden, true);
    assert.doesNotMatch(document.els['phong-body'].innerHTML, /onclick="[^"]*editSelectedManagerRoom/);
    assert.doesNotMatch(document.els['khach_thue-body'].innerHTML, /onclick="[^"]*resetTenantPasswordUI/);
    if (permission instanceof Error || !permission.quyen) assert.match(document.els['manager-permissions-status'].textContent, /Chưa tải được quyền thao tác/);
    assert.ok(calls.some(c => c.action === 'PHAN_QUYEN_CUA_TOI' && c.data === undefined));
  }
});

test('Quản lý tạo phòng trong khu được gán, không chọn khu khác', async () => {
  const { ctx, modals, calls } = await managerContext();
  ctx.window.addManagerRoom();
  const form = modals[0];
  assert.ok(form);
  assert.ok(!form.fields.some(f => f.name === 'khuTroId'));
  await form.onSubmit({ soPhong: 'A7', soNguoiToiDa: '2', giaThue: '1000000', moTa: '' });
  assert.deepEqual(calls.find(c => c.action === 'PHONG_THEM').data, { khuTroId: 1, soPhong: 'A7', soNguoiToiDa: 2, giaThue: 1000000, moTa: '' });
});

test('Quản lý không thấy giá, chỉ gửi thông tin vận hành khi sửa phòng', async () => {
  const { ctx, document, modals, calls } = await managerContext();
  await ctx.window.renderManagerRooms();
  assert.doesNotMatch(managerHtml, /Giá\/tháng/);
  assert.doesNotMatch(document.els['phong-body'].innerHTML, /2[.,]000[.,]000|2[.,]500[.,]000/);
  ctx.window.editSelectedManagerRoom(6);
  const form = modals[0];
  assert.ok(!form.fields.some(f => f.name === 'giaThue'));
  for (const soNguoiToiDa of ['2.5', '-1']) {
    await assert.rejects(form.onSubmit({ soPhong: 'A6', soNguoiToiDa, trangThai: 'Trong' }), /Sức chứa/);
  }
  await form.onSubmit({ soPhong: 'A6', giaThue: '2000000', soNguoiToiDa: '2', moTa: 'Cửa sổ', trangThai: 'Trong' });
  assert.deepEqual(calls.find(c => c.action === 'PHONG_CAP_NHAT').data, { phongId: 6, soPhong: 'A6', soNguoiToiDa: 2, moTa: 'Cửa sổ', trangThai: 'Trong' });
});

test('Xóa phòng cần quyền riêng và xác nhận, giữ lỗi nghiệp vụ, tải lại và bỏ chọn', async () => {
  const { ctx, document, calls, toasts } = await managerContext();
  await ctx.window.renderManagerRooms();
  ctx.window.selectManagerRoom(6);
  ctx.confirmDialog = async () => false;
  await ctx.window.deleteSelectedManagerRoom();
  assert.ok(!calls.some(c => c.action === 'PHONG_XOA'));
  ctx.confirmDialog = async () => true;
  const original = ctx.window.bridge.call;
  ctx.window.bridge.call = async (action, data) => {
    if (action === 'PHONG_XOA') throw Error('Phòng còn hợp đồng đang mở, không thể xóa.');
    return original(action, data);
  };
  await ctx.window.deleteSelectedManagerRoom();
  assert.match(toasts.at(-1), /Phòng còn hợp đồng/);
  assert.match(document.els['phong-body'].innerHTML, /A6/);
  ctx.window.bridge.call = original;
  await ctx.window.deleteSelectedManagerRoom();
  assert.deepEqual(calls.find(c => c.action === 'PHONG_XOA').data, { phongId: 6 });
  assert.equal(document.els['btn-del-room'].disabled, true);
  assert.equal(document.els['btn-edit-room'].disabled, true);
  const denied = await managerContext(undefined, () => {}, { ...managerPermissions, quyen: ['PHONG_CAP_NHAT'] });
  await denied.ctx.window.renderManagerRooms();
  denied.ctx.window.selectManagerRoom(6);
  await denied.ctx.window.deleteSelectedManagerRoom();
  assert.ok(!denied.calls.some(c => c.action === 'PHONG_XOA'));
});

test('Sửa người thuê gửi hồ sơ tối thiểu, không mật khẩu/phòng/tạm trú', async () => {
  const { ctx, document, modals, calls } = await managerContext();
  await ctx.window.renderManagerTenants();
  assert.match(document.els['khach_thue-body'].innerHTML, /editSelectedManagerTenant\(70\)/);
  ctx.window.editSelectedManagerTenant(70);
  assert.deepEqual(Array.from(modals[0].fields, f => f.name), ['hoTen', 'ngaySinh', 'cccd', 'soDienThoai', 'queQuan', 'noiLamViec']);
  await modals[0].onSubmit({ hoTen: 'Lê Năm', ngaySinh: '1990-01-01', cccd: '012345678901', soDienThoai: '0900000005', queQuan: 'HN', noiLamViec: 'X', matKhauMoi: 'forbidden', phongId: '99', daDangKyTamTru: 'false' });
  assert.deepEqual(calls.find(c => c.action === 'KHACH_THUE_CAP_NHAT').data, { taiKhoanId: 70, hoTen: 'Lê Năm', ngaySinh: '1990-01-01', cccd: '012345678901', soDienThoai: '0900000005', queQuan: 'HN', noiLamViec: 'X' });
  document.els['tenant-search'].value = 'Sáu';
  await ctx.window.renderManagerTenants();
  assert.doesNotMatch(document.els['khach_thue-body'].innerHTML, /editSelectedManagerTenant\(70\)/);
});

test('Thao tác từng người thuê nằm trong cột Thao tác; Tạm trú chỉ còn trạng thái và nút xem gọn', async () => {
  const { ctx, document } = await managerContext(undefined, () => {},
    { ...managerPermissions, quyen: [...managerPermissions.quyen, 'TAM_TRU_FILE_DANH_SACH'] });
  await ctx.window.renderManagerTenants();
  const row = document.els['khach_thue-body'].innerHTML.split('</tr>')[0];
  assert.equal((row.match(/<td\b/g) || []).length, 5, 'bảng gộp còn 5 cột');
  assert.match(row, /<td><div class="tenant-residence"><span class="tag done">Đã nộp<\/span>[\s\S]*openManagerTenantDocs\(70\)[\s\S]*<\/div><\/td>/);
  assert.match(row, /<td class="tenant-actions">[\s\S]*editSelectedManagerTenant\(70\)[\s\S]*moveSelectedManagerTenant\(70\)[\s\S]*checkoutSelectedManagerTenant\(70\)[\s\S]*resetTenantPasswordUI\(70\)[\s\S]*<\/td>/);
  assert.doesNotMatch(row, /Đang thuê/, 'cột Trạng thái luôn một giá trị được bỏ');
  const profile = row.match(/<td class="tenant-profile">([\s\S]*?)<\/td>/)?.[1] || '';
  for (const value of ['Lê Văn Năm', '012345678901', '01/01/1990', '0900000005', 'HN']) assert.ok(profile.includes(value), value);
  assert.match(managerHtml, /<th>Phòng<\/th><th>Hồ sơ<\/th><th>Tài khoản<\/th><th>Tạm trú<\/th><th>Thao tác<\/th>/);
  assert.match(managerHtml, /id="khach_thue-body"><tr><td class="manager-table-state" colspan="5"/);
});

test('CSS bảng người thuê cuộn ngang không ghim che tiêu điểm', () => {
  assert.match(managerCss, /#tab-khach_thue \.tbl tbody tr\[data-id\] td:first-child/);
  assert.doesNotMatch(managerCss, /#tab-khach_thue \.tbl tbody td:first-child/);
  assert.doesNotMatch(managerCss, /#tab-khach_thue \.tblwrap \{ scroll-padding-right: 176px; \}/);
  assert.doesNotMatch(managerCss, /#tab-khach_thue \.tbl td\.tenant-actions \{[^}]*position: sticky/,
    'cột Thao tác không ghim đè lên tiêu điểm khi cuộn ngang');
  assert.match(managerCss, /\.tenant-meta \{ margin-top: 2px; font-size: 12px;/);
});

test('Trong lúc tải lại quyền, nút thao tác dòng bị khóa cho tới khi có kết quả', async () => {
  let visit, answer;
  const rowButtons = Array.from({ length: 6 }, (_, i) => makeElement(`row-action-${i}`));
  const { ctx } = await managerContext(undefined, document => {
    const pane = { id: 'tab-khach_thue', hidden: true, parentElement: { scrollTop: 0 }, querySelector: () => null };
    document.els[pane.id] = pane;
    const button = { getAttribute: () => pane.id, classList: { toggle() {} }, setAttribute() {}, removeAttribute() {},
      addEventListener(event, fn) { visit = fn; } };
    const query = document.querySelectorAll;
    document.querySelectorAll = selector => selector === '.nav-btn[data-manager-pane]' ? [button]
      : selector === '.manager-pane' ? [pane]
      : selector === '[data-tenant-action], [data-residence-action]' ? rowButtons : query(selector);
  });
  ctx.window.bridge.call = async action => action === 'PHAN_QUYEN_CUA_TOI'
    ? new Promise(done => { answer = done; }) : [];
  const visiting = visit();
  await new Promise(done => setImmediate(done));
  assert.equal(rowButtons.every(btn => btn.disabled), true, 'đang tải quyền thì khóa mọi nút dòng');
  answer(managerPermissions);
  await visiting;
  assert.equal(rowButtons.every(btn => btn.disabled), false, 'có quyền rồi thì mở lại');
});

test('Chuyển phòng chỉ chọn phòng trong khu, không bảo trì/cùng phòng/đầy; trả phòng và tạm trú đúng action', async () => {
  const { ctx, modals, calls } = await managerContext();
  const original = ctx.window.bridge.call;
  ctx.window.bridge.call = async (action, data) => action === 'PHONG_LAY_TAT_CA' ? [...rooms,
    { id: 8, khuTroId: 2, soPhong: 'B8', soNguoiToiDa: 2, soNguoiHienTai: 0, trangThai: 'Trong' },
    { id: 9, khuTroId: 1, soPhong: 'A9', soNguoiToiDa: 2, soNguoiHienTai: 0, trangThai: 'BaoTri' },
    { id: 10, khuTroId: 1, soPhong: 'A10', soNguoiToiDa: 2, soNguoiHienTai: 2, trangThai: 'DaThue' }] : original(action, data);
  await ctx.window.renderManagerTenants();
  await ctx.window.moveSelectedManagerTenant(70);
  assert.deepEqual(Array.from(modals[0].fields[0].options, o => o.value), ['6']);
  await assert.rejects(modals[0].onSubmit({ phongId: '8' }));
  await modals[0].onSubmit({ phongId: '6' });
  assert.deepEqual(calls.find(c => c.action === 'KHACH_THUE_CHUYEN_PHONG').data, { taiKhoanId: 70, phongIdMoi: 6 });
  ctx.confirmDialog = async () => false;
  await ctx.window.checkoutSelectedManagerTenant(70);
  assert.ok(!calls.some(c => c.action === 'KHACH_THUE_TRA_PHONG'));
  ctx.confirmDialog = async () => true;
  await ctx.window.checkoutSelectedManagerTenant(70);
  assert.deepEqual(calls.find(c => c.action === 'KHACH_THUE_TRA_PHONG').data, { taiKhoanId: 70 });
  await ctx.window.updateManagerTenantTamTru(70);
  assert.deepEqual(calls.find(c => c.action === 'KHACH_THUE_CAP_NHAT_TAM_TRU').data, { taiKhoanId: 70, daDangKyTamTru: false });
  assert.ok(!calls.some(c => c.action === 'KHACH_THUE_XOA'));
});

test('Không quyền tạm trú thì không có nút hoặc gửi cờ; không có biKhoa thì hiện gạch ngang, ngày Việt Nam', async () => {
  const { ctx, document, calls } = await managerContext(undefined, () => {}, { ...managerPermissions, quyen: ['KHACH_THUE_CAP_NHAT'] });
  await ctx.window.renderManagerTenants();
  const html = document.els['khach_thue-body'].innerHTML;
  assert.doesNotMatch(html, /Hoạt động|updateManagerTenantTamTru\(/);
  assert.match(html, /01\/01\/1990/);
  assert.match(html, /<td>—<\/td>/);
  await ctx.window.updateManagerTenantTamTru(70);
  assert.ok(!calls.some(c => c.action === 'KHACH_THUE_CAP_NHAT_TAM_TRU'));
});

test('Mở lại tab sau khi mất quyền gỡ ngay thao tác cũ và handler từ chối', async () => {
  let visit;
  let response = { ...managerPermissions, quyen: [...managerPermissions.quyen, 'TAM_TRU_FILE_DANH_SACH'] };
  const { ctx, document, calls } = await managerContext(undefined, document => {
    const pane = { id: 'tab-khach_thue', hidden: true, parentElement: { scrollTop: 0 }, querySelector: () => null };
    document.els[pane.id] = pane;
    const button = { getAttribute: () => pane.id, classList: { toggle() {} }, setAttribute() {}, removeAttribute() {},
      addEventListener(event, fn) { visit = fn; } };
    const query = document.querySelectorAll;
    document.querySelectorAll = selector => selector === '.nav-btn[data-manager-pane]' ? [button]
      : selector === '.manager-pane' ? [pane] : query(selector);
  }, { ...managerPermissions, quyen: [...managerPermissions.quyen, 'TAM_TRU_FILE_DANH_SACH'] });
  const original = ctx.window.bridge.call;
  ctx.window.bridge.call = async (action, data) => {
    calls.push({ action, data: structuredClone(data) });
    if (action === 'PHAN_QUYEN_CUA_TOI') return response;
    return original(action, data);
  };
  await visit();
  await new Promise(done => setImmediate(done));
  assert.match(document.els['khach_thue-body'].innerHTML, /data-tenant-action="edit"/);
  response = { ...response, quyen: ['TAM_TRU_FILE_DANH_SACH'] };
  await visit();
  await new Promise(done => setImmediate(done));
  const html = document.els['khach_thue-body'].innerHTML;
  assert.doesNotMatch(html, /data-tenant-action|resetTenantPasswordUI/);
  assert.match(html, /data-residence-action="docs"/, 'quyền xem hồ sơ còn hiệu lực vẫn hiện');
  ctx.window.editSelectedManagerTenant(70);
  ctx.window.resetTenantPasswordUI(70);
  await ctx.window.checkoutSelectedManagerTenant(70);
  assert.ok(!calls.some(c => ['KHACH_THUE_CAP_NHAT', 'KHACH_THUE_TRA_PHONG', 'TAI_KHOAN_DAT_LAI_MAT_KHAU'].includes(c.action)));
});

test('Quyền thao tác được làm mới khi mở lại tab: cấp, thu hồi, lỗi tạm thời và mở lại', async () => {
  let visit;
  const { ctx, document, calls } = await managerContext(undefined, document => {
    const pane = { id: 'tab-phong', hidden: true, parentElement: { scrollTop: 0 }, querySelector: () => null };
    document.els['tab-phong'] = pane;
    const button = { getAttribute: () => pane.id, classList: { toggle() {} }, setAttribute() {}, removeAttribute() {},
      addEventListener(event, fn) { visit = fn; } };
    const query = document.querySelectorAll;
    document.querySelectorAll = selector => selector === '.nav-btn[data-manager-pane]' ? [button]
      : selector === '.manager-pane' ? [pane] : query(selector);
  }, { ...managerPermissions, quyen: [] });
  assert.equal(document.els['btn-del-room'].hidden, true);
  let response = managerPermissions;
  ctx.window.bridge.call = async (action, data) => {
    calls.push({ action, data });
    if (action === 'PHAN_QUYEN_CUA_TOI') { if (response instanceof Error) throw response; return response; }
    return action === 'PHONG_LAY_TAT_CA' ? managerPage(rooms, data) : [];
  };
  await visit();
  assert.equal(document.els['btn-del-room'].hidden, false);
  const permissionCalls = calls.filter(c => c.action === 'PHAN_QUYEN_CUA_TOI').length;
  await ctx.window.renderManagerRooms();
  document.els['room-search'].value = 'A';
  await ctx.window.renderManagerRooms();
  assert.equal(calls.filter(c => c.action === 'PHAN_QUYEN_CUA_TOI').length, permissionCalls, 'tải/lọc bảng không hỏi lại quyền');
  response = { ...managerPermissions, quyen: managerPermissions.quyen.filter(code => code !== 'PHONG_XOA') };
  await visit();
  assert.equal(document.els['btn-del-room'].hidden, true);
  response = new Error('Mất kết nối');
  await visit();
  assert.equal(document.els['btn-del-room'].hidden, true, 'lỗi làm mới phải bỏ quyền cũ trước khi ẩn');
  assert.match(document.els['manager-permissions-status'].textContent, /Chưa tải được quyền thao tác/);
  response = managerPermissions;
  await visit();
  assert.equal(document.els['btn-del-room'].hidden, false);
  assert.equal(document.els['manager-permissions-status'].hidden, true);
});

test('Thao tác xóa/trả phòng chỉ gửi một lần khi đang chờ; lỗi tải gỡ thao tác người thuê cũ', async () => {
  for (const [load, select, action, bridgeAction, button, id] of [
    ['renderManagerRooms', 'selectManagerRoom', 'deleteSelectedManagerRoom', 'PHONG_XOA', 'btn-del-room', 6],
    ['renderManagerTenants', 'selectManagerTenant', 'checkoutSelectedManagerTenant', 'KHACH_THUE_TRA_PHONG', null, 70],
  ]) {
    let rowButtons;
    const { ctx, document } = await managerContext(undefined, document => {
      if (button) return;
      rowButtons = [makeElement('row-action')];
      const query = document.querySelectorAll;
      document.querySelectorAll = selector =>
        selector === '[data-tenant-action], [data-residence-action]' ? rowButtons : query(selector);
    });
    await ctx.window[load]();
    ctx.window[select](id);
    let resolve, writes = 0;
    ctx.confirmDialog = async () => true;
    ctx.window.bridge.call = async (requested, data) => {
      if (requested === bridgeAction) { writes++; return new Promise(done => { resolve = done; }); }
      return requested === 'PHONG_LAY_TAT_CA' ? managerPage(rooms, data) : managerPage([], data);
    };
    const first = button ? ctx.window[action]() : ctx.window[action](id);
    await new Promise(done => setImmediate(done));
    if (button) assert.equal(document.els[button].disabled, true);
    else assert.equal(rowButtons[0].disabled, true);
    button ? await ctx.window[action]() : await ctx.window[action](id);
    assert.equal(writes, 1);
    resolve({ ok: true });
    await first;
    if (button) continue;
    ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
    await ctx.window.renderManagerTenants();
    assert.doesNotMatch(document.els['khach_thue-body'].innerHTML, /data-tenant-action|data-residence-action/);
  }
});

test('Quản lý xóa mô tả phòng gửi chuỗi rỗng thay vì null giữ giá trị cũ', async () => {
  const { ctx, modals, calls } = await managerContext();
  await ctx.window.renderManagerRooms();
  ctx.window.editSelectedManagerRoom(5);
  await modals.at(-1).onSubmit({ soPhong: 'A5', giaThue: '2500000', soNguoiToiDa: '2', moTa: '  ', trangThai: 'DaThue' });
  assert.equal(calls.find(c => c.action === 'PHONG_CAP_NHAT').data.moTa, '');
});

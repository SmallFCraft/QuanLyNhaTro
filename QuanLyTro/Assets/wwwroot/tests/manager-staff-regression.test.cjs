const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const staffJs = readFileSync(join(root, 'nhanvien', 'main.js'), 'utf8');
const managerJs = readFileSync(join(root, 'quanly', 'main.js'), 'utf8');
const managerHtml = readFileSync(join(root, 'quanly', 'index.html'), 'utf8');

function makeElement(id) {
  return {
    id, innerHTML: '', textContent: '', value: '', disabled: false, hidden: false,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {}, querySelectorAll: () => [], querySelector: () => null,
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
  runInNewContext(staffJs, ctx);
  return { ctx, modals, calls, toasts };
}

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

test('Mục Đề xuất đã gửi và Sự cố mở Tổng quan trước khi cuộn đến thẻ', () => {
  const screens = ['s03', 's04', 's05'].map(id => ({ id, classList: {
    active: false,
    contains(name) { return name === 'active' && this.active; },
    toggle(name, active) { if (name === 'active') this.active = active; },
  } }));
  const drawerBackdrop = { open: false, classList: { remove() { drawerBackdrop.open = false; } } };
  const targets = new Map(['managerProposalsCard', 'managerIncidentsCard'].map(id => [id, {
    closest: selector => selector === '.screen-view' ? screens[0] : null,
    scrollIntoView() {
      assert.equal(screens[0].classList.active, true, 'Tổng quan phải hiện trước khi cuộn');
      assert.equal(drawerBackdrop.open, false, 'menu thu gọn phải đóng trước khi cuộn');
      this.scrolled = true;
    },
    focus() { this.focused = true; },
  }]));
  let clickHandler;
  const document = {
    getElementById: id => id === 'drawerBackdrop' ? drawerBackdrop : targets.get(id),
    querySelectorAll: selector => selector === '.screen-view' ? screens : [],
    addEventListener(type, handler) { if (type === 'click') clickHandler = handler; },
  };
  runInNewContext(readFileSync(join(root, 'shared/js/chrome.js'), 'utf8'), { document, window: {} });
  for (const screen of [screens[1], screens[2], screens[0]]) {
    for (const [id, card] of targets) {
      for (const s of screens) s.classList.active = s === screen;
      drawerBackdrop.open = true;
      card.scrolled = card.focused = false;
      const button = { dataset: { scroll: id }, closest(selector) { return selector === '[data-scroll]' ? this : null; } };
      clickHandler({ target: button });
      assert.deepEqual(screens.filter(s => s.classList.active).map(s => s.id), ['s03']);
      assert.ok(card.scrolled && card.focused, id);
    }
  }
});

const rooms = [
  { id: 5, soPhong: 'A5', giaThue: 2500000, soNguoiToiDa: 2, soNguoiHienTai: 1, trangThai: 'DaThue' },
  { id: 6, soPhong: 'A6', giaThue: 2000000, soNguoiToiDa: 1, soNguoiHienTai: 0, trangThai: 'Trong' },
];

const tenantsByRoom = {
  5: [{ id: 70, tenDangNhap: 'khach5', hoTen: 'Lê Văn Năm', cccd: '012345678901', ngaySinh: '1990-01-01', soDienThoai: '0900000005', queQuan: 'HN', phongId: 5, daDangKyTamTru: true }],
  6: [{ id: 71, tenDangNhap: 'khach6', hoTen: 'Trần Thị Sáu', cccd: '012345678902', ngaySinh: '1995-02-02', soDienThoai: '0900000006', queQuan: 'HP', phongId: 6, daDangKyTamTru: false }],
};

async function managerContext(khus = [{ id: 1, tenKhuTro: 'Khu A' }]) {
  const document = makeDocument(['phong-body', 'phong-count', 'room-search', 'room-trang_thai',
    'btn-edit-room', 'khach_thue-body', 'tenant-count', 'tenant-search', 'mgKpiKhu',
    'mgKpiPhong', 'mgKpiDangThue', 'mgKpiTrong', 'managerRoomGrid', 'btnManagerReportIssue']);
  const modals = [];
  const calls = [];
  const toasts = [];
  const scopeEls = Array.from({ length: 9 }, () => ({ textContent: '' }));
  document.querySelectorAll = selector => selector === '[data-manager-scope]' ? scopeEls : [];
  const ctx = {
    document,
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data: structuredClone(data) });
      if (action === 'PHONG_LAY_TAT_CA') return rooms;
      if (action === 'KHACH_THUE_LAY_THEO_PHONG') return tenantsByRoom[data.phongId] || [];
      if (action === 'KHU_TRO_LAY_TAT_CA') return khus;
      return [];
    } } },
    openModal: options => { modals.push(options); return () => {}; },
    UIChrome: { showToast: msg => toasts.push(msg), openModal() {}, closeModal() {} },
    toast: (msg, kind) => toasts.push({ msg, kind }),
    esc: s => String(s ?? ''),
    fmtMoney: n => String(Number(n) || 0),
    startAutoRefresh() {},
    setInterval: () => 0,
    setTimeout,
    console,
  };
  let ready, refresh;
  ctx.startAutoRefresh = fn => { refresh = fn; };
  document.addEventListener = (event, fn) => { if (event === 'DOMContentLoaded') ready = fn; };
  ctx.window.location = { search: '' };
  ctx.URLSearchParams = URLSearchParams;
  runInNewContext(managerJs, ctx);
  await ready();
  await new Promise(resolve => setImmediate(resolve));
  return { ctx, document, modals, calls, toasts, scopeEls, refresh };
}

test('Quản lý không hiển thị tên khu mẫu khi chưa tải dữ liệu', () => {
  assert.doesNotMatch(managerHtml, /Khu A|Scope:/);
  assert.match(managerHtml, /data-manager-scope/);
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
  runInNewContext(readFileSync(join(root, 'shared/js/rental-workflow.js'), 'utf8'), ctx);
  for (const sites of [[], [{ id: 1 }], null]) {
    ctx.window.bridge.call = async action => {
      if (action === 'DAT_LICH_LAY') return [];
      if (action === 'KHU_TRO_LAY_TAT_CA' && sites !== null) return sites;
      throw new Error('Khong tim thay du lieu hoac khong co quyen truy cap.');
    };
    await ctx.window.RentalWorkflow.load();
    assert.match(host.innerHTML, sites?.length === 0 ? /chưa được phân công khu trọ/i : /Không tải được yêu cầu thuê phòng/);
    assert.match(host.innerHTML, /data-rental="refresh"/);
    assert.doesNotMatch(host.innerHTML, /Khong tim thay/);
  }
  ctx.window.bridge.call = async () => [];
  await ctx.window.RentalWorkflow.load();
  assert.match(host.innerHTML, /Chưa có yêu cầu thuê/);
});

test('Quản lý tải người thuê của từng phòng trong khu, không hỏi danh sách chưa gán phòng toàn hệ thống', async () => {
  const { ctx, document, calls } = await managerContext();
  await ctx.window.renderManagerTenants();
  const tenantCalls = calls.filter(c => c.action === 'KHACH_THUE_LAY_THEO_PHONG');
  assert.deepEqual(tenantCalls.map(c => c.data.phongId).sort(), [5, 6]);
  assert.ok(!tenantCalls.some(c => c.data.phongId === 0), 'không được gọi phongId=0 vì server trả khách chưa gán của mọi khu');
  assert.match(document.els['khach_thue-body'].innerHTML, /Lê Văn Năm/);
  assert.match(document.els['khach_thue-body'].innerHTML, /Trần Thị Sáu/);
  assert.match(document.els['khach_thue-body'].innerHTML, /A5/);
  assert.equal(document.els['tenant-count'].textContent, 'Tổng: 2 bản ghi');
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
    assert.match(document.els[body].innerHTML, new RegExp(`onclick="${load}\\(\\)"`));
    assert.doesNotMatch(document.els[body].innerHTML, /Khong tim thay/);
    assert.notEqual(document.els[count].textContent, 'Tổng: 0 bản ghi');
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
  assert.equal(document.els['phong-count'].textContent, 'Chưa tải được dữ liệu');
  assert.equal(document.els['tenant-count'].textContent, 'Chưa tải được dữ liệu');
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
  ctx.window.bridge.call = async () => rooms;
  await ctx.window.renderManagerRooms();
  resolveScope([]);
  await first;
  assert.match(document.els['phong-body'].innerHTML, /A5/);
  assert.equal(document.els['phong-count'].textContent, 'Tổng: 2 bản ghi');
});

test('Bộ lọc phòng không khớp không bị trình bày như khu chưa có phòng', async () => {
  const { ctx, document } = await managerContext();
  document.els['room-search'].value = 'không tồn tại';
  await ctx.window.renderManagerRooms();
  assert.match(document.els['phong-body'].innerHTML, /phù hợp.*bộ lọc/);
  assert.equal(document.els['phong-count'].textContent, 'Tổng: 0 bản ghi');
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

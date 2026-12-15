const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');

// DOM tối thiểu cho hộp thoại bàn giao mã: chỉ cần biết hộp thoại có mở và chứa gì.
function codeDialogContext(role = 'ChuTro') {
  let dialog = null;
  const host = { dataset: { role }, innerHTML: '' };
  return {
    dialog: () => dialog,
    ctx: {
      getModalRoot: () => ({ appendChild: node => { dialog = node; } }),
      document: {
        addEventListener() {}, removeEventListener() {}, activeElement: null,
        getElementById: id => id === 'rental-workflow' ? host : null,
        createElement: () => ({ className: '', _html: '', set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
          querySelector: () => ({ addEventListener() {}, focus() {} }), remove() {} }),
      },
      toast() {}, alertDialog() {},
    },
  };
}

test('Bảng thuê gửi đúng lịch đã xác nhận vào hợp đồng chờ khách đồng ý', async () => {
  const calls = [];
  let form;
  const { ctx } = codeDialogContext();
  Object.assign(ctx, { window: {}, toast() {},
    openModal: value => { form = value; }, esc: s => String(s ?? ''), fmtMoney: String, fmtDate: String });
  ctx.window.bridge = { call: async (action, data) => { calls.push({ action, data });
    if (action === 'DAT_LICH_LAY') return [{ datLichId: 12, phongId: 5, taiKhoanId: 9, soPhong: 'T1', soNguoi: 2, daXacNhan: true }];
    if (action === 'PHONG_LAY_TAT_CA') return [{ id: 5, giaThue: 1000000, soNguoiToiDa: 3 }];
    if (action === 'HOP_DONG_TAO') return { hopDongId: 7, phienBanDieuKhoan: 1 };
    return [];
  } };
  ctx.qrcode = () => ({ addData() {}, make() {}, createDataURL: () => 'data:image/gif;base64,TESTQR' });
  const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
  await ctx.window.RentalWorkflow.create(12);
  assert.ok(form);
  await form.onSubmit({ ngayBatDau: '2026-12-01', ngayKetThuc: '2027-12-01', giaThue: '1000000', tienCoc: '0', soNguoi: '2' });
  const payload = calls.find(c => c.action === 'HOP_DONG_TAO').data;
  assert.equal(payload.datLichId, 12);
  assert.equal(payload.nguoiDaiDienId, 9);
  assert.equal(payload.soNguoi, 2);
  assert.equal(payload.trangThai, 'ChoNhanPhong');
  assert.match(payload.dieuKhoan, /Giá thuê.*1\.000\.000/);
  assert.ok(!calls.some(c => c.action === 'HOP_DONG_SINH_QR'));
});

test('Quản lý chưa ủy quyền và lễ tân không được mở form hợp đồng', async () => {
  for (const role of ['QuanLy', 'LeTan']) {
    const { ctx } = codeDialogContext(role);
    const calls = [];
    ctx.window = { bridge: { call: async action => { calls.push(action); return []; } } };
    const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
    await assert.rejects(ctx.window.RentalWorkflow.create(12), /Chủ trọ/);
    assert.deepEqual(calls, role === 'QuanLy' ? ['KHU_TRO_UY_QUYEN_CUA_TOI'] : []);
  }
});

test('Số người trong hợp đồng không vượt sức chứa phòng', async () => {
  const calls = [];
  let form;
  const { ctx } = codeDialogContext();
  Object.assign(ctx, { window: {}, toast() {},
    openModal: value => { form = value; }, esc: s => String(s ?? ''), fmtMoney: String, fmtDate: String });
  ctx.window.bridge = { call: async (action, data) => { calls.push({ action, data });
    if (action === 'DAT_LICH_LAY') return [{ datLichId: 12, phongId: 5, taiKhoanId: 9, soPhong: 'T1', soNguoi: 2, daXacNhan: true }];
    if (action === 'PHONG_LAY_TAT_CA') return [{ id: 5, giaThue: 1000000, soNguoiToiDa: 2 }];
    return [];
  } };
  const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
  await ctx.window.RentalWorkflow.create(12);
  await assert.rejects(
    form.onSubmit({ ngayBatDau: '2026-12-01', ngayKetThuc: '2027-12-01', giaThue: '1000000', tienCoc: '0', soNguoi: '3' }),
    /sức chứa|Số người/);
  assert.ok(!calls.some(c => c.action === 'HOP_DONG_TAO'));
});

test('Trang đặt lịch công khai hỏi số người dự kiến và gửi kèm khi đặt', () => {
  const html = read('datlich.html');
  assert.match(html, /id="bookSoNguoi"/);
  assert.match(html, /Số người dự kiến/);
  assert.match(html, /KHACH_THUE_DAT_LICH[\s\S]{0,160}soNguoi/);
});

function tenant(contract, bookings = [], rooms = []) {
  const els = {};
  const element = id => els[id] ||= { style: {}, hidden: false, textContent: '', innerHTML: '',
    setAttribute() {}, removeAttribute() {}, closest: () => null, classList: { contains: () => false, toggle() {}, remove() {} }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  const calls = [];
  const ctx = { document: { addEventListener() {}, getElementById: element, querySelector: () => null, querySelectorAll: () => [] },
    window: { bridge: { call: async action => { calls.push(action); if (action === 'HOP_DONG_CUA_TOI') return contract;
      if (action === 'DAT_LICH_CUA_TOI') return bookings;
      if (action === 'KHACH_THUE_HO_SO_CUA_TOI') return { email: 'own@example.com' };
      if (action === 'PHONG_LAY_TRONG_PUBLIC') return rooms; throw Error(action); } } },
    esc: s => String(s ?? ''), fmtMoney: String, fmtDate: String, toast() {},
  };
  runInNewContext(read('shared/js/ui.js'), ctx);
  ctx.toast = () => {};
  runInNewContext(read('khachthue/js/khach_thue.js'), ctx);
  ctx.showCheckinScreen = show => { element('tab-nhan-phong').hidden = !show; };
  return { ctx, els, calls };
}

test('Chưa có hợp đồng vẫn giữ QR/camera/PIN và chỉ tải phòng khi mở modal', async () => {
  const { ctx, els, calls } = tenant(null);
  await ctx.loadTenantOnboarding();
  assert.equal(els['tenant-onboarding'].hidden, false);
  assert.equal(els['tab-nhan-phong'].hidden, false);
  assert.equal(els['checkin-booking-prompt'].hidden, false);
  assert.ok(calls.includes('DAT_LICH_CUA_TOI'));
  assert.ok(!calls.includes('PHONG_LAY_TRONG_PUBLIC'));
  assert.doesNotMatch(els['tenant-onboarding'].innerHTML, /tenant-vacant-rooms|data-book-room/);
  assert.match(read('khachthue/index.html'), /Chưa có mã nhận phòng\?[\s\S]*btnTenantBookRoom[\s\S]*Đặt lịch xem phòng/);
});

test('Khách và Quản lý thấy quyết định sau xem; không chuyển lại hồ sơ đã kết thúc', async () => {
  const bookings = [
    { datLichId: 10, soPhong: '101', trangThai: 'HoanThanh', nhuCauThue: 'ChoPhanHoi' },
    { datLichId: 11, soPhong: '102', trangThai: 'HoanThanh', nhuCauThue: 'KhongThue' }
  ];
  const guest = tenant(null, bookings);
  await guest.ctx.loadTenantOnboarding();
  assert.match(guest.els['tenant-bookings'].innerHTML, /Chờ phản hồi[\s\S]*Không thuê/);
  const { ctx } = codeDialogContext('QuanLy');
  Object.assign(ctx, { window: { bridge: { call: async action => action === 'DAT_LICH_LAY' ? bookings : {} } }, esc: String, fmtDate: String });
  const host = ctx.document.getElementById('rental-workflow');
  const body = require('./rental-table-harness.cjs')(ctx, host);
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
  await ctx.window.RentalWorkflow.load();
  await ctx.window.AppTables.get(body).ready;
  assert.match(host.innerHTML, /Chờ phản hồi[\s\S]*Khách không thuê/);
  assert.doesNotMatch(host.innerHTML, /data-rental="forward" data-id="11"/);
});

test('Lịch cá nhân ưu tiên trạng thái từ chối và hợp đồng đã chấm dứt', async () => {
  const { ctx, els } = tenant(null, [
    { soPhong: 'T1', trangThai: 'TuChoi', daChuyenThue: true, daXacNhan: true },
    { soPhong: 'T2', trangThai: 'HoanThanh', daXacNhan: true, hopDongTrangThai: 'ChamDut' },
  ]);
  await ctx.loadTenantOnboarding();
  assert.match(els['tenant-bookings'].innerHTML, /Lịch bị từ chối/);
  assert.match(els['tenant-bookings'].innerHTML, /Hợp đồng đã chấm dứt/);
  assert.doesNotMatch(els['tenant-bookings'].innerHTML, /chờ hợp đồng/);
});

test('Tài liệu chỉ hiện khi tải được hợp đồng của khách và ẩn lại khi hợp đồng mất hoặc tải lỗi', async () => {
  const { ctx, els } = tenant(null);
  ctx.document.getElementById('btnTenantContractDocs');
  await ctx.loadTenantOnboarding();
  assert.equal(els.btnTenantContractDocs.hidden, true);
  ctx.window.bridge.call = async action => action === 'HOP_DONG_CUA_TOI'
    ? { id: 7, trangThai: 'ChoNhanPhong', soPhong: 'T1' } : [];
  await ctx.loadTenantOnboarding();
  assert.equal(els.btnTenantContractDocs.hidden, false);
  ctx.window.bridge.call = async action => action === 'HOP_DONG_CUA_TOI' ? null : [];
  await ctx.loadTenantOnboarding();
  assert.equal(els.btnTenantContractDocs.hidden, true);

  ctx.window.bridge.call = async () => { throw Error('offline'); };
  els.btnTenantContractDocs.hidden = false;
  await assert.rejects(ctx.loadTenantOnboarding(), /offline/);
  assert.equal(els.btnTenantContractDocs.hidden, true);

  ctx.loadTenantHistoryPage = async () => { runInNewContext('tenantRoomId = 5; tenantHopDong = { id: 7 };', ctx); };
  ctx.refreshTenantSummary = async () => {};
  ctx.loadPaymentConfig = async () => {};
  await ctx.loadTenantInvoices();
  assert.equal(els.btnTenantContractDocs.hidden, false);
  ctx.loadTenantHistoryPage = async () => { runInNewContext('tenantHopDong = null', ctx); };
  await ctx.loadTenantInvoices();
  assert.equal(els.btnTenantContractDocs.hidden, true);
  els.btnTenantContractDocs.hidden = false;
  ctx.loadTenantHistoryPage = async () => { throw Error('offline'); };
  await ctx.loadTenantInvoices();
  assert.equal(els.btnTenantContractDocs.hidden, true);
});

test('Hợp đồng chờ nhận hiện thông tin hợp đồng và cách nhập QR/PIN', async () => {
  const { ctx, els } = tenant({ id: 7, soPhong: 'T1', trangThai: 'ChoNhanPhong', ngayBatDau: '2026-12-01', ngayKetThuc: '2027-12-01', giaThue: 1000000 });
  await ctx.loadTenantOnboarding();
  assert.equal(els['tab-nhan-phong'].hidden, false);
  assert.match(els['tenant-onboarding'].innerHTML, /T1/);
  assert.match(els['tenant-onboarding'].innerHTML, /QR|PIN/);
  assert.equal(els['checkin-booking-prompt'].hidden, true);
});

test('Cấp lại mã cho khách hiển thị QR quét được và PIN, không hiển thị khi thiếu thư viện', async () => {
  for (const withLib of [true, false]) {
    let dialog = null, handler = null;
    const button = { dataset: { rental: 'code', id: '7' }, disabled: false };
    const ctx = {
      getModalRoot: () => ({ appendChild: node => { dialog = node; } }),
      document: {
        addEventListener(type, fn) { if (type === 'click') handler = fn; },
        getElementById: id => id === 'rental-workflow' ? { dataset: { role: 'ChuTro' } } : null,
        createElement: () => ({ className: '', _html: '', set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
          querySelector: () => ({ addEventListener() {}, focus() {} }) }),
      },
      window: { bridge: { call: async action => {
        if (action === 'HOP_DONG_SINH_QR') return { maPin: '12345678', qrDataString: 'QLT|7|12345678' };
        return [];
      } } },
      openModal() {}, toast() {}, alertDialog() {}, confirmDialog: async () => false, esc: s => String(s ?? ''), fmtDate: String,
    };
    if (withLib) ctx.qrcode = () => ({ addData() {}, make() {}, createDataURL: () => 'data:image/gif;base64,TESTQR' });
    const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
    await handler({ target: { closest: () => button } });
    assert.ok(dialog, 'Hộp thoại bàn giao phải mở');
    assert.ok(dialog.innerHTML.includes('12345678'));
    if (withLib) {
      assert.ok(dialog.innerHTML.includes('<img'), 'Có thư viện thì phải vẽ QR ảnh quét được');
      assert.ok(dialog.innerHTML.includes('data:image/gif;base64,TESTQR'));
    } else {
      assert.doesNotMatch(dialog.innerHTML, /<img/, 'Thiếu thư viện không được để img rỗng');
      assert.ok(dialog.innerHTML.includes('QLT|7|12345678'));
    }
    assert.ok(dialog.innerHTML.includes('không phải mã tra cứu'));
  }
});

test('Giai đoạn hiển thị thống nhất: từ chối và chấm dứt không còn báo chờ duyệt', () => {
  const ctx = { document: { addEventListener() {}, getElementById: () => null }, window: {},
    esc: String, fmtDate: String, toast() {}, alertDialog() {}, openModal() {} };
  const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
  const stage = ctx.window.RentalWorkflow.stage;
  assert.equal(stage({ trangThai: 'TuChoi', daChuyenThue: true, daXacNhan: true }), 'Lịch bị từ chối');
  assert.equal(stage({ trangThai: 'DaDuyet', hopDongTrangThai: 'ChamDut' }), 'Hợp đồng đã chấm dứt');
  assert.equal(stage({ trangThai: 'ChoDuyet' }), 'Chờ xác nhận lịch');
  assert.equal(stage({ trangThai: 'DaDuyet', daXacNhan: true }), 'Đã xác nhận tài khoản');
});

test('Chủ trọ thêm hồ sơ không gửi phòng hoặc công khai mật khẩu', async () => {
  let modal;
  const calls = [], notices = [];
  const ctx = { document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data }); return []; } } },
    openModal: value => { modal = value; }, toast: text => notices.push(text) };
  runInNewContext(read('chutro/js/tai_khoan.js'), ctx);
  ctx.loadTenants = async () => {};
  await ctx.addTenant();
  assert.ok(modal);
  assert.equal(modal.fields.some(f => f.name === 'phongId'), false);
  await modal.onSubmit({ tenDangNhap: 'test', matKhau: 'user-supplied', hoTen: 'Test', cccd: '100000000099', ngaySinh: '2000-01-01', soDienThoai: '0900000000', queQuan: 'Test' });
  assert.equal(calls.find(c => c.action === 'KHACH_THUE_THEM').data.phongId, undefined);
  assert.ok(notices.every(n => !n.includes('user-supplied')));
});


test('Đặt lịch mở modal chọn phòng và hẹn giờ, không gửi danh tính tài khoản từ form', async () => {
  const { ctx, calls } = tenant(null, [], [{ phongId: 5, soPhong: 'A101', tenKhu: 'Khu A', giaThue: 2000000, soNguoiToiDa: 3 }]);
  let form, payload;
  ctx.openModal = value => { form = value; };
  const call = ctx.window.bridge.call;
  ctx.window.bridge.call = async (action, data) => {
    if (action === 'KHACH_THUE_DAT_LICH') { payload = data; return {}; }
    return call(action, data);
  };
  await ctx.openTenantBooking();
  assert.ok(calls.includes('PHONG_LAY_TRONG_PUBLIC'));
  const room = form.fields.find(f => f.name === 'phongId');
  assert.equal(room.type, 'select');
  assert.match(room.options[0].label, /Khu A.*A101/);
  assert.ok(form.fields.some(f => f.name === 'thoiGian' && f.type === 'datetime-local'));
  assert.equal(form.fields.find(f => f.name === 'email').value, 'own@example.com');
  assert.equal(form.fields.find(f => f.name === 'soDienThoai').pattern, '[0-9]{9,10}');
  assert.equal(form.fields.find(f => f.name === 'email').maxlength, 254);
  await form.onSubmit({ soNguoi: '2', email: 'book@example.com', phongId: '5', hoTen: 'Test', soDienThoai: '0900000000', thoiGian: new Date(Date.now() + 86400000).toISOString().slice(0, 16), taiKhoanId: 999 });
  assert.equal(payload.soNguoi, 2);
  assert.equal(payload.email, 'book@example.com');
  assert.equal(payload.phongId, 5);
  assert.equal(payload.taiKhoanId, undefined);
});

test('Khách thấy điều khoản đúng phiên bản và gửi phản hồi kèm phienBan', async () => {
  const contract = { id: 7, soPhong: 'A101', trangThai: 'ChoNhanPhong', ngayBatDau: '2026-12-10', ngayKetThuc: '2027-12-09',
    giaThue: 2500000, phienBanDieuKhoan: 1, dieuKhoan: 'Tiền cọc 5.000.000 đồng.', hanPhanHoi: '2026-12-09', phanHoi: null };
  const { ctx, els, calls } = tenant(contract);
  const sent = [];
  const inner = ctx.window.bridge.call;
  ctx.window.bridge.call = async (action, data) => {
    if (action === 'HOP_DONG_DONG_Y' || action === 'HOP_DONG_TU_CHOI') { sent.push({ action, data }); return {}; }
    return inner(action, data);
  };
  await ctx.loadTenantOnboarding();
  assert.match(els['tenant-onboarding'].innerHTML, /Điều khoản phiên bản 1/);
  assert.match(els['tenant-onboarding'].innerHTML, /Tiền cọc 5\.000\.000/);
  const buttons = [];
  els['tenant-onboarding'].querySelectorAll = () => buttons;
  const mkBtn = mode => { const b = { dataset: { contractResponse: mode, id: '7', version: '1' }, disabled: false, _h: null,
    addEventListener(_, fn) { this._h = fn; } }; buttons.push(b); return b; };
  const agree = mkBtn('agree'), reject = mkBtn('reject');
  await ctx.loadTenantOnboarding();
  await agree._h();
  await reject._h();
  assert.deepEqual(sent.map(s => s.action), ['HOP_DONG_DONG_Y', 'HOP_DONG_TU_CHOI']);
  assert.equal(sent[0].data.hopDongId, 7, 'cross-realm object: so từng trường');
  assert.equal(sent[0].data.phienBan, 1);
  assert.equal(els['checkin-booking-prompt'].hidden, true);
});

for (const role of ['ChuTro', 'QuanLy', 'LeTan']) {
  test(`${role}: bàn giao chỉ mở hợp đồng và tiền cọc cho Chủ trọ`, async () => {
    let handler, form;
    const calls = [];
    const host = { dataset: { role }, innerHTML: '' };
    const ctx = {
      document: { getElementById: id => id === 'rental-workflow' ? host : null, addEventListener(type, fn) { if (type === 'click') handler = fn; } },
      window: { bridge: { call: async (action, data) => {
        calls.push({ action, data });
        if (action === 'DAT_LICH_LAY') return [{ datLichId: 12, hopDongId: 7, hopDongTrangThai: 'ChoNhanPhong', soPhong: '101', tenKhu: 'B', trangThai: 'HoanThanh', tienCoc: 2000000, cocDaThu: false, phienBanDieuKhoan: 1, tinhTrangDongThuan: 'ChoXacNhanCoc' }];
        if (action === 'HOP_DONG_LAY_TAT_CA') return [{ id: 7, trangThai: 'ChoNhanPhong', tienCoc: 2000000, cocDaThu: false, phienBanDieuKhoan: 1, tinhTrangDongThuan: 'ChoXacNhanCoc' }];
        return {};
      } } },
      openModal: value => { form = value; }, esc: s => String(s ?? ''), fmtDate: String, fmtMoney: String, toast() {}
    };
    const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
    await ctx.window.RentalWorkflow.load();
    await ctx.window.AppTables.get(rentalBody)?.ready;
    if (role !== 'ChuTro') {
      assert.doesNotMatch(host.innerHTML, /data-rental="(?:create|deposit|terms|code)"|Chờ xác nhận tiền cọc/);
      assert.equal(calls.some(c => c.action === 'HOP_DONG_LAY_TAT_CA'), false);
      calls.length = 0;
      for (const action of ['create', 'deposit', 'terms', 'code'])
        await handler({ target: { closest: () => ({ dataset: { rental: action, id: '7' }, disabled: false }) } });
      assert.ok(calls.every(c => c.action === 'KHU_TRO_UY_QUYEN_CUA_TOI'), 'Chỉ kiểm tra ủy quyền, không gửi lệnh hợp đồng');
      assert.equal(form, undefined);
      return;
    }
    assert.match(host.innerHTML, /data-rental="deposit"/);
    assert.match(host.innerHTML, /data-rental="terms"/);
    assert.match(host.innerHTML, /Chờ xác nhận tiền cọc/);
    const click = async action => handler({ target: { closest: () => ({ dataset: { rental: action, id: '7' }, disabled: false }) } });
    await click('deposit');
    await form.onSubmit({ soTien: '2000000' });
    assert.equal(calls.find(c => c.action === 'HOP_DONG_GHI_NHAN_COC').data.hopDongId, 7);
    assert.equal(calls.find(c => c.action === 'HOP_DONG_GHI_NHAN_COC').data.soTien, 2000000);
    await click('terms');
    await form.onSubmit({ dieuKhoan: 'Điều khoản đã đối chiếu' });
    assert.equal(calls.find(c => c.action === 'HOP_DONG_CAP_NHAT_DIEU_KHOAN').data.hopDongId, 7);
    assert.equal(calls.find(c => c.action === 'HOP_DONG_CAP_NHAT_DIEU_KHOAN').data.dieuKhoan, 'Điều khoản đã đối chiếu');
  });
}

test('Ghi nhận khách đồng ý thuê dùng đúng nhãn và hộp xác nhận theo vai trò', async () => {
  for (const role of ['QuanLy', 'ChuTro', 'LeTan']) {
    let handler, dialog;
    const receptionist = role === 'LeTan';
    const label = receptionist ? 'Khách đồng ý thuê — chuyển quản lý' : 'Ghi nhận khách đồng ý thuê';
    const host = { dataset: { role }, innerHTML: '' };
    const ctx = {
      document: { getElementById: id => id === 'rental-workflow' ? host : null, addEventListener(type, fn) { if (type === 'click') handler = fn; } },
      window: { bridge: { call: async action => action === 'DAT_LICH_LAY'
        ? [
            { datLichId: 8, soPhong: '102', tenKhu: 'B', trangThai: 'DangLam', daChuyenThue: false },
            { datLichId: 9, soPhong: '101', tenKhu: 'B', trangThai: 'HoanThanh', daChuyenThue: false }
          ] : [] } },
      esc: String, fmtDate: String, toast() {},
      confirmDialog: async (message, title) => { dialog = { message, title }; return false; }
    };
    const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
    await ctx.window.RentalWorkflow.load();
    await ctx.window.AppTables.get(rentalBody)?.ready;
    assert.doesNotMatch(host.innerHTML, /data-rental="forward" data-id="8"/, role);
    assert.match(host.innerHTML, new RegExp(`data-rental="forward"[^>]*>${label}<`), role);
    await handler({ target: { closest: () => ({ dataset: { rental: 'forward', id: '9' }, disabled: false }) } });
    assert.equal(dialog.title, receptionist ? 'Chuyển yêu cầu thuê' : label, role);
    assert.match(dialog.message, /Khách đã đồng ý thuê phòng này/, role);
    if (receptionist) assert.match(dialog.message, /chuyển yêu cầu cho quản lý/);
    else assert.doesNotMatch(dialog.message, /chuyển/i, role);
  }
});

for (const role of ['ChuTro']) {
  test(`${role}: dẫn xem và ghi kết quả dùng lichId thay vì datLichId`, async () => {
    let handler, form;
    const calls = [];
    const host = { dataset: { role }, innerHTML: '' };
    const bookings = [
      { datLichId: 12, lichId: 112, trangThai: 'DaDuyet' },
      { datLichId: 13, lichId: 113, trangThai: 'DangLam' },
      { datLichId: 14, lichId: 114, trangThai: 'HoanThanh' },
      { datLichId: 15, lichId: 115, trangThai: 'ChoDuyet' },
      { datLichId: 16, lichId: 116, trangThai: 'TuChoi' },
      { datLichId: 17, trangThai: 'DaDuyet' }
    ];
    const ctx = {
      document: { getElementById: id => id === 'rental-workflow' ? host : null, addEventListener(type, fn) { if (type === 'click') handler = fn; } },
      window: { bridge: { call: async (action, data) => {
        calls.push({ action, data });
        if (action === 'DAT_LICH_LAY') return bookings;
        if (action === 'HOP_DONG_LAY_TAT_CA') return [];
        const row = bookings.find(b => b.lichId === data.lichId);
        if (action === 'LICH_KIEM_TRA_NHAN_VIEC') row.trangThai = 'DangLam';
        if (action === 'LICH_KIEM_TRA_HOAN_THANH') row.trangThai = 'HoanThanh';
        if (action === 'LICH_KIEM_TRA_TU_CHOI') row.trangThai = 'TuChoi';
        return {};
      } } },
      openModal: value => { form = value; }, esc: s => String(s ?? ''), fmtDate: String,
      toast(message, kind) { if (kind === 'err') throw new Error(message); }
    };
    const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
    await ctx.window.RentalWorkflow.load();
    await ctx.window.AppTables.get(rentalBody)?.ready;
    assert.match(host.innerHTML, /data-rental="start" data-id="112"/);
    assert.match(host.innerHTML, /data-rental="complete" data-id="113"/);
    assert.equal((host.innerHTML.match(/data-rental="(?:start|complete)"/g) || []).length, 2);
    const click = async (action, id) => handler({ target: { closest: () => ({ dataset: { rental: action, id: String(id) }, disabled: false }) } });
    await click('start', 112);
    assert.equal(calls.find(c => c.action === 'LICH_KIEM_TRA_NHAN_VIEC').data.lichId, 112);
    assert.match(host.innerHTML, /data-rental="complete" data-id="112"/);
    await click('complete', 112);
    assert.equal(form.fields.find(f => f.name === 'ketQua').required, true);
    await assert.rejects(() => form.onSubmit({ ketQua: ' ', tuChoi: 'false' }), /nhập/i);
    await assert.rejects(() => form.onSubmit({ ketQua: 'x'.repeat(1001), tuChoi: 'false' }), /1000/);
    await form.onSubmit({ ketQua: '  Khách đã xem xong.  ', tuChoi: 'false' });
    const completed = calls.find(c => c.action === 'LICH_KIEM_TRA_HOAN_THANH').data;
    assert.equal(completed.lichId, 112);
    assert.equal(completed.ketQua, 'Khách đã xem xong.');
    assert.match(host.innerHTML, /data-rental="forward" data-id="12"/);
    await click('complete', 113);
    await assert.rejects(() => form.onSubmit({ ketQua: 'x'.repeat(501), tuChoi: 'true' }), /500/);
    await form.onSubmit({ ketQua: '  Khách không phù hợp.  ', tuChoi: 'true' });
    const rejected = calls.find(c => c.action === 'LICH_KIEM_TRA_TU_CHOI').data;
    assert.equal(rejected.lichId, 113);
    assert.equal(rejected.lyDo, 'Khách không phù hợp.');
    assert.doesNotMatch(host.innerHTML, /data-rental="forward" data-id="13"/);
  });
}

test('Chủ trọ không vận hành điều khoản/cọc; quản lý được ủy quyền xử lý', () => {
  const html = read('chutro/index.html');
  assert.doesNotMatch(html, /resendTerms\(selectedContractId\(\)\)/);
  assert.doesNotMatch(html, /recordDeposit\(selectedContractId\(\)\)/);
  const js = read('chutro/js/hop_dong.js');
  assert.match(js, /HOP_DONG_CAP_NHAT_DIEU_KHOAN[\s\S]*hopDongId: c\.id/);
  assert.match(js, /HOP_DONG_GHI_NHAN_COC[\s\S]*hopDongId: c\.id/);
});


test('Khách chờ nhận phòng không được hướng dẫn bấm nút đặt lịch đã ẩn', async () => {
  for (const contract of [null, {id:7,soPhong:'101',trangThai:'ChoNhanPhong',giaThue:2300000}]) {
    const {ctx,els} = tenant(contract);
    await ctx.loadTenantOnboarding();
    assert.equal(els['checkin-booking-prompt'].hidden, Boolean(contract));
    const empty = els['tenant-bookings'].innerHTML;
    if (contract) { assert.doesNotMatch(empty, /Đặt lịch xem phòng|ở trên/); assert.match(empty, /lịch hẹn/); }
    else assert.match(empty, /Đặt lịch xem phòng/);
    assert.doesNotMatch(els['tenant-onboarding'].innerHTML, /Hợp đồng cũ/);
  }
});

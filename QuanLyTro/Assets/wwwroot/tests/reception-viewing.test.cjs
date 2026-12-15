const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const source = readFileSync(join(__dirname, '../letan/main.js'), 'utf8');
function reception(rows, staff = []) {
  const elements = Object.fromEntries(['ltab-lich', 'cnt-lich'].map(id => [id, { innerHTML: '', textContent: '', querySelector() { return this; }, querySelectorAll: () => [] }]));
  const calls = [];
  let modal;
  const ctx = { document: { getElementById: id => elements[id], addEventListener() {}, querySelectorAll: () => [] },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data });
      if (action === 'LICH_KIEM_TRA_LAY') return rows;
      if (action === 'LICH_KIEM_TRA_NHAN_VIEN') return staff;
    } } },
    esc: v => String(v ?? ''), toast() {}, openModal: options => { modal = options; } };
  ctx.window.AppTables = require('./reception-schedule-harness.cjs')(ctx);
  runInNewContext(source, ctx);
  return { ctx, elements, calls, modal: () => modal };
}
test('Lễ tân chỉ duyệt và theo dõi, không phân công hay thực hiện lịch xem', async () => {
  const { ctx, elements, calls } = reception([
    { id: 1, datLichId: 10, trangThai: 'DaDuyet' },
    { id: 2, datLichId: 20, trangThai: 'DangLam' },
  ], [{ id: 4, hoTen: 'Nhân viên mẫu' }]);
  await ctx.napLich();
  await ctx.locLich('tong');
  const html = elements['ltab-lich'].innerHTML;
  assert.doesNotMatch(html, /onclick="(?:nhanViec|hoanThanhViec|doiNhanVien)\(/);
  assert.match(html, /Đã xác nhận/);
  assert.doesNotMatch(html, /Phụ trách|tuChoiLich|<button/);
  assert.equal(calls.some(c => c.action === 'LICH_KIEM_TRA_NHAN_VIEN'), false);
  assert.equal(typeof ctx.doiNhanVien, 'undefined');
  assert.equal(typeof ctx.nhanViec, 'undefined');
  assert.equal(typeof ctx.hoanThanhViec, 'undefined');
});

test('Bộ lọc mặc định không lẫn lịch đã duyệt, bị từ chối hoặc đã chuyển', async () => {
  const { ctx, elements } = reception([
    { id: 1, trangThai: 'ChoDuyet', thoiGian: '2026-12-10T09:05:37' },
    { id: 2, trangThai: 'DaDuyet' },
    { id: 3, trangThai: 'DangLam' },
    { id: 4, trangThai: 'HoanThanh', datLichId: 40, ketQua: 'Đã gặp khách' },
    { id: 5, trangThai: 'TuChoi', lyDoTuChoi: 'Khách đổi giờ' },
    { id: 6, trangThai: 'HoanThanh', datLichId: 60, daChuyenThue: true },
  ]);
  await ctx.napLich();
  const html = () => elements['ltab-lich'].innerHTML;
  assert.match(html(), /duyetLich\(1\)/);
  assert.match(html(), /10\/12 · 09:05(?!:)/);
  assert.doesNotMatch(html(), /hoanThanhViec\(3\)/);
  assert.match(html(), /ghiNhanNhuCau\(40\)/);
  assert.match(html(), /Đã gặp khách/);
  assert.doesNotMatch(html(), /nhanViec\(2\)|Khách đổi giờ|doiChieu\(60\)/);
  await ctx.locLich('DaDuyet');
  assert.match(html(), /Đã xác nhận/);
  assert.doesNotMatch(html(), /duyetLich\(1\)|hoanThanhViec\(3\)/);
  await ctx.locLich('tong');
  assert.match(html(), /Khách đổi giờ/);
  assert.match(html(), /Đã chuyển quản lý/);
  assert.doesNotMatch(html(), /doiChieu\(60\)/);
  assert.doesNotMatch(html(), /(?:duyetLich|tuChoiLich)\(5\)/);
});

test('Chỉ lịch mới được xác nhận hay từ chối; lịch đã xem chờ quyết định riêng', () => {
  const { ctx } = reception([]);
  const row = (trangThai, nhuCauThue) => ctx.lichRow({ id: 7, datLichId: 70, trangThai, nhuCauThue });
  assert.match(row('ChoDuyet'), /Xác nhận lịch.*Từ chối lịch/);
  assert.doesNotMatch(row('DaDuyet') + row('DangLam'), /<button/);
  assert.match(row('HoanThanh'), /Ghi nhận nhu cầu/);
  assert.match(row('HoanThanh', 'ChoPhanHoi'), /Chờ phản hồi[\s\S]*Cập nhật nhu cầu/);
  assert.match(row('HoanThanh', 'KhongThue'), /Khách không thuê/);
  assert.doesNotMatch(row('HoanThanh', 'KhongThue'), /<button|Từ chối/);
});

test('Chờ phản hồi và không thuê không được gửi như từ chối hay chuyển thuê', async () => {
  for (const choice of ['ChoPhanHoi', 'KhongThue']) {
    const app = reception([{ id: 7, datLichId: 70, trangThai: 'HoanThanh', soPhong: '205', hoTen: 'Khách A' }]);
    await app.ctx.napLich();
    app.ctx.ghiNhanNhuCau(70);
    const form = app.modal();
    assert.match(form.description, /205/);
    assert.equal(form.fields[0].required, true);
    assert.equal(form.fields[0].options[0].value, '');
    await assert.rejects(form.onSubmit({ nhuCauThue: '' }), /chọn/i);
    await form.onSubmit({ nhuCauThue: choice });
    const writes = app.calls.filter(c => c.action !== 'LICH_KIEM_TRA_LAY');
    assert.equal(writes.length, 1);
    assert.equal(writes[0].action, 'DAT_LICH_NHU_CAU');
    assert.deepEqual({ ...writes[0].data }, { datLichId: 70, nhuCauThue: choice });
  }
});

test('Từ chối lịch mới bắt buộc lý do, cắt khoảng trắng và không gửi yêu cầu rỗng', async () => {
  const app = reception([]);
  await app.ctx.tuChoiLich(2);
  const form = app.modal();
  assert.equal(form.fields[0].required, true);
  await assert.rejects(form.onSubmit({ lyDo: '  ' }), /lý do/i);
  assert.equal(app.calls.length, 0);
  await assert.rejects(form.onSubmit({ lyDo: 'x'.repeat(501) }), /500/);
  await form.onSubmit({ lyDo: '  Không phù hợp  ' });
  const sent = app.calls.find(c => c.action === 'LICH_KIEM_TRA_TU_CHOI').data;
  assert.equal(sent.lichId, 2);
  assert.equal(sent.lyDo, 'Không phù hợp');
});
test('Lịch đã chuyển quản lý không còn nút từ chối hay ghi kết quả', async () => {
  const { ctx, elements } = reception([{ id: 3, datLichId: 30, trangThai: 'HoanThanh', daChuyenThue: true }]);
  await ctx.napLich();
  assert.doesNotMatch(elements['ltab-lich'].innerHTML, /onclick="(?:tuChoiLich|hoanThanhViec)/);
});

test('Nhân viên thấy từng lịch được giao và nhận/hoàn thành bằng ID lịch', async () => {
  const elements = Object.fromEntries(['ntab-viec', 'cnt-viec'].map(id => [id, { innerHTML: '', textContent: '', querySelector() { return this; }, querySelectorAll: () => [] }]));
  const calls = []; let modal;
  const ctx = { document: { getElementById: id => elements[id], addEventListener() {} },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data });
      if (action === 'LICH_KIEM_TRA_CUA_TOI') return [
        { id: 7, phongId: 1, datLichId: 70, hoTen: 'Khách A', trangThai: 'DaDuyet', tenKhu: 'A', soPhong: '101' },
        { id: 8, phongId: 1, datLichId: 80, hoTen: 'Khách B', trangThai: 'DangLam', tenKhu: 'A', soPhong: '101' }];
    } } }, esc: String, fmtDate: String, toast() {}, openModal: value => { modal = value; } };
  ctx.window.AppTables = require('./incident-table-harness.cjs')(ctx);
  runInNewContext(readFileSync(join(__dirname, '../nhanvien/main.js'), 'utf8'), ctx);
  await ctx.napViec();
  assert.match(elements['ntab-viec'].innerHTML, /Khách A[\s\S]*nhanViec\(7, this\)[\s\S]*Khách B[\s\S]*hoanThanhViec\(8\)/);
  await ctx.nhanViec(7);
  assert.equal(calls.find(c => c.action === 'LICH_KIEM_TRA_NHAN_VIEC').data.lichId, 7);
  ctx.hoanThanhViec(8);
  await assert.rejects(modal.onSubmit({ ketQua: ' ' }), /kết quả/i);
  await assert.rejects(modal.onSubmit({ ketQua: 'x'.repeat(1001) }), /1000/);
  await modal.onSubmit({ ketQua: '  Đã xem  ' });
  assert.equal(calls.find(c => c.action === 'LICH_KIEM_TRA_HOAN_THANH').data.ketQua, 'Đã xem');
});

test('Quản lý phân công lịch đã duyệt, không lấy hợp đồng tài chính', async () => {
  const host = { dataset: { role: 'QuanLy' }, innerHTML: '' };
  const calls = []; let click, modal;
  const ctx = { document: { getElementById: () => host, addEventListener: (type, fn) => { if (type === 'click') click = fn; } },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data });
      if (action === 'DAT_LICH_LAY') return [{ datLichId: 70, lichId: 7, trangThai: 'DaDuyet', nhanVienId: 4, nhanVienTen: 'Nhân viên A' }];
      if (action === 'LICH_KIEM_TRA_NHAN_VIEN') return [{ id: 4, hoTen: 'Nhân viên A' }, { id: 5, hoTen: 'Nhân viên B' }];
      return [];
    } } }, esc: String, fmtDate: String, toast() {}, openModal: value => { modal = value; } };
  const rentalHost = ctx.document.getElementById('rental-workflow');
  const rentalBody = rentalHost ? require('./rental-table-harness.cjs')(ctx, rentalHost) : null;
  runInNewContext(readFileSync(join(__dirname, '../shared/js/rental-workflow.js'), 'utf8'), ctx);
  await ctx.window.RentalWorkflow.load();
    await ctx.window.AppTables.get(rentalBody)?.ready;
  assert.match(host.innerHTML, /data-rental="assign" data-id="7"/);
  assert.match(host.innerHTML, /Nhân viên A/);
  const button = { dataset: { rental: 'assign', id: '7' }, disabled: false };
  await click({ target: { closest: () => button } });
  assert.equal(Number(modal.fields[0].value), 4);
  await assert.rejects(modal.onSubmit({ nhanVienId: '99' }), /nhân viên/i);
  await modal.onSubmit({ nhanVienId: '5' });
  const sent = calls.find(c => c.action === 'LICH_KIEM_TRA_GAN_NV').data;
  assert.equal(sent.lichId, 7); assert.equal(sent.nhanVienId, 5);
  assert.equal(calls.some(c => c.action === 'HOP_DONG_LAY_TAT_CA'), false);
});

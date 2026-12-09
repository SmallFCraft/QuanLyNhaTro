const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');

function invoice(role, allowed) {
  const elements = new Map();
  const get = id => { if (!elements.has(id)) elements.set(id, { value: '', innerHTML: '', textContent: '' }); return elements.get(id); };
  const calls = [];
  const ctx = { document: { body: { dataset: { role } }, getElementById: get, querySelector: () => null, addEventListener() {} },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data });
      if (action === 'PHAN_QUYEN_CUA_TOI') return { vaiTro: role, quyen: allowed ? ['HOA_DON_THANH_TOAN'] : [] };
      if (action === 'HOA_DON_LAY_TAT_CA') return [{ id: 7, soPhong: 'A1', trangThai: 'ChuaThu' }, { id: 8, soPhong: 'A2', trangThai: 'DaThu', phuongThucThu: 'ChuyenKhoan' }];
      return [];
    } } }, esc: s => String(s ?? ''), fmtMoney: String, toast() {}, toBillingMonth: () => '2026-12', confirmDialog: async () => true };
  runInNewContext(read('chutro/js/hoa_don.js'), ctx);
  return { ctx, get, calls };
}

test('Nhân viên không có nút thu tiền và gọi trực tiếp không gửi thanh toán', async () => {
  const { ctx, get, calls } = invoice('NhanVien', false);
  await ctx.loadInvoices();
  assert.doesNotMatch(get('hoa_don-body').innerHTML, /onclick="payInvoice/);
  await ctx.payInvoice(7);
  assert.equal(calls.filter(c => c.action === 'HOA_DON_THANH_TOAN').length, 0);
});

test('Lễ tân thu tiền mặt và thấy chuyển khoản do đối soát xác nhận', async () => {
  const { ctx, get, calls } = invoice('LeTan', true);
  await ctx.loadInvoices();
  assert.match(get('hoa_don-body').innerHTML, /Thu tiền mặt/);
  assert.match(get('hoa_don-body').innerHTML, /Chuyển khoản/);
  await ctx.payInvoice(7);
  assert.equal(calls.find(c => c.action === 'HOA_DON_THANH_TOAN').data.phuongThuc, 'TienMat');
});

test('Lễ tân và quản lý có mục hóa đơn; nhân viên không được mô tả là thu tiền', () => {
  for (const role of ['letan', 'quanly']) {
    assert.match(read(`${role}/index.html`), /id="hoa_don-body"/);
    assert.match(read(`${role}/index.html`), /hoa_don\.js\?v=/);
  }
  assert.doesNotMatch(read('nhanvien/index.html'), /theo dõi và xác nhận thu tiền/);
});

test('Chủ trọ có biểu mẫu cấp và thu hồi ủy quyền gắn khu và quản lý', () => {
  const source = read('chutro/js/tai_khoan.js');
  assert.match(source, /KHU_TRO_UY_QUYEN/);
  assert.match(source, /KHU_TRO_THU_HOI_UY_QUYEN/);
  assert.match(source, /ngayBatDau/);
  assert.match(source, /ngayKetThuc/);
});

test('Quản lý có ủy quyền được mở biểu mẫu hợp đồng', async () => {
  let modal;
  const host = { dataset: { role: 'QuanLy' } };
  const ctx = { document: { getElementById: () => host, addEventListener() {} }, window: { bridge: { call: async action => {
    if (action === 'KHU_TRO_UY_QUYEN_CUA_TOI') return { duocUyQuyen: true };
    if (action === 'PHAN_QUYEN_CUA_TOI') return { quyen: ['HOP_DONG_TAO'] };
    if (action === 'DAT_LICH_LAY') return [{ datLichId: 1, phongId: 2, daXacNhan: true }];
    if (action === 'PHONG_LAY_TAT_CA') return [{ id: 2, soNguoiToiDa: 2 }];
    return [];
  } } }, openModal: value => { modal = value; } };
  runInNewContext(read('shared/js/rental-workflow.js'), ctx);
  await ctx.window.RentalWorkflow.create(1);
  assert.ok(modal);
});

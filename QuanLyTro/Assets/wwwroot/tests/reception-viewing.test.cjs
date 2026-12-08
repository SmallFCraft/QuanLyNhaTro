const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const source = readFileSync(join(__dirname, '../letan/main.js'), 'utf8');
function reception(rows) {
  const elements = Object.fromEntries(['ltab-lich', 'cnt-lich'].map(id => [id, { innerHTML: '', textContent: '' }]));
  const calls = [];
  let modal;
  const ctx = { document: { getElementById: id => elements[id], addEventListener() {} },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data }); return action === 'LICH_KIEM_TRA_LAY' ? rows : []; } } },
    esc: v => String(v ?? ''), toast() {}, openModal: options => { modal = options; } };
  runInNewContext(source, ctx);
  return { ctx, elements, calls, modal: () => modal };
}
test('Lễ tân trực tiếp dẫn xem và ghi kết quả, không phân công lịch xem cho kỹ thuật', async () => {
  const { ctx, elements } = reception([
    { id: 1, datLichId: 10, trangThai: 'DaDuyet' },
    { id: 2, datLichId: 20, trangThai: 'DangLam' },
  ]);
  await ctx.napLich();
  const html = elements['ltab-lich'].innerHTML;
  assert.match(html, /onclick="nhanViec\(1\)"/);
  assert.match(html, /onclick="hoanThanhViec\(2\)"/);
  assert.doesNotMatch(html, /onclick="tuChoiLich\(2\)"/);
  assert.doesNotMatch(html, /nhân viên dẫn xem/i);
});
test('Lịch đã duyệt gọi đúng nghiệp vụ: gán nhân viên phụ trách phòng, không phải gán kỹ thuật', async () => {
  const { ctx, elements } = reception([{ id: 1, trangThai: 'DaDuyet', nhanVienTen: 'Nhân viên mẫu',
    tenKhu: 'Khu A', soPhong: 'A01', thoiGian: '2026-12-08T10:00:00' }]);
  await ctx.napLich();
  const html = elements['ltab-lich'].innerHTML;
  assert.match(html, /onclick="ganNv\(1\)"[^>]*>Gán nhân viên phụ trách phòng</);
  assert.match(html, /aria-label="Nhân viên phụ trách Khu A \/ A01"/);
  assert.match(html, />— Chọn nhân viên phụ trách —</);
  assert.match(html, /Nhân viên phụ trách: Nhân viên mẫu/);
});

test('Từ chối sau xem bắt buộc lý do, cắt khoảng trắng và không gửi yêu cầu rỗng', async () => {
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
test('Modal kết quả có lựa chọn từ chối khách và kiểm tra lý do trước khi gọi server', async () => {
  const app = reception([]);
  app.ctx.hoanThanhViec(2);
  const form = app.modal();
  assert.equal(form.fields[0].name, 'tuChoi');
  assert.ok(form.fields[0].options.some(option => option.value === 'true'));
  await assert.rejects(form.onSubmit({ tuChoi: 'true', ketQua: ' ' }), /lý do|kết quả/i);
  assert.equal(app.calls.length, 0);
  await form.onSubmit({ tuChoi: 'true', ketQua: '  Khách không phù hợp  ' });
  const sent = app.calls.find(call => call.action === 'LICH_KIEM_TRA_TU_CHOI').data;
  assert.equal(sent.lichId, 2);
  assert.equal(sent.lyDo, 'Khách không phù hợp');
});

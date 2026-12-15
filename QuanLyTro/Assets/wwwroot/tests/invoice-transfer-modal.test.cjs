const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'chutro', 'js', 'hoa_don.js'), 'utf8');
const ui = { window: {} };
runInNewContext(readFileSync(join(__dirname, '..', 'shared', 'js', 'ui.js'), 'utf8'), ui);

function screen({ url = 'qr.png', clipboardError = false } = {}) {
  const notices = [], copied = [], options = [];
  const handlers = {};
  const buttons = ['account', 'memo'].map(key => ({ dataset: { copyTransfer: key }, addEventListener: (_event, handler) => { handlers[key] = handler; } }));
  let html = '', imageError;
  const image = { addEventListener: (_event, handler) => { imageError = handler; }, hidden: false };
  const fallback = { hidden: true };
  const body = {
    insertAdjacentHTML: (_position, content) => { html += content; },
    querySelectorAll: () => buttons,
    querySelector: selector => selector === 'img' ? image : fallback
  };
  const modal = { classList: { add() {} }, querySelector: () => body };
  const ctx = {
    document: { getElementById: () => ({ value: '2026-12' }), querySelector: selector => selector.includes('.modal-body') ? body : modal },
    window: { bridge: { call: async action => {
      if (action === 'PHAN_QUYEN_CUA_TOI') return { vaiTro: 'LeTan', quyen: ['HOA_DON_THANH_TOAN'] };
      if (action === 'HOA_DON_LAY_TAT_CA') return [{ id: 33, soPhong: 'P103', kyCuoc: '2026-12', tongTien: 2300000, trangThai: 'ChuaThu' }];
      if (action === 'CAU_HINH_LAY') return { tenNganHang: 'MBBank', soTaiKhoan: '0000123456', chuTaiKhoan: '<Người nhận>' };
      throw new Error(`Unexpected action: ${action}`);
    } } },
    navigator: { clipboard: { writeText: async value => { if (clipboardError) throw new Error('denied'); copied.push(value); } } },
    openModal: value => { options.push(value); return () => {}; },
    vietQrImageUrl: () => url,
    toBillingMonth: value => value,
    toMonthText: () => '12/2026',
    fmtMoney: ui.fmtMoney, esc: ui.esc,
    toast: (message, kind) => notices.push({ message, kind })
  };
  runInNewContext(source, ctx);
  return { ctx, options, notices, copied, handlers, image, fallback, html: () => html, failImage: () => imageError() };
}

test('Modal hiển thị chi tiết an toàn và sao chép đúng từng giá trị, giữ số 0 đầu', async () => {
  const s = screen();
  await s.ctx.showInvoiceTransfer(33);
  assert.match(s.html(), /<dl[\s\S]*Ngân hàng[\s\S]*Số tài khoản[\s\S]*Chủ tài khoản[\s\S]*Nội dung chuyển khoản/);
  assert.match(s.html(), /2\.300\.000 đ/);
  assert.match(s.html(), /P103.*12\/2026/);
  assert.match(s.html(), /&lt;Người nhận&gt;/);
  assert.doesNotMatch(s.html(), /<Người nhận>/);
  assert.equal(s.options[0].readOnly, true);
  assert.match(s.options[0].description, /Chỉ đối soát ngân hàng mới xác nhận đã thu/);
  assert.equal(typeof s.handlers.account, 'function');
  assert.equal(typeof s.handlers.memo, 'function');
  await s.handlers.account();
  await s.handlers.memo();
  assert.deepEqual(s.copied, ['0000123456', 'THANHTOANHOADONNHATRO33 2026-12']);
  assert.ok(s.notices.every(notice => notice.kind === 'ok'));
});

test('QR tải lỗi giữ chi tiết và hiện lời nhắc tại chỗ; lỗi clipboard không báo thành công', async () => {
  const s = screen({ clipboardError: true });
  await s.ctx.showInvoiceTransfer(33);
  s.failImage();
  assert.equal(s.image.hidden, true);
  assert.equal(s.fallback.hidden, false);
  assert.match(s.html(), /0000123456/);
  await s.handlers.account();
  assert.equal(s.copied.length, 0);
  assert.equal(s.notices.at(-1).kind, 'err');
  assert.match(s.notices.at(-1).message, /sao chép/i);
});

test('Không có URL QR vẫn hiển thị thông tin chuyển khoản thủ công', async () => {
  const s = screen({ url: '' });
  await s.ctx.showInvoiceTransfer(33);
  assert.doesNotMatch(s.html(), /<img/);
  assert.match(s.html(), /Không tải được.*QR/);
  assert.match(s.html(), /0000123456/);
});

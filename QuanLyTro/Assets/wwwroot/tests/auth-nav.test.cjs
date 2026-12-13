const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');

test('Đăng nhập và đăng ký có chung nút Trang chủ ngoài biểu mẫu', () => {
  const html = readFileSync(join(root, 'auth/index.html'), 'utf8');
  const link = html.match(/<a\b(?=[^>]*\bclass="[^"]*\bauth-home\b)[^>]*>[\s\S]*?<\/a>/);
  assert.ok(link, 'Thiếu nút Trang chủ dùng chung');
  assert.match(link[0], /href="\.\.\/datlich\.html"/);
  assert.match(link[0], /aria-label="Trang chủ"/);
  assert.match(link[0], /title="Trang chủ"/);
  assert.match(link[0], /<svg\b[^>]*aria-hidden="true"/);
  assert.equal((html.match(/class="auth-home"/g) || []).length, 1);
  assert.ok(link.index < html.indexOf('class="auth-tabs"'), 'Nút phải ở ngoài hai tab và biểu mẫu');
  assert.ok(existsSync(resolve(root, 'auth', '../datlich.html')));
});

function authEnv() {
  const els = {};
  const el = id => els[id] ||= {
    value: '', textContent: '', listeners: {},
    before() {}, closest() { return { append() {} }; },
    classList: { toggle() {} }, setAttribute() {}, focus() {},
    setSelectionRange(start) { this.selectionStart = start; },
    addEventListener(event, fn) { this.listeners[event] = fn; },
  };
  let ready, modal;
  const calls = [];
  const ctx = { setInterval() {}, clearInterval() {},
    document: {
      addEventListener: (event, fn) => { if (event === 'DOMContentLoaded') ready = fn; },
      getElementById: el,
    },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data }); return action === 'KHACH_THUE_GUI_MA_EMAIL' ? { yeuCauId: 'test-challenge', hetHanSauGiay: 600, guiLaiSauGiay: 60 } : { soLichDaGan: 2 }; } } },
    UIChrome: { openModal: (title, body) => { modal = { title, body }; } },
  };
  runInNewContext(readFileSync(join(root, 'shared/js/ui.js'), 'utf8'), ctx);
  runInNewContext(readFileSync(join(root, 'auth/auth.js'), 'utf8'), ctx);
  ready();
  el('regHoTen').value = 'Khách thử nghiệm';
  el('regNgaySinh').value = '2000-01-01';
  el('regCccd').value = '012345678901';
  el('regSdt').value = '0912345678';
  el('regQueQuan').value = 'Đà Nẵng';
  el('regMatKhau').value = 'fixture-only';
  el('regEmail').value = 'guest@example.com';
  return { el, calls, register: ctx.doRegister, get modal() { return modal; } };
}

test('Ô điện thoại giữ nguyên số quốc tế khi nhập để kiểm tra lúc gửi', () => {
  const { el } = authEnv();
  const phone = el('regSdt');
  phone.value = '+84 (912) 345-678';
  phone.selectionStart = 8;
  phone.listeners.input?.({ target: phone });
  assert.equal(phone.value, '+84 (912) 345-678');
  assert.equal(phone.selectionStart, 8);
});

test('Không gửi yêu cầu đăng ký nếu số điện thoại không hợp lệ', async () => {
  const { el, calls, register } = authEnv();
  for (const invalid of ['09123456789', '12345678', '01234567891', '+840912345678', '+0912345678', '09+12345678', '', '0123456789012345', '１２３４５６７８９']) {
    el('regSdt').value = invalid;
    await register();
    assert.equal(calls.length, 0, invalid);
    assert.match(el('registerError').textContent, /9.*10.*chữ số/i);
  }
});

test('Đăng ký giữ nguyên số gồm 9 hoặc 10 chữ số', async () => {
  for (const [input, expected] of [
    ['0912345678', '0912345678'], ['123456789', '123456789'],
    ['0241234567', '0241234567'], ['1234567890', '1234567890'],
  ]) {
    const auth = authEnv();
    const phone = auth.el('regSdt');
    phone.value = input;
    phone.selectionStart = input.length;
    phone.listeners.input?.({ target: phone });
    await auth.register();
    auth.el('regMaXacMinh').value = '123456';
    await auth.register();
    assert.equal(auth.calls[1]?.data.SoDienThoai, expected, input);
  }
});

test('Đăng ký giữ số 0 đầu và không nhắc tới mã QR/PIN khi thành công', async () => {
  const auth = authEnv();
  await auth.register();
  auth.el('regMaXacMinh').value = ' 001234 ';
  await auth.register();
  assert.equal(auth.calls[1]?.data.SoDienThoai, '0912345678');
  assert.equal(auth.el('loginUsername').value, '012345678901');
  assert.equal(auth.modal?.title, 'Thành công');
  assert.match(auth.modal.body, /Đăng ký thành công/);
  assert.doesNotMatch(auth.modal.body, /QR|PIN|nhận phòng/i);
});

 test('Gửi mã trước đăng ký, giữ số 0 đầu và báo lịch đã gắn', async () => {
  const auth = authEnv();
  await auth.register();
  assert.equal(auth.calls[0].action, 'KHACH_THUE_GUI_MA_EMAIL');
  assert.equal(auth.calls.length, 1);
  assert.equal(auth.el('regVerification').hidden, false);
  auth.el('regMaXacMinh').value = '00a123';
  await auth.register();
  assert.equal(auth.calls.length, 1);
  auth.el('regMaXacMinh').value = ' 001234 ';
  await auth.register();
  assert.equal(auth.calls[1].data.maXacMinh, '001234');
  assert.equal(auth.calls[1].data.email, 'guest@example.com');
  assert.match(auth.modal.body, /2 lịch/);
});
 test('Ô đăng ký và đăng nhập khai báo đúng kiểu và giới hạn độ dài cột dữ liệu', () => {
  const html = readFileSync(join(root, 'auth/index.html'), 'utf8');
  const input = id => html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0] || '';
  assert.match(input('loginUsername'), /maxlength="254"/);
  assert.match(input('loginPassword'), /maxlength="200"/);
  assert.match(input('regHoTen'), /maxlength="100"/);
  assert.match(input('regSdt'), /maxlength="10"/);
  assert.match(input('regSdt'), /inputmode="tel"/);
  assert.match(input('regSdt'), /aria-describedby="registerError"/);
  assert.doesNotMatch(html, /regSdtHint/, 'Không giữ gợi ý trùng với thông báo lỗi của trình kiểm tra');
  assert.match(input('regQueQuan'), /maxlength="200"/);
  assert.match(input('regMatKhau'), /maxlength="200"/);
});

test('Đăng ký từ chối mật khẩu toàn khoảng trắng, ngày sinh tương lai và chuỗi quá dài', async () => {
  for (const [id, value, message] of [
    ['regMatKhau', '      ', /khoảng trắng/],
    ['regNgaySinh', new Date(Date.now() + 86400000).toISOString().slice(0, 10), /quá khứ/],
    ['regHoTen', 'A'.repeat(101), /100/],
    ['regQueQuan', 'B'.repeat(201), /200/],
  ]) {
    const { el, calls, register } = authEnv();
    el(id).value = value;
    await register();
    assert.equal(calls.length, 0, id);
    assert.match(el('registerError').textContent, message, id);
  }
});

test('Ô CCCD chỉ nhận chữ số khi nhập', () => {
  const { el } = authEnv();
  const cccd = el('regCccd');
  cccd.value = '01a23 456-789x';
  cccd.selectionStart = 6;
  cccd.listeners.input?.({ target: cccd });
  assert.equal(cccd.value, '0123456789');
  assert.equal(cccd.selectionStart, 4);
});

test('Đổi email hủy yêu cầu xác minh mà giữ thông tin đã nhập', async () => {
  const auth = authEnv();
  await auth.register();
  auth.el('regEmail').value = 'other@example.com';
  auth.el('regEmail').listeners.input();
  assert.equal(auth.el('regVerification').hidden, true);
  assert.equal(auth.el('regMatKhau').value, 'fixture-only');
  await auth.register();
  assert.equal(auth.calls[1].action, 'KHACH_THUE_GUI_MA_EMAIL');
});

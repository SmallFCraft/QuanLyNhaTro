const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
function auth(call) {
  const els = {}, calls = [];
  let ready, now = 0;
  const el = id => els[id] ||= { value: '', hidden: true, listeners: {}, textContent: '',
    before() {}, closest() { return { append() {} }; },
    classList: { toggle() {} }, attributes: {},
    setAttribute(key, value) { this.attributes[key] = value; }, focus() { this.focusCount = (this.focusCount || 0) + 1; },
    addEventListener(type, handler) { this.listeners[type] = handler; } };
  const ctx = { Date: class extends Date { static now() { return now; } }, setInterval() {}, clearInterval() {},
    document: { getElementById: el, addEventListener(_, handler) { ready = handler; } },
    window: { bridge: { async call(action, data) { calls.push({ action, data }); return call(action, data); } } },
    UIChrome: { openModal() {} } };
  runInNewContext(readFileSync(join(root, 'shared/js/ui.js'), 'utf8'), ctx);
  runInNewContext(readFileSync(join(root, 'auth/auth.js'), 'utf8'), ctx); ready();
  for (const [id, value] of Object.entries({ regHoTen: 'Test', regNgaySinh: '2000-01-01', regCccd: '012345678901', regSdt: '0912345678', regQueQuan: 'Test', regMatKhau: 'test-only', regEmail: 'test@example.com' })) el(id).value = value;
  return { el, calls, ctx, advance(ms) { now += ms; ctx.updateRegistrationButtons(); } };
}
const challenge = { yeuCauId: 'id', hetHanSauGiay: 600, guiLaiSauGiay: 90 };
test('Late send response cannot restore challenge after email edit; duplicate send blocked', async () => {
  let finish;
  const a = auth(() => new Promise(resolve => { finish = resolve; }));
  const pending = a.ctx.doRegister();
  await a.ctx.doRegister();
  assert.equal(a.calls.length, 1);
  a.el('regEmail').value = 'changed@example.com'; a.el('regEmail').listeners.input();
  finish(challenge); await pending;
  assert.equal(a.el('regVerification').hidden, true);
  assert.equal(a.el('btnRegister').disabled, false);
  assert.equal(a.el('regMatKhau').value, 'test-only');
});
test('SMTP and registration failures preserve entered data; resend honors server cooldown', async () => {
  let failure = true;
  const a = auth(action => { if (failure || action === 'KHACH_THUE_DANG_KY') throw Error('Test failure'); return challenge; });
  // Chỉ đếm lời xin mã: gửi mã thất bại thì trang hỏi lại trạng thái xác thực, lời đó không phải xin mã.
  const xinMa = () => a.calls.filter(c => c.action === 'KHACH_THUE_GUI_MA_EMAIL').length;
  await a.ctx.doRegister();
  assert.match(a.el('registerError').textContent, /Test failure/);
  assert.equal(a.el('regMatKhau').value, 'test-only');
  assert.deepEqual(a.calls.map(c => c.action), ['KHACH_THUE_GUI_MA_EMAIL', 'KHACH_THUE_DANG_KY_TRANG_THAI'], 'Gửi mã thất bại thì hỏi lại trạng thái; hỏi lỗi vẫn coi là bật');
  failure = false; await a.ctx.doRegister();
  await a.ctx.sendRegistrationCode(); assert.equal(xinMa(), 2);
  a.advance(60000); await a.ctx.sendRegistrationCode(); assert.equal(xinMa(), 2);
  a.advance(30000); await a.ctx.sendRegistrationCode(); assert.equal(xinMa(), 3);
  a.el('regMaXacMinh').value = '001234'; await a.ctx.doRegister();
  assert.equal(a.el('regMaXacMinh').value, '001234');
  assert.equal(a.el('regMatKhau').value, 'test-only');
  assert.match(a.el('registerError').textContent, /Test failure/);
});
test('Send response after switching to login keeps challenge without stealing focus', async () => {
  let finish;
  // Mở tab đăng ký hỏi trạng thái xác thực trước; chỉ lời xin mã mới cần treo trong test này.
  const a = auth(action => action === 'KHACH_THUE_DANG_KY_TRANG_THAI' ? { xacThucEmail: true } : new Promise(resolve => { finish = resolve; }));
  a.ctx.switchAuthTab('register');
  const pending = a.ctx.doRegister();
  // doRegister chờ lời hỏi trạng thái (microtask) rồi mới gửi yêu cầu xin mã.
  await new Promise(setImmediate);
  a.ctx.switchAuthTab('login');
  finish(challenge); await pending;
  assert.equal(a.el('regVerification').hidden, false);
  assert.equal(a.el('regMaXacMinh').focusCount, undefined);
});
test('Registration email is first and required labels match required fields', () => {
  const html = readFileSync(join(root, 'auth/index.html'), 'utf8');
  const form = html.match(/<form id="formRegister"[\s\S]*?<\/form>/)[0];
  assert.ok(form.indexOf('id="regEmail"') < form.indexOf('id="regHoTen"'));
  for (const id of ['regEmail', 'regHoTen', 'regNgaySinh', 'regSdt', 'regCccd', 'regQueQuan', 'regMatKhau', 'regMaXacMinh']) {
    assert.match(form, new RegExp(`<label for="${id}">[^<]*\\*</label>`));
  }
  assert.doesNotMatch(form, /<label for="regNoiLamViec">[^<]*\*[^<]*<\/label>/);
  for (const id of ['loginUsername', 'loginPassword']) {
    assert.match(html, new RegExp(`<label for="${id}">[^<]*\\*</label>`));
  }
});

test('Required email and paste-friendly code have accessible markup; no browser storage', () => {
  for (const [file, id] of [['datlich.html', 'bookEmail'], ['auth/index.html', 'regEmail']]) {
    const html = readFileSync(join(root, file), 'utf8');
    const input = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))[0];
    for (const attribute of ['type="email"', 'autocomplete="email"', 'aria-describedby=', 'required']) assert.ok(input.includes(attribute));
  }
  const html = readFileSync(join(root, 'auth/index.html'), 'utf8');
  assert.match(html, /id="regMaXacMinh"[^>]*type="text"[^>]*inputmode="numeric"[^>]*autocomplete="one-time-code"[^>]*aria-required="true"/);
  assert.doesNotMatch(readFileSync(join(root, 'auth/auth.js'), 'utf8'), /localStorage|sessionStorage|onpaste/);
});

test('Auth stays concise, groups registration and supports password visibility', () => {
  const html = readFileSync(join(root, 'auth/index.html'), 'utf8');
  assert.doesNotMatch(html, /là thông tin bắt buộc|id="regNoiLamViec"/);
  assert.match(html, /placeholder="Nhập email hoặc CCCD"/);
  assert.equal((html.match(/<fieldset class="auth-group">/g) || []).length, 3);
  const a = auth(() => challenge);
  a.el('regMatKhau').type = 'password';
  a.el('toggleRegPwdBtn').listeners.click();
  assert.equal(a.el('regMatKhau').type, 'text');
  a.el('toggleRegPwdBtn').listeners.click();
  assert.equal(a.el('regMatKhau').type, 'password');
});

test('Registration errors sit beside the invalid input and clear invalid state', () => {
  const a = auth(() => challenge);
  let placed;
  a.el('regHoTen').closest = () => ({ append: node => { placed = node; } });
  const attrs = {};
  a.el('regHoTen').setAttribute = (key, value) => { attrs[key] = value; };
  a.ctx.registrationError('regHoTen', 'Vui lòng nhập họ tên.');
  assert.equal(placed, a.el('registerError'));
  assert.equal(attrs['aria-invalid'], 'true');
  a.el('btnRegister').before = () => {};
  a.ctx.showError('registerError');
  assert.equal(attrs['aria-invalid'], 'false');
});

test('Password toggle keeps its accessible name in sync with visibility', () => {
  const a = auth(() => challenge);
  const input = a.el('regMatKhau');
  input.type = 'password';
  a.el('toggleRegPwdBtn').listeners.click();
  assert.equal(input.type, 'text');
  assert.equal(a.el('toggleRegPwdBtn').attributes['aria-label'], 'Ẩn mật khẩu');
  assert.equal(a.el('toggleRegPwdBtn').attributes['aria-pressed'], 'true');
  a.el('toggleRegPwdBtn').listeners.click();
  assert.equal(input.type, 'password');
  assert.equal(a.el('toggleRegPwdBtn').attributes['aria-label'], 'Hiện mật khẩu');
});

test('Login with missing fields focuses and marks the first missing field', async () => {
  const a = auth(() => challenge);
  await a.ctx.doLogin();
  assert.equal(a.el('loginUsername').focusCount, 1);
  assert.equal(a.el('loginUsername').attributes['aria-invalid'], 'true');
  a.el('loginUsername').value = 'demo';
  await a.ctx.doLogin();
  assert.equal(a.el('loginUsername').attributes['aria-invalid'], 'false');
  assert.equal(a.el('loginPassword').focusCount, 1);
  assert.equal(a.el('loginPassword').attributes['aria-invalid'], 'true');
  assert.equal(a.calls.length, 0);
});

test('Registration no longer reads or submits workplace', () => {
  const a = auth(() => challenge);
  a.el('regNoiLamViec').value = 'unused';
  const data = a.ctx.registrationData();
  assert.equal(Object.hasOwn(data, 'NoiLamViec'), false);
  assert.doesNotMatch(readFileSync(join(root, 'auth/auth.js'), 'utf8'), /regNoiLamViec/);
});

test('Registration accepts 9–10 ASCII phone digits and valid email domains', () => {
  const a = auth(() => challenge);
  for (const value of ['12345678', '12345678901', '+84912345678', '0912 345 678', '１２３４５６７８９']) {
    a.el('regSdt').value = value;
    assert.equal(a.ctx.registrationData(), null, value);
    assert.equal(a.el('regSdt').attributes['aria-invalid'], 'true');
  }
  for (const value of ['123456789', '0912345678']) {
    a.el('regSdt').value = value;
    assert.ok(a.ctx.registrationData(), value);
  }
  for (const value of ['a..b@example.com', '.a@example.com', 'a@localhost', 'a@-host.com', 'a@example..org']) {
    a.el('regEmail').value = value;
    assert.equal(a.ctx.registrationData(), null, value);
    assert.equal(a.el('regEmail').attributes['aria-invalid'], 'true');
  }
  for (const value of ['Name+tag@EXAMPLE.COM', 'guest@example.vn', 'guest@example.net', 'guest@example.org', 'guest@school.edu.vn', 'guest@example.com.evil']) {
    a.el('regEmail').value = value;
    assert.ok(a.ctx.registrationData(), value);
  }
});

test('Registration validates on blur without stealing focus', () => {
  const a = auth(() => challenge);
  a.el('regSdt').value = '123';
  a.el('regSdt').listeners.blur();
  assert.equal(a.el('regSdt').attributes['aria-invalid'], 'true');
  assert.equal(a.el('regSdt').focusCount, undefined);
  a.el('regSdt').value = '123456789';
  a.el('regSdt').listeners.blur();
  assert.equal(a.el('regSdt').attributes['aria-invalid'], 'false');
  assert.equal(a.el('registerError').textContent, '');
});

test('Registration input and change validate each field without submitting or moving focus', () => {
  for (const [id, invalid, valid] of [
    ['regEmail', 'bogaming01@gmail', 'guest@example.com'],
    ['regHoTen', ' ', 'Test'], ['regSdt', '123', '0912345678'],
    ['regNgaySinh', '2999-01-01', '2000-01-01'],
    ['regQueQuan', ' ', 'Test'], ['regMatKhau', '123', 'test-only'],
    ['regMaXacMinh', '123', '001234'],
  ]) {
    const a = auth(() => challenge), field = a.el(id);
    for (const event of ['input', 'change']) {
      assert.equal(typeof field.listeners[event], 'function', `${id}: ${event}`);
      field.value = invalid; field.listeners[event]({ target: field });
      assert.equal(field.attributes['aria-invalid'], 'true', `${id}: ${event}`);
      field.value = valid; field.listeners[event]({ target: field });
      assert.equal(field.attributes['aria-invalid'], 'false', `${id}: ${event}`);
      assert.equal(a.el('registerError').textContent, '');
      assert.equal(field.focusCount, undefined);
      assert.equal(a.calls.length, 0);
    }
  }
});

test('Login input validates required fields and lengths without imposing registration rules', async () => {
  const a = auth(() => null);
  for (const [id, valid, maximum] of [['loginUsername', 'guest@example.vn', 254], ['loginPassword', 'x', 200]]) {
    const field = a.el(id);
    for (const event of ['input', 'change', 'blur']) {
      assert.equal(typeof field.listeners[event], 'function', `${id}: ${event}`);
      for (const invalid of [' ', 'x'.repeat(maximum + 1)]) {
        field.value = invalid; field.listeners[event]({ target: field });
        assert.equal(field.attributes['aria-invalid'], 'true');
      }
      field.value = valid; field.listeners[event]({ target: field });
      assert.equal(field.attributes['aria-invalid'], 'false');
      assert.equal(a.el('loginError').textContent, '');
      assert.equal(field.focusCount, undefined);
    }
  }
  assert.equal(a.calls.length, 0);
  for (const identifier of ['guest@example.vn', '012345678901', 'existing-account']) {
    a.el('loginUsername').value = identifier;
    await a.ctx.doLogin();
    assert.equal(a.calls.at(-1).data.TenDangNhap, identifier);
    assert.equal(a.calls.at(-1).data.MatKhau, 'x');
  }
});

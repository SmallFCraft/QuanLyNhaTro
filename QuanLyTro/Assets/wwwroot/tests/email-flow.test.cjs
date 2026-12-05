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
    classList: { toggle() {} }, setAttribute() {}, focus() { this.focusCount = (this.focusCount || 0) + 1; },
    addEventListener(type, handler) { this.listeners[type] = handler; } };
  const ctx = { Date: { now: () => now }, setInterval() {}, clearInterval() {},
    document: { getElementById: el, addEventListener(_, handler) { ready = handler; } },
    window: { bridge: { async call(action, data) { calls.push({ action, data }); return call(action, data); } } },
    UIChrome: { openModal() {} } };
  runInNewContext(readFileSync(join(root, 'auth/auth.js'), 'utf8'), ctx); ready();
  for (const [id, value] of Object.entries({ regHoTen: 'Test', regNgaySinh: '2000-01-01', regCccd: '012345678901', regSdt: '0912345678', regQueQuan: 'Test', regMatKhau: 'test-only', regEmail: 'test@example.test' })) el(id).value = value;
  return { el, calls, ctx, advance(ms) { now += ms; ctx.updateRegistrationButtons(); } };
}
const challenge = { yeuCauId: 'id', hetHanSauGiay: 600, guiLaiSauGiay: 90 };
test('Late send response cannot restore challenge after email edit; duplicate send blocked', async () => {
  let finish;
  const a = auth(() => new Promise(resolve => { finish = resolve; }));
  const pending = a.ctx.doRegister();
  await a.ctx.doRegister();
  assert.equal(a.calls.length, 1);
  a.el('regEmail').value = 'changed@example.test'; a.el('regEmail').listeners.input();
  finish(challenge); await pending;
  assert.equal(a.el('regVerification').hidden, true);
  assert.equal(a.el('btnRegister').disabled, false);
  assert.equal(a.el('regMatKhau').value, 'test-only');
});
test('SMTP and registration failures preserve entered data; resend honors server cooldown', async () => {
  let failure = true;
  const a = auth(action => { if (failure || action === 'KHACH_THUE_DANG_KY') throw Error('Test failure'); return challenge; });
  await a.ctx.doRegister();
  assert.match(a.el('registerError').textContent, /Test failure/);
  assert.equal(a.el('regMatKhau').value, 'test-only');
  failure = false; await a.ctx.doRegister();
  await a.ctx.sendRegistrationCode(); assert.equal(a.calls.length, 2);
  a.advance(60000); await a.ctx.sendRegistrationCode(); assert.equal(a.calls.length, 2);
  a.advance(30000); await a.ctx.sendRegistrationCode(); assert.equal(a.calls.length, 3);
  a.el('regMaXacMinh').value = '001234'; await a.ctx.doRegister();
  assert.equal(a.el('regMaXacMinh').value, '001234');
  assert.equal(a.el('regMatKhau').value, 'test-only');
  assert.match(a.el('registerError').textContent, /Test failure/);
});
test('Send response after switching to login keeps challenge without stealing focus', async () => {
  let finish;
  const a = auth(() => new Promise(resolve => { finish = resolve; }));
  a.ctx.switchAuthTab('register');
  const pending = a.ctx.doRegister();
  a.ctx.switchAuthTab('login');
  finish(challenge); await pending;
  assert.equal(a.el('regVerification').hidden, false);
  assert.equal(a.el('regMaXacMinh').focusCount, undefined);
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

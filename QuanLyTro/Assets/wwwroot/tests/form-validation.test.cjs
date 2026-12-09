const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');

function validation() {
  const messages = {}, listeners = {};
  const ctx = { window: {}, document: {
    addEventListener(type, callback) { listeners[type] = callback; },
    getElementById: id => messages[id] ?? null,
    createElement: () => ({ setAttribute() {}, textContent: '' }),
  } };
  runInNewContext(readFileSync(join(root, 'shared/js/ui.js'), 'utf8'), ctx);
  function input(value, attrs = {}, validity = { valid: true }) {
    const field = { id: 'sample', value, type: attrs.type || 'text', required: !!attrs.required, disabled: false,
      readOnly: false, validity, attrs, focusCount: 0,
      getAttribute: name => attrs[name] ?? null,
      setAttribute(name, value) { attrs[name] = value; },
      insertAdjacentElement(_, error) { messages[error.id] = error; },
      focus() { this.focusCount++; },
    };
    return field;
  }
  return { ctx, input, messages, listeners };
}

test('Shared validation rejects whitespace, short passwords, long text and numeric constraints without moving focus', () => {
  const { ctx, input, messages } = validation();
  assert.equal(typeof ctx.validateInput, 'function');
  for (const field of [input('   ', { required: true }), input('123', { minlength: '6' }),
    input('abcd', { maxlength: '3' }), input('0', { type: 'number', min: '1' }, { rangeUnderflow: true, valid: false }),
    input('x', { pattern: '[0-9]{12}' }, { patternMismatch: true, valid: false })]) {
    assert.equal(ctx.validateInput(field), false);
    assert.equal(field.attrs['aria-invalid'], 'true');
    assert.ok(messages.sampleError.textContent);
    assert.equal(field.focusCount, 0);
  }
  const corrected = input('123456', { minlength: '6' });
  assert.equal(ctx.validateInput(corrected), true);
  assert.equal(corrected.attrs['aria-invalid'], 'false');
  assert.equal(messages.sampleError.textContent, '');
  corrected.disabled = true; corrected.value = '';
  assert.equal(ctx.validateInput(corrected), true);
});

test('Shared form submission validates all controls and focuses only the first invalid field', () => {
  const { ctx, input } = validation();
  const first = input(' ', { required: true }), second = input('', { required: true });
  second.id = 'other';
  assert.equal(typeof ctx.validateForm, 'function');
  assert.equal(ctx.validateForm({ querySelectorAll: () => [first, second] }), false);
  assert.equal(first.focusCount, 1);
  assert.equal(second.focusCount, 0);
  first.value = 'ok'; second.value = 'ok';
  assert.equal(ctx.validateForm({ querySelectorAll: () => [first, second] }), true);
});

test('Incident failure preserves modal draft and prevents duplicate writes', async () => {
  const controls = {}, writes = [];
  let closed = 0, finish;
  const element = id => controls[id] ??= { value: '', disabled: false, addEventListener(type, handler) { this[type] = handler; } };
  const ctx = { document: { addEventListener() {}, getElementById: element }, window: { bridge: { call(action, data) {
    if (action === 'SU_CO_CAP_NHAT_TRANG_THAI') { writes.push(data); return new Promise((resolve, reject) => { finish = { resolve, reject }; }); }
    return Promise.resolve([]);
  } } }, UIChrome: { openModal() {}, closeModal() { closed++; } }, toast() {},
    validateForm: () => true,
  };
  runInNewContext(readFileSync(join(root, 'chutro/js/su_co.js'), 'utf8'), ctx);
  ctx.updateIncident(7, 'DangXuLy');
  element('incident-ketqua').value = 'Bản nháp kết quả';
  const pending = element('incident-ok').click();
  await element('incident-ok').click();
  assert.equal(closed, 0);
  assert.equal(writes.length, 1);
  finish.reject(new Error('Mất kết nối')); await pending;
  assert.equal(closed, 0);
  assert.equal(element('incident-ketqua').value, 'Bản nháp kết quả');
  const retry = element('incident-ok').click();
  finish.resolve({}); await retry;
  assert.equal(closed, 1);
});


test('Inactive controls and optional empty fields do not block validation', () => {
  const { ctx, input } = validation();
  const inactive = input('', { required: true });
  inactive.willValidate = false;
  assert.equal(ctx.validateInput(inactive), true);
  const optional = input('', { minlength: '6' });
  assert.equal(ctx.validateInput(optional), true);
});

test('Shared email controls reject malformed domains and accept non-com domains', () => {
  const { ctx, input } = validation();
  for (const value of ['a@localhost', 'a..b@example.org', 'a@-host.vn']) {
    assert.equal(ctx.validateInput(input(value, { type: 'email' })), false, value);
  }
  for (const value of ['guest@example.vn', 'a@example.net', 'a@school.edu.vn']) {
    assert.equal(ctx.validateInput(input(value, { type: 'email' })), true, value);
  }
});


test('Administrative profile fields enforce server bounds while optional password remains optional', () => {
  const ctx = { window: {}, document: { addEventListener() {}, getElementById() { return null; } } };
  runInNewContext(readFileSync(join(root, 'chutro/js/tai_khoan.js'), 'utf8'), ctx);
  const fields = runInNewContext('tenantFields(null, [], true)', ctx);
  const field = name => fields.find(f => f.name === name);
  assert.equal(field('tenDangNhap').maxlength, 50);
  assert.equal(field('hoTen').maxlength, 100);
  assert.equal(field('cccd').pattern, '[0-9]{12}');
  assert.equal(field('soDienThoai').pattern, '[0-9]{9,15}');
  assert.equal(field('ngaySinh').min, '1000-01-01');
  assert.equal(field('matKhau').minlength, 6);
  assert.equal(field('matKhau').maxlength, 200);
  assert.notEqual(field('matKhau').required, true);
  assert.notEqual(field('noiLamViec').required, true);
});

test('Reset password form accepts full passwords rather than a one-character pattern', () => {
  let form;
  const ctx = { window: {}, document: { addEventListener() {}, getElementById() { return null; } }, openModal(options) { form = options; } };
  runInNewContext(readFileSync(join(root, 'chutro/js/tai_khoan.js'), 'utf8'), ctx);
  runInNewContext("_accounts = [{ id: 7, hoTen: 'Test' }]; resetAccountPassword(7)", ctx);
  const password = form.fields[0];
  assert.equal(password.minlength, 6);
  assert.equal(password.maxlength, 200);
  assert.equal(password.pattern, undefined);
});


test('Settings validate supplied values and preserve optional empty configuration', async () => {
  const fields = {}, writes = [];
  const field = id => fields[id] ||= { value: '', disabled: false };
  const ctx = { document: { addEventListener() {}, getElementById: field }, window: { bridge: { async call(action, data) { writes.push({ action, data }); return {}; } } }, toast() {}, Date };
  runInNewContext(readFileSync(join(root, 'chutro/js/cai_dat.js'), 'utf8'), ctx);
  ctx.loadCaiDat = async () => {}; ctx.renderCauHinhPreview = () => {};
  await ctx.saveCauHinh();
  assert.equal(writes.length, 1, 'empty configuration is allowed by the server');
  writes.length = 0;
  for (const [id, value] of [['cfg-ngan_hang', 'Vietcombank'], ['cfg-so_tai_khoan', '1234567890'], ['cfg-chu_tai_khoan', 'TEST'], ['cfg-template_qr', 'compact'], ['cfg-api_token', '']]) field(id).value = value;
  await ctx.saveCauHinh();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].data.soTaiKhoan, '1234567890');
  assert.equal('apiToken' in writes[0].data, false);
  for (const [id, value, note] of [['cfg-so_tai_khoan', 'abc', 'non-digits'], ['cfg-so_tai_khoan', '1'.repeat(31), 'over 30 digits'], ['cfg-chu_tai_khoan', 'x'.repeat(101), 'over 100 chars'], ['cfg-ngan_hang', 'x'.repeat(101), 'over 100 bank name'], ['cfg-api_token', 'x'.repeat(201), 'over 200 token']]) {
    for (const key of ['cfg-so_tai_khoan', 'cfg-chu_tai_khoan', 'cfg-ngan_hang', 'cfg-api_token']) field(key).value = key === 'cfg-ngan_hang' ? 'Vietcombank' : key === 'cfg-so_tai_khoan' ? '1234567890' : key === 'cfg-chu_tai_khoan' ? 'TEST' : '';
    field(id).value = value;
    writes.length = 0;
    await ctx.saveCauHinh();
    assert.equal(writes.length, 0, note + ' blocked');
    field(id).value = '';
  }
});


test('Email rejects control characters rather than trimming injection input', () => {
  const { ctx } = validation();
  assert.equal(ctx.validateEmail('guest@example.org' + String.fromCharCode(13, 10)), false);
  assert.equal(ctx.validateEmail(' guest@example.org '), true);
});

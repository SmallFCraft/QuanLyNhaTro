const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const STATUS = 'KHACH_THUE_DANG_KY_TRANG_THAI';
// Để mọi chuỗi promise (chỉ microtask) chạy hết trước khi assert.
const settle = () => new Promise(resolve => setImmediate(resolve));

// Bộ khung giống email-flow.test.cjs: DOM giả, bridge ghi lại mọi lời gọi.
function auth(call) {
  const els = {}, calls = [], modals = [];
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
  ctx.UIChrome.openModal = (title, body) => { modals.push({ title, body }); };
  runInNewContext(readFileSync(join(root, 'auth/auth.js'), 'utf8'), ctx); ready();
  for (const [id, value] of Object.entries({ regHoTen: 'Test', regNgaySinh: '2000-01-01', regCccd: '012345678901', regSdt: '0912345678', regQueQuan: 'Test', regMatKhau: 'test-only', regEmail: 'test@example.com' })) el(id).value = value;
  return { el, calls, ctx, modals, advance(ms) { now += ms; ctx.updateRegistrationButtons(); } };
}

const challenge = { yeuCauId: 'id', hetHanSauGiay: 600, guiLaiSauGiay: 90 };
// `tra` là kết quả cho mọi hành động ngoài lời hỏi trạng thái.
const trangThai = ketQua => tra => action => action === STATUS ? ketQua : tra;
const off = trangThai({ xacThucEmail: false })({ soLichDaGan: 0 });
const on = trangThai({ xacThucEmail: true })(challenge);
const actions = a => a.calls.map(c => c.action);

test('Tắt: mở tab đăng ký hỏi trạng thái, đổi nút và legend, không hiện khối mã', async () => {
  const a = auth(off);
  a.ctx.switchAuthTab('register');
  await settle();
  assert.deepEqual(actions(a), [STATUS]);
  assert.equal(a.el('btnRegister').textContent, 'Đăng ký');
  assert.equal(a.el('btnRegister').disabled, false);
  assert.equal(a.el('regLegendEmail').textContent, 'Email');
  assert.equal(a.el('regVerification').hidden, true);
});

test('Tắt: gửi đúng một lần KHACH_THUE_DANG_KY và không kèm mã', async () => {
  const a = auth(off);
  a.ctx.switchAuthTab('register');
  await settle();
  a.calls.length = 0;
  await a.ctx.doRegister();
  assert.deepEqual(actions(a), ['KHACH_THUE_DANG_KY']);
  const data = a.calls[0].data;
  assert.equal(data.email, 'test@example.com');
  assert.equal('yeuCauId' in data, false);
  assert.equal('maXacMinh' in data, false);
  assert.equal(data.tenDangNhap, '012345678901');
  assert.equal(a.modals.at(-1)?.title, 'Thành công');
});

test('Tắt vẫn bắt buộc nhập email hợp lệ', async () => {
  const a = auth(off);
  a.ctx.switchAuthTab('register');
  await settle();
  a.calls.length = 0;
  for (const value of ['', 'khong-phai-email']) {
    a.el('regEmail').value = value;
    await a.ctx.doRegister();
    assert.equal(a.calls.length, 0, value || '<trống>');
    assert.match(a.el('registerError').textContent, /email hợp lệ/);
  }
});

test('Bật: y như hiện tại', async () => {
  const a = auth(on);
  a.ctx.switchAuthTab('register');
  await settle();
  a.calls.length = 0;
  await a.ctx.doRegister();
  assert.deepEqual(actions(a), ['KHACH_THUE_GUI_MA_EMAIL']);
  assert.equal(a.el('btnRegister').textContent, 'Xác nhận mã và tạo tài khoản');
  assert.equal(a.el('regLegendEmail').textContent, 'Email xác minh');
  assert.equal(a.el('regVerification').hidden, false);
  a.el('regMaXacMinh').value = '001234';
  await a.ctx.doRegister();
  assert.equal(a.calls.at(-1).action, 'KHACH_THUE_DANG_KY');
  assert.equal(a.calls.at(-1).data.maXacMinh, '001234');
  assert.equal(a.calls.at(-1).data.yeuCauId, 'id');
});

test('Lỗi tải trạng thái thì coi là bật, không văng lỗi', async () => {
  const a = auth(action => {
    if (action === STATUS) throw new Error('Mất kết nối server.');
    return challenge;
  });
  a.ctx.switchAuthTab('register');
  await settle();
  assert.equal(a.el('btnRegister').textContent, 'Gửi mã xác minh');
  assert.equal(a.el('btnRegister').disabled, false);
  a.calls.length = 0;
  await a.ctx.doRegister();
  assert.deepEqual(actions(a), ['KHACH_THUE_GUI_MA_EMAIL']);
});

test('Phản hồi thiếu trường hoặc không phải object thì coi là bật', async () => {
  for (const reply of [{}, { xacThucEmail: 'false' }, { xacThucEmail: 0 }, null, 'x', undefined]) {
    const a = auth(trangThai(reply)(challenge));
    a.ctx.switchAuthTab('register');
    await settle();
    a.calls.length = 0;
    await a.ctx.doRegister();
    assert.deepEqual(actions(a), ['KHACH_THUE_GUI_MA_EMAIL'], JSON.stringify(reply) ?? String(reply));
    assert.equal(a.el('regLegendEmail').textContent, 'Email xác minh');
  }
});

test('Bấm khi trạng thái còn đang tải thì chờ tải xong, gửi hai lần cũng chỉ một yêu cầu', async () => {
  let release;
  const a = auth(action => action === STATUS ? new Promise(resolve => { release = resolve; }) : { soLichDaGan: 0 });
  a.ctx.switchAuthTab('register');
  assert.equal(a.el('btnRegister').disabled, true, 'Đang tải thì khoá nút');
  const first = a.ctx.doRegister();
  const second = a.ctx.doRegister();
  await settle();
  assert.deepEqual(actions(a), [STATUS], 'Chưa biết trạng thái thì không xin mã, không đăng ký');
  release({ xacThucEmail: false });
  await Promise.all([first, second]);
  assert.deepEqual(actions(a), [STATUS, 'KHACH_THUE_DANG_KY']);
  assert.equal(a.el('btnRegister').disabled, false);
});

test('Bật lại giữa chừng: gửi thất bại, hỏi lại trạng thái, chuyển sang hướng có mã', async () => {
  let asks = 0;
  const a = auth(action => {
    if (action === STATUS) return { xacThucEmail: ++asks > 1 };
    if (action === 'KHACH_THUE_DANG_KY') throw new Error('Vui lòng xác minh email trước khi đăng ký.');
    return challenge;
  });
  a.ctx.switchAuthTab('register');
  await settle();
  await a.ctx.doRegister();
  assert.match(a.el('registerError').textContent, /Vui lòng xác minh email trước khi đăng ký\./);
  assert.deepEqual(actions(a), [STATUS, 'KHACH_THUE_DANG_KY', STATUS]);
  assert.equal(a.el('btnRegister').textContent, 'Gửi mã xác minh');
  assert.equal(a.el('btnRegister').disabled, false);
  assert.equal(a.el('regLegendEmail').textContent, 'Email xác minh');
});

test('Đang bật, gửi mã thất bại, Administrator vừa tắt: hỏi lại và chuyển sang hướng không mã', async () => {
  let bat = true;
  const a = auth(action => {
    if (action === STATUS) return { xacThucEmail: bat };
    if (action === 'KHACH_THUE_GUI_MA_EMAIL') throw new Error('Không thể gửi email xác minh lúc này. Vui lòng thử lại sau.');
    return { soLichDaGan: 0 };
  });
  a.ctx.switchAuthTab('register');
  await settle();
  await a.ctx.doRegister();
  assert.match(a.el('registerError').textContent, /Không thể gửi email xác minh lúc này/);
  assert.equal(a.el('btnRegister').textContent, 'Gửi mã xác minh', 'Hỏi lại lần đầu thấy vẫn bật');

  bat = false;
  await a.ctx.doRegister();
  assert.deepEqual(actions(a), [STATUS, 'KHACH_THUE_GUI_MA_EMAIL', STATUS, 'KHACH_THUE_GUI_MA_EMAIL', STATUS]);
  assert.equal(a.el('btnRegister').textContent, 'Đăng ký');
  assert.equal(a.el('btnRegister').disabled, false);
  assert.equal(a.el('regLegendEmail').textContent, 'Email');
  assert.equal(a.el('registerError').textContent, '', 'Đã đổi hướng thì bỏ lỗi gửi mã cũ');
  a.calls.length = 0;
  await a.ctx.doRegister();
  assert.deepEqual(actions(a), ['KHACH_THUE_DANG_KY']);
  assert.equal('yeuCauId' in a.calls[0].data, false);
  assert.equal('maXacMinh' in a.calls[0].data, false);
});

test('Gửi mã thất bại mà vẫn bật: hỏi lại nhưng giữ lỗi và hướng có mã', async () => {
  const a = auth(action => {
    if (action === STATUS) return { xacThucEmail: true };
    if (action === 'KHACH_THUE_GUI_MA_EMAIL') throw new Error('Không thể gửi email xác minh lúc này. Vui lòng thử lại sau.');
    return challenge;
  });
  a.ctx.switchAuthTab('register');
  await settle();
  await a.ctx.doRegister();
  assert.deepEqual(actions(a), [STATUS, 'KHACH_THUE_GUI_MA_EMAIL', STATUS]);
  assert.equal(a.el('registerError').textContent, 'Không thể gửi email xác minh lúc này. Vui lòng thử lại sau.');
  assert.equal(a.el('btnRegister').textContent, 'Gửi mã xác minh');
  assert.equal(a.el('btnRegister').disabled, false);
  assert.equal(a.el('regLegendEmail').textContent, 'Email xác minh');
});

test('Xin mã đang bay thì bị tắt: bỏ mã vừa về, đăng ký không kèm mã', async () => {
  let bat = true, release;
  const a = auth(action => {
    if (action === STATUS) return { xacThucEmail: bat };
    if (action === 'KHACH_THUE_GUI_MA_EMAIL') return new Promise(resolve => { release = resolve; });
    return { soLichDaGan: 0 };
  });
  a.ctx.switchAuthTab('register');
  await settle();
  const dangGui = a.ctx.doRegister();
  assert.equal(a.el('registerStatus').textContent, 'Đang gửi mã xác minh…');
  bat = false;
  a.ctx.switchAuthTab('register');
  await settle();
  release(challenge);
  await dangGui;
  assert.equal(a.el('regVerification').hidden, true);
  assert.equal(a.el('registerStatus').textContent, '');
  assert.equal(a.el('btnRegister').textContent, 'Đăng ký');
  assert.equal(a.el('btnRegister').disabled, false);
  a.calls.length = 0;
  await a.ctx.doRegister();
  assert.deepEqual(actions(a), ['KHACH_THUE_DANG_KY']);
  assert.equal('yeuCauId' in a.calls[0].data, false);
});

test('Lỗi khác khi tắt: hiện lỗi và vẫn ở hướng không mã', async () => {
  const a = auth(action => {
    if (action === STATUS) return { xacThucEmail: false };
    if (action === 'KHACH_THUE_DANG_KY') throw new Error('Tên đăng nhập đã tồn tại.');
    return challenge;
  });
  a.ctx.switchAuthTab('register');
  await settle();
  await a.ctx.doRegister();
  assert.equal(a.el('registerError').textContent, 'Tên đăng nhập đã tồn tại.');
  assert.equal(a.el('btnRegister').textContent, 'Đăng ký');
  assert.equal(a.el('btnRegister').disabled, false);
});

test('Đếm ngược còn sót không khoá nút khi tắt; mở lại tab thì hỏi lại trạng thái và dọn trạng thái mã cũ', async () => {
  let bat = true;
  const a = auth(trangThai({ get xacThucEmail() { return bat; } })(challenge));
  a.ctx.switchAuthTab('register');
  await settle();
  await a.ctx.doRegister();
  assert.equal(a.el('btnRegister').textContent, 'Xác nhận mã và tạo tài khoản');
  a.advance(1000);
  assert.equal(a.el('btnResendCode').disabled, true, 'Đang bật thì giữ nguyên đếm ngược gửi lại mã');
  assert.match(a.el('registerStatus').textContent, /Kiểm tra hộp thư/, 'Khi bật còn giữ dòng hướng dẫn kiểm tra hộp thư');
  a.el('regMaXacMinh').value = '123456';

  bat = false;
  a.ctx.switchAuthTab('register');
  await settle();
  assert.equal(a.el('btnRegister').disabled, false);
  assert.equal(a.el('btnRegister').textContent, 'Đăng ký');
  assert.equal(a.el('regVerification').hidden, true);
  // Tắt thì dọn luôn trạng thái mã cũ: trang trông như chưa từng có bước nhập mã.
  assert.equal(a.el('registerStatus').textContent, '');
  assert.equal(a.el('regMaXacMinh').value, '');
  assert.equal(a.el('btnResendCode').disabled, false, 'Đếm ngược gửi lại mã của hướng có mã bị bỏ');
  a.calls.length = 0;
  await a.ctx.doRegister();
  assert.deepEqual(actions(a), ['KHACH_THUE_DANG_KY']);
});

test('Trang đăng ký khai báo id cho legend email và phiên bản auth.js', () => {
  const html = readFileSync(join(root, 'auth/index.html'), 'utf8');
  assert.match(html, /<legend id="regLegendEmail">Email xác minh<\/legend>/);
  assert.match(html, /auth\.js\?v=12/);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');

const VIEW_ENV = {
  daLuu: false, dangHoatDong: true, host: 'env.example.com', port: 587, nguoiDung: 'env@example.com',
  diaChiGui: 'env@example.com', tenGui: 'Env Sender', coMatKhau: true, xacThucEmail: true,
};
const VALID = { host: 'smtp.example.com', port: '587', nguoi_dung: 'user@example.com', dia_chi_gui: 'user@example.com', ten_gui: 'Nhà trọ A' };

function emailPage(reply = VIEW_ENV) {
  const fields = {};
  const el = id => fields[id] ||= {
    value: '', type: 'password', className: 'fas fa-eye', disabled: false, textContent: '',
    setAttribute(key, value) { this[key] = value; }, getAttribute(key) { return this[key]; },
  };
  const calls = [], toasts = [];
  let confirmed = true;
  const ctx = {
    document: { addEventListener() {}, getElementById: el },
    window: { bridge: { async call(action, data) { calls.push({ action, data }); if (reply instanceof Error) throw reply; return reply; } } },
    toast(message, kind) { toasts.push([message, kind]); },
    confirmDialog: async () => confirmed,
  };
  runInNewContext(read('chutro/js/cau_hinh_email.js'), ctx);
  return { el, calls, toasts, ctx, reply: value => { reply = value; }, confirm: value => { confirmed = value; } };
}

function fill(view, values) {
  for (const [id, value] of Object.entries(values)) view.el('email-' + id).value = value;
}

test('Quản trị server có trang SMTP riêng với tệp lệnh và icon đã khai báo', () => {
  const html = read('administrator/index.html');
  const css = read('shared/css/base.css');
  assert.match(html, /<button type="button" class="nav-btn" data-pane="email" data-nav-icon="mail"><span>SMTP<\/span><\/button>/);
  assert.doesNotMatch(html, /Gửi email/);
  assert.ok(html.indexOf('data-pane="cai_dat"') < html.indexOf('data-pane="email"'), 'Mục SMTP đứng sau Cấu hình');
  assert.match(html, /<div id="tab-email" hidden>/);
  assert.ok(html.indexOf('id="tab-cai_dat"') < html.indexOf('id="tab-email"'));
  assert.match(html, /<h1 class="page-title">SMTP<\/h1>/);
  for (const id of ['host', 'port', 'nguoi_dung', 'mat_khau', 'dia_chi_gui', 'ten_gui']) {
    assert.match(html, new RegExp(`<label for="email-${id}">[^<]+</label>\\s*<input[^>]*id="email-${id}"`), id);
  }
  // Ô mật khẩu không nhận mật khẩu đăng nhập được trình duyệt tự điền.
  assert.match(html, /<input[^>]*id="email-mat_khau"[^>]*type="password"[^>]*autocomplete="new-password"/);
  assert.match(html, /<script src="admin\.js\?v=5"><\/script>[\s\S]*<script src="\.\.\/chutro\/js\/cau_hinh_email\.js\?v=3"><\/script>/);
  assert.match(html, /<script src="\.\.\/chutro\/js\/perms\.js\?v=3"><\/script>/);
  assert.match(html, /shared\/css\/base\.css\?v=25/);
  assert.match(css, /\.nav-btn\[data-nav-icon="mail"\]/);
  assert.match(css, /\.fa-envelope\s*[{,]/);
  assert.doesNotMatch(read('chutro/index.html'), /id="tab-email"|data-tab="email"/, 'Chủ trọ không có trang kỹ thuật này');
});

test('Xác thực email khi đăng ký chỉ là một công tắc: không mô tả, không nút chữ, không dòng ghi chú', () => {
  const html = read('administrator/index.html');
  const card = html.match(/<div class="card">\s*<div class="hdr xac-thuc-hdr">[\s\S]*?<\/div>\s*<\/div>/)?.[0];
  assert.ok(card, 'Thẻ xác thực đóng gọn trong một thẻ');
  assert.match(card, /<span><i class="fas fa-verified" aria-hidden="true"><\/i> Xác thực email khi đăng ký<\/span>/);
  assert.match(card, /<label class="xac-thuc-switch">\s*<input type="checkbox" role="switch" id="email-xac-thuc" aria-label="Xác thực email khi đăng ký" checked disabled onchange="datXacThucEmail\(this\.checked\)">\s*<span aria-hidden="true"><\/span>\s*<\/label>/);
  assert.equal((card.match(/<input/g) || []).length, 1, 'Đúng một ô điều khiển');
  assert.doesNotMatch(card, /<button|email-xac-thuc-note|email-xac-thuc-label|Khách tự đăng ký phải nhập mã/);
  assert.ok(html.indexOf('id="tab-email"') < html.indexOf('id="email-xac-thuc"'), 'Công tắc nằm trong trang SMTP');
  assert.ok(html.indexOf('id="email-xac-thuc"') < html.indexOf('id="email-state"'), 'Công tắc đứng trước dòng trạng thái SMTP');
  assert.match(read('shared/css/base.css'), /\.fa-verified\s*[{,]/);
  assert.match(html, /admin\.css\?v=10\b/);
  assert.match(read('administrator/admin.css'), /\.xac-thuc-switch input:checked \+ span \{ background: var\(--accent\); \}/);
});

test('Nạp cấu hình điền sẵn năm ô, không bao giờ đụng ô mật khẩu', async () => {
  const view = emailPage();
  view.el('email-mat_khau').value = 'dang-go-do';
  await view.ctx.loadCauHinhEmail();
  assert.equal(view.calls[0].action, 'CAU_HINH_EMAIL_LAY');
  assert.equal(view.el('email-host').value, 'env.example.com');
  assert.equal(view.el('email-port').value, '587');
  assert.equal(view.el('email-nguoi_dung').value, 'env@example.com');
  assert.equal(view.el('email-dia_chi_gui').value, 'env@example.com');
  assert.equal(view.el('email-ten_gui').value, 'Env Sender');
  assert.equal(view.el('email-mat_khau').value, 'dang-go-do');
  assert.equal(view.el('email-xoa').disabled, true);
});

test('Dòng trạng thái và gợi ý mật khẩu nói đúng nguồn đang dùng', async () => {
  const cases = [
    [{ daLuu: false, dangHoatDong: true, coMatKhau: true }, /file \.env hoặc biến môi trường/, /Đang dùng mật khẩu từ \.env hoặc biến môi trường — để trống nếu không đổi/],
    [{ daLuu: false, dangHoatDong: false, coMatKhau: false }, /Email chưa gửi được: chưa có cấu hình hợp lệ/, /Chưa có mật khẩu — nhập mật khẩu SMTP/],
    [{ daLuu: true, dangHoatDong: true, coMatKhau: true, ngayCapNhat: '2026-12-13 23:41:05' }, /đã lưu trong CSDL \(ghi đè \.env\), lưu lúc 23:41 13\/12/, /Đã có mật khẩu — để trống nếu không đổi/],
    [{ daLuu: true, dangHoatDong: false, coMatKhau: true }, /Bản đã lưu không hợp lệ/, /Đã có mật khẩu — để trống nếu không đổi/],
  ];
  for (const [reply, state, hint] of cases) {
    const view = emailPage({ ...VIEW_ENV, ...reply });
    await view.ctx.loadCauHinhEmail();
    assert.match(view.el('email-state-text').textContent, state);
    assert.match(view.el('email-mat_khau-hint').textContent, hint);
    assert.equal(view.el('email-xoa').disabled, !reply.daLuu);
  }
});

test('Không tải được cấu hình thì hiện thông điệp server và nhắc kiểm tra phân quyền', async () => {
  const view = emailPage(new Error('Khong tim thay du lieu hoac khong co quyen truy cap.'));
  await view.ctx.loadCauHinhEmail();
  const state = view.el('email-state-text').textContent;
  assert.match(state, /Không tải được cấu hình SMTP: Khong tim thay du lieu hoac khong co quyen truy cap\./);
  assert.match(state, /CAU_HINH_EMAIL_\*/);
  assert.match(state, /Phân quyền/);
  assert.equal(view.el('email-xoa').disabled, true);
});

test('Lưu có gõ mật khẩu thì gửi cả mật khẩu với cổng là số, rồi xoá ô mật khẩu', async () => {
  const view = emailPage();
  await view.ctx.loadCauHinhEmail();
  fill(view, { ...VALID, mat_khau: 'new-secret' });
  view.el('email-mat_khau').type = 'text';
  await view.ctx.saveCauHinhEmail();
  const save = view.calls.find(c => c.action === 'CAU_HINH_EMAIL_LUU');
  assert.equal(save.data.host, 'smtp.example.com');
  assert.equal(save.data.port, 587);
  assert.equal(save.data.nguoiDung, 'user@example.com');
  assert.equal(save.data.diaChiGui, 'user@example.com');
  assert.equal(save.data.tenGui, 'Nhà trọ A');
  assert.equal(save.data.matKhau, 'new-secret');
  assert.equal(view.calls.at(-1).action, 'CAU_HINH_EMAIL_LAY', 'Lưu xong phải tải lại');
  assert.equal(view.el('email-mat_khau').value, '');
  assert.equal(view.el('email-mat_khau').type, 'password');
  assert.equal(view.el('email-mat_khau-eye').className, 'fas fa-eye');
  assert.equal(view.toasts.at(-1)[1], 'ok');
});

test('Để trống mật khẩu với cùng máy chủ và tài khoản thì giữ mật khẩu đang dùng', async () => {
  const view = emailPage();
  await view.ctx.loadCauHinhEmail();
  fill(view, { host: 'env.example.com', port: '587', nguoi_dung: 'env@example.com', dia_chi_gui: 'env@example.com' });
  await view.ctx.saveCauHinhEmail();
  assert.equal('matKhau' in view.calls.find(c => c.action === 'CAU_HINH_EMAIL_LUU').data, false);
  fill(view, { host: 'ENV.EXAMPLE.COM' });
  await view.ctx.saveCauHinhEmail();
  assert.equal('matKhau' in view.calls.filter(c => c.action === 'CAU_HINH_EMAIL_LUU').at(-1).data, false, 'Khác hoa thường ở máy chủ vẫn giữ mật khẩu');
});

test('Để trống mật khẩu khi đổi máy chủ, đổi tài khoản hoặc chưa có mật khẩu thì bị chặn', async () => {
  for (const [reply, change, message] of [
    [VIEW_ENV, { host: 'other.example.com' }, /phải nhập lại mật khẩu/],
    [VIEW_ENV, { nguoi_dung: 'other@example.com' }, /phải nhập lại mật khẩu/],
    [{ ...VIEW_ENV, coMatKhau: false }, {}, /Nhập mật khẩu SMTP/],
  ]) {
    const view = emailPage(reply);
    await view.ctx.loadCauHinhEmail();
    fill(view, { ...VALID, ...change });
    view.calls.length = 0;
    await view.ctx.saveCauHinhEmail();
    assert.equal(view.calls.length, 0);
    assert.match(view.toasts.at(-1)[0], message);
    assert.equal(view.toasts.at(-1)[1], 'err');
  }
});

test('Trình duyệt chặn dữ liệu sai trước khi gửi', async () => {
  const view = emailPage();
  await view.ctx.loadCauHinhEmail();
  for (const [change, message] of [
    [{ port: '0' }, /từ 1 đến 65535/], [{ port: '65536' }, /từ 1 đến 65535/], [{ port: 'abc' }, /từ 1 đến 65535/],
    [{ host: '' }, /Máy chủ SMTP không được để trống/], [{ host: 'smtp example.com' }, /không được chứa khoảng trắng/], [{ host: 'a'.repeat(256) }, /tối đa 255/],
    [{ nguoi_dung: '' }, /Tài khoản SMTP không được để trống/], [{ nguoi_dung: 'u'.repeat(255) }, /tài khoản SMTP không hợp lệ/i],
    [{ dia_chi_gui: 'khong-phai-email' }, /Địa chỉ gửi/], [{ ten_gui: 't'.repeat(101) }, /tên gửi không hợp lệ/i],
    [{ mat_khau: 'p'.repeat(501) }, /mật khẩu SMTP không hợp lệ/i],
  ]) {
    fill(view, { ...VALID, mat_khau: 'p', ...change });
    view.calls.length = 0;
    view.toasts.length = 0;
    await view.ctx.saveCauHinhEmail();
    assert.equal(view.calls.length, 0, JSON.stringify(change));
    assert.equal(view.toasts.length, 1, JSON.stringify(change));
    assert.match(view.toasts[0][0], message);
  }
});

test('Server từ chối thì giữ nguyên ô mật khẩu và báo lỗi', async () => {
  const view = emailPage();
  await view.ctx.loadCauHinhEmail();
  view.reply(new Error('Cổng SMTP phải là số từ 1 đến 65535.'));
  fill(view, { ...VALID, mat_khau: 'new-secret' });
  await view.ctx.saveCauHinhEmail();
  assert.equal(view.el('email-mat_khau').value, 'new-secret');
  assert.deepEqual(view.toasts.at(-1), ['Cổng SMTP phải là số từ 1 đến 65535.', 'err']);
});

test('Xoá cấu hình đã lưu phải xác nhận rồi tải lại', async () => {
  const view = emailPage({ ...VIEW_ENV, daLuu: true });
  await view.ctx.loadCauHinhEmail();
  view.confirm(false);
  await view.ctx.xoaCauHinhEmail();
  assert.equal(view.calls.filter(c => c.action !== 'CAU_HINH_EMAIL_LAY').length, 0, 'Chưa xác nhận thì không gọi');
  view.confirm(true);
  await view.ctx.xoaCauHinhEmail();
  assert.deepEqual(view.calls.slice(-2).map(c => c.action), ['CAU_HINH_EMAIL_XOA', 'CAU_HINH_EMAIL_LAY']);
  assert.equal(view.toasts.at(-1)[1], 'ok');
});

test('Nút mắt chỉ đổi kiểu ô mật khẩu; đặt lại thì xoá chữ đang gõ', () => {
  const view = emailPage();
  const input = view.el('email-mat_khau');
  input.value = 'abc';
  view.ctx.toggleSmtpMatKhau();
  assert.equal(input.type, 'text');
  assert.equal(view.el('email-mat_khau-eye').className, 'fas fa-eye-slash');
  view.ctx.toggleSmtpMatKhau();
  assert.equal(input.type, 'password');
  assert.equal(view.el('email-mat_khau-eye').className, 'fas fa-eye');
  input.type = 'text';
  view.ctx.resetCauHinhEmail();
  assert.equal(input.value, '');
  assert.equal(input.type, 'password');
  assert.equal(view.el('email-mat_khau-eye').className, 'fas fa-eye');
});

test('Công tắc phản ánh trạng thái xác thực', async () => {
  for (const [reply, bat] of [[{ xacThucEmail: false }, false], [{ xacThucEmail: true, dangHoatDong: true }, true], [{ xacThucEmail: true, dangHoatDong: false }, true]]) {
    const view = emailPage({ ...VIEW_ENV, ...reply });
    await view.ctx.loadCauHinhEmail();
    assert.equal(view.el('email-xac-thuc').checked, bat, JSON.stringify(reply));
    assert.equal(view.el('email-xac-thuc').disabled, false);
  }
});

test('Bật không cần xác nhận; công tắc vẽ theo bản xem server trả kèm, không nạp lại cả form', async () => {
  const view = emailPage({ ...VIEW_ENV, xacThucEmail: false });
  await view.ctx.loadCauHinhEmail();
  let asked = 0;
  view.ctx.confirmDialog = async () => { asked++; return false; };
  view.reply({ ...VIEW_ENV, xacThucEmail: true });
  view.calls.length = 0;
  await view.ctx.datXacThucEmail(true);
  assert.equal(asked, 0, 'Bật không hỏi lại');
  assert.deepEqual(view.calls.map(c => c.action), ['CAU_HINH_EMAIL_XAC_THUC'], 'Chỉ một lời gọi, không nạp lại cả form');
  assert.deepEqual({ ...view.calls[0].data }, { bat: true });
  assert.equal(view.el('email-xac-thuc').checked, true);
  assert.equal(view.el('email-xac-thuc').disabled, false);
  assert.match(view.toasts.at(-1)[0], /Đã bật xác thực email/);
  assert.equal(view.toasts.at(-1)[1], 'ok');
});

test('Tắt phải xác nhận; huỷ thì công tắc bật lại; đồng ý gửi bat:false rồi vẽ theo bản xem server trả kèm', async () => {
  const view = emailPage(VIEW_ENV);
  await view.ctx.loadCauHinhEmail();
  view.confirm(false);
  view.el('email-xac-thuc').checked = false; // người dùng đã gạt công tắc
  await view.ctx.datXacThucEmail(false);
  assert.equal(view.calls.filter(c => c.action === 'CAU_HINH_EMAIL_XAC_THUC').length, 0, 'Chưa xác nhận thì không gọi');
  assert.equal(view.el('email-xac-thuc').checked, true, 'Huỷ rồi thì công tắc bật lại');
  assert.equal(view.el('email-xac-thuc').disabled, false, 'Huỷ rồi thì mở khoá lại');

  view.confirm(true);
  view.reply({ ...VIEW_ENV, xacThucEmail: false });
  await view.ctx.datXacThucEmail(false);
  // So sánh qua mảng thường: đối tượng do trang tạo nằm ở realm khác nên deepEqual strict không nhận.
  assert.deepEqual(view.calls.slice(-1).map(c => [c.action, c.data.bat]), [['CAU_HINH_EMAIL_XAC_THUC', false]], 'Không nạp lại cả form');
  assert.match(view.toasts.at(-1)[0], /Đã tắt xác thực email/);
  assert.equal(view.toasts.at(-1)[1], 'ok');
  assert.equal(view.el('email-xac-thuc').checked, false, 'Trạng thái cuối theo bản xem server trả');
});

test('Bật/tắt không ghi đè những ô SMTP đang gõ dở', async () => {
  const view = emailPage(VIEW_ENV);
  await view.ctx.loadCauHinhEmail();
  fill(view, { host: 'smtpmoi.example.com', mat_khau: 'mat-khau-cua-may-moi' });
  view.reply({ ...VIEW_ENV, xacThucEmail: false });
  view.calls.length = 0;
  await view.ctx.datXacThucEmail(false);
  assert.deepEqual(view.calls.map(c => c.action), ['CAU_HINH_EMAIL_XAC_THUC'], 'Chỉ đổi công tắc, không tải lại');
  assert.equal(view.el('email-host').value, 'smtpmoi.example.com');
  assert.equal(view.el('email-mat_khau').value, 'mat-khau-cua-may-moi');
  assert.equal(view.el('email-port').value, '587', 'Ô không đụng vẫn giữ giá trị đã nạp');
  assert.equal(view.el('email-xac-thuc').checked, false);
});

test('Bản xem server trả không khớp nút vừa bấm thì nạp lại toàn bộ và không dám khẳng định đang tắt', async () => {
  for (const reply of [{}, 'x']) {
    const view = emailPage(reply);
    await view.ctx.loadCauHinhEmail();
    view.calls.length = 0;
    await view.ctx.datXacThucEmail(false);
    assert.deepEqual(view.calls.map(c => c.action), ['CAU_HINH_EMAIL_XAC_THUC', 'CAU_HINH_EMAIL_LAY'], String(reply));
    assert.equal(view.el('email-xac-thuc').checked, true, 'Thiếu dữ liệu thì coi là bật, không hiện đang tắt');
  }
});

test('Bấm công tắc hai lần khi hộp xác nhận còn mở thì chỉ gửi một yêu cầu', async () => {
  const view = emailPage(VIEW_ENV);
  await view.ctx.loadCauHinhEmail();
  let answer;
  let asked = 0;
  view.ctx.confirmDialog = () => { asked++; return new Promise(resolve => { answer = resolve; }); };
  const first = view.ctx.datXacThucEmail(false);
  const second = view.ctx.datXacThucEmail(false);
  assert.equal(view.el('email-xac-thuc').disabled, true, 'Đang hỏi thì khoá công tắc');
  answer(true);
  await Promise.all([first, second]);
  assert.equal(asked, 1);
  assert.equal(view.calls.filter(c => c.action === 'CAU_HINH_EMAIL_XAC_THUC').length, 1);
  assert.equal(view.el('email-xac-thuc').disabled, false);
});

test('Khi đang gửi thì khoá công tắc và không gửi lần hai', async () => {
  const view = emailPage(VIEW_ENV);
  await view.ctx.loadCauHinhEmail();
  let release;
  view.ctx.window.bridge.call = (action, data) => {
    view.calls.push({ action, data });
    if (action !== 'CAU_HINH_EMAIL_XAC_THUC') return Promise.resolve({ ...VIEW_ENV, xacThucEmail: true });
    return new Promise(resolve => { release = () => resolve(VIEW_ENV); });
  };
  view.calls.length = 0;
  const first = view.ctx.datXacThucEmail(true);
  const second = view.ctx.datXacThucEmail(true);
  assert.equal(view.calls.filter(c => c.action === 'CAU_HINH_EMAIL_XAC_THUC').length, 1, 'Đang gửi thì không gửi lần hai');
  assert.equal(view.el('email-xac-thuc').disabled, true);
  release();
  await Promise.all([first, second]);
  assert.equal(view.calls.length, 1, 'Không nạp lại cả form');
  assert.equal(view.el('email-xac-thuc').disabled, false);
});

test('Server từ chối thì báo lỗi, công tắc bật lại và mở khoá', async () => {
  const view = emailPage(VIEW_ENV);
  await view.ctx.loadCauHinhEmail();
  view.ctx.window.bridge.call = async action => {
    if (action === 'CAU_HINH_EMAIL_XAC_THUC') throw new Error('Trạng thái xác thực email không hợp lệ.');
    return VIEW_ENV;
  };
  view.el('email-xac-thuc').checked = false; // người dùng đã gạt
  await view.ctx.datXacThucEmail(false);
  assert.deepEqual(view.toasts.at(-1), ['Trạng thái xác thực email không hợp lệ.', 'err']);
  assert.equal(view.el('email-xac-thuc').checked, true, 'Về trạng thái thật của server');
  assert.equal(view.el('email-xac-thuc').disabled, false);
});

test('Không tải được cấu hình thì khoá công tắc', async () => {
  const view = emailPage(new Error('X'));
  await view.ctx.loadCauHinhEmail();
  assert.equal(view.el('email-xac-thuc').disabled, true);
  view.calls.length = 0;
  await view.ctx.datXacThucEmail(false);
  assert.equal(view.calls.length, 0, 'Chưa biết trạng thái thì không gửi');
});

test('Đặt lại xoá hết sáu ô, dòng trạng thái và về mặc định Bật', async () => {
  const view = emailPage({ ...VIEW_ENV, daLuu: true, xacThucEmail: false });
  await view.ctx.loadCauHinhEmail();
  fill(view, { host: 'a', port: '1', nguoi_dung: 'u', mat_khau: 'pw', dia_chi_gui: 'd', ten_gui: 't' });
  view.el('email-state-text').textContent = 'da-nap';
  view.ctx.resetCauHinhEmail();
  for (const id of ['host', 'port', 'nguoi_dung', 'mat_khau', 'dia_chi_gui', 'ten_gui']) assert.equal(view.el('email-' + id).value, '', id);
  assert.equal(view.el('email-state-text').textContent, '');
  assert.equal(view.el('email-xoa').disabled, true);
  assert.equal(view.el('email-xac-thuc').checked, true, 'Về mặc định bật');
  assert.equal(view.el('email-xac-thuc').disabled, true, 'Chưa nạp lại thì khoá');
});

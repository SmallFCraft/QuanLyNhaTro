// Đăng nhập + BR-17 đăng ký khách thuê. Bridge shim (app-shell.js) giữ hợp đồng window.bridge.call.
const ROLE_ROUTES = {
  'ChuTro': '../chutro/index.html?vai_tro=ChuTro',
  'QuanLy': '../quanly/index.html',
  'LeTan': '../letan/index.html',
  'NhanVien': '../nhanvien/index.html',
  'KhachThue': '../khachthue/index.html',
  'CongAn': '../congan/index.html'
};

// Tài khoản demo của dự án: mật khẩu trùng tên đăng nhập.
const $ = id => document.getElementById(id);

const errorFields = {};
function showError(id, msg) {
  if (errorFields[id]) {
    errorFields[id].setAttribute('aria-invalid', 'false');
    delete errorFields[id];
  }
  $(id === 'registerError' ? 'btnRegister' : 'btnLogin').before($(id));
  $(id).textContent = msg || '';
}

function switchAuthTab(mode) {
  const reg = mode === 'register';
  $('tabLogin').classList.toggle('active', !reg);
  $('tabRegister').classList.toggle('active', reg);
  $('tabLogin').setAttribute('aria-selected', String(!reg));
  $('tabRegister').setAttribute('aria-selected', String(reg));
  $('panelLogin').hidden = reg;
  $('panelRegister').hidden = !reg;
  showError('loginError'); showError('registerError');
  // Hỏi lại mỗi lần mở tab đăng ký: Administrator có thể vừa bật/tắt xác thực email.
  if (reg) taiTrangThaiDangKy();
}

// Xác thực email khi đăng ký do server quyết định; `false` mới là tắt, còn lại đều coi là bật.
let yeuCauXacThuc = true;
let xacThucDangTai = null;
let xacThucRevision = 0;

function taiTrangThaiDangKy() {
  const revision = ++xacThucRevision;
  const dangTai = (async () => {
    let trangThai = null;
    try { trangThai = await window.bridge.call('KHACH_THUE_DANG_KY_TRANG_THAI', {}); } catch (err) { trangThai = null; }
    // Chỉ lời hỏi mới nhất được phép cập nhật; thiếu trường, dữ liệu lạ hay lỗi mạng đều giữ hướng có mã.
    if (revision !== xacThucRevision) return;
    yeuCauXacThuc = trangThai?.xacThucEmail !== false;
    xacThucDangTai = null;
    dienXacThucDangKy();
  })();
  xacThucDangTai = dangTai;
  updateRegistrationButtons();
  return dangTai;
}

function dienXacThucDangKy() {
  // Tắt xác thực thì bỏ mã đang dở: trang không giữ trạng thái của một bước không còn.
  if (!yeuCauXacThuc && emailChallenge) changeRegistrationEmail();
  $('regLegendEmail').textContent = yeuCauXacThuc ? 'Email xác minh' : 'Email';
  $('regVerification').hidden = !yeuCauXacThuc || !emailChallenge;
  updateRegistrationButtons();
}

let regSubmitting = false;
let emailChallenge = null;
let emailRevision = 0;
let resendAt = 0;
let resendTimer;

function registrationError(id, message, focus = true) {
  showError('registerError', message);
  $(id).setAttribute('aria-describedby', ['regEmail', 'regSdt'].includes(id) ? `${id}Hint registerError` : 'registerError');
  $(id).setAttribute('aria-invalid', 'true');
  $(id).closest('.field').append($('registerError'));
  errorFields.registerError = $(id);
  if (focus) $(id).focus();
}

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function registrationData(focus = true, fieldId = null) {
  const data = {
    HoTen: $('regHoTen').value.trim(), NgaySinh: $('regNgaySinh').value,
    Cccd: $('regCccd').value.trim(), SoDienThoai: $('regSdt').value.trim(),
    QueQuan: $('regQueQuan').value.trim(),
    matKhau: $('regMatKhau').value, email: $('regEmail').value.trim()
  };
  const errors = [
    [!data.HoTen, 'regHoTen', 'Vui lòng nhập họ tên.'],
    [data.HoTen.length > 100, 'regHoTen', 'Họ tên tối đa 100 ký tự.'],
    [!/^\d{12}$/.test(data.Cccd), 'regCccd', 'Số CCCD phải gồm đúng 12 chữ số.'],
    [!data.NgaySinh, 'regNgaySinh', 'Vui lòng chọn ngày sinh.'],
    [!/^\d{4}-\d{2}-\d{2}$/.test(data.NgaySinh) || data.NgaySinh < '1000-01-01' || !Number.isFinite(Date.parse(data.NgaySinh)) || data.NgaySinh >= localDate(), 'regNgaySinh', 'Ngày sinh phải từ năm 1000 và là ngày trong quá khứ.'],
    [!/^[0-9]{9,10}$/.test(data.SoDienThoai), 'regSdt', 'Số điện thoại phải gồm đúng 9 hoặc 10 chữ số.'],
    [!data.QueQuan, 'regQueQuan', 'Vui lòng nhập quê quán.'],
    [data.QueQuan.length > 200, 'regQueQuan', 'Quê quán tối đa 200 ký tự.'],
    [!data.matKhau.trim(), 'regMatKhau', 'Mật khẩu không được chỉ có khoảng trắng.'],
    [data.matKhau.length > 200, 'regMatKhau', 'Mật khẩu tối đa 200 ký tự.'],
    [data.matKhau.length < 6, 'regMatKhau', 'Mật khẩu phải từ 6 ký tự trở lên.'],
    [!validateEmail(data.email), 'regEmail', 'Vui lòng nhập địa chỉ email hợp lệ.'],
    [fieldId === 'regMaXacMinh' && !/^\d{6}$/.test($('regMaXacMinh').value.trim()), 'regMaXacMinh', 'Mã xác minh phải gồm đúng 6 chữ số.']
  ];
  const error = errors.find(([invalid, id]) => invalid && (!fieldId || id === fieldId));
  if (error) { registrationError(error[1], error[2], focus); return null; }
  if (fieldId && errorFields.registerError === $(fieldId)) showError('registerError');
  return { ...data, tenDangNhap: data.Cccd };
}

function updateRegistrationButtons() {
  const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
  const dangTai = xacThucDangTai !== null;
  $('btnRegister').disabled = regSubmitting || dangTai || (yeuCauXacThuc && !emailChallenge && remaining > 0);
  $('btnRegister').textContent = regSubmitting ? 'Đang xử lý…'
    : dangTai ? 'Đang tải…'
    : !yeuCauXacThuc ? 'Đăng ký'
    : emailChallenge ? 'Xác nhận mã và tạo tài khoản' : remaining ? `Gửi mã sau ${remaining}s` : 'Gửi mã xác minh';
  $('btnResendCode').disabled = regSubmitting || remaining > 0;
  $('btnResendCode').textContent = remaining ? `Gửi lại sau ${remaining}s` : 'Gửi lại mã';
  if (!remaining) clearInterval(resendTimer);
}

function changeRegistrationEmail() {
  emailRevision++;
  emailChallenge = null;
  resendAt = 0;
  clearInterval(resendTimer);
  $('regMaXacMinh').value = '';
  $('regVerification').hidden = true;
  $('registerStatus').textContent = '';
  showError('registerError');
  updateRegistrationButtons();
}

async function sendRegistrationCode() {
  if (regSubmitting || Date.now() < resendAt) return;
  const data = registrationData();
  if (!data) return;
  const revision = emailRevision;
  regSubmitting = true;
  showError('registerError');
  $('registerStatus').textContent = 'Đang gửi mã xác minh…';
  updateRegistrationButtons();
  try {
    const result = await window.bridge.call('KHACH_THUE_GUI_MA_EMAIL', { email: data.email });
    if (revision !== emailRevision || data.email !== $('regEmail').value.trim()) return;
    // Xác thực vừa bị tắt trong lúc chờ: bỏ mã này, trang đang ở hướng không mã.
    if (!yeuCauXacThuc) return changeRegistrationEmail();
    if (!result?.yeuCauId) throw new Error('Không nhận được yêu cầu xác minh. Vui lòng thử lại.');
    emailChallenge = { email: data.email, yeuCauId: result.yeuCauId };
    resendAt = Date.now() + Math.max(60, Number(result.guiLaiSauGiay) || 60) * 1000;
    clearInterval(resendTimer);
    resendTimer = setInterval(updateRegistrationButtons, 1000);
    $('regVerification').hidden = false;
    $('regMaXacMinh').value = '';
    $('registerStatus').textContent = `Kiểm tra hộp thư (kể cả thư rác). Mã có hiệu lực ${Math.ceil((Number(result.hetHanSauGiay) || 600) / 60)} phút.`;
    // Keep the challenge even if the user switched tabs; only move focus inside the register panel.
    if (!$('panelRegister').hidden) $('regMaXacMinh').focus();
  } catch (err) {
    if (revision !== emailRevision) return;
    $('registerStatus').textContent = '';
    showError('registerError', err.message || 'Không gửi được mã. Vui lòng thử lại.');
    // Administrator có thể vừa tắt xác thực: hỏi lại, đã đổi hướng thì bỏ lỗi gửi mã cũ.
    await taiTrangThaiDangKy();
    if (!yeuCauXacThuc) showError('registerError');
  } finally {
    regSubmitting = false;
    updateRegistrationButtons();
  }
}

async function doRegister() {
  if (regSubmitting) return;
  // Chưa biết có phải nhập mã hay không thì chờ, không xin mã hay đăng ký sớm.
  if (xacThucDangTai) { await xacThucDangTai; if (regSubmitting) return; }
  showError('registerError');
  const data = registrationData();
  if (!data) return;
  if (yeuCauXacThuc && emailChallenge && emailChallenge.email !== data.email) changeRegistrationEmail();
  if (yeuCauXacThuc && !emailChallenge) return sendRegistrationCode();
  const maXacMinh = $('regMaXacMinh').value.trim();
  if (yeuCauXacThuc && !/^\d{6}$/.test(maXacMinh)) return registrationError('regMaXacMinh', 'Mã xác minh phải gồm đúng 6 chữ số.');
  regSubmitting = true;
  updateRegistrationButtons();
  try {
    // Khi tắt xác thực, email vẫn bắt buộc nhưng server không cần mã.
    const result = await window.bridge.call('KHACH_THUE_DANG_KY',
      yeuCauXacThuc ? { ...data, yeuCauId: emailChallenge.yeuCauId, maXacMinh } : data);
    $('loginUsername').value = data.Cccd;
    $('loginPassword').value = '';
    $('regMatKhau').value = '';
    changeRegistrationEmail();
    switchAuthTab('login');
    $('loginPassword').focus();
    const count = Number(result?.soLichDaGan) || 0;
    UIChrome.openModal('Thành công', '<p>Đăng ký thành công.' + (count > 0 ? ` Đã gắn ${count} lịch vào tài khoản.` : '') + ' Hãy đăng nhập để tiếp tục.</p>');
  } catch (err) {
    showError('registerError', err.message || 'Không tạo được tài khoản. Vui lòng thử lại.');
    // Server đòi mã trong khi trang tưởng là tắt: hỏi lại để chuyển sang hướng có mã.
    if (!yeuCauXacThuc) await taiTrangThaiDangKy();
  } finally {
    regSubmitting = false;
    updateRegistrationButtons();
  }
}

function validateLoginField(id, focus = false) {
  const field = $(id);
  if (!field) return true;
  let message;
  if (id === 'loginUsername') {
    const value = field.value.trim();
    message = !value ? 'Vui lòng nhập tên đăng nhập.' : value.length > 254 ? 'Tài khoản tối đa 254 ký tự.' : '';
  } else {
    const value = field.value;
    message = !value.trim() ? 'Vui lòng nhập mật khẩu.' : value.length > 200 ? 'Mật khẩu tối đa 200 ký tự.' : '';
  }
  if (message) {
    showError('loginError', message);
    field.setAttribute('aria-describedby', 'loginError');
    field.setAttribute('aria-invalid', 'true');
    field.closest('.field').append($('loginError'));
    errorFields.loginError = field;
    if (focus) field.focus();
    return false;
  }
  if (errorFields.loginError === field) showError('loginError');
  return true;
}

let loginSubmitting = false;
async function doLogin() {
  if (loginSubmitting) return;
  showError('loginError');
  const tenDangNhap = $('loginUsername').value.trim();
  const matKhau = $('loginPassword').value;
  if (!validateLoginField('loginUsername', true) || !validateLoginField('loginPassword', true)) return;
  const btn = $('btnLogin');
  loginSubmitting = true; btn.disabled = true;
  try {
    const user = await window.bridge.call('DANG_NHAP', { TenDangNhap: tenDangNhap, MatKhau: matKhau });
    if (!user) return;
    const target = ROLE_ROUTES[user.vaiTro];
    if (!target) return showError('loginError', 'Tài khoản chưa được gán vai trò hợp lệ. Vui lòng liên hệ Chủ trọ.');
    // Form1 tự navigate theo DANG_NHAP; href giữ cho preview ngoài WebView2.
    window.location.href = target + (target.includes('?') ? '&' : '?') + 'u=' + encodeURIComponent(user.hoTen ?? user.tenDangNhap ?? '');
  } catch (err) {
    showError('loginError', err.message);
  } finally {
    loginSubmitting = false; btn.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  $('loginForm').addEventListener('submit', e => { e.preventDefault(); doLogin(); });
  $('formRegister').addEventListener('submit', e => { e.preventDefault(); doRegister(); });
  $('regEmail').addEventListener('input', () => { changeRegistrationEmail(); registrationData(false, 'regEmail'); });
  for (const id of ['regEmail', 'regHoTen', 'regNgaySinh', 'regSdt', 'regCccd', 'regQueQuan', 'regMatKhau', 'regMaXacMinh']) {
    if (id !== 'regEmail' && id !== 'regCccd') $(id).addEventListener('input', () => registrationData(false, id));
    $(id).addEventListener('change', () => { if (id === 'regEmail') changeRegistrationEmail(); registrationData(false, id); });
    $(id).addEventListener('blur', () => registrationData(false, id));
  }
  $('btnResendCode').addEventListener('click', sendRegistrationCode);
  $('btnChangeEmail').addEventListener('click', () => { changeRegistrationEmail(); $('regEmail').focus(); });

  for (const id of ['loginUsername', 'loginPassword']) {
    $(id).addEventListener('input', () => validateLoginField(id, false));
    $(id).addEventListener('change', () => validateLoginField(id, false));
    $(id).addEventListener('blur', () => validateLoginField(id, false));
  }
  // Giữ vị trí con trỏ khi loại ký tự khỏi giữa số CCCD.
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  $('regNgaySinh').min = '1000-01-01';
  $('regNgaySinh').max = localDate(yesterday);
  $('regCccd').addEventListener('input', e => {
    const field = e.target;
    const raw = field.value;
    const digits = raw.replace(/\D/g, '');
    if (digits !== raw) {
      const caret = field.selectionStart;
      const digitsBefore = raw.slice(0, caret).replace(/\D/g, '').length;
      field.value = digits;
      field.setSelectionRange(digitsBefore, digitsBefore);
    }
    registrationData(false, 'regCccd');
  });
  $('tabLogin').addEventListener('click', () => switchAuthTab('login'));
  $('tabRegister').addEventListener('click', () => switchAuthTab('register'));
  for (const [buttonId, inputId] of [['togglePwdBtn', 'loginPassword'], ['toggleRegPwdBtn', 'regMatKhau']]) {
    $(buttonId).addEventListener('click', () => {
      const input = $(inputId);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      $(buttonId).setAttribute('aria-pressed', String(show));
      $(buttonId).setAttribute('aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
    });
  }
  $('demoAccountSelect').addEventListener('change', e => {
    const u = e.target.value;
    if (!u) return;
    $('loginUsername').value = u;
    $('loginPassword').value = u;
    showError('loginError');
    $('btnLogin').focus();
  });
});

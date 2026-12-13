// Tab "SMTP" của Quản trị server: cấu hình SMTP lưu trong CSDL, ghi đè .env, có hiệu lực ngay;
// cùng nút bật/tắt bước xác thực email khi khách tự đăng ký.
// Mật khẩu SMTP không bao giờ được tải về: ô nhập luôn trống; để trống khi lưu = giữ mật khẩu đang dùng.

let _emailCauHinh = null;
let _xacThucDangGui = false;

const KY_TU_DIEU_KHIEN = /[\u0000-\u001F\u007F-\u009F]/;

function emailForm() {
  const cat = id => (document.getElementById(`email-${id}`)?.value || '').trim();
  return {
    host: cat('host'), port: cat('port'), nguoiDung: cat('nguoi_dung'), diaChiGui: cat('dia_chi_gui'), tenGui: cat('ten_gui'),
    matKhau: document.getElementById('email-mat_khau')?.value || '',
  };
}

// Trả về thông điệp lỗi đầu tiên, hoặc '' nếu hợp lệ. Cùng quy tắc với server; server vẫn kiểm tra lại.
function kiemTraFormEmail(form) {
  if (!form.host) return 'Máy chủ SMTP không được để trống.';
  if (/\s/.test(form.host) || KY_TU_DIEU_KHIEN.test(form.host)) return 'Máy chủ SMTP không được chứa khoảng trắng.';
  if (form.host.length > 255) return 'Máy chủ SMTP tối đa 255 ký tự.';
  if (!/^\d{1,5}$/.test(form.port) || Number(form.port) < 1 || Number(form.port) > 65535) return 'Cổng SMTP phải là số từ 1 đến 65535.';
  if (!form.nguoiDung) return 'Tài khoản SMTP không được để trống.';
  if (form.nguoiDung.length > 254 || KY_TU_DIEU_KHIEN.test(form.nguoiDung)) return 'Tài khoản SMTP không hợp lệ.';
  if (form.diaChiGui.length > 254 || KY_TU_DIEU_KHIEN.test(form.diaChiGui) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.diaChiGui)) return 'Địa chỉ gửi không phải là một email hợp lệ.';
  if (form.tenGui.length > 100 || KY_TU_DIEU_KHIEN.test(form.tenGui)) return 'Tên gửi không hợp lệ.';
  if (form.matKhau.length > 500 || KY_TU_DIEU_KHIEN.test(form.matKhau)) return 'Mật khẩu SMTP không hợp lệ.';
  if (!form.matKhau) {
    if (!_emailCauHinh?.coMatKhau) return 'Nhập mật khẩu SMTP.';
    // Không mang mật khẩu cũ sang máy chủ/tài khoản khác.
    if (form.host.toLowerCase() !== String(_emailCauHinh.host || '').toLowerCase() || form.nguoiDung !== _emailCauHinh.nguoiDung)
      return 'Đổi máy chủ hoặc tài khoản thì phải nhập lại mật khẩu SMTP.';
  }
  return '';
}

function dinhdangGio(gio) {
  if (!gio) return '';
  const date = new Date(String(gio).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return '';
  const so = n => String(n).padStart(2, '0');
  return `${so(date.getHours())}:${so(date.getMinutes())} ${so(date.getDate())}/${so(date.getMonth() + 1)}`;
}

function hienTrangEmail(thongDiep) {
  const state = document.getElementById('email-state-text');
  if (state) state.textContent = thongDiep;
}

// Chỉ `xacThucEmail === false` mới là tắt: phản hồi thiếu trường hoặc lạ được coi là bật (an toàn hơn).
function dienXacThucEmail() {
  const bat = _emailCauHinh?.xacThucEmail !== false;
  // Chưa tải được cấu hình, hoặc đang gửi, thì không cho đổi tiếp.
  const khoa = _xacThucDangGui || !_emailCauHinh;
  for (const [id, chon] of [['email-xac-thuc-bat', bat], ['email-xac-thuc-tat', !bat]]) {
    const nut = document.getElementById(id);
    if (!nut) continue;
    nut.setAttribute('aria-pressed', chon ? 'true' : 'false');
    nut.className = chon ? 'btn btn-primary' : 'btn btn-outline';
    nut.disabled = khoa;
  }
  const ghiChu = document.getElementById('email-xac-thuc-note');
  if (ghiChu) ghiChu.textContent = !_emailCauHinh ? 'Không tải được trạng thái xác thực email.'
    : !bat ? 'Đang tắt: khách tự đăng ký không cần mã, email họ nhập không được kiểm chứng.'
    : _emailCauHinh.dangHoatDong ? 'Đang bật. SMTP đang gửi được.'
    : 'Đang bật nhưng email chưa gửi được — đăng ký khách thuê đang bị chặn. Cấu hình SMTP bên dưới hoặc tắt xác thực.';
}

function dienFormEmail() {
  const view = _emailCauHinh || {};
  dienXacThucEmail();
  const gan = (id, value) => { const input = document.getElementById(`email-${id}`); if (input) input.value = value == null ? '' : String(value); };
  gan('host', view.host);
  gan('port', view.port);
  gan('nguoi_dung', view.nguoiDung);
  gan('dia_chi_gui', view.diaChiGui);
  gan('ten_gui', view.tenGui);
  const xoa = document.getElementById('email-xoa');
  if (xoa) xoa.disabled = !view.daLuu;

  const hint = document.getElementById('email-mat_khau-hint');
  if (hint) hint.textContent = view.coMatKhau
    ? (view.daLuu ? 'Đã có mật khẩu — để trống nếu không đổi' : 'Đang dùng mật khẩu từ .env hoặc biến môi trường — để trống nếu không đổi')
    : (view.daLuu ? 'Nhập mật khẩu SMTP' : 'Chưa có mật khẩu — nhập mật khẩu SMTP');

  if (!view.daLuu) {
    hienTrangEmail(view.dangHoatDong
      ? 'Đang dùng cấu hình từ file .env hoặc biến môi trường. Lưu ở đây để ghi đè — có hiệu lực ngay, không cần khởi động lại server.'
      : 'Email chưa gửi được: chưa có cấu hình hợp lệ. Điền biểu mẫu rồi lưu, hoặc khai báo trong file .env.');
    return;
  }
  const luc = dinhdangGio(view.ngayCapNhat);
  hienTrangEmail(view.dangHoatDong
    ? `Đang dùng cấu hình đã lưu trong CSDL (ghi đè .env)${luc ? `, lưu lúc ${luc}` : ''}.`
    : 'Bản đã lưu không hợp lệ nên email không gửi được. Kiểm tra lại rồi lưu lại.');
}

async function loadCauHinhEmail() {
  try {
    _emailCauHinh = (await window.bridge.call('CAU_HINH_EMAIL_LAY', {})) || null;
  } catch (err) {
    _emailCauHinh = null;
    const xoa = document.getElementById('email-xoa');
    if (xoa) xoa.disabled = true;
    hienTrangEmail(`Không tải được cấu hình SMTP: ${err.message} Nếu bạn vừa nâng cấp và đang dùng phân quyền tuỳ chỉnh, tích thêm quyền CAU_HINH_EMAIL_* cho Administrator trong trang Phân quyền.`);
    dienXacThucEmail();
    return;
  }
  dienFormEmail();
}

// Khoá ngay trước cả khi hỏi xác nhận: bấm hai lần liên tiếp cũng chỉ gửi một yêu cầu.
async function datXacThucEmail(bat) {
  if (_xacThucDangGui || !_emailCauHinh) return;
  _xacThucDangGui = true;
  dienXacThucEmail();
  try {
    if (!bat && !await confirmDialog('Tắt xác thực email? Mọi người trong mạng đều tự đăng ký được mà không cần mã, và email họ nhập không được kiểm chứng (kể cả việc tự gắn lịch đặt xem phòng). Chỉ nên dùng khi chạy thử.')) return;
    await window.bridge.call('CAU_HINH_EMAIL_XAC_THUC', { bat });
    await loadCauHinhEmail(); // nạp lại: trạng thái cuối theo server, không theo nút vừa bấm
    toast(bat ? 'Đã bật xác thực email. Có hiệu lực ngay.' : 'Đã tắt xác thực email. Có hiệu lực ngay.', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    _xacThucDangGui = false;
    dienXacThucEmail();
  }
}

async function saveCauHinhEmail() {
  const form = emailForm();
  const loi = kiemTraFormEmail(form);
  if (loi) { toast(loi, 'err'); return; }
  // Ô mật khẩu để trống = KHÔNG gửi matKhau → server giữ mật khẩu đang dùng.
  const payload = { host: form.host, port: Number(form.port), nguoiDung: form.nguoiDung, diaChiGui: form.diaChiGui, tenGui: form.tenGui };
  if (form.matKhau) payload.matKhau = form.matKhau;
  try {
    await window.bridge.call('CAU_HINH_EMAIL_LUU', payload);
    resetCauHinhEmail();
    await loadCauHinhEmail(); // nạp lại để hiện đúng nguồn và ngày lưu
    toast('Đã lưu cấu hình SMTP. Có hiệu lực ngay, không cần khởi động lại server.', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function xoaCauHinhEmail() {
  if (!await confirmDialog('Xoá cấu hình đã lưu? Server sẽ quay lại dùng file .env hoặc biến môi trường.')) return;
  try {
    await window.bridge.call('CAU_HINH_EMAIL_XOA', {});
    resetCauHinhEmail();
    await loadCauHinhEmail();
    toast('Đã xoá cấu hình SMTP đã lưu. Email dùng lại .env hoặc biến môi trường.', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

function toggleSmtpMatKhau() {
  const input = document.getElementById('email-mat_khau');
  const eye = document.getElementById('email-mat_khau-eye');
  if (!input) return;
  const an = input.type === 'password';
  input.type = an ? 'text' : 'password';
  if (eye) eye.className = an ? 'fas fa-eye-slash' : 'fas fa-eye';
  eye?.parentElement?.setAttribute('aria-pressed', an ? 'true' : 'false');
}

// Xoá mọi thứ đã nạp và đang gõ: gọi sau khi lưu/xoá và mỗi lần đăng xuất, kể cả khi đăng xuất lỗi.
function resetCauHinhEmail() {
  _emailCauHinh = null;
  _xacThucDangGui = false;
  for (const id of ['host', 'port', 'nguoi_dung', 'mat_khau', 'dia_chi_gui', 'ten_gui']) {
    const input = document.getElementById(`email-${id}`);
    if (input) input.value = '';
  }
  const input = document.getElementById('email-mat_khau');
  if (input) input.type = 'password';
  const eye = document.getElementById('email-mat_khau-eye');
  if (eye) eye.className = 'fas fa-eye';
  hienTrangEmail('');
  const xoa = document.getElementById('email-xoa');
  if (xoa) xoa.disabled = true;
  const ghiChu = document.getElementById('email-xac-thuc-note');
  if (ghiChu) ghiChu.textContent = '';
  for (const [id, chon] of [['email-xac-thuc-bat', true], ['email-xac-thuc-tat', false]]) {
    const nut = document.getElementById(id);
    if (!nut) continue;
    nut.setAttribute('aria-pressed', chon ? 'true' : 'false');
    nut.className = chon ? 'btn btn-primary' : 'btn btn-outline';
    nut.disabled = true;
  }
}

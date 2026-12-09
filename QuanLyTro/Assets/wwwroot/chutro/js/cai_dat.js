// Tab Cài đặt: tài khoản nhận tiền → thẻ VietQR xem trước từ ảnh Quick Link.

// Mã ngắn SePay chấp nhận cho tham số `bank`. Không phải lựa chọn sẵn thì cho phép nhập tay.
const NGAN_HANG_SEPAY = [
  'Vietcombank', 'MBBank', 'Techcombank', 'ACB', 'BIDV', 'VPBank', 'TPBank',
  'Sacombank', 'VietinBank', 'Agribank', 'LPBank', 'SHB', 'HDBank', 'VIB',
  'SeABank', 'MSB', 'OCB', 'Eximbank', 'KienLongBank', 'NCB'
];

// vietQrImageUrl()/boDauMemo() nằm ở shared/js/ui.js — dùng chung với shell khách thuê.

let _cauHinh = null;

async function loadCaiDat() {
  const sel = document.getElementById('cfg-ngan_hang');
  if (sel && sel.options.length === 0) {
    sel.innerHTML = '<option value="">— Chọn ngân hàng —</option>' +
      NGAN_HANG_SEPAY.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
  }
  try {
    // Bản đầy đủ có api_token — chỉ Chủ trọ gọi được. Chưa có token thì form vẫn dùng bản thường.
    _cauHinh = (await window.bridge.call('CAU_HINH_DAY_DU', {})) || null;
  } catch {
    try {
      _cauHinh = (await window.bridge.call('CAU_HINH_LAY', {})) || null;
    } catch (err) {
      toast(err.message, 'err');
      return;
    }
  }
  const token = document.getElementById('cfg-api_token');
  if (token) token.value = _cauHinh?.apiToken || '';
  const clear = document.getElementById('cfg-token-clear');
  if (clear) clear.disabled = !_cauHinh?.apiToken;
  const state = document.getElementById('cfg-token-state');
  if (state) {
    state.textContent = _cauHinh?.apiToken
      ? 'Đã lưu token — để trống ô trên nếu không đổi.'
      : 'Chưa có token. QR tĩnh vẫn dùng được; token chỉ cần cho SePay API.';
  }
  if (_cauHinh) {
    if (sel && _cauHinh.tenNganHang && !NGAN_HANG_SEPAY.includes(_cauHinh.tenNganHang)) {
      sel.insertAdjacentHTML('beforeend', `<option value="${esc(_cauHinh.tenNganHang)}">${esc(_cauHinh.tenNganHang)}</option>`);
    }
    if (sel) sel.value = _cauHinh.tenNganHang || '';
    const stk = document.getElementById('cfg-so_tai_khoan');
    if (stk) stk.value = _cauHinh.soTaiKhoan || '';
    const chu = document.getElementById('cfg-chu_tai_khoan');
    if (chu) chu.value = _cauHinh.chuTaiKhoan || '';
    const tpl = document.getElementById('cfg-template_qr');
    if (tpl) tpl.value = _cauHinh.mauQr ?? '';
  }
  renderCauHinhPreview();
}

function docFormCauHinh() {
  return {
    nganHang: document.getElementById('cfg-ngan_hang')?.value || '',
    soTaiKhoan: (document.getElementById('cfg-so_tai_khoan')?.value || '').trim(),
    chuTaiKhoan: (document.getElementById('cfg-chu_tai_khoan')?.value || '').trim(),
    templateQr: document.getElementById('cfg-template_qr')?.value ?? ''
  };
}

let _qrPreviewTimer = 0;

function renderCauHinhPreview() {
  // Quick Link giới hạn 10 ảnh/10 giây mỗi IP: chờ ngừng gõ rồi mới tải ảnh.
  clearTimeout(_qrPreviewTimer);
  _qrPreviewTimer = setTimeout(veAnhXemTruoc, 400);
}

function veAnhXemTruoc() {
  const box = document.getElementById('cfg-qr-preview');
  if (!box) return;
  const url = vietQrImageUrl(docFormCauHinh());
  if (!url) {
    box.innerHTML = '<div class="pie-empty">Nhập ngân hàng và số tài khoản để xem trước.</div>';
    return;
  }
  box.innerHTML = `<img class="qr-img" src="${esc(url)}" alt="Thẻ VietQR nhận tiền">`;
  box.querySelector('.qr-img').addEventListener('error', () => {
    box.innerHTML = '<div class="pie-empty">Không tải được ảnh VietQR. Kiểm tra kết nối mạng.</div>';
  });
}

async function saveCauHinh() {
  const form = docFormCauHinh();
  const note = document.getElementById('cfg-note');
  const tokenInput = document.getElementById('cfg-api_token');
  // Ô token để trống = KHÔNG gửi apiToken → server giữ token cũ.
  const soTaiKhoan = form.soTaiKhoan.trim();
  const chuTaiKhoan = form.chuTaiKhoan.trim();
  if (soTaiKhoan && !/^\d{1,30}$/.test(soTaiKhoan)) {
    toast('Số tài khoản chỉ được chứa chữ số, tối đa 30 ký tự.', 'err');
    return;
  }
  if (soTaiKhoan.length > 30 || chuTaiKhoan.length > 100 || form.nganHang.length > 100 || tokenInput?.value.trim().length > 200) {
    toast('Ngân hàng và chủ tài khoản tối đa 100 ký tự; API token tối đa 200 ký tự.', 'err');
    return;
  }

  const payload = {
    tenNganHang: form.nganHang,
    soTaiKhoan,
    chuTaiKhoan,
    mauQr: form.templateQr
  };
  const token = tokenInput?.value.trim();
  if (token) payload.apiToken = token;

  try {
    const saved = await window.bridge.call('CAU_HINH_CAP_NHAT', payload);
    _cauHinh = saved || form;
    // Server chuẩn hoá chủ tài khoản (bỏ dấu, in hoa) — hiện lại giá trị đã lưu, không phải giá trị vừa gõ.
    const chu = document.getElementById('cfg-chu_tai_khoan');
    if (chu && _cauHinh.chuTaiKhoan !== undefined) chu.value = _cauHinh.chuTaiKhoan;
    if (note) note.textContent = `Đã lưu lúc ${new Date().toLocaleTimeString('vi-VN')}`;
    renderCauHinhPreview();
    await loadCaiDat(); // nạp lại để cập nhật trạng thái token
    toast('Đã lưu cài đặt nhận tiền.', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function chayDoiSoat() {
  const note = document.getElementById('cfg-doi-soat-note');
  if (note) note.textContent = 'Đang đối soát...';
  try {
    const kq = await window.bridge.call('DOI_SOAT_CHAY', {});
    if (kq?.khaDung === false) {
      if (note) note.textContent = kq.thongBao || 'Đối soát tự động chưa được tích hợp.';
      return;
    }
    const soMoi = kq?.soGiaoDichMoi ?? 0;
    const soKhop = kq?.soKhop ?? 0;
    const soBoQua = kq?.soBoQua ?? 0;
    if (note) {
      note.textContent = kq?.thongBao || `Đã quét ${soMoi} giao dịch: ${soKhop} khớp, ${soBoQua} bỏ qua.`;
    }
    if (soKhop > 0) toast(`Đã tự thu ${soKhop} hóa đơn từ chuyển khoản.`, 'ok');
  } catch (err) {
    if (note) note.textContent = 'Đối soát lỗi.';
    toast(err.message, 'err');
  }
}

function toggleTokenVisibility() {
  const input = document.getElementById('cfg-api_token');
  const eye = document.getElementById('cfg-token-eye');
  if (!input) return;
  const hidden = input.type === 'password';
  input.type = hidden ? 'text' : 'password';
  if (eye) eye.className = hidden ? 'fas fa-eye-slash' : 'fas fa-eye';
}

async function xoaApiToken() {
  if (!await confirmDialog('Xoá API token SePay? QR tĩnh vẫn hoạt động, chỉ mất quyền gọi SePay API.')) return;
  const form = docFormCauHinh();
  try {
    await window.bridge.call('CAU_HINH_CAP_NHAT', {
      tenNganHang: form.nganHang,
      soTaiKhoan: form.soTaiKhoan,
      chuTaiKhoan: form.chuTaiKhoan,
      mauQr: form.templateQr,
      apiToken: ''
    });
    const input = document.getElementById('cfg-api_token');
    if (input) input.value = '';
    await loadCaiDat();
    toast('Đã xoá API token.', 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  for (const id of ['cfg-ngan_hang', 'cfg-so_tai_khoan', 'cfg-chu_tai_khoan', 'cfg-template_qr']) {
    document.getElementById(id)?.addEventListener('input', renderCauHinhPreview);
    document.getElementById(id)?.addEventListener('change', renderCauHinhPreview);
  }
});

// ponytail: mỗi keystroke dựng lại <img> → SePay nhận 1 request/ảnh. Đổi sang debounce 300ms nếu log thấy quá tải.

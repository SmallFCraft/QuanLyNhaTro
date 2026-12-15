// ponytail: shell khách thuê — server tự suy ra phòng từ token. Phân trang phía server (page/soLuongMoiTrang).
let currentTenantInvoices = [];
let tenantHistoryRows = [];
let tenantLatestInvoice = null;
let tenantHistoryPage = 1;
let tenantHistoryPageSize = 25;
let tenantHistoryTotal = 0;
let tenantRoomId = null;
let tenantRoomName = null;
let tenantHopDong = null;
let tenantChiSo = null;
// Tab app đang chọn — showCheckinScreen strip .active khi hiện màn QR nên phải ghi lại
// để màn ẩn đi còn dựng lại đúng pane, không mặc định 'overview'.
let tenantActiveTab = 'overview';
// Skeleton chỉ hiện khi CHƯA từng nạp được gì — auto-refresh 30s không được làm nhấp nháy bảng đang xem.
let tenantLoaded = false;
let camStream = null;
let camInterval = null;
let camStarting = false;
// Lần nạp gần nhất có lỗi không — khi đúng thì tóm tắt KHÔNG được khẳng định "chưa phát sinh".
let tenantLoadError = false;

async function loadTenantInvoices() {
  const previousRoom = tenantRoomId;
  const documentsButton = document.getElementById('btnTenantContractDocs');
  if (!tenantLoaded) renderTenantLoading();
  try {
    await loadTenantHistoryPage(tenantHistoryPage, tenantHistoryPageSize);
    tenantLoaded = true;
    tenantLoadError = false;
    // BR-19: chỉ hiện màn nhận phòng khi server xác nhận khach_thue.phong_id IS NULL.
    // KHÔNG suy từ số hóa đơn — khách vừa nhận phòng chưa phát sinh kỳ cước nào vẫn phải vào app.
    if (tenantRoomId === null) {
      await loadTenantOnboarding();
      return;
    }
    if (documentsButton) documentsButton.hidden = !tenantHopDong?.id;
    document.getElementById('tenant-onboarding')?.setAttribute('hidden', '');
    document.getElementById('btnTenantReportIssue')?.removeAttribute('hidden');
    if (previousRoom !== tenantRoomId || !document.getElementById('tab-nhan-phong')?.classList.contains('active')) {
      showCheckinScreen(false);
    }
    announceTenant(`Đã tải ${currentTenantInvoices.length} trên tổng số ${tenantHistoryTotal} kỳ cước`);
  } catch (err) {
    if (documentsButton) documentsButton.hidden = true;
    toast(err.message, 'err');
    announceTenant('Không tải được dữ liệu: ' + err.message);
    tenantLoadError = true;
    renderTenantEmpty();
    syncTenantRoomHeader();
    // Cho phép skeleton chạy lại ở lần nạp kế tiếp (thủ công hoặc auto-refresh 30s).
    tenantLoaded = false;
  }
  await refreshTenantSummary();
  await loadPaymentConfig();
}

async function loadTenantOnboarding() {
  const host = document.getElementById('tenant-onboarding');
  const documentsButton = document.getElementById('btnTenantContractDocs');
  if (documentsButton) documentsButton.hidden = true;
  const contract = await window.bridge.call('HOP_DONG_CUA_TOI', {});
  if (documentsButton) documentsButton.hidden = !contract?.id;
  const pending = contract?.trangThai === 'ChoNhanPhong';
  showCheckinScreen(true);
  host.hidden = false;
  document.getElementById('tenantTabs').style.display = 'none';
  document.getElementById('btnShowCheckin').hidden = true;
  document.getElementById('btnTenantReportIssue').hidden = true;
  document.getElementById('checkin-booking-prompt').hidden = pending;
  host.innerHTML = (pending
    ? `<div class="tenant-pending-contract"><h2>Hợp đồng chờ nhận phòng — ${esc(contract.soPhong)}</h2><p>${esc(contract.ngayBatDau)} đến ${esc(contract.ngayKetThuc)} · ${esc(fmtMoney(contract.giaThue))} đ/tháng · ${esc(contract.soNguoi ?? 1)} người.</p>${contract.dieuKhoan ? `<section class="tenant-contract-terms"><h3>Điều khoản phiên bản ${esc(contract.phienBanDieuKhoan)}</h3><p>${esc(contract.dieuKhoan)}</p><p>Phản hồi trước: ${esc(fmtDate(contract.hanPhanHoi))}</p>${contract.phanHoi === 'DongY' ? '<p role="status">Bạn đã đồng ý. Quản lý sẽ cấp mã sau khi xác nhận tiền cọc (nếu có).</p>' : contract.phanHoi ? '<p role="status">Yêu cầu của bạn đã được ghi nhận.</p>' : `<button class="btn btn-primary" type="button" data-contract-response="agree" data-id="${Number(contract.id)}" data-version="${Number(contract.phienBanDieuKhoan)}">Đồng ý điều khoản</button> <button class="btn btn-secondary" type="button" data-contract-response="reject" data-id="${Number(contract.id)}" data-version="${Number(contract.phienBanDieuKhoan)}">Từ chối hợp đồng</button>`}</section>` : '<p>Chưa có điều khoản để xác nhận. Vui lòng liên hệ quản lý để nhận điều khoản hợp đồng.</p>'}<p>Quản lý sẽ cấp QR/PIN nhận phòng sau khi bạn đồng ý điều khoản và quản lý xác nhận đã nhận đủ tiền cọc (nếu có).</p></div>`
    : '') + '<div class="tenant-section-heading"><h2>Lịch xem phòng của tôi</h2><span class="tenant-muted">Theo dõi tiến trình thuê</span></div><div id="tenant-bookings" role="status">Đang tải lịch…</div><details class="tenant-claim"><summary>Thêm lịch hẹn đã đặt</summary><form id="tenant-claim-form"><div class="field"><label for="tenant-claim-code">Mã tra cứu lịch đã đặt</label><input id="tenant-claim-code" class="input" name="maTraCuu" minlength="22" maxlength="48" pattern="[A-Za-z0-9_\\-]{22}|[0-9a-fA-F]{48}" title="Mã mới gồm 22 ký tự, phân biệt chữ hoa/thường; mã cũ 48 ký tự vẫn dùng được." autocomplete="off" autocapitalize="off" spellcheck="false" required placeholder="Nhập mã đã nhận khi đặt lịch" /></div><button class="btn btn-secondary" type="submit">Thêm vào lịch của tôi</button></form></details>';
  host.querySelectorAll('[data-contract-response]').forEach(button => button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const action = button.dataset.contractResponse === 'agree' ? 'HOP_DONG_DONG_Y' : 'HOP_DONG_TU_CHOI';
      await window.bridge.call(action, { hopDongId: Number(button.dataset.id), phienBan: Number(button.dataset.version) });
      toast(button.dataset.contractResponse === 'agree' ? 'Đã ghi nhận đồng ý điều khoản.' : 'Đã ghi nhận từ chối hợp đồng.', 'ok');
      await loadTenantOnboarding();
    } catch (error) { toast(error.message, 'err'); }
    finally { button.disabled = false; }
  }));
  host.querySelector('#tenant-claim-form')?.addEventListener('submit', async event => {
    event.preventDefault();
    const codeInput = host.querySelector('#tenant-claim-code');
    if (!/^(?:[A-Za-z0-9_-]{22}|[0-9a-fA-F]{48})$/.test(codeInput.value.trim())) { codeInput.setAttribute('aria-invalid', 'true'); codeInput.focus(); return; }
    codeInput.setAttribute('aria-invalid', 'false');
    const button = event.currentTarget.querySelector('button'); if (button.disabled) return;
    button.disabled = true;
    try { await window.bridge.call('DAT_LICH_NHAN', { maTraCuu: host.querySelector('#tenant-claim-code').value.trim() }); await loadTenantOnboarding(); }
    catch (error) { toast(error.message, 'err'); }
    finally { button.disabled = false; }
  });
  const bookings = await window.bridge.call('DAT_LICH_CUA_TOI', {});
  const state = { ChoDuyet: 'Chờ xác nhận lịch', DaDuyet: 'Lịch đã xác nhận', DangLam: 'Đang xem phòng', HoanThanh: 'Đã xem phòng', TuChoi: 'Lịch bị từ chối' };
  document.getElementById('tenant-bookings').innerHTML = bookings.length ? '<ul>' + bookings.map(row => {
    const status = row.hopDongTrangThai === 'HieuLuc' ? 'Đã nhận phòng'
      : row.hopDongTrangThai === 'ChoNhanPhong' ? 'Hợp đồng chờ nhận phòng'
      : row.hopDongTrangThai === 'ChamDut' ? 'Hợp đồng đã chấm dứt'
      : row.trangThai === 'TuChoi' ? state.TuChoi
      : row.daXacNhan ? 'Đã xác nhận tài khoản, chờ hợp đồng'
      : row.daChuyenThue ? 'Chờ quản lý xác nhận CCCD'
      : row.nhuCauThue === 'KhongThue' ? 'Không thuê · Đã kết thúc'
      : row.nhuCauThue === 'ChoPhanHoi' ? 'Chờ phản hồi của bạn'
      : state[row.trangThai] || row.trangThai;
    return `<li class="tenant-booking-row"><div><strong>Phòng ${esc(row.soPhong)}</strong><p>${esc(fmtDate(row.thoiGian))} · ${esc(row.soNguoi ?? 1)} người dự kiến</p></div><span class="tag">${esc(status)}</span></li>`;
  }).join('') + '</ul>' : (pending
    ? '<p class="tenant-booking-empty">Chưa có lịch hẹn nào trong tài khoản này.</p>'
    : '<p class="tenant-booking-empty">Bạn chưa có lịch hẹn. Chọn “Đặt lịch xem phòng” để hẹn xem phòng phù hợp.</p>');
}

async function openTenantBooking() {
  const button = document.getElementById('btnTenantBookRoom');
  if (button) button.disabled = true;
  try {
    const rooms = await window.bridge.call('PHONG_LAY_TRONG_PUBLIC', {});
    if (!rooms.length) return alertDialog('Hiện chưa có phòng trống. Bạn hãy quay lại sau.', 'Chưa có phòng phù hợp', 'info');
    const profile = await window.bridge.call('KHACH_THUE_HO_SO_CUA_TOI', {});
    openModal({ title: 'Đặt lịch xem phòng', description: 'Email dùng để nhận xác nhận và kết quả duyệt lịch; chỉ áp dụng cho lịch này.', submitLabel: 'Gửi yêu cầu', fields: [
      { name: 'phongId', label: 'Phòng muốn xem', type: 'select', required: true,
        options: rooms.map(room => ({ value: room.phongId, label: `${room.tenKhu} / ${room.soPhong} · ${fmtMoney(room.giaThue)} đ/tháng` })) },
      { name: 'soNguoi', label: 'Số người dự kiến', type: 'number', value: '1', min: 1, max: 1, required: true },
      { name: 'hoTen', label: 'Họ tên liên hệ', required: true, maxlength: 100 },
      { name: 'soDienThoai', label: 'Số điện thoại liên hệ', type: 'tel', required: true, minlength: 9, maxlength: 10, pattern: '[0-9]{9,10}' },
      { name: 'email', label: 'Email *', type: 'email', required: true, maxlength: 254, value: profile?.email || '' },
      { name: 'thoiGian', label: 'Thời gian hẹn xem', type: 'datetime-local', required: true }
    ], onSubmit: async values => {
      const phongId = Number(values.phongId);
      const room = rooms.find(item => item.phongId === phongId);
      if (!room) throw new Error('Vui lòng chọn phòng trong danh sách.');
      const soNguoi = Number(values.soNguoi);
      if (!Number.isInteger(soNguoi) || soNguoi < 1 || soNguoi > (room.soNguoiToiDa || 1)) throw new Error('Số người phải từ 1 đến sức chứa phòng.');
      const email = (values.email || '').trim();
      if (!validateEmail(email)) throw new Error('Vui lòng nhập địa chỉ email hợp lệ.');
      const hoTen = String(values.hoTen || '').trim();
      const soDienThoai = String(values.soDienThoai || '').trim();
      if (!hoTen || hoTen.length > 100) throw new Error('Họ tên phải từ 1 đến 100 ký tự.');
      if (!/^[0-9]{9,10}$/.test(soDienThoai)) throw new Error('Số điện thoại phải gồm đúng 9 hoặc 10 chữ số.');
      if (!Number.isFinite(Date.parse(values.thoiGian)) || new Date(values.thoiGian) <= new Date()) throw new Error('Thời gian hẹn xem phòng phải ở tương lai.');
      await window.bridge.call('KHACH_THUE_DAT_LICH', { email, soNguoi, phongId, hoTen, soDienThoai, thoiGian: values.thoiGian });
      toast('Đã gửi lịch xem phòng. Bạn có thể theo dõi lịch ngay bên dưới.', 'ok');
      await loadTenantOnboarding();
    } });
    const emailInput = document.getElementById('mf_email');
    emailInput?.setAttribute('autocomplete', 'email');
    const roomSelect = document.getElementById('mf_phongId');
    const countInput = document.getElementById('mf_soNguoi');
    const syncCount = () => {
      const room = rooms.find(item => String(item.phongId) === roomSelect?.value);
      if (countInput && room) { countInput.max = String(room.soNguoiToiDa || 1); if (Number(countInput.value) > room.soNguoiToiDa) countInput.value = String(room.soNguoiToiDa || 1); }
    };
    roomSelect?.addEventListener('change', syncCount);
    syncCount();
    const description = emailInput?.closest('form')?.querySelector('.helper-text');
    if (description) {
      description.id = 'tenantBookingEmailHint';
      emailInput.setAttribute('aria-describedby', description.id);
    }
  } catch (error) { toast(error.message, 'err'); }
  finally { if (button) button.disabled = false; }
}

function showCheckinScreen(show) {
  show = show && tenantRoomId === null;
  const checkin = document.getElementById('tab-nhan-phong');
  const navTabs = document.getElementById('tenantTabs');
  const content = checkin ? checkin.parentElement : null;
  if (checkin) {
    checkin.classList.toggle('active', show);
    checkin.style.display = show ? '' : 'none';
    if (show && !checkin.querySelector('.checkin-pane.active')) switchCheckinTab('anh');
  }
  // Khi hiện màn nhận phòng: ẩn sạch các pane app (overview/current/history) để không xếp chồng.
  if (content) {
    content.querySelectorAll(':scope > .tab-pane').forEach(p => {
      if (p === checkin) return;
      if (show) {
        p.classList.remove('active');
        p.style.display = 'none';
      } else {
        p.style.display = '';
        // Dựng lại pane đang chọn: nhánh trên đã gỡ .active nên .tab-pane{display:none}
        // vẫn ẩn mọi pane nếu chỉ trả lại display — màn hình sẽ trắng.
        p.classList.toggle('active', p.id === `tab-${tenantActiveTab}`);
      }
    });
  }
  if (navTabs) navTabs.style.display = show ? 'none' : '';
  document.getElementById('btnShowCheckin').hidden = show || tenantRoomId !== null;
  document.getElementById('btnBackToOverview').hidden = tenantLoaded && tenantRoomId === null;
  syncTenantRoomHeader();
  if (!show) {
    stopCamera();
    // KHÔNG ép switchTenantTab('overview') ở đây: caller tự quyết (load ban đầu mới về overview,
    // còn auto-refresh 30s giữ nguyên tab khách đang xem).
  }
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

// BR-19: đồng bộ userbar + headline theo trạng thái nhận phòng.
// tenantRoomId === null → khách chưa có phòng, mọi cụm header phải nói "chưa nhận phòng",
// KHÔNG được để lại số phòng / tiêu đề hóa đơn của shell tĩnh.
function syncTenantRoomHeader() {
  const hasRoom = tenantRoomId !== null;
  const nameStr = tenantRoomName !== null && tenantRoomName !== undefined ? String(tenantRoomName).trim() : '';
  const roomLabel = nameStr
    ? (nameStr.startsWith('P') ? nameStr : `P.${nameStr}`)
    : (hasRoom ? `P.${tenantRoomId}` : '');

  setText('troom-userbar-text', hasRoom ? `Phòng ${roomLabel}` : (tenantLoadError ? 'Chưa tải được phòng' : 'Chưa nhận phòng'));
  setText('thead-badge', hasRoom ? 'Theo dõi cước, xem hóa đơn và thông tin phòng thuê.' : (tenantLoadError ? 'Không tải được dữ liệu. Vui lòng kiểm tra kết nối và thử lại.' : 'Đặt lịch xem phòng, theo dõi yêu cầu và nhận phòng sau khi có hợp đồng.'));
  setText('thead-title', 'Sổ phòng của tôi');
  setText('troom-badge', hasRoom ? roomLabel : (tenantLoadError ? 'Chưa tải được thông tin phòng' : 'Chưa nhận phòng'));
}

// Giữ aria-selected + tabindex khớp class="on" để screen reader + bàn phím thấy đúng tab.
function syncTabBar(barId, name) {
  document.querySelectorAll(`#${barId} .tab`).forEach(t => {
    const on = t.dataset.tab === name;
    t.classList.toggle('on', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
    t.tabIndex = on ? 0 : -1;
  });
}

// Bàn phím cho tab bar: Arrow chuyển tab kế/trước, Home/End về đầu/cuối, focus tab được chọn.
function wireTabKeys(barId, onPick) {
  const bar = document.getElementById(barId);
  if (!bar) return;
  bar.addEventListener('keydown', e => {
    const tabs = [...bar.querySelectorAll('.tab')];
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    onPick(tabs[next].dataset.tab);
    tabs[next].focus();
  });
}

function announceTenant(msg) {
  const live = document.getElementById('tenant-live');
  if (live) live.textContent = msg;
}

/** Nháy khung xem trước khi đã đọc được mã — chỉ phản hồi thị giác, không phải xác nhận của máy chủ. */
function flashCheckinPreview(paneId) {
  const box = document.querySelector(`#${paneId} .checkin-preview`);
  if (!box) return;
  box.classList.remove('is-hit');
  box.classList.add('is-hit');
  setTimeout(() => box.classList.remove('is-hit'), 600);
}

/** PIN chỉ được coi là "sẵn sàng" khi đủ 8 chữ số; kết quả đúng/sai vẫn do máy chủ quyết định. */
function syncPinReady(input) {
  if (!input) return;
  input.classList.toggle('is-ready', /^\d{8}$/.test((input.value || '').trim()));
}

function switchCheckinTab(tabName) {
  stopCamera();
  syncTabBar('checkinTabs', tabName);
  // Giữ chỗ bằng CSS grid; pane ẩn mất visibility ngay để không đè điều khiển của tab mới.
  document.querySelectorAll('.checkin-pane').forEach(p => {
    p.classList.toggle('active', p.id === `checkin-${tabName}`);
  });
}

function checkinQr() {
  loadTenantInvoices();
}

/** Tab 1: đọc file ảnh QR từ người dùng qua <canvas> + jsQR */
function decodeQrFile(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onerror = () => alertDialog('Không thể đọc file ảnh từ thiết bị.', 'Lỗi đọc file', 'err');
  reader.onload = e => {
    const img = new Image();
    img.onerror = () => alertDialog('Định dạng ảnh không được hỗ trợ hoặc file bị hỏng.', 'Lỗi ảnh', 'err');
    img.onload = () => {
      if (!img.width || !img.height) {
        alertDialog('Không đọc được nội dung ảnh. Vui lòng chọn ảnh QR khác.', 'Ảnh rỗng', 'warn');
        return;
      }
      try {
        const canvas = document.getElementById('qrCanvas');
        // Canvas khai báo `hidden` trong index.html — chưa bỏ thì ctx.drawImage vẽ vào 0×0.
        canvas.hidden = false;
        const ctx = canvas.getContext('2d');
        canvas.width = img.width;
        canvas.height = img.height;
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, img.width, img.height);
        const code = jsQR(imgData.data, imgData.width, imgData.height);
        if (code && code.data) {
          flashCheckinPreview('checkin-anh');
          submitCheckinCode(code.data);
        } else {
          alertDialog('Không tìm thấy mã QR hợp lệ trong ảnh vừa chọn.', 'Không nhận diện được', 'warn');
        }
      } catch (err) {
        alertDialog('Không đọc được mã QR. Vui lòng chọn ảnh rõ hơn hoặc nhập mã PIN.', 'Không đọc được mã', 'err');
      }
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}

const CAMERA_RESUME_KEY = 'tenant-camera-resume';

// Chỉ tự mở lại camera sau lần reload do chính thao tác cấp quyền.
function takeCameraResumeFlag() {
  try {
    if (sessionStorage.getItem(CAMERA_RESUME_KEY) !== '1') return false;
    sessionStorage.removeItem(CAMERA_RESUME_KEY);
    return performance.getEntriesByType('navigation')[0]?.type === 'reload';
  } catch { return false; }
}

/** Sau khi tải lại vì quyền đã cấp: quay lại màn nhận phòng, mở tab Camera và tự bật. */
function resumeCameraAfterReload() {
  if (!takeCameraResumeFlag() || tenantRoomId !== null) return;
  showCheckinScreen(true);
  switchCheckinTab('camera');
  toggleCamera(true);
}

/** Tab 2: mở webcam loop quét thời gian thực */
async function toggleCamera(resuming = false) {
  if (camStarting) return;
  if (camStream) {
    stopCamera();
    return;
  }
  const video = document.getElementById('qrVideo');
  const btn = document.getElementById('btn-cam');
  let permission;
  const attempt = { cancel: () => permission?.removeEventListener('change', reloadAfterGrant) };
  camStarting = attempt;
  if (btn) { btn.disabled = true; btn.textContent = 'Đang mở camera…'; }
  setText('qrCameraStatus', 'Đang mở camera…');
  // Theo yêu cầu UX: cấp quyền lần đầu thì reload một lần, rồi tự bật lại.
  const reloadAfterGrant = () => {
    if (camStarting !== attempt || permission?.state !== 'granted') return false;
    try { sessionStorage.setItem(CAMERA_RESUME_KEY, '1'); } catch { return false; }
    stopCamera();
    if (btn) btn.disabled = true;
    setText('qrCameraStatus', 'Đã cấp quyền. Đang tải lại để mở camera…');
    location.reload();
    return true;
  };

  try {
    if (navigator.permissions?.query) {
      try { permission = await navigator.permissions.query({ name: 'camera' }); }
      catch { /* Không phải trình duyệt nào cũng truy vấn được quyền camera. */ }
      if (camStarting !== attempt) return;
    }
    if (resuming && permission?.state !== 'granted') {
      stopCamera();
      setText('qrCameraStatus', 'Chọn Bật camera để cấp quyền, hoặc dùng ảnh QR / mã PIN.');
      return;
    }
    const prompting = permission?.state === 'prompt';
    if (prompting) {
      setText('qrCameraStatus', 'Chọn Cho phép khi được hỏi quyền truy cập camera.');
      permission.addEventListener('change', reloadAfterGrant);
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch (err) {
      if (camStarting !== attempt) return;
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError' || !navigator.mediaDevices) throw err;
      stream = await navigator.mediaDevices.getUserMedia({ video: true });
    }
    // Người dùng có thể rời tab trước khi trình duyệt trả lời yêu cầu cấp quyền.
    if (camStarting !== attempt) { stream.getTracks().forEach(t => t.stop()); return; }
    camStream = stream;
    if (prompting && reloadAfterGrant()) return;
    video.srcObject = stream;
    await video.play();
    if (camStarting !== attempt) return;
    if (btn) btn.textContent = 'Tắt camera';
    setText('qrCameraStatus', 'Đưa toàn bộ mã QR vào khung và giữ yên.');
    document.querySelector('#checkin-camera .checkin-preview')?.classList.add('is-scanning');

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    camInterval = setInterval(() => {
      if (video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imgData.data, imgData.width, imgData.height);
        if (code && code.data) {
          flashCheckinPreview('checkin-camera');
          stopCamera();
          submitCheckinCode(code.data);
        }
      }
    }, 300);
  } catch (err) {
    if (camStarting !== attempt) return;
    stopCamera();
    const detail = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError'
      ? 'Bạn chưa cấp quyền camera. Bạn có thể chọn ảnh QR hoặc nhập PIN.'
      : 'Không mở được camera. Hãy thử lại, chọn ảnh QR hoặc nhập PIN.';
    setText('qrCameraStatus', detail);
    alertDialog(detail, 'Không mở được camera', 'err');
  } finally {
    attempt.cancel();
    if (camStarting === attempt) {
      camStarting = false;
      if (btn) btn.disabled = false;
    }
  }
}

function stopCamera() {
  if (camStarting) camStarting.cancel();
  camStarting = false;
  if (camInterval) { clearInterval(camInterval); camInterval = null; }
  if (camStream) {
    camStream.getTracks().forEach(t => t.stop());
    camStream = null;
  }
  const video = document.getElementById('qrVideo');
  if (video) video.srcObject = null;
  document.querySelector('#checkin-camera .checkin-preview')?.classList.remove('is-scanning');
  const btn = document.getElementById('btn-cam');
  if (btn) { btn.disabled = false; btn.textContent = 'Bật camera'; }
  setText('qrCameraStatus', 'Chọn Bật camera để quét mã QR.');
}

/** Tab 3: nhập mã PIN 8 số */
function submitPin() {
  const pin = (document.getElementById('qrPin')?.value || '').trim();
  if (!/^\d{8}$/.test(pin)) {
    alertDialog('Mã PIN nhận phòng phải gồm đúng 8 chữ số.', 'Mã không đúng định dạng', 'warn');
    return;
  }
  submitCheckinCode(pin);
}

/** Gửi mã lên server qua action KHACH_THUE_NHAN_PHONG_QR (BR-19) */
async function submitCheckinCode(rawCode) {
  try {
    const res = await window.bridge.call('KHACH_THUE_NHAN_PHONG_QR', { tokenOrPin: rawCode });
    stopCamera();
    await alertDialog(
      `Chào mừng bạn đến phòng ${res.soPhong || ''}! Hợp đồng đã có hiệu lực từ ${res.ngayBatDau || ''}.`,
      'Nhận phòng thành công', 'ok');
    tenantHistoryPage = 1;
    tenantLoaded = false;
    showCheckinScreen(false);
    // Nạp lại dữ liệu mà không mất tab — khác window.location.reload().
    await loadTenantInvoices();
    switchTenantTab('overview');
  } catch (err) {
    alertDialog(err.message, 'Nhận phòng thất bại', 'err');
  }
}

async function loadTenantHistoryPage(page, soLuongMoiTrang) {
  const res = await window.bridge.call('HOA_DON_CUA_TOI', { page, soLuongMoiTrang });
  const dto = normalizeHistoryDto(res);
  currentTenantInvoices = (dto && dto.items) || [];
  tenantHistoryPage = (dto && dto.page) || 1;
  tenantHistoryPageSize = (dto && dto.soLuongMoiTrang) || soLuongMoiTrang;
  tenantHistoryTotal = (dto && dto.tongSo) || currentTenantInvoices.length;
  // phongId rõ ràng (kể cả null = server xác nhận chưa có phòng) thì tin server.
  // Chỉ khi field vắng mặt (bridge mock / server cũ) mới suy từ hóa đơn sẵn có để khỏi đẩy nhầm khách có phòng vào màn QR.
  tenantRoomId = dto && dto.phongId !== undefined
    ? dto.phongId
    : (currentTenantInvoices.length > 0 ? tenantRoomId : null);
  tenantRoomName = (dto && dto.soPhong) || null;
  tenantHopDong = (dto && dto.hopDong) || null;
  tenantChiSo = (dto && dto.chiSoKyNay) || null;
  syncTenantRoomHeader();
  renderTenantHistory(currentTenantInvoices);
  renderTenantPagination();
  renderTenantUtilities();
}

async function changeTenantPage(delta) {
  const tongSoTrang = Math.max(1, Math.ceil(tenantHistoryTotal / tenantHistoryPageSize));
  const next = tenantHistoryPage + delta;
  if (next < 1 || next > tongSoTrang) return;
  try {
    await loadTenantHistoryPage(next, tenantHistoryPageSize);
    renderPaymentBlock();
  } catch (err) {
    if (typeof toast === 'function') toast(err.message, 'err');
  }
}

function normalizeHistoryDto(res) {
  if (!res) return null;
  if (Array.isArray(res)) {
    return { items: res, tongSo: res.length, page: 1, soLuongMoiTrang: res.length || 10 };
  }
  const list = res.danhSach || res.items || res.DanhSach || res.Items;
  if (list) {
    const items = list || [];
    const i = n => (n === undefined || n === null) ? undefined : Number(n);
    return {
      items,
      tongSo: i(res.tongSo ?? res.TongSo ?? res.totalCount ?? res.TotalCount) ?? items.length,
      page: i(res.trang ?? res.Trang ?? res.page ?? res.Page) ?? 1,
      soLuongMoiTrang: i(res.soLuongMoiTrang ?? res.SoLuongMoiTrang ?? res.pageSize ?? res.PageSize) ?? 10,
      // Giữ undefined khi field VẮNG MẶT khác null THẬT: loadTenantHistoryPage dùng '!== undefined'
      // để giữ phòng cũ cho server/mock cũ không trả phongId, không ép về "chưa nhận phòng".
      phongId: 'phongId' in res ? res.phongId : ('PhongId' in res ? res.PhongId : undefined),
      soPhong: res.soPhong ?? res.SoPhong ?? null,
      hopDong: normalizeHopDong(res.hopDong ?? res.HopDong),
      chiSoKyNay: normalizeChiSo(res.chiSoKyNay ?? res.ChiSoKyNay)
    };
  }
  return null;
}

// hopDong / chiSoKyNay: server serialize camelCase (JsonNamingPolicy.CamelCase), vẫn nhận PascalCase cho mock & server cũ.
function subField(o, camel, pascal) {
  return o[camel] !== undefined ? o[camel] : o[pascal];
}

function subNum(o, camel, pascal) {
  const v = Number(subField(o, camel, pascal));
  return Number.isFinite(v) ? v : 0;
}

function normalizeHopDong(hd) {
  if (!hd) return null;
  return {
    id: subField(hd, 'id', 'Id'),
    soPhong: subField(hd, 'soPhong', 'SoPhong') ?? null,
    ngayBatDau: subField(hd, 'ngayBatDau', 'NgayBatDau') ?? null,
    ngayKetThuc: subField(hd, 'ngayKetThuc', 'NgayKetThuc') ?? null,
    giaThue: subNum(hd, 'giaThue', 'GiaThue'),
    tienCoc: subNum(hd, 'tienCoc', 'TienCoc'),
    soNguoi: subNum(hd, 'soNguoi', 'SoNguoi')
  };
}

function normalizeChiSo(cs) {
  if (!cs) return null;
  const waterMode = String(subField(cs, 'hinhThucNuoc', 'HinhThucNuoc') || 'Khoi').toLowerCase();
  return {
    kyCuoc: subField(cs, 'kyCuoc', 'KyCuoc') ?? null,
    dienCu: subNum(cs, 'dienCu', 'DienCu'),
    dienMoi: subNum(cs, 'dienMoi', 'DienMoi'),
    giaDien: subNum(cs, 'giaDien', 'GiaDien'),
    nuocCu: subNum(cs, 'nuocCu', 'NuocCu'),
    nuocMoi: subNum(cs, 'nuocMoi', 'NuocMoi'),
    giaNuoc: subNum(cs, 'giaNuoc', 'GiaNuoc'),
    hinhThucNuoc: waterMode === 'nguoi' || waterMode === 'daunguoi' ? 'Nguoi' : 'Khoi',
    soNguoiNuoc: subNum(cs, 'soNguoiNuoc', 'SoNguoiNuoc')
  };
}

function isPaidInvoice(i) {
  const st = i.trangThai ?? i.trang_thai;
  return i.isPaid === true || st === 'DaThu' || st === 'paid' || st === 1;
}

function renderTenantHistory() {
  const body = document.getElementById('tenant-history-body');
  if (!body) return;
  const existing = window.AppTables.get(body);
  if (existing) return existing.refresh();
  return window.AppTables.rows(body, {
    action: 'HOA_DON_CUA_TOI', topics: ['invoices', 'rooms', 'tenants'],
    keys: ['kyCuoc', 'tongTien', 'ngayDong', 'trangThai'],
    onData: result => { tenantHistoryRows = result.data; renderTenantHistoryChart(tenantHistoryRows); },
    onError: () => {
      const chart = document.getElementById('tenant-history-chart');
      const scope = document.getElementById('tenant-history-scope');
      if (tenantHistoryRows.length) {
        if (scope) scope.textContent = `Không tải được dữ liệu mới. Đang hiển thị ${tenantHistoryRows.length} kỳ từ lần tải trước.`;
      } else if (chart) chart.innerHTML = window.AppCharts.empty('Không tải được biểu đồ. Hãy tải lại lịch sử.');
    },
    language: { emptyTable: 'Chưa phát sinh kỳ cước nào' },
    row: i => `
      <tr class="clickable-row" onclick="showInvoiceDetail(${Number(i.id)})" title="Bấm để xem chi tiết kỳ ${esc(fmtKyCuoc(i.kyCuoc))}" aria-label="Kỳ ${esc(fmtKyCuoc(i.kyCuoc))}">
        <td data-label="Kỳ cước"><button type="button" class="tenant-invoice-link" onclick="event.stopPropagation(); showInvoiceDetail(${Number(i.id)})" aria-label="Xem chi tiết kỳ ${esc(fmtKyCuoc(i.kyCuoc))}">${esc(fmtKyCuoc(i.kyCuoc))}</button></td>
        <td class="num amount" data-label="Tổng tiền">${fmtMoney(i.tongTien)}</td>
        <td class="mono" data-label="Ngày đóng">${isPaidInvoice(i) ? fmtDate(i.ngayDong) : '—'}</td>
        <td class="num" data-label="Trạng thái"><span class="tag ${isPaidInvoice(i) ? 'paid' : 'unpaid'}">
          ${isPaidInvoice(i) ? 'Đã thanh toán' : 'Chưa thanh toán'}</span></td>
      </tr>`
  });
}

function renderTenantPagination() {
  // Không có bản ghi thì "Trang 1 / 1" vô nghĩa — ẩn cụm phân trang.
  // (Viết `total < 1` chứ không so `=== 0`: contract BR-19 cấm chuỗi đó trong file này,
  // vì nó là dấu hiệu suy 'chưa có phòng' từ số hóa đơn.)
  const cluster = document.getElementById('tenant-pagination');
  if (cluster) cluster.hidden = tenantHistoryTotal < 1;
  const tongSoTrang = Math.max(1, Math.ceil(tenantHistoryTotal / tenantHistoryPageSize));
  const indicator = document.getElementById('tenant-page-indicator');
  if (indicator) indicator.textContent = `Trang ${tenantHistoryPage} / ${tongSoTrang}`;
  const prev = document.getElementById('btn-prev-page');
  if (prev) prev.disabled = tenantHistoryPage <= 1;
  const next = document.getElementById('btn-next-page');
  if (next) next.disabled = tenantHistoryPage >= tongSoTrang;
}

function renderTenantLoading() {
  const body = document.getElementById('tenant-history-body');
  if (body && !window.AppTables?.get(body)) {
    const skel = `<div class="skel"></div>`;
    body.innerHTML = `<tr><td colspan="4">${skel}${skel}${skel}</td></tr>`;
  }
}

function renderTenantEmpty() {
  const body = document.getElementById('tenant-history-body');
  if (body && !window.AppTables?.get(body)) {
    body.innerHTML = `<tr class="empty"><td colspan="4">
      <div class="empty-state">Không tải được dữ liệu
        <div><button type="button" class="btn btn-outline btn-sm" onclick="loadTenantInvoices()">Thử lại</button></div>
      </div></td></tr>`;
  }
  const info = document.getElementById('tenant-page-info');
  if (info) info.textContent = '';
  tenantHistoryTotal = 0;
  renderTenantPagination();
  // Giữ số liệu đã tải trước đó; nếu chưa có số liệu thì thay trạng thái đang tải bằng lỗi.
  if (!currentTenantInvoices.length) {
    const kpis = document.getElementById('util-kpis');
    if (kpis) kpis.innerHTML = `<div class="empty-state">Không tải được dữ liệu cước
        <div><button type="button" class="btn btn-outline btn-sm" onclick="loadTenantInvoices()">Thử lại</button></div>
      </div>`;
    setText('util-charts', '');
    setText('ov-chart', 'Không tải được dữ liệu biểu đồ.');
  }
}

// Tóm tắt Tổng quan + chi tiết Kỳ này: khi đang ở trang 1, currentTenantInvoices[0] đã là
// hóa đơn mới nhất (server ORDER BY ky_cuoc DESC) nên render ngay, tiết kiệm 1 round-trip.
// Chỉ gọi request riêng { page: 1, soLuongMoiTrang: 1 } khi khách đang đứng ở trang > 1.
async function refreshTenantSummary() {
  // Lỗi nạp: KHÔNG được khẳng định "chưa phát sinh kỳ cước nào" — đó là sự thật app chưa biết.
  // (Ruling A: số không tính được thì không được trình bày như số.)
  if (tenantLoadError) { renderTenantSummaryError(); return; }
  if (tenantHistoryPage === 1 && currentTenantInvoices.length > 0) {
    renderTenantSummary(currentTenantInvoices[0]);
    return;
  }
  try {
    const res = await window.bridge.call('HOA_DON_CUA_TOI', { page: 1, soLuongMoiTrang: 1 });
    const dto = normalizeHistoryDto(res);
    // Đồng bộ chỉ số/hợp đồng của ĐÚNG trang 1 trước khi vẽ: nếu không, tổng tiền kỳ mới nhất
    // bị ghép với chỉ số của kỳ trang cũ → khách tự kiểm tra phép tính sẽ ra số sai.
    // Gán vô điều kiện khi dto non-null: null là giá trị hợp lệ (khách vừa trả phòng /
    // kỳ chưa chốt chỉ số) — giữ giá trị cũ mới là ghép sai.
    // CHỈ số trang 1 được đưa vào local: ghi vào tenantChiSo sẽ đổi đơn giá mà
    // buildTenantChart đọc, khiến biểu đồ trang khách đang xem lệch với KPI kế bên.
    let chiSoTrang1 = tenantChiSo;
    if (dto) {
      tenantHopDong = dto.hopDong ?? null;
      chiSoTrang1 = dto.chiSoKyNay ?? null;
    }
    const latest = dto?.items?.[0];
    if (latest) { renderTenantSummary(latest, chiSoTrang1); return; }
  } catch (err) {
    renderTenantSummaryError();
    return;
  }
  renderTenantNoInvoice();
}

// Không có dữ liệu vì lỗi tải (khác hẳn "khách chưa phát sinh kỳ cước nào").
function renderTenantSummaryError() {
  tenantLatestInvoice = null;
  tenantLoadError = true;
  setText('due-alert-text', 'Không tải được dữ liệu cước.');
  // Không khẳng định trạng thái thu khi không tải được — số cũ còn đó nhưng app không biết gì mới.
  setTag('due-alert-tag', null, '', 'Chưa rõ');
  setText('ov-trang_thai', 'Chưa tải được dữ liệu');
  if (!currentTenantInvoices.length) {
    ['ov-total', 'ov-elec', 'ov-nuoc', 'rc-total', 'rc-room', 'rc-elec', 'rc-water', 'rc-other'].forEach(id => setText(id, '—'));
    setText('tcontract-due', 'Chưa tải được thông tin hợp đồng.');
    setText('rc-code', 'Chưa tải được mã bảng kê');
    ['ov-elec-sub', 'ov-nuoc-sub', 'rc-elec-sub', 'rc-water-sub'].forEach(id => setText(id, 'Chưa tải được chỉ số.'));
  }
  setTag('rc-trang_thai-tag', null, '', 'Chưa rõ');
  setTag('rc-due-tag', null, '', 'Chưa rõ');
}

// Khách chưa có hóa đơn: phân biệt "chủ trọ chưa lập" với "chưa tới kỳ cước".
// Gộp hai trường hợp thành một câu là khẳng định sai: khách đọc "0 đ" thành "tháng này không
// phải trả gì", trong khi thật ra chủ trọ còn thiếu bước lập hóa đơn.
function renderTenantNoInvoice() {
  tenantLatestInvoice = null;
  const batDau = tenantHopDong?.ngayBatDau ? new Date(tenantHopDong.ngayBatDau) : null;
  const daVaoO = batDau && !Number.isNaN(batDau.getTime()) && batDau <= new Date();
  const recv = batDau ? ` · Nhận phòng từ ${fmtDateOnly(tenantHopDong.ngayBatDau)}` : '';

  if (daVaoO) {
    setText('due-alert-text',
      'Chủ trọ chưa lập hóa đơn kỳ này' + recv + '. Vui lòng liên hệ chủ trọ.');
    setText('ov-trang_thai', 'Chờ chủ trọ lập hóa đơn');
  } else {
    setText('due-alert-text', 'Chưa phát sinh kỳ cước nào' + recv + '.');
    setText('ov-trang_thai', 'Chưa phát sinh kỳ cước');
  }

  setTag('due-alert-tag', null, '', daVaoO ? 'Chưa lập hóa đơn' : 'Chưa phát sinh');
  setText('rc-title', 'Chi tiết cước');
  setText('rc-code', 'Chưa có mã bảng kê');
  ['rc-room', 'rc-elec', 'rc-water', 'rc-other', 'rc-total', 'ov-month', 'ov-total', 'ov-elec', 'ov-nuoc'].forEach(id => setText(id, '—'));
  setTag('rc-trang_thai-tag', null, '', 'Chưa có hóa đơn');
  setTag('rc-due-tag', null, '', 'Chưa phát sinh');
  setText('ov-nuoc-unit', 'khối');
  setText('ov-elec-sub', 'Chưa có chỉ số kỳ này');
  setText('ov-nuoc-sub', 'Chưa có chỉ số kỳ này');
  setText('rc-elec-sub', 'Chưa có chỉ số kỳ này');
  setText('rc-water-sub', 'Chưa có chỉ số kỳ này');
  setText('tcontract-due', tenantHopDong
    ? `HĐ đến ${fmtDateOnly(tenantHopDong.ngayKetThuc)} · ${fmtMoney(tenantHopDong.giaThue)} đ/tháng`
    : 'Chưa có hợp đồng hiệu lực');
}

function renderTenantSummary(unpaid, csOverride) {
  tenantLatestInvoice = unpaid;
  // Khối Kỳ này
  setText('rc-room', fmtMoney(unpaid.tienPhong) + ' đ');
  setText('rc-elec', fmtMoney(unpaid.tienDien) + ' đ');
  setText('rc-water', fmtMoney(unpaid.tienNuoc) + ' đ');
  setText('rc-other', fmtMoney(unpaid.phiKhac) + ' đ');
  setText('rc-total', fmtMoney(unpaid.tongTien));
  const paid = isPaidInvoice(unpaid);
  setText('rc-code', `MÃ SỐ BẢNG KÊ: HD-${String(unpaid.kyCuoc || '').replace('-', '')}-${unpaid.phongId || unpaid.id}`);
  setText('rc-title', `Chi tiết quyết toán cước tháng ${fmtKyCuoc(unpaid.kyCuoc)}`);
  setTag('rc-trang_thai-tag', paid, 'Đã thanh toán', 'Chưa thanh toán');
  setTag('rc-due-tag', paid, 'Đã thu', 'Chưa thu');

  // Khối Tổng quan — tiêu thụ điện, nước, hạn hợp đồng, và chỉ số kỳ này
  // csOverride = chỉ số trang 1 lấy từ request riêng; mặc định = tenantChiSo (khi đang ở trang 1).
  const cs = csOverride === undefined ? tenantChiSo : csOverride;
  setText('ov-elec', cs ? fmtMoney(cs.dienMoi - cs.dienCu) : '—');
  // Nước đổi đơn vị theo hình thức: theo khối (m³) hoặc theo đầu người.
  if (cs) {
    const per = String(cs.hinhThucNuoc || '').toLowerCase() === 'nguoi';
    setText('ov-nuoc', fmtMoney(per ? cs.soNguoiNuoc : cs.nuocMoi - cs.nuocCu));
    setText('ov-nuoc-unit', per ? 'người' : 'khối');
    setText('ov-nuoc-sub', `${per ? `${fmtMoney(cs.soNguoiNuoc)} người × ${fmtMoney(cs.giaNuoc)} đ` : `${fmtMoney(cs.nuocCu)} → ${fmtMoney(cs.nuocMoi)} khối × ${fmtMoney(cs.giaNuoc)} đ`}`);
    setText('ov-elec-sub', `${fmtMoney(cs.dienCu)} → ${fmtMoney(cs.dienMoi)} kWh × ${fmtMoney(cs.giaDien)} đ`);
    setText('rc-elec-sub', `${fmtMoney(cs.dienCu)} → ${fmtMoney(cs.dienMoi)} kWh × ${fmtMoney(cs.giaDien)} đ`);
    // rc-water-sub dùng định dạng khác: theo hinhThucNuoc (đầu người hoặc khối)
    setText('rc-water-sub', per ? `${fmtMoney(cs.soNguoiNuoc)} người × ${fmtMoney(cs.giaNuoc)} đ` : `${fmtMoney(cs.nuocCu)} → ${fmtMoney(cs.nuocMoi)} khối × ${fmtMoney(cs.giaNuoc)} đ`);
  } else {
    setText('ov-nuoc', '—');
    setText('ov-nuoc-unit', 'khối');
    setText('ov-elec-sub', 'Chưa có chỉ số kỳ này');
    setText('ov-nuoc-sub', 'Chưa có chỉ số kỳ này');
    setText('rc-elec-sub', 'Chưa có chỉ số kỳ này');
    setText('rc-water-sub', 'Chưa có chỉ số kỳ này');
  }

  // Khối Tổng quan — hợp đồng & hạn
  if (tenantHopDong) {
    setText('tcontract-due', `HĐ đến ${fmtDateOnly(tenantHopDong.ngayKetThuc)} · ${fmtMoney(tenantHopDong.giaThue)} đ/tháng · ${esc(tenantHopDong.soNguoi ?? 1)} người`);
  } else {
    setText('tcontract-due', 'Chưa có hợp đồng hiệu lực');
  }
  setText('ov-month', fmtKyCuoc(unpaid.kyCuoc));
  setText('ov-total', fmtMoney(unpaid.tongTien) + ' đ');
  setText('ov-trang_thai', paid ? 'Đã thanh toán' : 'Chưa nộp');
  setText('due-alert-text', paid
    ? `Kỳ cước ${fmtKyCuoc(unpaid.kyCuoc)} đã được thanh toán. Cảm ơn bạn!`
    : `Kỳ cước ${fmtKyCuoc(unpaid.kyCuoc)} chưa hoàn tất thanh toán. Tổng cần nộp: ${fmtMoney(unpaid.tongTien)} đ.`);
  setTag('due-alert-tag', paid, 'Đã nộp', 'Chưa nộp');
}

function setTag(id, ok, okText, badText) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = ok ? okText : badText;
  el.className = ok == null ? 'tag' : `tag ${ok ? 'paid' : 'unpaid'}`;
}

function showInvoiceDetail(id) {
  const target = [...tenantHistoryRows, ...currentTenantInvoices].find(i => Number(i.id) === Number(id));
  if (!target) return;
  const paid = isPaidInvoice(target);
  if (typeof openModal === 'function') {
    openModal({
      title: `Chi tiết kỳ cước ${fmtKyCuoc(target.kyCuoc)}`,
      readOnly: true,
      fields: [
        { name: 'room', label: 'Tiền phòng', type: 'text', value: fmtMoney(target.tienPhong) + ' đ', disabled: true },
        { name: 'elec', label: 'Tiền điện', type: 'text', value: fmtMoney(target.tienDien) + ' đ', disabled: true },
        { name: 'water', label: 'Tiền nước', type: 'text', value: fmtMoney(target.tienNuoc) + ' đ', disabled: true },
        { name: 'other', label: 'Dịch vụ khác', type: 'text', value: fmtMoney(target.phiKhac) + ' đ', disabled: true },
        { name: 'total', label: 'Tổng cộng', type: 'text', value: fmtMoney(target.tongTien) + ' đ', disabled: true },
        { name: 'trang_thai', label: 'Trạng thái', type: 'text', value: paid ? `Đã thanh toán (${fmtDate(target.ngayDong)})` : 'Chưa thanh toán', disabled: true }
      ],
      onSubmit: async () => { /* chỉ để xem */ }
    });
  }
}

function switchTenantTab(name) {
  tenantActiveTab = name;
  syncTabBar('tenantTabs', name);
  document.querySelectorAll('.tenant-content > .tab-pane').forEach(p => {
    p.classList.toggle('active', p.id === `tab-${name}`);
  });
  window.AppCharts?.replay(document.getElementById(`tab-${name}`));
  if (name === 'incidents') return loadTenantIncidents();
}

async function loadTenantIncidents() {
  const body = document.getElementById('tenant-incidents-body');
  if (!body) return;
  const existing = window.AppTables.get(body);
  if (existing) return existing.reload();
  window.AppTables.rows(body, {
    action: 'SU_CO_LAY_THEO_KHU', topics: ['incidents'],
    keys: ['soPhong', 'moTa', 'mucDo', 'trangThai', 'taoLuc', ''], row: tenantIncidentRow
  });
}

function tenantIncidentRow(row) {
    const statuses = { Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' };
    const priorities = { Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' };
    return `<tr>
      <td data-label="Phòng">${esc(row.soPhong)}</td>
      <td data-label="Mô tả" class="tenant-incident-copy">${esc(row.moTa)}</td>
      <td data-label="Mức độ">${esc(priorities[row.mucDo] || row.mucDo)}</td>
      <td data-label="Trạng thái"><span class="tag ${row.trangThai === 'DaXuLy' ? 'done' : 'warn'}">${esc(statuses[row.trangThai] || row.trangThai)}</span></td>
      <td data-label="Thời gian gửi">${esc(row.taoLuc)}</td>
      <td data-label="Kết quả xử lý" class="tenant-incident-copy">${esc(row.ketQua || 'Chưa có kết quả')}${row.xuLyXongLuc ? `<p class="tenant-muted">Hoàn tất: ${esc(row.xuLyXongLuc)}</p>` : ''}</td>
    </tr>`;
}

/**
 * Tab "Tiện ích": 4 KPI + biểu đồ SVG cột đôi tính từ dữ liệu đã nạp trong currentTenantInvoices.
 * Ruling A — MỌI KPI đều gắn sub ghi phạm vi, vì mảng chỉ là 1 trang: số kỳ → `trên N trang`,
 * còn lại → `tính trên M kỳ trang này`.
 */
// Kỳ cước 'yyyy-MM' → 'MM/yyyy'; giá trị rỗng/không khớp → '—'.
// Dùng chung cho KPI Tiện ích và nhãn trục biểu đồ — một nguồn định dạng, không nhân bản.
function fmtKyCuoc(v) {
  const s = String(v || '').trim();
  return /^\d{4}-\d{2}$/.test(s) ? s.slice(5) + '/' + s.slice(0, 4) : '—';
}

function renderTenantUtilities() {
  const kpis = document.getElementById('util-kpis');
  const charts = document.getElementById('util-charts');
  if (!kpis || !charts) return;
  const rows = currentTenantInvoices || [];
  const { giaDien, giaNuoc, waterUnit } = tenantUtilityRates();
  const prices = document.getElementById('util-prices');
  if (prices) prices.innerHTML = `<span>${fmtMoney(giaDien)} đ / kWh điện</span><span>${fmtMoney(giaNuoc)} đ / ${waterUnit} nước</span>`;
  document.querySelectorAll('[data-water-unit]').forEach(el => { el.textContent = rows.length ? `Nước (${waterUnit})` : 'Nước'; });
  const n = rows.length;
  const totalPages = Math.max(1, Math.ceil(tenantHistoryTotal / tenantHistoryPageSize));
  if (!n) {
    // Ruling A: sub phạm vi vẫn đúng khi 0 kỳ — không bơm số giả.
    kpis.innerHTML = `<p class="empty-state">Chưa có kỳ cước trên trang này để tổng hợp.</p>`;
    charts.innerHTML = '<div class="chart-empty">Biểu đồ sẽ xuất hiện khi có hóa đơn.</div>';
    const ovEmpty = document.getElementById('ov-chart');
    if (ovEmpty) ovEmpty.innerHTML = '<div class="chart-empty">Biểu đồ sẽ xuất hiện khi có hóa đơn.</div>';
    return;
  }
  const utilityTotal = h => (Number(h.tienDien) || 0) + (Number(h.tienNuoc) || 0);
  const sum = rows.reduce((a, h) => a + utilityTotal(h), 0);
  const avg = Math.round(sum / n);
  const top = rows.reduce((a, b) => utilityTotal(b) > utilityTotal(a) ? b : a, rows[0]);
  const paidSum = rows.filter(isPaidInvoice).reduce((a, h) => a + utilityTotal(h), 0);
  kpis.innerHTML = `
    <div class="kpi"><div class="lbl">Số kỳ đã phát sinh</div><div class="val">${tenantHistoryTotal}</div><div class="sub">trên ${totalPages} trang</div></div>
    <div class="kpi"><div class="lbl">Trung bình mỗi kỳ</div><div class="val">${fmtMoney(avg)} đ</div><div class="sub">tính trên ${n} kỳ trang này</div></div>
    <div class="kpi"><div class="lbl">Kỳ cao nhất</div><div class="val">${fmtMoney(utilityTotal(top))} đ</div><div class="sub">${esc(fmtKyCuoc(top.kyCuoc))} · tính trên ${n} kỳ trang này</div></div>
    <div class="kpi green"><div class="lbl">Tổng đã nộp</div><div class="val">${fmtMoney(paidSum)} đ</div><div class="sub">chỉ kỳ đã thu · ${n} kỳ trang này</div></div>`;
  charts.innerHTML = '';
  charts.appendChild(buildTenantChart(rows));
  // Khe "Xu hướng cước" ở Tổng quan — cùng dữ liệu, dựng lại SVG (không di chuyển node).
  const ov = document.getElementById('ov-chart');
  if (ov) { ov.innerHTML = ''; ov.appendChild(buildTenantChart(rows)); }
}

function tenantUtilityRates() {
  const cs = tenantChiSo;
  const mode = String(cs?.hinhThucNuoc || '').toLowerCase();
  return {
    giaDien: Number(cs?.giaDien) > 0 ? Number(cs.giaDien) : 3500,
    giaNuoc: Number(cs?.giaNuoc) > 0 ? Number(cs.giaNuoc) : 12000,
    waterUnit: mode === 'nguoi' || mode === 'daunguoi' ? 'người' : 'm³'
  };
}

function renderTenantHistoryChart(rows = tenantHistoryRows) {
  const host = document.getElementById('tenant-history-chart');
  if (!host || !window.AppCharts) return;
  const visible = (rows || []).filter(row => Number.isFinite(Number(row.tongTien)));
  const label = visible.length ? `${visible.length} kỳ đang hiển thị` : 'Không có kỳ trong kết quả hiện tại';
  const scope = document.getElementById('tenant-history-scope');
  if (scope) scope.textContent = label;
  host.innerHTML = window.AppCharts.columns(visible.slice().sort((a, b) => String(a.kyCuoc).localeCompare(String(b.kyCuoc))).map(row => ({
    label: fmtKyCuoc(row.kyCuoc), values: [isPaidInvoice(row) ? Number(row.tongTien) : null, isPaidInvoice(row) ? null : Number(row.tongTien)]
  })), { series: [
    { label: 'Đã thanh toán', unit: 'đ', color: 'var(--green-dot)' },
    { label: 'Chưa thanh toán', unit: 'đ', color: 'var(--accent)' }
  ], line: 'total', legend: false, formatter: fmtMoney,
    axisFormatter: value => `${(value / 1000000).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}tr`,
    label: 'Tổng tiền theo kỳ đang hiển thị, đơn vị triệu đồng; đã thanh toán và chưa thanh toán', emptyText: 'Không có kỳ cước khớp bộ lọc hiện tại.' });
}

// ponytail: sản lượng ước tính theo đơn giá hiện tại; dùng chỉ số lịch sử khi server trả theo từng kỳ.
function buildTenantChart(rows) {
  const data = [...rows].sort((a, b) => String(a.kyCuoc).localeCompare(String(b.kyCuoc))).slice(-12);
  const { giaDien, giaNuoc, waterUnit } = tenantUtilityRates();
  const series = data.map(row => ({
    label: fmtKyCuoc(row.kyCuoc),
    values: [Math.max(0, Math.round((Number(row.tienDien) || 0) / giaDien)), Math.max(0, Math.round((Number(row.tienNuoc) || 0) / giaNuoc))]
  }));
  const wrapper = document.createElement('div');
  wrapper.innerHTML = window.AppCharts.columns(series, {
    series: [{ label: 'Điện', unit: 'kWh', color: '#1D4ED8' }, { label: 'Nước', unit: waterUnit, color: '#15803D' }],
    independent: true, legend: false, label: 'Sản lượng ước tính điện và nước theo kỳ; hai thang đo độc lập',
    emptyText: 'Biểu đồ sẽ xuất hiện khi có hóa đơn.'
  });
  const svg = wrapper.firstElementChild;
  if (svg) { svg.classList.add('bar-chart'); svg.setAttribute('aria-label', `Sản lượng ước tính của ${data.length} kỳ; điện kWh, nước ${waterUnit}; hai thang đo độc lập`); }
  return svg || wrapper;
}

let tenantCauHinh = null;
let tenantPaymentConfigError = false;

/**
 * Nạp cấu hình nhận tiền rồi vẽ khối QR chuyển khoản ở tab "Kỳ này".
 * Chưa cấu hình → ẩn khối QR, chỉ còn nút sao chép nội dung kỳ cước.
 */
async function loadPaymentConfig() {
  try {
    const cfg = await window.bridge.call('CAU_HINH_LAY', {});
    const bank = cfg?.tenNganHang ?? cfg?.nganHang;
    tenantCauHinh = bank && cfg.soTaiKhoan ? {
      nganHang: bank, soTaiKhoan: cfg.soTaiKhoan, chuTaiKhoan: cfg.chuTaiKhoan,
      templateQr: cfg.mauQr ?? cfg.templateQr
    } : null;
    tenantPaymentConfigError = false;
  } catch {
    tenantPaymentConfigError = true;
    tenantCauHinh = null;
  }
  renderPaymentBlock();
}

function hoaDonDangNo() {
  return tenantLatestInvoice && !isPaidInvoice(tenantLatestInvoice) ? tenantLatestInvoice : null;
}

function renderPaymentBlock() {
  const box = document.getElementById('pay-qr');
  if (!box) return;
  const cfg = tenantCauHinh;
  const hoaDon = hoaDonDangNo();
  const unavailable = tenantLoadError || tenantPaymentConfigError;
  const copy = document.getElementById('btn-copy-transfer');
  if (copy) copy.disabled = unavailable || !hoaDon;
  if (unavailable) {
    box.innerHTML = '<p class="pay-empty">Chưa tải được thông tin thanh toán. Kiểm tra kết nối và thử lại.</p>';
    return;
  }
  if (!hoaDon) {
    box.innerHTML = '<p class="pay-empty">Không có khoản cần thanh toán cho kỳ cước gần nhất.</p>';
    return;
  }
  if (!cfg) {
    box.innerHTML = '<p class="pay-empty">Chưa có tài khoản nhận tiền. Vui lòng liên hệ chủ trọ.</p>';
    return;
  }

  const qrImg = vietQrImageUrl(cfg, Number(hoaDon.tongTien) || 0, noiDungChuyenKhoan(hoaDon));
  const qrHtml = qrImg
    ? `<img class="pay-qr-img" src="${esc(qrImg)}" alt="Thẻ VietQR chuyển khoản ${esc(cfg.nganHang)}">`
    : '<p class="pay-empty">Không tạo được ảnh VietQR (kiểm tra ngân hàng và số tài khoản nhận tiền). Bạn vẫn có thể chuyển khoản theo thông tin bên dưới.</p>';
  box.innerHTML = `
    ${qrHtml}
    <div class="pay-info">
      <div class="pay-row"><span>Kỳ chuyển khoản</span><b>${esc(fmtKyCuoc(hoaDon.kyCuoc))}</b></div>
      <div class="pay-row"><span>Ngân hàng</span><b>${esc(cfg.nganHang)}</b></div>
      <div class="pay-row"><span>Số tài khoản</span><b class="mono">${esc(cfg.soTaiKhoan)}</b></div>
      <div class="pay-row"><span>Chủ tài khoản</span><b>${esc(cfg.chuTaiKhoan || '—')}</b></div>
      <div class="pay-row"><span>Số tiền</span><b class="amount">${fmtMoney(hoaDon.tongTien)} đ</b></div>
      <div class="pay-row"><span>Nội dung</span><b class="mono">${esc(noiDungChuyenKhoan(hoaDon))}</b></div>
      <p class="pay-hint">Quét mã bằng ứng dụng ngân hàng hoặc chuyển khoản đúng nội dung để chủ trọ đối chiếu.</p>
    </div>`;
  // Mất mạng thì ảnh VietQR không tải được — thay bằng lời nhắc, giữ thông tin chuyển khoản bên dưới.
  box.querySelector?.('.pay-qr-img')?.addEventListener('error', function () {
    this.outerHTML = '<p class="pay-empty">Không tải được ảnh VietQR. Bạn vẫn có thể chuyển khoản theo thông tin bên dưới.</p>';
  });
}

// Cùng mã hóa đơn với HoaDonService; nội dung cũ cần đối chiếu thủ công.
function noiDungChuyenKhoan(hoaDon) {
  return `THANHTOANHOADONNHATRO${hoaDon.id} ${hoaDon.kyCuoc}`;
}

/** Đối soát qua server; chỉ báo thành công khi DB đã thu đúng hóa đơn. */
async function kiemTraThanhToan() {
  const btn = document.getElementById('btn-kiem-tra');
  const note = document.getElementById('pay-check-note');
  if (btn?.disabled) return;
  const truoc = hoaDonDangNo()?.id ?? null;

  if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
  if (note) note.textContent = 'Đang kiểm tra...';
  try {
    let kq, providerError;
    try { kq = await window.bridge.call('HOA_DON_KIEM_TRA', {}); }
    catch (err) { providerError = err; }
    await loadTenantInvoices();
    if (tenantLoadError) throw new Error('Chưa tải được dữ liệu để xác nhận thanh toán.');
    const confirmed = truoc !== null && tenantLatestInvoice?.id === truoc && isPaidInvoice(tenantLatestInvoice);
    if (!confirmed && providerError) throw providerError;
    if (note) {
      note.textContent = confirmed
        ? 'Đã ghi nhận thanh toán. Cảm ơn bạn!'
        : 'Chưa có xác nhận thanh toán. ' + (kq?.thongBao || 'Nếu vừa chuyển khoản, vui lòng chờ ngân hàng đồng bộ rồi kiểm tra lại.');
    }
    if (confirmed) toast('Đã ghi nhận thanh toán.', 'ok');
  } catch (err) {
    if (note) note.textContent = 'Không kiểm tra được: ' + err.message;
    toast(err.message, 'err');
  } finally {
    if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  }
}

async function copyTransfer() {
  const target = tenantLoadError || tenantPaymentConfigError ? null : hoaDonDangNo();
  if (!target) {
    if (typeof toast === 'function') toast('Không có hóa đơn để sao chép', 'warn');
    return;
  }
  const line = `${noiDungChuyenKhoan(target)}: ${fmtMoney(target.tongTien)} đ`;
  const cfg = tenantCauHinh;
  const coCauHinh = !!cfg;
  const stk = coCauHinh ? `${cfg.nganHang} ${cfg.soTaiKhoan}${cfg.chuTaiKhoan ? ' — ' + cfg.chuTaiKhoan : ''}\n` : '';
  const hint = coCauHinh ? '' : ' (thông tin nhận tiền chưa cấu hình)';
  // hint phải vào clipboard: toast biến mất sau 4s, còn clipboard mới là thứ khách dán vào app ngân hàng.
  const text = `${stk}${line}${hint}`;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      if (typeof toast === 'function') toast(`Đã sao chép: ${line}${hint}`, 'ok');
    } else {
      if (typeof toast === 'function') toast(`Nội dung chuyển khoản: ${text}`, 'info');
    }
  } catch {
    if (typeof toast === 'function') toast(`Nội dung: ${text}`, 'info');
  }
}

// logout() khai báo ở shared/js/ui.js, tải trước file này.
document.addEventListener('DOMContentLoaded', () => {
  // auth.js điều hướng sang đây kèm ?u=<tên đã encode>.
  const params = new URLSearchParams(window.location.search);
  const name = params.get('u');
  if (name) {
    const card = document.getElementById('tname-card');
    if (card) card.textContent = name;
    const legacy = document.getElementById('tname');
    if (legacy) legacy.textContent = name;
    setText('tavatar', name.trim().split(/\s+/).slice(-2).map(part => part[0]).join('').toUpperCase());
  }
  switchTenantTab(params.get('tab') === 'history' ? 'history' : 'overview');
  wireTabKeys('tenantTabs', switchTenantTab);
  wireTabKeys('checkinTabs', switchCheckinTab);
  document.querySelectorAll('#tenantTabs [data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTenantTab(btn.dataset.tab));
  });
  document.querySelectorAll('#checkinTabs [data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchCheckinTab(btn.dataset.tab));
  });
  document.getElementById('qrFile')?.addEventListener('change', e => decodeQrFile(e.target));
  document.getElementById('btn-cam')?.addEventListener('click', () => toggleCamera());
  document.getElementById('qrPin')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); submitPin(); }
  });
  document.getElementById('qrPin')?.addEventListener('input', e => syncPinReady(e.target));
  document.getElementById('btnShowCheckin')?.addEventListener('click', () => showCheckinScreen(true));
  document.getElementById('btnTenantCheckinSubmit')?.addEventListener('click', submitPin);
  document.getElementById('btnTenantBookRoom')?.addEventListener('click', openTenantBooking);
  document.getElementById('btnBackToOverview')?.addEventListener('click', () => showCheckinScreen(false));
  document.getElementById('btnTenantReportIssue')?.addEventListener('click', openTenantReportIssueModal);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.getElementById('appModal')?.classList.contains('open')) {
      UIChrome.closeModal();
      document.getElementById('btnTenantReportIssue')?.focus();
    }
  });
  window.addEventListener('pagehide', stopCamera);
  loadTenantInvoices().then(resumeCameraAfterReload);
  // ponytail: tự động làm mới toàn trang mỗi 30s + khi quay lại cửa sổ — thay nút sync tay.
  startAutoRefresh(async () => {
    if (document.querySelector('.tenant-report-dialog[open]')) return;
    await loadTenantInvoices();
    if (tenantActiveTab === 'incidents' && tenantRoomId !== null) await loadTenantIncidents();
  }, 30000);
});

function openTenantReportIssueModal() {
  if (tenantRoomId === null) {
    UIChrome.showToast('Bạn chưa nhận phòng nên chưa thể báo sự cố.');
    return;
  }
  const trigger = document.activeElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'tenant-report-dialog';
  dialog.setAttribute('aria-labelledby', 'tenant-report-title');
  dialog.innerHTML = `
    <div class="tenant-card-heading">
      <h2 id="tenant-report-title">Báo sự cố phòng</h2>
      <button type="button" class="icon-btn" data-close aria-label="Đóng"><svg class="tenant-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
    </div>
    <p class="tenant-muted">Báo cáo sẽ xuất hiện trong danh sách sự cố của Quản lý khu và Chủ trọ.</p>
    <div class="field">
      <label for="kt-sc-mucDo">Mức độ ưu tiên</label>
      <select id="kt-sc-mucDo" class="select">
        <option value="Thap">Thấp</option>
        <option value="TrungBinh" selected>Trung bình</option>
        <option value="Cao">Cao</option>
        <option value="KhanCap">Khẩn cấp</option>
      </select>
    </div>
    <div aria-live="polite">
      <p class="tenant-report-emergency" id="kt-sc-khanCapHint" hidden>
        <strong>Quản lý khu hoặc Chủ trọ trực tiếp tiếp nhận.</strong> Nếu có cháy, gọi ngay 114.
        Khi có nguy hiểm tức thời, hãy gọi lực lượng cứu hộ hoặc cấp cứu phù hợp, không chờ phản hồi trong ứng dụng.
      </p>
    </div>
    <div class="field">
      <label for="kt-sc-moTa">Mô tả sự cố (bắt buộc)</label>
      <textarea id="kt-sc-moTa" class="textarea" rows="4" maxlength="1000" required
        aria-describedby="kt-sc-moTaError"
        placeholder="VD: Vòi nước bị rò rỉ, bóng đèn hỏng..."></textarea>
      <p class="tenant-field-error" id="kt-sc-moTaError" role="alert" hidden></p>
    </div>
    <div class="tenant-report-actions">
      <button type="button" class="btn btn-secondary btn-sm" data-close>Hủy</button>
      <button type="button" class="btn btn-primary btn-sm" id="kt-sc-submit">Gửi báo cáo</button>
    </div>`;
  document.body.appendChild(dialog);

  const mucDoEl = document.getElementById('kt-sc-mucDo');
  const moTaEl = document.getElementById('kt-sc-moTa');
  const errorEl = document.getElementById('kt-sc-moTaError');
  const hintEl = document.getElementById('kt-sc-khanCapHint');
  const submitBtn = document.getElementById('kt-sc-submit');
  const dismissButtons = dialog.querySelectorAll('[data-close]');
  const syncHint = () => { hintEl.hidden = mucDoEl.value !== 'KhanCap'; };
  mucDoEl.addEventListener('change', syncHint);
  syncHint();
  moTaEl.addEventListener('input', () => {
    errorEl.hidden = true;
    moTaEl.removeAttribute('aria-invalid');
  });

  dialog.addEventListener('close', () => { dialog.remove(); trigger?.focus(); });
  dialog.addEventListener('cancel', event => { if (submitBtn.disabled) event.preventDefault(); });
  dismissButtons.forEach(btn => btn.addEventListener('click', () => { if (!submitBtn.disabled) dialog.close(); }));
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    // Native modal makes the page inert, but Tab can still reach browser chrome at either end.
    const items = dialog.querySelectorAll('button:not(:disabled), select:not(:disabled), textarea');
    const first = items[0], last = items[items.length - 1];
    if (document.activeElement !== (event.shiftKey ? first : last)) return;
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  });

  const showError = message => {
    errorEl.textContent = message;
    errorEl.hidden = false;
    moTaEl.focus();
  };
  submitBtn.addEventListener('click', async () => {
    if (submitBtn.disabled) return;
    const mucDo = mucDoEl.value || 'TrungBinh';
    const moTa = moTaEl.value.trim();
    if (!moTa) {
      moTaEl.setAttribute('aria-invalid', 'true');
      showError('Vui lòng nhập mô tả sự cố.');
      return;
    }
    errorEl.hidden = true;
    moTaEl.readOnly = mucDoEl.disabled = submitBtn.disabled = true;
    dismissButtons.forEach(btn => { btn.disabled = true; });
    submitBtn.textContent = 'Đang gửi…';
    moTaEl.focus();
    try {
      await window.bridge.call('SU_CO_TAO', { mucDo, moTa });
    } catch (err) {
      moTaEl.readOnly = mucDoEl.disabled = submitBtn.disabled = false;
      dismissButtons.forEach(btn => { btn.disabled = false; });
      submitBtn.textContent = 'Gửi báo cáo';
      showError(`Không thể xác nhận báo cáo đã gửi: ${err.message}`);
      return;
    }
    dialog.close();
    UIChrome.showToast('Đã gửi báo cáo. Bạn có thể theo dõi trong Sự cố đã gửi.');
    await switchTenantTab('incidents');
  });
  dialog.showModal();
  moTaEl.focus();
}

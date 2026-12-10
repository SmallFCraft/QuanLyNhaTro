
function setRoleKpi(id, value) { const el = document.getElementById(id); if (el) el.textContent = String(value); }
// Lễ tân duyệt lịch, theo dõi kết quả và chuyển yêu cầu thuê.
let lichCache = null;
let _lichLoc = 'can';
let lichRequest = 0;

const LICH_TAG = {
  ChoDuyet:  ['Chờ duyệt', 'pill-amber'],
  DaDuyet:   ['Đã duyệt', 'pill-green'],
  TuChoi:    ['Đã từ chối', 'pill-red'],
  DangLam:   ['Đang xem phòng', 'pill-green'],
  HoanThanh: ['Đã xem phòng', 'pill-gray']
};

let _activeTab = 'schedule';

function loadLeTanTab(key) {
  _activeTab = key;
  document.getElementById('pane-schedule').hidden = key !== 'schedule';
  document.getElementById('pane-incidents').hidden = key !== 'incidents';
  document.getElementById('pane-billing').hidden = key !== 'billing';
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === key));
  if (key === 'schedule') { document.getElementById('ptitle').textContent = 'Lịch kiểm tra phòng'; return napLich(); }
  else if (key === 'incidents') return napSuCo();
  else if (key === 'billing') return loadInvoices();
}

async function napLich() {
  const request = ++lichRequest;
  const refresh = document.getElementById('refresh-lich');
  if (refresh) refresh.disabled = true;
  try {
    const lich = (await window.bridge.call('LICH_KIEM_TRA_LAY', {})) || [];
    if (request !== lichRequest) return;
    lichCache = lich;
    setRoleKpi('roleKpiPrimary', lich.filter(l => l.trangThai === 'ChoDuyet').length);
    setRoleKpi('roleKpiAssigned', lich.filter(l => l.trangThai === 'DaDuyet' || l.trangThai === 'DangLam').length);
    renderLich();
  } catch (error) {
    if (request !== lichRequest) return;
    lichCache = null;
    setRoleKpi('roleKpiPrimary', '—');
    setRoleKpi('roleKpiAssigned', '—');
    const cnt = document.getElementById('cnt-lich');
    if (cnt) cnt.textContent = '\u2014';
    const el = document.getElementById('ltab-lich');
    if (el) el.innerHTML = `<p class="lich-message" role="alert">Không tải được lịch: ${esc(error.message)}. Bấm Làm mới để thử lại.</p>`;
  } finally {
    if (request === lichRequest && refresh) refresh.disabled = false;
  }
}

function canXuLy(l) {
  return l.trangThai === 'ChoDuyet' || (l.trangThai === 'HoanThanh' && !l.daChuyenThue);
}

function lichRow(l) {
  const id = Number(l.id);
  const bookingId = Number(l.datLichId);
  const room = esc(`${l.tenKhu || 'Chưa rõ khu'} / ${l.soPhong || '\u2014'}`);
  const time = l.thoiGian ? new Date(l.thoiGian) : new Date(NaN);
  const pad = n => String(n).padStart(2, '0');
  const when = isNaN(time) ? '\u2014' : `<time datetime="${time.toISOString()}" title="${time.getFullYear()}">${pad(time.getDate())}/${pad(time.getMonth() + 1)} · ${pad(time.getHours())}:${pad(time.getMinutes())}</time>`;
  const [label, tag] = l.trangThai === 'HoanThanh' && l.daChuyenThue
    ? ['Đã chuyển quản lý', 'pill-green'] : LICH_TAG[l.trangThai] || ['Chưa rõ', 'pill-gray'];
  const lyDo = l.trangThai === 'TuChoi' ? l.lyDoTuChoi : '';
  const ketQua = l.trangThai === 'HoanThanh' && !l.daChuyenThue ? l.ketQua : '';
  const primary = (handler, copy) => `<button type="button" class="btn btn-primary btn-sm" onclick="${handler}">${copy}</button>`;
  let action = '', reject = '';
  if (l.trangThai === 'ChoDuyet') {
    action = primary(`duyetLich(${id})`, 'Duyệt');
    reject = 'Từ chối';
  } else if (l.trangThai === 'DaDuyet') {
    reject = 'Từ chối lịch';

  } else if (l.trangThai === 'HoanThanh') {
    if (!l.daChuyenThue) {
      if (bookingId > 0) action = primary(`chuyenThue(${bookingId})`, 'Chuyển quản lý');
      reject = 'Từ chối khách';
    } else if (!l.daXacNhan && bookingId > 0) {
      action = primary(`doiChieu(${bookingId})`, 'Đối chiếu CCCD');
    }
  }
  const more = reject ? `<details class="lich-more" name="lich-more">
    <summary aria-label="Thao tác khác · ${room} · ${esc(l.hoTen)}"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg></summary>
    <button type="button" class="btn btn-reject btn-sm" onclick="moNhanh(this); tuChoiLich(${id})">${reject}</button>
  </details>` : '';
  return `<tr>
    <td data-label="Phòng"><div><strong>${esc(l.soPhong || '\u2014')}</strong><small>${esc(l.tenKhu)}</small></div></td>
    <td data-label="Khách"><div><strong>${esc(l.hoTen || '\u2014')}</strong>${l.soDienThoai ? `<small class="tabular">${esc(l.soDienThoai)}</small>` : ''}${l.email ? `<small>${esc(l.email)}</small>` : ''}${lyDo ? `<small class="lich-note">Lý do từ chối: ${esc(lyDo)}</small>` : ''}${ketQua ? `<small class="lich-note">Kết quả: ${esc(ketQua)}</small>` : ''}</div></td>
    <td data-label="Thời gian"><span class="tabular">${when}</span></td>
    <td data-label="Trạng thái"><span class="pill ${tag}">${label}</span></td>
    <td data-label="Phụ trách"><div>${l.nhanVienTen ? esc(l.nhanVienTen) : l.trangThai === 'DaDuyet' ? 'Chờ quản lý phân công' : '—'}</div></td>
    <td data-label="Thao tác"><div class="lich-actions">${action || more ? action + more : '\u2014'}</div></td>
  </tr>`;
}

function renderLich() {
  const el = document.getElementById('ltab-lich');
  if (!el || !lichCache) return;
  const cnt = document.getElementById('cnt-lich');
  if (cnt) cnt.textContent = lichCache.filter(canXuLy).length;
  const rows = lichCache.filter(l => _lichLoc === 'can' ? canXuLy(l) : _lichLoc === 'tong' || l.trangThai === _lichLoc);
  el.innerHTML = rows.length ? `<table class="data-table lich-table" aria-labelledby="ptitle">
    <thead><tr>${['Phòng', 'Khách', 'Thời gian', 'Trạng thái', 'Phụ trách', 'Thao tác'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(lichRow).join('')}</tbody>
  </table>` : `<p class="lich-message" role="status">${_lichLoc === 'can' ? 'Không có lịch cần xử lý.' : 'Không có lịch trong bộ lọc này.'}</p>`;
}

function locLich(filter) {
  _lichLoc = filter;
  document.querySelectorAll('#ltab-loc button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lich === filter)));
  renderLich();
}

function moNhanh(button) {
  const details = button.closest('details');
  details.open = false;
  details.querySelector('summary').focus();
}

async function duyetLich(id) {
  try {
    await window.bridge.call('LICH_KIEM_TRA_DUYET', { lichId: id });
    toast('Đã duyệt lịch và chuyển quản lý phân công.', 'ok');
    await napLich();
  } catch (err) { toast(err.message, 'err'); }
}

async function tuChoiLich(id) {
  openModal({
    title: 'Từ chối lịch xem phòng',
    submitLabel: 'Từ chối lịch',
    fields: [{ name: 'lyDo', label: 'Lý do từ chối', type: 'text', required: true, maxlength: 500, placeholder: 'VD: phòng đã được giữ, khung giờ bận…' }],
    onSubmit: async v => {
      const lyDo = v.lyDo?.trim();
      if (!lyDo) throw new Error('Vui lòng nhập lý do từ chối.');
      if (lyDo.length > 500) throw new Error('Lý do tối đa 500 ký tự.');
      await window.bridge.call('LICH_KIEM_TRA_TU_CHOI', { lichId: id, lyDo });
      toast('Đã từ chối lịch.', 'ok');
      await napLich();
    }
  });
}

function doiChieu(datLichId) {
  openModal({
    title: 'Đối chiếu CCCD / tài khoản',
    description: 'Đối chiếu CCCD trực tiếp với người thuê và tài khoản đã đăng ký; không ghép theo số điện thoại.',
    fields: [{ name: 'cccd', label: 'CCCD (12 chữ số)', required: true, minlength: 12, maxlength: 12, pattern: '[0-9]{12}', title: 'CCCD phải gồm đúng 12 chữ số.' }],
    onSubmit: async v => {
      const cccd = v.cccd?.trim();
      if (!/^\d{12}$/.test(cccd || '')) throw new Error('CCCD phải đủ 12 chữ số.');
      await window.bridge.call('DAT_LICH_XAC_NHAN', { datLichId, cccd });
      toast('Đã xác nhận danh tính người thuê.', 'ok');
      await napLich();
    }
  });
}

/** Chuyển yêu cầu thuê cho quản lý sau khi nhân viên ghi nhận khách xem phòng xong. */
async function chuyenThue(datLichId) {
  if (!await confirmDialog('Khách đã xem phòng xong và đồng ý thuê phòng này?', 'Chuyển yêu cầu thuê cho quản lý')) return;
  try {
    await window.bridge.call('DAT_LICH_CHUYEN_THUE', { datLichId });
    toast('Đã chuyển yêu cầu cho quản lý.', 'ok');
    await napLich();
  } catch (err) { toast(err.message, 'err'); }
}

async function napSuCo() {
  const el = document.getElementById('incident-body');
  if (!el) return;
  try {
    const rows = await window.bridge.call('SU_CO_LAY_THEO_KHU', {}) || [];
    setRoleKpi('roleKpiIncidents', rows.filter(s => s.trangThai === 'Moi' || s.trangThai === 'DangXuLy').length);
    el.innerHTML = rows.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Phòng</th><th>Mức độ</th><th>Mô tả</th><th>Trạng thái</th></tr></thead><tbody>${rows.map(s => `<tr><td>${s.tenKhuTro ? `${esc(s.tenKhuTro)} / ` : ''}${esc(s.soPhong || '—')}</td><td>${esc(({ Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' })[s.mucDo] || 'Chưa xác định')}</td><td>${esc(s.moTa || '')}${s.taoLuc ? `<p class="helper-text">Gửi lúc ${esc(s.taoLuc)}</p>` : ''}</td><td>${esc(({ Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' })[s.trangThai] || 'Chưa xác định')}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="helper-text">Chưa có sự cố nào trong khu.</p>';
  } catch (err) {
    setRoleKpi('roleKpiIncidents', '—');
    // Xóa bảng cũ trước khi báo lỗi: trạng thái cũ không được trông như đang mới.
    el.innerHTML = `<p role="status">Không tải được sự cố: ${esc(err.message)}. <button type="button" class="btn btn-outline btn-sm" onclick="napSuCo()">Thử lại</button></p>`;
    toast(err.message, 'err');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const hoTen = new URLSearchParams(window.location.search).get('u');
  if (hoTen) document.getElementById('pname').textContent = hoTen;
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b =>
    b.addEventListener('click', () => loadLeTanTab(b.dataset.tab)));
  document.getElementById('ltab-loc').addEventListener('click', event => {
    const filter = event.target.closest('button[data-lich]');
    if (filter) locLich(filter.dataset.lich);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('#ltab-lich details')) {
      document.querySelectorAll('#ltab-lich details[open]').forEach(details => { details.open = false; });
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') document.querySelectorAll('#ltab-lich details[open]').forEach(details => moNhanh(details.querySelector('summary')));
  });
  loadLeTanTab('schedule');
  napSuCo();
  startAutoRefresh(() => _activeTab === 'incidents' ? napSuCo() : undefined, 30000);
});

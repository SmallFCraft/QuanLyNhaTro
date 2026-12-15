
function setRoleKpi(id, value) { const el = document.getElementById(id); if (el) el.textContent = String(value); }
// Chỉ giữ trang hiện tại để đối chiếu khách và phòng khi mở hộp thoại.
let _lichTrang = [];
let _lichLoc = 'can';

const LICH_TAG = {
  ChoDuyet:  ['Chờ xác nhận', 'pill-amber'],
  DaDuyet:   ['Đã xác nhận', 'pill-green'],
  TuChoi:    ['Đã từ chối', 'pill-red'],
  DangLam:   ['Đang xem phòng', 'pill-green'],
  HoanThanh: ['Đã xem phòng', 'pill-gray'],
  ChoPhanHoi: ['Chờ phản hồi', 'pill-amber'],
  KhongThue: ['Khách không thuê', 'pill-gray'],
  DaChuyen: ['Đã chuyển quản lý', 'pill-green']
};

let _activeTab = 'schedule';

function loadLeTanTab(key) {
  _activeTab = key;
  document.getElementById('pane-schedule').hidden = key !== 'schedule';
  document.getElementById('pane-incidents').hidden = key !== 'incidents';
  document.getElementById('pane-billing').hidden = key !== 'billing';
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === key));
  if (key === 'schedule') return napLich();
  else if (key === 'incidents') return napSuCo();
  else if (key === 'billing') return loadInvoices();
}

async function napLich() {
  const el = document.getElementById('ltab-lich');
  if (!el) return;
  let body = el.querySelector('tbody');
  const existing = window.AppTables.get(body);
  if (existing) return existing.refresh(true);
  el.innerHTML = `<div class="table-wrap"><table class="data-table lich-table" aria-labelledby="ptitle">
    <thead><tr>${['Phòng', 'Khách', 'Thời gian', 'Trạng thái', 'Thao tác'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
  body = el.querySelector('tbody');
  window.AppTables.rows(body, {
    action: 'LICH_KIEM_TRA_LAY', topics: ['tasks', 'bookings', 'permissions'],
    keys: ['soPhong', 'hoTen', 'thoiGian', 'trangThai', ''], row: lichRow,
    filters: () => ['ChoPhanHoi', 'KhongThue'].includes(_lichLoc)
      ? { actionable: false, trangThai: 'HoanThanh', nhuCauThue: _lichLoc }
      : { actionable: _lichLoc === 'can', trangThai: ['can', 'tong'].includes(_lichLoc) ? '' : _lichLoc },
    onData: result => {
      _lichTrang = result.data || [];
      setRoleKpi('waitingCount', result.summary?.waiting ?? '—');
      setRoleKpi('cnt-lich', result.summary?.actionable ?? '—');
      setRoleKpi('roleKpiPrimary', result.summary?.pending ?? '—');
      setRoleKpi('roleKpiAssigned', result.summary?.assigned ?? '—');
    },
    onError: () => {
      _lichTrang = [];
      ['cnt-lich', 'roleKpiPrimary', 'roleKpiAssigned', 'waitingCount'].forEach(id => setRoleKpi(id, '—'));
      body.querySelectorAll('button').forEach(button => { button.disabled = true; });
    }
  });
}

function lichRow(l) {
  const id = Number(l.id);
  const bookingId = Number(l.datLichId);
  const time = l.thoiGian ? new Date(l.thoiGian) : new Date(NaN);
  const pad = n => String(n).padStart(2, '0');
  const when = isNaN(time) ? '\u2014' : `<time datetime="${time.toISOString()}" title="${time.getFullYear()}">${pad(time.getDate())}/${pad(time.getMonth() + 1)} · ${pad(time.getHours())}:${pad(time.getMinutes())}</time>`;
  const viewed = l.trangThai === 'HoanThanh';
  const stage = viewed ? (l.daChuyenThue ? 'DaChuyen' : l.nhuCauThue || 'HoanThanh') : l.trangThai;
  const [label, tag] = LICH_TAG[stage] || ['Chưa rõ', 'pill-gray'];
  const lyDo = l.trangThai === 'TuChoi' ? l.lyDoTuChoi : '';
  const ketQua = viewed ? l.ketQua : '';
  let action = '';
  if (l.trangThai === 'ChoDuyet') {
    action = `<button type="button" class="btn btn-primary btn-sm" onclick="duyetLich(${id})">Xác nhận lịch</button>` +
      `<button type="button" class="btn btn-reject btn-sm" onclick="tuChoiLich(${id})">Từ chối lịch</button>`;
  } else if (viewed && bookingId > 0 && !l.daXacNhan && !l.hopDongId && ['HoanThanh', 'ChoPhanHoi'].includes(stage)) {
    const text = stage === 'ChoPhanHoi' ? 'Cập nhật nhu cầu' : 'Ghi nhận nhu cầu';
    action = `<button type="button" class="btn btn-primary btn-sm" onclick="ghiNhanNhuCau(${bookingId})">${text}</button>`;
  }
  return `<tr>
    <td data-label="Phòng"><div><strong>${esc(l.soPhong || '\u2014')}</strong><small>${esc(l.tenKhu)}</small></div></td>
    <td data-label="Khách"><div><strong>${esc(l.hoTen || '\u2014')}</strong>${l.soDienThoai ? `<small class="tabular">${esc(l.soDienThoai)}</small>` : ''}${l.email ? `<small>${esc(l.email)}</small>` : ''}${lyDo ? `<small class="lich-note">Lý do từ chối: ${esc(lyDo)}</small>` : ''}${ketQua ? `<small class="lich-note">Kết quả: ${esc(ketQua)}</small>` : ''}</div></td>
    <td data-label="Thời gian"><span class="tabular">${when}</span></td>
    <td data-label="Trạng thái"><span class="pill ${tag}">${label}</span></td>
    <td data-label="Thao tác"><div class="lich-actions">${action || '—'}</div></td>
  </tr>`;
}

function locLich(filter) {
  _lichLoc = filter;
  document.querySelectorAll('#ltab-loc button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lich === filter)));
  return window.AppTables.get(document.getElementById('ltab-lich')?.querySelector('tbody'))?.reload();
}

async function duyetLich(id) {
  try {
    await window.bridge.call('LICH_KIEM_TRA_DUYET', { lichId: id });
    toast('Đã xác nhận lịch. Quản lý sẽ phân công người dẫn xem.', 'ok');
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

function ghiNhanNhuCau(datLichId) {
  const row = _lichTrang.find(l => Number(l.datLichId) === datLichId);
  if (!row || row.trangThai !== 'HoanThanh' || row.daChuyenThue || row.nhuCauThue === 'KhongThue')
    return toast('Lịch đã thay đổi. Vui lòng tải lại.', 'err');
  const waiting = row.nhuCauThue === 'ChoPhanHoi';
  const options = [
    { value: '', label: 'Chọn quyết định của khách' },
    { value: 'DongYThue', label: 'Đồng ý thuê — chuyển quản lý' },
    ...waiting ? [] : [{ value: 'ChoPhanHoi', label: 'Chờ phản hồi — cập nhật sau' }],
    { value: 'KhongThue', label: 'Khách không thuê — kết thúc lịch' }
  ];
  openModal({
    title: waiting ? 'Cập nhật nhu cầu thuê' : 'Ghi nhận nhu cầu thuê',
    description: [row.hoTen, row.soPhong && `Phòng ${row.soPhong}`, row.tenKhu].filter(Boolean).join(' · '),
    fields: [{ name: 'nhuCauThue', label: 'Sau khi xem phòng, khách quyết định thế nào?', type: 'select', required: true, options }],
    submitLabel: 'Xác nhận lựa chọn',
    onSubmit: async ({ nhuCauThue }) => {
      if (!nhuCauThue || !options.some(o => o.value === nhuCauThue)) throw new Error('Vui lòng chọn quyết định của khách.');
      if (nhuCauThue === 'DongYThue') {
        await window.bridge.call('DAT_LICH_CHUYEN_THUE', { datLichId });
        toast('Đã chuyển yêu cầu thuê cho quản lý.', 'ok');
      } else {
        await window.bridge.call('DAT_LICH_NHU_CAU', { datLichId, nhuCauThue });
        toast(nhuCauThue === 'ChoPhanHoi' ? 'Đang chờ khách phản hồi.' : 'Đã kết thúc lịch. Khách không thuê.', 'ok');
      }
      await napLich();
    }
  });
}

async function napSuCo() {
  const el = document.getElementById('incident-body');
  if (!el) return;
  let body = el.querySelector('tbody');
  const existing = window.AppTables.get(body);
  if (existing) return existing.refresh(true);
  el.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr>${['Phòng', 'Mức độ', 'Mô tả', 'Trạng thái'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
  body = el.querySelector('tbody');
  window.AppTables.rows(body, {
    action: 'SU_CO_LAY_THEO_KHU', topics: ['incidents'],
    keys: ['soPhong', 'mucDo', 'moTa', 'trangThai'], row: receptionIncidentRow,
    onData: result => setRoleKpi('roleKpiIncidents', result.summary?.open ?? '—'),
    onError: () => setRoleKpi('roleKpiIncidents', '—')
  });
}

function receptionIncidentRow(s) {
  return `<tr><td>${s.tenKhuTro ? `${esc(s.tenKhuTro)} / ` : ''}${esc(s.soPhong || '—')}</td>
    <td>${esc(({ Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' })[s.mucDo] || 'Chưa xác định')}</td>
    <td>${esc(s.moTa || '')}${s.taoLuc ? `<p class="helper-text">Gửi lúc ${esc(s.taoLuc)}</p>` : ''}</td>
    <td>${esc(({ Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' })[s.trangThai] || 'Chưa xác định')}</td></tr>`;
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
  loadLeTanTab('schedule');
  napSuCo();
  startAutoRefresh(() => _activeTab === 'incidents' ? napSuCo() : undefined, 30000);
});

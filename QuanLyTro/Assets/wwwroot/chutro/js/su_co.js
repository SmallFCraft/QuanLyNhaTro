function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// Sự cố: xem theo khu + cập nhật trạng thái (SU_CO_LAY_THEO_KHU / SU_CO_CAP_NHAT_TRANG_THAI).
let _incidents = [];
let _incidentSites = [];

async function loadIncidents() {
  const [incidents, sites] = await Promise.all([
    window.bridge.call('SU_CO_LAY_THEO_KHU', {}),
    window.bridge.call('KHU_TRO_LAY_TAT_CA', {})
  ]);
  _incidents = incidents || [];
  _incidentSites = sites || [];
  const khuSel = document.getElementById('incident-khu');
  if (khuSel) {
    const current = khuSel.value;
    khuSel.innerHTML = '<option value="">Tất cả khu</option>' +
      _incidentSites.map(s => `<option value="${s.id}">${escapeHtml(s.tenKhuTro)}</option>`).join('');
    khuSel.value = current;
  }
  renderIncidents();
}

function incidentStatusLabel(t) {
  return { Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' }[t] || t;
}
function incidentMucDoLabel(m) {
  return { Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' }[m] || m;
}

function renderIncidents() {
  const body = document.getElementById('incident-body');
  if (!body) return;
  const canAct = document.body?.dataset.role !== 'ChuTro';
  const khu = document.getElementById('incident-khu')?.value || '';
  const tt = document.getElementById('incident-trangthai')?.value || '';
  const q = (document.getElementById('incident-search')?.value || '').trim().toLowerCase();
  const rows = _incidents.filter(i => {
    const hay = `${i.tenKhuTro || ''} ${i.soPhong || i.phongId || ''} ${i.moTa || ''} ${i.tenNguoiBao || ''}`.toLowerCase();
    return (!khu || String(i.khuTroId) === khu) &&
      (!tt || i.trangThai === tt) &&
      (!q || hay.includes(q));
  });
  if (!rows.length) { body.innerHTML = `<tr><td colspan="${canAct ? 8 : 7}">Không có sự cố.</td></tr>`; return; }
  const mucDoTag = { KhanCap: 'bad', Cao: 'warn', TrungBinh: '', Thap: '' };
  body.innerHTML = rows.map(i => `<tr>
    <td>${escapeHtml(i.tenKhuTro || '—')}</td>
    <td>${escapeHtml(i.soPhong || i.phongId || '')}</td>
    <td><span class="tag ${mucDoTag[i.mucDo] || ''}">${incidentMucDoLabel(i.mucDo)}</span></td>
    <td>${escapeHtml(i.moTa)}</td>
    <td>${escapeHtml(i.tenNguoiBao || '')}</td>
    <td class="mono">${escapeHtml(fmtDate(i.taoLuc))}</td>
    <td>${incidentStatusLabel(i.trangThai)}${i.ketQua ? `<div class="muted">${escapeHtml(i.ketQua)}</div>` : ''}</td>
    ${canAct ? `<td>${i.trangThai !== 'DaXuLy' ? `<button class="btn btn-outline btn-sm" onclick="updateIncident(${i.id}, '${i.trangThai}')">${i.trangThai === 'Moi' ? 'Tiếp nhận' : 'Hoàn tất'}</button>` : ''}</td>` : ''}
  </tr>`).join('');
}

function updateIncident(id, current) {
  const next = current === 'Moi' ? 'DangXuLy' : 'DaXuLy';
  if (next !== 'DaXuLy') return sendIncidentStatus(id, next, '');
  // Màn "Kết quả xử lý" dùng modal của shell thay cho prompt() của trình duyệt.
  UIChrome.openModal('Hoàn tất sự cố', `
    <div class="field">
      <label for="incident-ketqua">Kết quả xử lý (tùy chọn)</label>
      <textarea id="incident-ketqua" class="inp" rows="3" maxlength="1000"></textarea>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
      <button type="button" class="btn btn-secondary btn-sm" id="incident-cancel">Hủy</button>
      <button type="button" class="btn btn-primary btn-sm" id="incident-ok" data-validate-submit>Xác nhận</button>
    </div>`);
  document.getElementById('incident-cancel')?.addEventListener('click', () => UIChrome.closeModal());
  document.getElementById('incident-ok')?.addEventListener('click', async () => {
    const button = document.getElementById('incident-ok');
    if (button.disabled) return;
    const ketQua = (document.getElementById('incident-ketqua')?.value || '').trim();
    if (ketQua.length > 1000) return toast('Kết quả tối đa 1000 ký tự.', 'err');
    button.disabled = true;
    try { await sendIncidentStatus(id, next, ketQua); }
    finally { button.disabled = false; }
  });
}

async function sendIncidentStatus(id, next, ketQua) {
  try {
    await window.bridge.call('SU_CO_CAP_NHAT_TRANG_THAI', { suCoId: id, trangThai: next, ketQua: ketQua || undefined });
    if (next === 'DaXuLy') UIChrome.closeModal();
    toast(next === 'DangXuLy' ? 'Đã tiếp nhận sự cố.' : 'Đã hoàn tất sự cố.', 'ok');
    await loadIncidents();
  } catch (e) { toast('Lỗi: ' + e.message, 'err'); }
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('incident-search')?.addEventListener('input', renderIncidents);
  document.getElementById('incident-khu')?.addEventListener('change', renderIncidents);
  document.getElementById('incident-trangthai')?.addEventListener('change', renderIncidents);
});
window.loadIncidents = loadIncidents;

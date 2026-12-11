function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// Sự cố: xem theo khu + cập nhật trạng thái (SU_CO_LAY_THEO_KHU / SU_CO_CAP_NHAT_TRANG_THAI).
let _incidentSites = [];

async function loadIncidents() {
  const body = document.getElementById('incident-body');
  if (!body) return;
  const existing = window.AppTables.get(body);
  if (existing) return existing.refresh(true);
  _incidentSites = await window.bridge.call('KHU_TRO_LAY_TAT_CA', {}) || [];
  const khuSel = document.getElementById('incident-khu');
  if (khuSel) {
    const current = khuSel.value;
    khuSel.innerHTML = '<option value="">Tất cả khu</option>' +
      _incidentSites.map(s => `<option value="${s.id}">${escapeHtml(s.tenKhuTro)}</option>`).join('');
    khuSel.value = current;
  }
  const canAct = document.body?.dataset.role !== 'ChuTro';
  const handle = window.AppTables.rows(body, {
    action: 'SU_CO_LAY_THEO_KHU', topics: ['incidents', 'rooms'], search: false,
    keys: ['tenKhuTro', 'soPhong', 'mucDo', 'moTa', 'tenNguoiBao', 'taoLuc', 'trangThai', ...(canAct ? [''] : [])],
    filters: () => ({ khuTroId: document.getElementById('incident-khu')?.value || null,
      trangThai: document.getElementById('incident-trangthai')?.value || null,
      search: document.getElementById('incident-search')?.value.trim() || '' }),
    row: i => incidentRow(i, canAct)
  });
  window.AppTables.bind(handle, ['#incident-khu', '#incident-trangthai', '#incident-search']);
}

function incidentRow(i, canAct) {
  const mucDoTag = { KhanCap: 'bad', Cao: 'warn', TrungBinh: '', Thap: '' };
  return `<tr data-id="${Number(i.id)}">
    <td>${escapeHtml(i.tenKhuTro || '—')}</td><td>${escapeHtml(i.soPhong || i.phongId || '')}</td>
    <td><span class="tag ${mucDoTag[i.mucDo] || ''}">${incidentMucDoLabel(i.mucDo)}</span></td>
    <td>${escapeHtml(i.moTa)}</td><td>${escapeHtml(i.tenNguoiBao || '')}</td>
    <td class="mono">${escapeHtml(fmtDate(i.taoLuc))}</td>
    <td>${incidentStatusLabel(i.trangThai)}${i.ketQua ? `<div class="muted">${escapeHtml(i.ketQua)}</div>` : ''}</td>
    ${canAct ? `<td>${i.trangThai !== 'DaXuLy' ? `<button class="btn btn-outline btn-sm" onclick="updateIncident(${Number(i.id)}, '${escapeHtml(i.trangThai)}')">${i.trangThai === 'Moi' ? 'Tiếp nhận' : 'Hoàn tất'}</button>` : ''}</td>` : ''}
  </tr>`;
}

function incidentStatusLabel(t) {
  return { Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' }[t] || t;
}
function incidentMucDoLabel(m) {
  return { Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' }[m] || m;
}

function renderIncidents() {
  window.AppTables.get(document.getElementById("incident-body"))?.reload();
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

window.loadIncidents = loadIncidents;

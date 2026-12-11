
function setRoleKpi(id, value) { const el = document.getElementById(id); if (el) el.textContent = String(value); }
// Nhân viên theo dõi phòng phụ trách, xử lý sự cố và thực hiện nghiệp vụ điện nước/hóa đơn.

let _activeTab = 'tasks';

function loadNhanVienTab(key) {
  _activeTab = key;
  document.getElementById('pane-tasks').hidden = key !== 'tasks';
  document.getElementById('pane-incidents').hidden = key !== 'incidents';
  document.getElementById('pane-billing').hidden = key !== 'billing';
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === key));
  if (key === 'tasks') { document.getElementById('ptitle').textContent = 'Việc được giao'; return napViec(); }
  else if (key === 'incidents') return napSuCo();
  else if (key === 'billing') return loadInvoices();
}

async function napViec() {
  const el = document.getElementById('ntab-viec');
  if (!el) return;
  let body = el.querySelector('tbody');
  const existing = window.AppTables.get(body);
  if (existing) return existing.refresh(true);
  el.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr>${['Phòng', 'Khách', 'Lịch hẹn', 'Trạng thái', 'Kết quả', 'Thao tác'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
  body = el.querySelector('tbody');
  window.AppTables.rows(body, {
    action: 'LICH_KIEM_TRA_CUA_TOI', topics: ['tasks', 'bookings', 'permissions'],
    keys: ['soPhong', 'hoTen', 'thoiGian', 'trangThai', 'ketQua', ''], row: taskRow,
    onData: result => {
      setRoleKpi('roleKpiPrimary', result.recordsTotal);
      setRoleKpi('cnt-viec', result.recordsTotal);
    },
    onError: () => {
      setRoleKpi('roleKpiPrimary', '—');
      setRoleKpi('cnt-viec', '—');
      body.querySelectorAll('button').forEach(button => { button.disabled = true; });
    }
  });
}

function taskRow(v) {
  const labels = { DaDuyet: 'Chờ nhận việc', DangLam: 'Đang xem phòng', HoanThanh: 'Đã xem phòng', TuChoi: 'Đã từ chối' };
  return `<tr>
    <td>${esc(v.tenKhu)} / <b>${esc(v.soPhong)}</b></td>
    <td>${esc(v.hoTen || '—')}${v.soDienThoai ? `<br>${esc(v.soDienThoai)}` : ''}</td>
    <td>${esc(fmtDate(v.thoiGian))}</td><td>${esc(labels[v.trangThai] || v.trangThai || 'Phụ trách kỹ thuật')}</td>
    <td>${esc(v.ketQua || '—')}</td><td>${v.trangThai === 'DaDuyet'
      ? `<button type="button" class="btn btn-primary btn-sm" onclick="nhanViec(${Number(v.id)}, this)">Nhận việc dẫn xem</button>`
      : v.trangThai === 'DangLam' ? `<button type="button" class="btn btn-primary btn-sm" onclick="hoanThanhViec(${Number(v.id)})">Ghi nhận kết quả</button>` : '—'}</td>
  </tr>`;
}

async function nhanViec(lichId, button) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await window.bridge.call('LICH_KIEM_TRA_NHAN_VIEC', { lichId });
    toast('Đã nhận việc dẫn khách xem phòng.', 'ok');
    await napViec();
  } catch (err) { toast(err.message, 'err'); }
  finally { if (button) button.disabled = false; }
}

function hoanThanhViec(lichId) {
  openModal({ title: 'Ghi nhận kết quả buổi xem phòng', submitLabel: 'Lưu kết quả',
    fields: [{ name: 'ketQua', label: 'Kết quả buổi xem', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async values => {
      const ketQua = values.ketQua?.trim();
      if (!ketQua) throw new Error('Vui lòng nhập kết quả buổi xem.');
      if (ketQua.length > 1000) throw new Error('Kết quả tối đa 1000 ký tự.');
      await window.bridge.call('LICH_KIEM_TRA_HOAN_THANH', { lichId, ketQua });
      toast('Đã ghi nhận kết quả.', 'ok');
      await napViec();
    }
  });
}

async function napSuCo() {
  const el = document.getElementById('incident-body');
  if (!el) return;
  let body = el.querySelector('tbody');
  const existing = window.AppTables.get(body);
  if (existing) return existing.refresh(true);
  el.innerHTML = `<div class="table-wrap"><table class="data-table staff-incident-table"><thead><tr>${['Phòng', 'Mức độ', 'Mô tả', 'Trạng thái', 'Kết quả xử lý', 'Thao tác'].map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
  body = el.querySelector('tbody');
  window.AppTables.rows(body, {
    action: 'SU_CO_LAY_THEO_KHU', topics: ['incidents', 'permissions'],
    keys: ['soPhong', 'mucDo', 'moTa', 'trangThai', 'ketQua', ''], row: staffIncidentRow,
    onData: result => setRoleKpi('roleKpiIncidents', result.summary?.open ?? '—'),
    onError: () => {
      setRoleKpi('roleKpiIncidents', '—');
      body.querySelectorAll('button').forEach(button => { button.disabled = true; });
    }
  });
}

function staffIncidentRow(s) {
  return `<tr>
    <td data-label="Phòng">${esc(s.tenKhuTro || '—')} / ${esc(s.soPhong || '—')}</td>
    <td data-label="Mức độ">${esc(({ Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' })[s.mucDo] || 'Chưa xác định')}</td>
    <td data-label="Mô tả">${esc(s.moTa || '')}</td>
    <td data-label="Trạng thái">${esc(({ Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' })[s.trangThai] || 'Chưa xác định')}</td>
    <td data-label="Kết quả xử lý">${esc(s.ketQua || 'Chưa có kết quả')}</td>
    <td data-label="Thao tác">${s.mucDo === 'KhanCap'
      ? (s.trangThai !== 'DaXuLy' ? 'Quản lý khu hoặc Chủ trọ xử lý' : '—')
      : s.coTheXuLy && s.trangThai === 'Moi'
        ? `<button type="button" class="btn btn-primary btn-sm" onclick="tiepNhanSuCo(${Number(s.id)}, this)">Tiếp nhận</button>`
        : s.coTheXuLy && s.trangThai === 'DangXuLy'
          ? `<button type="button" class="btn btn-primary btn-sm" onclick="hoanTatSuCo(${Number(s.id)})">Hoàn tất</button>` : '—'}</td>
  </tr>`;
}

async function tiepNhanSuCo(suCoId, button) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await window.bridge.call('SU_CO_CAP_NHAT_TRANG_THAI', { suCoId, trangThai: 'DangXuLy' });
    toast('Đã tiếp nhận sự cố.', 'ok');
    await napSuCo();
  } catch (err) { toast(err.message, 'err'); }
  finally { if (button) button.disabled = false; }
}

function hoanTatSuCo(suCoId) {
  openModal({
    title: 'Hoàn tất sự cố',
    submitLabel: 'Hoàn tất',
    description: 'Ghi lại kết quả để khách thuê theo dõi. Chỉ hoàn tất khi đã xử lý xong.',
    fields: [{ name: 'ketQua', label: 'Kết quả xử lý', type: 'textarea', required: true, maxlength: 1000 }],
    onSubmit: async v => {
      await window.bridge.call('SU_CO_CAP_NHAT_TRANG_THAI', { suCoId, trangThai: 'DaXuLy', ketQua: v.ketQua });
      toast('Đã hoàn tất sự cố.', 'ok');
      await napSuCo();
    }
  });
}

async function openStaffIssueModal() {
  let rooms = [];
  try {
    const tasks = await window.bridge.call('LICH_KIEM_TRA_CUA_TOI', {});
    const seen = new Set();
    rooms = (Array.isArray(tasks) ? tasks : [])
      .filter(t => Number(t?.phongId) > 0)
      .filter(t => { const id = Number(t.phongId); if (seen.has(id)) return false; seen.add(id); return true; })
      .map(t => ({ value: String(Number(t.phongId)), label: `${t.tenKhu || 'Khu chưa rõ'} / ${t.soPhong ? `Phòng ${t.soPhong}` : `Phòng #${t.phongId}`}` }));
  } catch (err) {
    toast(err.message || 'Không tải được danh sách phòng được giao.', 'err');
    return;
  }
  if (!rooms.length) {
    toast('Bạn chưa được giao phòng nào nên chưa thể báo sự cố.', 'err');
    return;
  }
  openModal({
    title: 'Báo sự cố',
    submitLabel: 'Gửi báo cáo',
    fields: [
      { name: 'phongId', label: 'Phòng', type: 'select', options: rooms, value: rooms[0].value, required: true },
      { name: 'mucDo', label: 'Mức độ', type: 'select', options: [{ value: 'Thap', label: 'Thấp' }, { value: 'TrungBinh', label: 'Trung bình' }, { value: 'Cao', label: 'Cao' }, { value: 'KhanCap', label: 'Khẩn cấp' }], value: 'TrungBinh' },
      { name: 'moTa', label: 'Mô tả sự cố', type: 'textarea', required: true, maxlength: 1000, placeholder: 'VD: hành lang bị hư đèn, cống thoát nước tắc...' }
    ],
    onSubmit: async v => {
      const phongId = Number(v.phongId);
      if (!Number.isFinite(phongId) || phongId <= 0) throw new Error('Vui lòng chọn phòng hợp lệ.');
      await window.bridge.call('SU_CO_TAO', { phongId, mucDo: v.mucDo, moTa: v.moTa });
      toast('Đã gửi báo cáo sự cố.', 'ok');
      await napSuCo();
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  const hoTen = new URLSearchParams(window.location.search).get('u');
  if (hoTen) document.getElementById('pname').textContent = hoTen;
  document.getElementById('btnStaffReportIssue')?.addEventListener('click', openStaffIssueModal);
  const billingMonth = document.getElementById('inv-month');
  if (billingMonth && !billingMonth.value) billingMonth.value = currentBillingMonth();
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b =>
    b.addEventListener('click', () => loadNhanVienTab(b.dataset.tab)));
  loadNhanVienTab('tasks');
  napSuCo();
  startAutoRefresh(() => loadNhanVienTab(_activeTab), 30000);
});

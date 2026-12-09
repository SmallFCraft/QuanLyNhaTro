// Nhân viên theo dõi phòng phụ trách, xử lý sự cố và thực hiện nghiệp vụ điện nước/hóa đơn.
let viecCache = [];

let _activeTab = 'tasks';

function loadNhanVienTab(key) {
  _activeTab = key;
  document.getElementById('pane-tasks').hidden = key !== 'tasks';
  document.getElementById('pane-incidents').hidden = key !== 'incidents';
  document.getElementById('pane-billing').hidden = key !== 'billing';
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === key));
  if (key === 'tasks') { document.getElementById('ptitle').textContent = 'Phòng phụ trách'; return napViec(); }
  else if (key === 'incidents') return napSuCo();
  else if (key === 'billing') return loadInvoices();
}

async function napViec() {
  try {
    viecCache = (await window.bridge.call('LICH_KIEM_TRA_CUA_TOI', {})) || [];
    renderViec();
  } catch (err) {
    viecCache = [];
    const el = document.getElementById('ntab-viec');
    if (el) el.innerHTML = `<p role="status">Không tải được công việc: ${esc(err.message)}. Vui lòng thử lại.</p>`;
    toast(err.message, 'err');
  }
}

function renderViec() {
  const el = document.getElementById('ntab-viec');
  if (!el) return;
  const rooms = [...new Map(viecCache.map(v => [v.phongId, v])).values()];
  const cnt = document.getElementById('cnt-viec');
  if (cnt) cnt.textContent = rooms.length;
  const rows = rooms.map(v => `<tr>
    <td>${esc(v.tenKhu)}</td><td><b>${esc(v.soPhong)}</b></td>
    <td>Phụ trách kỹ thuật</td>
  </tr>`).join('');

  el.innerHTML = `
    <div class="table-wrap">
    <table class="data-table">
      <thead><tr><th>Khu trọ</th><th>Phòng</th><th>Nhiệm vụ</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="3">Chưa được phân công phòng phụ trách kỹ thuật.</td></tr>'}</tbody>
    </table>
    </div>`;
}

async function napSuCo() {
  const el = document.getElementById('incident-body');
  if (!el) return;
  try {
    const rows = await window.bridge.call('SU_CO_LAY_THEO_KHU', {}) || [];
    el.innerHTML = rows.length
      ? `<div class="table-wrap"><table class="data-table staff-incident-table"><thead><tr><th scope="col">Phòng</th><th scope="col">Mức độ</th><th scope="col">Mô tả</th><th scope="col">Trạng thái</th><th scope="col">Kết quả xử lý</th><th scope="col">Thao tác</th></tr></thead><tbody>${rows.map(s => `<tr>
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
        </tr>`).join('')}</tbody></table></div>`
      : '<p class="helper-text">Không có sự cố nào tại các phòng bạn phụ trách.</p>';
  } catch (err) {
    el.innerHTML = `<p role="status">Không tải được sự cố: ${esc(err.message)}. <button type="button" class="btn btn-outline btn-sm" onclick="napSuCo()">Thử lại</button></p>`;
    toast(err.message, 'err');
  }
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
    fields: [{ name: 'ketQua', label: 'Kết quả xử lý', type: 'textarea', required: true }],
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
      { name: 'moTa', label: 'Mô tả sự cố', type: 'textarea', required: true, placeholder: 'VD: hành lang bị hư đèn, cống thoát nước tắc...' }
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
  startAutoRefresh(() => loadNhanVienTab(_activeTab), 30000);
});

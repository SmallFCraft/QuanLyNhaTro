// Shell Nhân viên — xem việc của mình, nhận việc, hoàn thành (ghi kết quả).
let viecCache = [];

const VIEC_TAG = {
  DaDuyet:   ['Mới', 'pill-amber'],
  DangLam:   ['Đang làm', 'pill-green'],
  HoanThanh: ['Hoàn thành', 'pill-gray'],
  TuChoi:    ['Đã hủy', 'pill-red']
};

let _activeTab = 'tasks';

function loadNhanVienTab(key) {
  _activeTab = key;
  document.getElementById('pane-tasks').hidden = key !== 'tasks';
  document.getElementById('pane-incidents').hidden = key !== 'incidents';
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === key));
  if (key === 'tasks') { document.getElementById('ptitle').textContent = 'Việc được giao'; return napViec(); }
  else if (key === 'incidents') return napSuCo();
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
  const cnt = document.getElementById('cnt-viec');
  if (cnt) {
    cnt.textContent = viecCache.filter(v => v.trangThai !== 'HoanThanh' && v.trangThai !== 'TuChoi').length;
  }

  const rows = viecCache.map(v => {
    const [label, tag] = VIEC_TAG[v.trangThai] || [v.trangThai, 'pill-amber'];
    const tg = new Date(v.thoiGian).toLocaleString('vi-VN');
    const hanhDong = v.trangThai === 'DaDuyet'
      ? `<button class="btn btn-primary btn-sm" onclick="nhanViec(${v.id})"><i class="fas fa-hand-pointer"></i> Nhận việc</button>`
      : v.trangThai === 'DangLam'
        ? `<button class="btn btn-primary btn-sm" onclick="hoanThanhViec(${v.id})"><i class="fas fa-check-double"></i> Hoàn thành</button>`
        : `<span class="pill ${tag}">${v.ketQua ? esc(v.ketQua) : '—'}</span>`;
    return `<tr>
      <td>${esc(v.tenKhu)} / <b>${esc(v.soPhong)}</b></td>
      <td>${esc(v.hoTen)}<br><span class="mono" style="font-size:11px">${esc(v.soDienThoai)}</span></td>
      <td class="mono">${esc(tg)}</td>
      <td><span class="pill ${tag}">${esc(label)}</span></td>
      <td>${v.lyDoTuChoi ? esc(v.lyDoTuChoi) : '—'}</td>
      <td style="white-space:nowrap">${hanhDong}</td>
    </tr>`;
  }).join('');

  el.innerHTML = `
    <div class="table-wrap">
    <table class="data-table">
      <thead><tr><th>Phòng</th><th>Khách</th><th>Thời gian</th><th>Trạng thái</th><th>Ghi chú</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">Chưa có việc nào</td></tr>'}</tbody>
    </table>
    </div>`;
}

async function nhanViec(id) {
  try {
    await window.bridge.call('LICH_KIEM_TRA_NHAN_VIEC', { lichId: id });
    toast('Đã nhận việc.', 'ok');
    await napViec();
  } catch (err) { toast(err.message, 'err'); }
}

async function hoanThanhViec(id) {
  openModal({
    title: 'Hoàn thành công việc',
    submitLabel: 'Hoàn thành',
    description: 'Ghi lại công việc đã thực hiện và các vấn đề cần xử lý tiếp, nếu có.',
    fields: [{
      name: 'ketQua',
      label: 'Kết quả công việc',
      type: 'text',
      required: true,
      placeholder: 'Ví dụ: Đã dọn phòng; vòi nước cần kiểm tra thêm.'
    }],
    onSubmit: async v => {
      await window.bridge.call('LICH_KIEM_TRA_HOAN_THANH', { lichId: id, ketQua: v.ketQua });
      toast('Đã ghi nhận hoàn thành.', 'ok');
      await napViec();
    }
  });
}

async function napSuCo() {
  try {
    const rows = await window.bridge.call('SU_CO_LAY_THEO_KHU', {}) || [];
    const el = document.getElementById('incident-body');
    if (!el) return;
    el.innerHTML = rows.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Phòng</th><th>Mức độ</th><th>Mô tả</th><th>Trạng thái</th></tr></thead><tbody>${rows.map(s => `<tr><td>${esc(s.soPhong || '—')}</td><td>${esc(({ Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' })[s.mucDo] || 'Chưa xác định')}</td><td>${esc(s.moTa || '')}</td><td>${esc(({ Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' })[s.trangThai] || 'Chưa xác định')}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="helper-text">Bạn chưa gửi sự cố nào.</p>';
  } catch (err) { toast(err.message, 'err'); }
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
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b =>
    b.addEventListener('click', () => loadNhanVienTab(b.dataset.tab)));
  loadNhanVienTab('tasks');
  startAutoRefresh(() => loadNhanVienTab(_activeTab), 30000);
});

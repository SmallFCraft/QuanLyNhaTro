// Shell Nhân viên — xem việc của mình, nhận việc, hoàn thành (ghi kết quả).
let viecCache = [];

const VIEC_TAG = {
  DaDuyet:   ['Mới', 'pill-amber'],
  DangLam:   ['Đang dẫn xem phòng', 'pill-green'],
  HoanThanh: ['Đã xem phòng', 'pill-gray'],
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
        ? `<button class="btn btn-primary btn-sm" onclick="hoanThanhViec(${v.id})"><i class="fas fa-check" aria-hidden="true"></i> Ghi nhận xem xong</button>`
        : '—';
    return `<tr>
      <td>${esc(v.tenKhu)} / <b>${esc(v.soPhong)}</b></td>
      <td>${esc(v.hoTen)}<br><span class="mono" style="font-size:11px">${esc(v.soDienThoai)}</span></td>
      <td class="mono">${esc(tg)}</td>
      <td><span class="pill ${tag}">${esc(label)}</span></td>
      <td>${v.lyDoTuChoi ? esc(v.lyDoTuChoi) : (v.ketQua ? esc(v.ketQua) : '—')}</td>
      <td style="white-space:nowrap">${hanhDong}</td>
    </tr>`;
  }).join('');

  el.innerHTML = `
    <div class="table-wrap">
    <table class="data-table">
      <thead><tr><th>Phòng</th><th>Khách</th><th>Thời gian</th><th>Trạng thái</th><th>Kết quả</th><th>Thao tác</th></tr></thead>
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
    title: 'Ghi nhận xem phòng',
    submitLabel: 'Lưu kết quả',
    description: 'Ghi lại kết quả buổi xem phòng để lễ tân chuyển yêu cầu thuê cho quản lý khi khách đồng ý.',
    fields: [{
      name: 'ketQua',
      label: 'Kết quả xem phòng',
      type: 'textarea',
      required: true,
      placeholder: 'Ví dụ: Khách đã xem phòng và đồng ý thuê; hoặc khách cần cân nhắc thêm.'
    }],
    onSubmit: async v => {
      await window.bridge.call('LICH_KIEM_TRA_HOAN_THANH', { lichId: id, ketQua: v.ketQua });
      toast('Đã ghi nhận hoàn thành.', 'ok');
      await napViec();
    }
  });
}

async function napSuCo() {
  const el = document.getElementById('incident-body');
  if (!el) return;
  try {
    const rows = await window.bridge.call('SU_CO_LAY_THEO_KHU', {}) || [];
    el.innerHTML = rows.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Phòng</th><th>Mức độ</th><th>Mô tả</th><th>Trạng thái</th><th>Kết quả xử lý</th><th>Thao tác</th></tr></thead><tbody>${rows.map(s => `<tr>
          <td>${esc(s.tenKhuTro || '—')} / ${esc(s.soPhong || '—')}</td>
          <td>${esc(({ Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' })[s.mucDo] || 'Chưa xác định')}</td>
          <td>${esc(s.moTa || '')}</td>
          <td>${esc(({ Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' })[s.trangThai] || 'Chưa xác định')}</td>
          <td>${esc(s.ketQua || 'Chưa có kết quả')}</td>
          <td>${s.coTheXuLy && s.trangThai === 'Moi'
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
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b =>
    b.addEventListener('click', () => loadNhanVienTab(b.dataset.tab)));
  loadNhanVienTab('tasks');
  startAutoRefresh(() => loadNhanVienTab(_activeTab), 30000);
});

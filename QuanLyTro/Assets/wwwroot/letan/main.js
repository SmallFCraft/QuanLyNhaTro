// Lễ tân trực tiếp dẫn xem, ghi kết quả, đối chiếu và chuyển yêu cầu thuê.
let lichCache = [];
let nhanVienCache = [];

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
  document.querySelectorAll('.nav-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === key));
  if (key === 'schedule') { document.getElementById('ptitle').textContent = 'Lịch kiểm tra phòng'; return napLich(); }
  else if (key === 'incidents') return napSuCo();
}

async function napLich() {
  try {
    lichCache = (await window.bridge.call('LICH_KIEM_TRA_LAY', {})) || [];
    try {
      // Danh sách nhân viên để gán việc: dùng chung LICH_KIEM_TRA_LAY kèm cache phía server;
      // nếu server chưa trả, dropdown rỗng và nút Gán sẽ nhắc chọn.
      nhanVienCache = (await window.bridge.call('LICH_KIEM_TRA_NHAN_VIEN', {})) || [];
    } catch (error) { nhanVienCache = []; toast('Không tải được nhân viên: ' + error.message, 'err'); }
    renderLich();
  } catch (err) {
    lichCache = [];
    const el = document.getElementById('ltab-lich');
    if (el) el.innerHTML = `<p role="status">Không tải được lịch: ${esc(err.message)}. Vui lòng thử lại.</p>`;
    toast(err.message, 'err');
  }
}

function renderLich() {
  const el = document.getElementById('ltab-lich');
  if (!el) return;
  const cnt = document.getElementById('cnt-lich');
  if (cnt) cnt.textContent = lichCache.length;

  const rows = lichCache.map(l => {
    const [label, tag] = LICH_TAG[l.trangThai] || [l.trangThai, 'pill-amber'];
    const tg = new Date(l.thoiGian).toLocaleString('vi-VN');
    const hanhDong = l.trangThai === 'ChoDuyet'
      ? `<button class="btn btn-primary btn-sm" onclick="duyetLich(${l.id})">Duyệt</button>
         <button class="btn btn-reject btn-sm" onclick="tuChoiLich(${l.id})">Từ chối</button>`
      : l.trangThai === 'DaDuyet'
        ? `${l.nhanVienTen ? `<span>Nhân viên phụ trách: ${esc(l.nhanVienTen)}</span>` : ''}
           <select class="select" id="nv-${l.id}" aria-label="Nhân viên phụ trách ${esc(l.tenKhu)} / ${esc(l.soPhong)}"${nhanVienCache.length ? '' : ' disabled'}>
             <option value="">— Chọn nhân viên phụ trách —</option>
             ${nhanVienCache.map(n => {
               const mon = ({ KyThuat: 'Kỹ thuật', DonPhong: 'Dọn phòng', ThuTien: 'Thu tiền' })[n.chuyenMon] || n.chuyenMon || '';
               return `<option value="${n.id}"${Number(n.id) === Number(l.nhanVienId) ? ' selected' : ''}>${esc(n.hoTen)}${mon ? ` (${esc(mon)})` : ''}</option>`;
             }).join('')}
           </select>
           <button class="btn btn-secondary btn-sm" onclick="ganNv(${l.id})"${nhanVienCache.length ? '' : ' disabled'}>Gán nhân viên phụ trách phòng</button>
           <button class="btn btn-primary btn-sm" onclick="nhanViec(${l.id})">Dẫn khách xem phòng</button>
           <button class="btn btn-reject btn-sm" onclick="tuChoiLich(${l.id})">Từ chối lịch</button>`
        : l.trangThai === 'DangLam'
          ? `<button class="btn btn-primary btn-sm" onclick="hoanThanhViec(${l.id})">Ghi nhận kết quả</button>`
          : l.daChuyenThue
            ? `<span class="pill pill-green">Đã chuyển quản lý</span>${!l.daXacNhan ? ` <button class="btn btn-primary btn-sm" onclick="doiChieu(${Number(l.datLichId)})">Đối chiếu CCCD / tài khoản</button>` : ''}`
            : l.trangThai === 'HoanThanh'
              ? `<button class="btn btn-reject btn-sm" onclick="tuChoiLich(${l.id})">Từ chối khách</button>${l.datLichId ? ` <button class="btn btn-primary btn-sm" onclick="chuyenThue(${Number(l.datLichId)})">Khách đồng ý thuê — chuyển quản lý</button>` : ''}`
              : '—';
    return `<tr>
      <td>${esc(l.tenKhu)} / <b>${esc(l.soPhong)}</b></td>
      <td>${esc(l.hoTen)}<br><span class="mono" style="font-size:11px">${esc(l.soDienThoai)}</span>${l.email ? `<br><span style="overflow-wrap:anywhere">${esc(l.email)}</span>` : ''}</td>
      <td class="mono">${esc(tg)}</td>
      <td><span class="pill ${tag}">${esc(label)}</span></td>
      <td>${l.lyDoTuChoi ? esc(l.lyDoTuChoi) : (l.ketQua ? esc(l.ketQua) : '—')}</td>
      <td><div class="table-actions">${hanhDong}</div></td>
    </tr>`;
  }).join('');

  el.innerHTML = `
    <div class="table-wrap">
    <table class="data-table">
      <thead><tr><th>Phòng</th><th>Khách</th><th>Thời gian</th><th>Trạng thái</th><th>Ghi chú</th><th>Thao tác</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">Chưa có lịch nào</td></tr>'}</tbody>
    </table>
    </div>`;
}

async function duyetLich(id) {
  try {
    await window.bridge.call('LICH_KIEM_TRA_DUYET', { lichId: id });
    toast('Đã duyệt lịch.', 'ok');
    await napLich();
  } catch (err) { toast(err.message, 'err'); }
}

async function tuChoiLich(id) {
  openModal({
    title: 'Từ chối lịch xem phòng',
    submitLabel: 'Từ chối lịch',
    fields: [{ name: 'lyDo', label: 'Lý do từ chối', type: 'text', required: true, placeholder: 'VD: phòng đã được giữ, khung giờ bận…' }],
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

async function nhanViec(id) {
  try {
    await window.bridge.call('LICH_KIEM_TRA_NHAN_VIEC', { lichId: id });
    toast('Đã bắt đầu dẫn khách xem phòng.', 'ok');
    await napLich();
  } catch (err) { toast(err.message, 'err'); }
}

function hoanThanhViec(id) {
  openModal({
    title: 'Ghi nhận kết quả buổi xem phòng',
    submitLabel: 'Lưu kết quả',
    fields: [
      { name: 'tuChoi', label: 'Kết quả', type: 'select', options: [
        { value: 'false', label: 'Đã xem phòng' }, { value: 'true', label: 'Từ chối khách' }
      ] },
      { name: 'ketQua', label: 'Kết quả / lý do từ chối (bắt buộc)', type: 'textarea', required: true }
    ],
    onSubmit: async v => {
      const ketQua = v.ketQua?.trim();
      const rejected = v.tuChoi === 'true';
      if (!ketQua) throw new Error('Vui lòng nhập kết quả hoặc lý do từ chối.');
      if (ketQua.length > (rejected ? 500 : 1000)) throw new Error(`Nội dung tối đa ${rejected ? 500 : 1000} ký tự.`);
      await window.bridge.call(rejected ? 'LICH_KIEM_TRA_TU_CHOI' : 'LICH_KIEM_TRA_HOAN_THANH',
        rejected ? { lichId: id, lyDo: ketQua } : { lichId: id, ketQua });
      toast('Đã ghi nhận kết quả.', 'ok');
      await napLich();
    }
  });
}

function doiChieu(datLichId) {
  openModal({
    title: 'Đối chiếu CCCD / tài khoản',
    description: 'Đối chiếu CCCD trực tiếp với người thuê và tài khoản đã đăng ký; không ghép theo số điện thoại.',
    fields: [{ name: 'cccd', label: 'CCCD (12 chữ số)', required: true }],
    onSubmit: async v => {
      const cccd = v.cccd?.trim();
      if (!/^\d{12}$/.test(cccd || '')) throw new Error('CCCD phải đủ 12 chữ số.');
      await window.bridge.call('DAT_LICH_XAC_NHAN', { datLichId, cccd });
      toast('Đã xác nhận danh tính người thuê.', 'ok');
      await napLich();
    }
  });
}

/** Chuyển yêu cầu thuê cho quản lý sau khi lễ tân ghi nhận khách xem phòng xong. */
async function chuyenThue(datLichId) {
  if (!await confirmDialog('Khách đã xem phòng xong và đồng ý thuê phòng này?', 'Chuyển yêu cầu thuê cho quản lý')) return;
  try {
    await window.bridge.call('DAT_LICH_CHUYEN_THUE', { datLichId });
    toast('Đã chuyển yêu cầu cho quản lý.', 'ok');
    await napLich();
  } catch (err) { toast(err.message, 'err'); }
}

async function ganNv(id) {
  const nhanVienId = Number(document.getElementById('nv-' + id)?.value);
  if (!nhanVienId) { toast('Vui lòng chọn nhân viên.', 'err'); return; }
  try {
    await window.bridge.call('LICH_KIEM_TRA_GAN_NV', { lichId: id, nhanVienId });
    toast('Đã phân công nhân viên.', 'ok');
    await napLich();
  } catch (err) { toast(err.message, 'err'); }
}

async function napSuCo() {
  const el = document.getElementById('incident-body');
  if (!el) return;
  try {
    const rows = await window.bridge.call('SU_CO_LAY_THEO_KHU', {}) || [];
    el.innerHTML = rows.length
      ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Phòng</th><th>Mức độ</th><th>Mô tả</th><th>Trạng thái</th></tr></thead><tbody>${rows.map(s => `<tr><td>${s.tenKhuTro ? `${esc(s.tenKhuTro)} / ` : ''}${esc(s.soPhong || '—')}</td><td>${esc(({ Thap: 'Thấp', TrungBinh: 'Trung bình', Cao: 'Cao', KhanCap: 'Khẩn cấp' })[s.mucDo] || 'Chưa xác định')}</td><td>${esc(s.moTa || '')}${s.taoLuc ? `<p class="helper-text">Gửi lúc ${esc(s.taoLuc)}</p>` : ''}</td><td>${esc(({ Moi: 'Mới', DangXuLy: 'Đang xử lý', DaXuLy: 'Đã xử lý' })[s.trangThai] || 'Chưa xác định')}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="helper-text">Chưa có sự cố nào trong khu.</p>';
  } catch (err) {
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
  loadLeTanTab('schedule');
  startAutoRefresh(() => loadLeTanTab(_activeTab), 30000);
});

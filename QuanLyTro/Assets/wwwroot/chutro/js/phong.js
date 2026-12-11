// Tab Phòng: danh sách + thêm/sửa/xóa. BR-12: chỉ xóa phòng trống.
let _roomsCache = [];
async function loadRooms() {
  const body = document.querySelector('#tab-phong tbody');
  if (!body) return;
  const existing = window.AppTables.get(body);
  if (existing) return existing.reload();
  const canAct = document.body?.dataset.role !== 'ChuTro';
  const handle = window.AppTables.rows(body, {
    action: 'PHONG_LAY_TAT_CA', topics: ['rooms', 'contracts', 'tenants'], search: false,
    keys: ['tenKhuTro', 'soPhong', 'giaThue', 'soNguoiToiDa', 'soNguoiHienTai', 'trangThai', 'moTa', ...(canAct ? [''] : [])],
    filters: () => ({ search: (document.getElementById('room-search')?.value || '').toLowerCase().trim(),
      trangThai: document.getElementById('room-trang_thai')?.value || '' }),
    row: r => roomRow(r, canAct),
    onData: result => {
      _roomsCache = result.data;
      const badge = document.getElementById('cnt-phong');
      if (badge) badge.textContent = result.recordsTotal;
    },
    onDraw: refreshRoomToolbar
  });
  window.AppTables.bind(handle, ['#room-search', '#room-trang_thai']);
}

function selectedRoomId() {
  const sel = document.querySelector('#phong-body tr.sel');
  return sel ? Number(sel.dataset.id) : null;
}

function refreshRoomToolbar() {
  const id = selectedRoomId();
  const r = id == null ? null : _roomsCache.find(x => x.id === id) ?? null;
  const editBtn = document.getElementById('btn-edit-room');
  const delBtn = document.getElementById('btn-del-room');
  const full = r != null && (r.soNguoiHienTai ?? 0) > 0;
  if (editBtn) editBtn.disabled = r == null;
  if (delBtn) {
    delBtn.disabled = r == null || full;
    delBtn.title = r == null
      ? 'Chọn một phòng trong bảng để xóa'
      : full ? 'Chỉ có thể xóa phòng trống.' : 'Xóa phòng đang chọn';
  }
}

function renderRooms() {
  return window.AppTables.get('#phong-body')?.reload();
}

function roomRow(r, canAct = document.body?.dataset.role !== 'ChuTro') {
    const count = r.soNguoiHienTai ?? 0;
    const full = count > 0;
    const hasActiveContract = r.hopDongTrangThai === 'HieuLuc';
    const hd = r.hopDongTrangThai;
    // ChoNhanPhong = QR chưa quét, khách chưa vào ở: tag riêng, không gộp vào "Đang thuê".
    const choNhanPhong = hd === 'ChoNhanPhong';
    // Cảnh báo: phòng có người ở nhưng không còn hợp đồng hiệu lực (vừa bị chấm dứt hoặc chưa ký)
    const treoPhapLy = full && !hasActiveContract;

    const st = r.trangThai ?? r.trang_thai;
    const gia = r.giaThue ?? r.gia_thue;
    const moTa = r.moTa ?? r.mo_ta ?? '';
    const stTag = choNhanPhong
      ? `<span class="tag warn" title="Hợp đồng đang chờ khách quét QR nhận phòng — chưa bàn giao."><i class="fas fa-clock"></i> Chờ nhận phòng${full ? ` (${count} người)` : ''}</span>`
      : treoPhapLy
        ? `<span class="tag warn" title="Phòng có người nhưng không có hợp đồng hiệu lực — cần làm thủ tục trả phòng hoặc ký lại hợp đồng."><i class="fas fa-exclamation-triangle"></i> Cần kiểm tra hợp đồng (${count} người)</span>`
        : `<span class="tag ${st === 'DaThue' ? 'rent' : st === 'BaoTri' ? 'warn' : 'avail'}">
          ${st === 'DaThue' ? 'Đang thuê' : st === 'BaoTri' ? 'Bảo trì' : 'Phòng trống'}</span>`;

    return `<tr data-id="${r.id}" onclick="this.parentNode.querySelectorAll('tr').forEach(x=>x.classList.remove('sel'));this.classList.add('sel');refreshRoomToolbar()">
      <td>${esc(r.tenKhuTro || '')}</td>
      <td><b>${esc(r.soPhong)}</b></td>
      <td class="num">${fmtMoney(gia)}</td>
      <td class="num">${r.soNguoiToiDa}</td>
      <td class="num ${full ? 'due-red' : ''}">${count}/${r.soNguoiToiDa}</td>
      <td>${stTag}</td>
      <td>${esc(moTa)}</td>
      ${canAct ? `<td>
        <button class="btn btn-outline btn-sm" onclick="event.stopPropagation();editRoom(${r.id})"><i class="fas fa-edit"></i></button>
        <button class="btn btn-danger btn-sm" onclick="event.stopPropagation();deleteRoom(${r.id})"${full ? ' disabled title="Chỉ có thể xóa phòng trống."' : ''}><i class="fas fa-trash"></i></button></td>` : ''}</tr>`;
}

function editSelectedRoom() {
  const id = selectedRoomId();
  if (id == null) { toast('Vui lòng chọn một phòng trong bảng.', 'info'); return; }
  editRoom(id);
}

function deleteSelectedRoom() {
  const id = selectedRoomId();
  if (id == null) { toast('Vui lòng chọn một phòng trong bảng.', 'info'); return; }
  deleteRoom(id);
}

document.addEventListener('keydown', e => {
  const pane = document.getElementById('tab-phong');
  if (!pane || pane.hidden) return;
  if (document.querySelector('#modal-root .modal-back, #modal-root .modal')) return;
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return;
  if (e.key === 'F1') { e.preventDefault(); addRoom(); }
  if (e.key === 'F2') { e.preventDefault(); editSelectedRoom(); }
});

async function addRoom() {
  let khuTros;
  try {
    khuTros = await window.bridge.call('KHU_TRO_LAY_TAT_CA', {}) || [];
  } catch (err) { toast(err.message, 'err'); return; }
  if (!khuTros.length) { toast('Cần tạo khu trọ trước khi thêm phòng.', 'warn'); return; }
  openModal({
    title: 'Thêm phòng mới',
    fields: [
      { name: 'khuTroId', label: 'Khu trọ', type: 'select', value: String(khuTros[0].id), options: khuTros.map(k => ({ value: String(k.id), label: k.tenKhuTro })) },
      { name: 'soPhong', label: 'Mã số phòng', type: 'text', required: true, maxlength: 20 },
      { name: 'giaThue', label: 'Giá thuê (đ)', type: 'number', required: true, min: 0.01, max: 9999999999.99, step: 0.01 },
      { name: 'soNguoiToiDa', label: 'Sức chứa', type: 'number', value: '2', required: true, min: 1, max: 2147483647, step: 1 },
      { name: 'moTa', label: 'Mô tả', type: 'text', maxlength: 500 }
    ],
    onSubmit: async v => {
      await window.bridge.call('PHONG_THEM', {
        khuTroId: Number(v.khuTroId),
        soPhong: v.soPhong,
        giaThue: Number(v.giaThue),
        soNguoiToiDa: Number(v.soNguoiToiDa),
        trangThai: 'Trong',
        moTa: v.moTa || null
      });
      toast('Đã thêm phòng ' + v.soPhong, 'ok');
      await loadRooms();
    }
  });
}

function editRoom(id) {
  const r = _roomsCache.find(x => x.id === id);
  if (!r) return;
  const st = r.trangThai ?? r.trang_thai;
  const gia = r.giaThue ?? r.gia_thue;
  const moTa = r.moTa ?? r.mo_ta ?? '';
  openModal({
    title: 'Sửa phòng ' + r.soPhong,
    fields: [
      { name: 'soPhong', label: 'Mã số phòng', type: 'text', value: r.soPhong, required: true, maxlength: 20 },
      { name: 'giaThue', label: 'Giá thuê (đ)', type: 'number', value: gia, required: true, min: 0.01, max: 9999999999.99, step: 0.01 },
      { name: 'soNguoiToiDa', label: 'Sức chứa', type: 'number', value: r.soNguoiToiDa, required: true, min: Math.max(1, r.soNguoiHienTai ?? 0), max: 2147483647, step: 1 },
      { name: 'trangThai', label: 'Trạng thái', type: 'select', value: st, options: [
        { value: 'Trong', label: 'Phòng trống' },
        { value: 'DaThue', label: 'Đang thuê' },
        { value: 'BaoTri', label: 'Bảo trì' }] },
      { name: 'moTa', label: 'Mô tả', type: 'text', value: moTa, maxlength: 500 }
    ],
    onSubmit: async v => {
      await window.bridge.call('PHONG_CAP_NHAT', {
        phongId: r.id,
        soPhong: v.soPhong,
        giaThue: Number(v.giaThue),
        soNguoiToiDa: Number(v.soNguoiToiDa),
        trangThai: v.trangThai,
        moTa: v.moTa || null
      });
      toast('Đã cập nhật phòng ' + v.soPhong, 'ok');
      await loadRooms();
    }
  });
}

async function deleteRoom(id) {
  const r = _roomsCache.find(x => x.id === id);
  if (!r) return;
  if (!await confirmDialog(`Xóa phòng ${r.soPhong}? Thao tác không thể hoàn tác.`)) return;
  try {
    await window.bridge.call('PHONG_XOA', { phongId: r.id });
    toast('Đã xóa phòng ' + r.soPhong, 'ok');
    await loadRooms();
  } catch (err) {
    toast(err.message, 'err');
  }
}

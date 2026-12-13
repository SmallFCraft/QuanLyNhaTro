// Mục phòng riêng theo khu, dùng chung bộ lọc phía trên.
const _roomGroups = new Map();
let _roomLoadVersion = 0;
let _roomsCache = [];

function roomFilterValues() {
  return { search: (document.getElementById('room-search')?.value || '').toLowerCase().trim(),
    trangThai: document.getElementById('room-trang_thai')?.value || '' };
}

async function loadRooms() {
  const host = document.getElementById('room-groups');
  if (!host) return;
  const status = document.getElementById('room-groups-status');
  const version = ++_roomLoadVersion;
  try {
    const sites = await window.bridge.call('KHU_TRO_LAY_TAT_CA', {}) || [];
    if (version !== _roomLoadVersion) return;
    const current = new Set(sites.map(site => String(site.id)));
    for (const [id, group] of _roomGroups) {
      if (current.has(id)) continue;
      group.handle?.destroy(); group.element.remove(); _roomGroups.delete(id);
    }
    for (const site of sites) {
      const id = String(site.id);
      let group = _roomGroups.get(id);
      if (!group) {
        const element = document.createElement('details');
        element.className = 'room-group';
        element.dataset.siteId = id;
        element.innerHTML = `<summary class="account-summary"><h2 class="card-title"><span data-room-title>${esc(site.tenKhuTro)}</span> <span class="count-chip" data-room-count hidden></span><small class="account-desc">${esc(site.diaChi || 'Danh sách phòng')}</small></h2></summary><div class="room-group-content"><div class="tblwrap" tabindex="0" role="region" aria-label="Danh sách phòng — ${esc(site.tenKhuTro)}"><table class="tbl"><thead><tr><th>Mã số phòng</th><th class="num">Giá/tháng</th><th class="num">Sức chứa</th><th class="num">Đang ở</th><th>Trạng thái</th><th>Mô tả</th>${document.body?.dataset.role !== 'ChuTro' ? '<th>Thao tác</th>' : ''}</tr></thead><tbody><tr><td colspan="6">Mở mục để tải danh sách phòng.</td></tr></tbody></table></div></div>`;
        group = { element, handle: null, rows: [] };
        element.addEventListener('toggle', () => { if (element.open) loadRoomGroup(id); });
        host.append(element); _roomGroups.set(id, group);
      } else {
        group.element.querySelector('[data-room-title]').textContent = site.tenKhuTro;
        group.element.querySelector('.account-desc').textContent = site.diaChi || 'Danh sách phòng';
        group.element.querySelector('.tblwrap').setAttribute('aria-label', 'Danh sách phòng — ' + site.tenKhuTro);
        if (group.element.open) group.handle?.refresh(true);
      }
    }
    if (status) status.textContent = sites.length ? '' : 'Chưa có khu trọ.';
  } catch (error) {
    if (version !== _roomLoadVersion) return;
    if (status) status.textContent = 'Không tải được danh sách khu trọ.';
    toast(error.message, 'err');
  }
}

function loadRoomGroup(id) {
  const group = _roomGroups.get(String(id));
  if (!group?.element.open) return;
  const body = group.element.querySelector('tbody');
  const existing = window.AppTables.get(body);
  if (existing) { group.handle = existing; return existing.refresh(true); }
  const canAct = document.body?.dataset.role !== 'ChuTro';
  group.handle = window.AppTables.rows(body, {
    action: 'PHONG_LAY_TAT_CA', topics: ['rooms', 'contracts', 'tenants'], search: false,
    keys: ['soPhong', 'giaThue', 'soNguoiToiDa', 'soNguoiHienTai', 'trangThai', 'moTa', ...(canAct ? [''] : [])],
    filters: () => ({ ...roomFilterValues(), khuTroId: Number(id) }),
    row: room => roomRow(room, canAct, false),
    onData: result => {
      group.rows = result.data;
      const count = group.element.querySelector('[data-room-count]');
      count.hidden = false; count.textContent = result.recordsFiltered + ' phòng';
      _roomsCache = [..._roomGroups.values()].flatMap(item => item.rows);
    },
    onDraw: refreshRoomToolbar
  });
}

function selectedRoomId() {
  const sel = document.querySelector('#tab-phong tr.sel[data-id]');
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
    delBtn.title = r == null ? 'Chọn một phòng trong bảng để xóa' : full ? 'Chỉ có thể xóa phòng trống.' : 'Xóa phòng đang chọn';
  }
}

function renderRooms() {
  _roomGroups.forEach(group => group.handle?.reload());
}

function roomRow(r, canAct = document.body?.dataset.role !== 'ChuTro', showSite = true) {
    const count = r.soNguoiHienTai ?? 0;
    const full = count > 0;
    const hasActiveContract = r.hopDongTrangThai === 'HieuLuc';
    const hd = r.hopDongTrangThai;
    // ChoNhanPhong = QR chưa quét, khách chưa vào ở: tag riêng, không gộp vào "Đang thuê".
    const choNhanPhong = hd === 'ChoNhanPhong';
    // Cảnh báo: phòng có người ở nhưng không còn hợp đồng hiệu lực.
    const treoPhapLy = full && !hasActiveContract;
    const st = r.trangThai ?? r.trang_thai;
    const gia = r.giaThue ?? r.gia_thue;
    const moTa = r.moTa ?? r.mo_ta ?? '';
    const stTag = choNhanPhong
      ? `<span class="tag warn" title="Hợp đồng đang chờ khách quét QR nhận phòng — chưa bàn giao."><i class="fas fa-clock"></i> Chờ nhận phòng${full ? ` (${count} người)` : ''}</span>`
      : treoPhapLy
        ? `<span class="tag warn" title="Phòng có người nhưng không có hợp đồng hiệu lực — cần làm thủ tục trả phòng hoặc ký lại hợp đồng."><i class="fas fa-exclamation-triangle"></i> Cần kiểm tra hợp đồng (${count} người)</span>`
        : `<span class="tag ${st === 'DaThue' ? 'rent' : st === 'BaoTri' ? 'warn' : 'avail'}">${st === 'DaThue' ? 'Đang thuê' : st === 'BaoTri' ? 'Bảo trì' : 'Phòng trống'}</span>`;
    return `<tr data-id="${r.id}"${canAct ? ` onclick="this.parentNode.querySelectorAll('tr').forEach(x=>x.classList.remove('sel'));this.classList.add('sel');refreshRoomToolbar()"` : ''}>
      ${showSite ? `<td>${esc(r.tenKhuTro || '')}</td>` : ''}<td><b>${esc(r.soPhong)}</b></td><td class="num">${fmtMoney(gia)}</td>
      <td class="num">${r.soNguoiToiDa}</td><td class="num ${full ? 'due-red' : ''}">${count}/${r.soNguoiToiDa}</td><td>${stTag}</td><td>${esc(moTa)}</td>
      ${canAct ? `<td><button class="btn btn-outline btn-sm" onclick="event.stopPropagation();editRoom(${r.id})"><i class="fas fa-edit"></i></button><button class="btn btn-danger btn-sm" onclick="event.stopPropagation();deleteRoom(${r.id})"${full ? ' disabled title="Chỉ có thể xóa phòng trống."' : ''}><i class="fas fa-trash"></i></button></td>` : ''}</tr>`;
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
  if (!pane || pane.hidden || document.body?.dataset.role === 'ChuTro') return;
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

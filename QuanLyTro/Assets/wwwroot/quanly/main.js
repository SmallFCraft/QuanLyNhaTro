// Shell Quản lý — dữ liệu thật (khu/phòng/sự cố/đề xuất, scope theo khu được gán).
// Không có số tiền: KPI đếm phòng/khu, server chặn mọi action doanh thu ở RBAC.
document.addEventListener('DOMContentLoaded', async () => {
  const params = new URLSearchParams(window.location.search);
  const hoTen = params.get('u');
  if (hoTen) {
    const uEl = document.querySelector('.user-name');
    if (uEl) uEl.textContent = hoTen;
  }

  let cachedRooms = [];
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

  let managerPerms = null;
  const managerSiteId = () => managerPerms?.khuTroId ?? null;
  const managerCan = code => managerSiteId() !== null && managerPerms.quyen.includes(code);
  const roomsInManagerScope = rooms => rooms.filter(r => {
    const khuTroId = r.khuTroId ?? r.khu_tro_id;
    return managerSiteId() === null || khuTroId == null || Number(khuTroId) === managerSiteId();
  });
  const editIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m4 16 12-12 4 4L8 20H4zM13 7l4 4"/></svg>';
  const moveIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8h18m-5-5 5 5-5 5M21 16H3m5-5-5 5 5 5"/></svg>';
  const checkoutIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 4H4v16h8m-1-8h10m-4-4 4 4-4 4"/></svg>';
  const keyIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="8" cy="8" r="5"/><path d="m12 12 9 9m-3-3 3-3m-6 0 3-3"/></svg>';
  const folderIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

  async function loadManagerPermissions() {
    managerPerms = null;
    syncManagerButtons();
    try {
      const res = await window.bridge.call('PHAN_QUYEN_CUA_TOI');
      if (res?.vaiTro === 'QuanLy' && Array.isArray(res.quyen) &&
          (res.khuTroId === null || (Number.isInteger(res.khuTroId) && res.khuTroId > 0))) managerPerms = res;
    } catch { /* Keep permission-dependent actions hidden. */ }
    const status = document.getElementById('manager-permissions-status');
    if (status) {
      status.hidden = managerPerms !== null;
      status.textContent = managerPerms ? '' : 'Chưa tải được quyền thao tác. Hãy mở lại mục này để tải lại.';
    }
    const note = document.getElementById('room-delete-note');
    if (note) note.hidden = !managerSiteId() || managerCan('PHONG_XOA');
    syncManagerButtons();
  }

  const managerButtons = [
    ['btn-add-room', 'PHONG_THEM', null],
    ['btn-edit-room', 'PHONG_CAP_NHAT', 'room'],
    ['btn-del-room', 'PHONG_XOA', 'room'],
  ];
  let managerWritePending = false;
  function syncManagerButtons() {
    for (const [id, action, selection] of managerButtons) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      btn.hidden = !managerCan(action);
      btn.disabled = btn.hidden || managerWritePending || deletingRoom ||
        (selection === 'room' && selectedRoomId === null);
    }
    for (const btn of document.querySelectorAll('[data-tenant-action], [data-residence-action]'))
      btn.disabled = managerPerms === null || managerWritePending || deletingRoom;
  }

  const LOAI_DX_LABEL = {
    ChamDutHopDong: 'Chấm dứt HĐ',
    SuaGia: 'Sửa giá',
    MuaSam: 'Mua sắm',
    SuaChuaLon: 'Sửa chữa lớn',
    Khac: 'Khác',
  };

  const MUC_DO_LABEL = {
    KhanCap: 'Khẩn cấp',
    Cao: 'Cao',
    TrungBinh: 'Trung bình',
    Thap: 'Thấp',
  };

  const TRANG_THAI_SC_LABEL = {
    Moi: 'Mới',
    DangXuLy: 'Đang xử lý',
    DaXuLy: 'Đã xử lý',
  };

  const TRANG_THAI_DX_LABEL = {
    ChoDuyet: 'Chờ duyệt',
    DaDuyet: 'Đã duyệt',
    TuChoi: 'Từ chối',
  };

  function mucDoPill(mucDo) {
    const map = {
      KhanCap: 'pill-red',
      Cao: 'pill-amber',
      TrungBinh: 'pill-gold',
      Thap: 'pill-green',
    };
    return `<span class="pill ${map[mucDo] || 'pill-gray'}">${esc(MUC_DO_LABEL[mucDo] || mucDo)}</span>`;
  }

  function suCoStatusPill(trangThai) {
    const map = {
      Moi: 'pill-red',
      DangXuLy: 'pill-amber',
      DaXuLy: 'pill-green',
    };
    return `<span class="pill ${map[trangThai] || 'pill-gray'}">${esc(TRANG_THAI_SC_LABEL[trangThai] || trangThai)}</span>`;
  }

  let managerIncidentRows = [];

  function renderManagerIncidents() {
    const incidentEl = document.getElementById('managerIncidentsList');
    if (!incidentEl) return;
    const severity = document.getElementById('managerIncidentSeverityFilter')?.value || '';
    const status = document.getElementById('managerIncidentStatusFilter')?.value || '';
    const rows = managerIncidentRows.filter(sc =>
      (!severity || (sc.mucDo ?? sc.muc_do) === severity) &&
      (!status || (sc.trangThai ?? sc.trang_thai) === status));

    if (!rows.length) {
      incidentEl.innerHTML = '<tr><td colspan="9"><p class="helper-text" role="status">Không có sự cố phù hợp với bộ lọc.</p></td></tr>';
      return;
    }

    incidentEl.innerHTML = rows.map(sc => {
      const id = Number(sc.id);
      const mucDo = sc.mucDo ?? sc.muc_do ?? 'TrungBinh';
      const trangThai = sc.trangThai ?? sc.trang_thai ?? 'Moi';
      const soPhong = sc.soPhong ?? sc.so_phong ?? sc.phongId ?? '';
      const tenKhu = sc.tenKhuTro ?? sc.ten_khu_tro ?? '—';
      const nguoiBao = sc.tenNguoiBao ?? sc.ten_nguoi_bao ?? '—';
      const moTa = sc.moTa ?? sc.mo_ta ?? '';
      const ketQua = sc.ketQua ?? sc.ket_qua ?? '';
      const taoLuc = sc.taoLuc ?? sc.tao_luc ?? '';
      const xuLyXongLuc = sc.xuLyXongLuc ?? sc.xu_ly_xong_luc ?? '';
      const actionBtn = trangThai !== 'DaXuLy'
        ? `<button type="button" class="btn btn-secondary btn-sm" data-update-sc="${id}" data-sc-status="${esc(trangThai)}">Cập nhật</button>`
        : '';
      return `<tr>
        <td>${esc(tenKhu)}</td>
        <td>${esc(soPhong)}</td>
        <td>${mucDoPill(mucDo)}</td>
        <td>${esc(moTa)}</td>
        <td>${esc(nguoiBao)}</td>
        <td>${esc(taoLuc || '—')}</td>
        <td>${suCoStatusPill(trangThai)}</td>
        <td>${esc(ketQua || '—')}${xuLyXongLuc ? `<div class="helper-text">Hoàn thành lúc: ${esc(xuLyXongLuc)}</div>` : ''}</td>
        <td>${actionBtn}</td>
      </tr>`;
    }).join('');

    incidentEl.querySelectorAll('[data-update-sc]').forEach(btn => {
      btn.addEventListener('click', () => openUpdateIncidentModal(
        Number(btn.dataset.updateSc), btn.dataset.scStatus));
    });
  }

  function deXuatPill(trangThai) {
    const map = {
      ChoDuyet: 'pill-amber',
      DaDuyet: 'pill-green',
      TuChoi: 'pill-red',
    };
    return `<span class="pill ${map[trangThai] || 'pill-gray'}">${esc(TRANG_THAI_DX_LABEL[trangThai] || trangThai)}</span>`;
  }

  function roomStatusPill(trangThai) {
    const map = {
      Trong: ['pill-green', 'Trống'],
      DaThue: ['pill-amber', 'Đang thuê'],
      BaoTri: ['pill-red', 'Bảo trì'],
    };
    const [cls, label] = map[trangThai] || ['pill-gray', trangThai || '—'];
    return `<span class="pill ${cls}">${esc(label)}</span>`;
  }


  document.getElementById('managerIncidentSeverityFilter')?.addEventListener('change', renderManagerIncidents);
  document.getElementById('managerIncidentStatusFilter')?.addEventListener('change', renderManagerIncidents);

  // ── Màn Phòng khu tôi / Người thuê: dùng dữ liệu server, không còn bảng mẫu cứng ──
  function managerTableState(columns, message, retry) {
    return `<tr><td class="manager-table-state" colspan="${columns}"><p role="status">${message}</p>${retry
      ? `<button type="button" class="btn btn-secondary btn-sm" onclick="${retry}()">Tải lại</button>` : ''}</td></tr>`;
  }

  async function showManagerLoadError(error, body, columns, countId, retry, isCurrent) {
    // Lỗi từ chối dùng chung nhiều trường hợp; chỉ báo chưa phân công khi máy chủ xác nhận danh sách khu rỗng.
    const denied = error.message === 'Khong tim thay du lieu hoac khong co quyen truy cap.';
    const sites = denied ? await window.bridge.call('KHU_TRO_LAY_TAT_CA', {}).catch(() => null) : null;
    if (!isCurrent()) return;
    const unassigned = Array.isArray(sites) && sites.length === 0;
    set(countId, unassigned ? 'Chưa được phân công khu' : 'Chưa tải được dữ liệu');
    body.innerHTML = managerTableState(columns, unassigned
      ? 'Tài khoản chưa được phân công khu trọ. Hãy liên hệ Chủ trọ và đăng nhập lại sau khi được phân công.'
      : 'Không tải được dữ liệu. Hãy thử tải lại; nếu vẫn lỗi, liên hệ Chủ trọ.', retry);
  }

  let managerRooms = [];
  let selectedRoomId = null;
  let roomsRequest = 0;

  function selectManagerRoom(id) {
    selectedRoomId = managerRooms.some(r => Number(r.id) === Number(id)) ? Number(id) : null;
    updateManagerRowSelection('phong-body', selectedRoomId);
    syncManagerButtons();
  }

  function updateManagerRowSelection(bodyId, selectedId) {
    document.getElementById(bodyId)?.querySelectorAll('tr[data-id]').forEach(tr => {
      const selected = Number(tr.dataset.id) === selectedId;
      tr.classList.toggle('sel', selected);
      tr.querySelector('.manager-row-choice')?.setAttribute('aria-pressed', String(selected));
    });
  }

  async function renderManagerRooms() {
    const body = document.getElementById('phong-body');
    if (!body) return;
    const canAct = managerCan('PHONG_CAP_NHAT');
    const columns = canAct ? 6 : 5;
    const actionHeader = body.closest?.('table')?.querySelector('thead th:last-child');
    if (actionHeader) actionHeader.hidden = !canAct;
    const request = ++roomsRequest;
    const selection = selectedRoomId;
    managerRooms = [];
    selectManagerRoom(null);
    set('phong-count', 'Đang tải…');
    body.innerHTML = managerTableState(columns, 'Đang tải phòng…');
    try {
      const result = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
      if (request !== roomsRequest) return;
      managerRooms = roomsInManagerScope(result);
      selectedRoomId = selection;
      const q = (document.getElementById('room-search')?.value || '').toLowerCase().trim();
      const filter = document.getElementById('room-trang_thai')?.value || '';
      const rows = managerRooms.filter(r => {
        const st = r.trangThai ?? r.trang_thai;
        return (!q || String(r.soPhong ?? r.so_phong ?? '').toLowerCase().includes(q)) && (!filter || st === filter);
      });
      if (selectedRoomId !== null && !rows.some(r => Number(r.id) === selectedRoomId)) selectedRoomId = null;
      body.innerHTML = rows.map(r => {
        const st = r.trangThai ?? r.trang_thai;
        const id = Number(r.id);
        const label = st === 'DaThue' ? 'Đang thuê' : st === 'BaoTri' ? 'Bảo trì' : 'Phòng trống';
        const cls = st === 'DaThue' ? 'rent' : st === 'BaoTri' ? 'warn' : 'avail';
        return `<tr data-id="${id}" class="${selectedRoomId === id ? 'sel' : ''}" onclick="selectManagerRoom(${id})">
          <td><button type="button" class="manager-row-choice" aria-pressed="${selectedRoomId === id}" onclick="event.stopPropagation();selectManagerRoom(${id})">${esc(r.soPhong ?? r.so_phong ?? '')}</button></td>
          <td class="num">${esc(r.soNguoiToiDa ?? r.so_nguoi_toi_da ?? '')}</td>
          <td class="num">${esc(r.soNguoiHienTai ?? 0)}/${esc(r.soNguoiToiDa ?? '')}</td>
          <td><span class="tag ${cls}">${label}</span></td>
          <td>${esc(r.moTa ?? r.mo_ta ?? '')}</td>
          ${canAct ? `<td><button type="button" class="btn btn-outline btn-sm" aria-label="Sửa phòng ${esc(r.soPhong ?? r.so_phong ?? '')}" onclick="event.stopPropagation();editSelectedManagerRoom(${id})">${editIcon}</button></td>` : ''}
        </tr>`;
      }).join('') || managerTableState(columns, q || filter
        ? 'Không có phòng phù hợp với bộ lọc. Hãy đổi từ khóa hoặc trạng thái.'
        : 'Chưa có phòng nào trong khu được gán.');
      const count = document.getElementById('phong-count');
      if (count) count.textContent = `Tổng: ${rows.length} bản ghi`;
      selectManagerRoom(selectedRoomId);
    } catch (e) {
      if (request !== roomsRequest) return;
      managerRooms = [];
      selectedRoomId = null;
      selectManagerRoom(null);
      await showManagerLoadError(e, body, columns, 'phong-count', 'renderManagerRooms', () => request === roomsRequest);
    }
  }

  function managerRoomValues(v) {
    const soPhong = String(v.soPhong ?? '').trim();
    const soNguoiToiDa = Number(v.soNguoiToiDa);
    if (!soPhong) throw Error('Vui lòng nhập mã số phòng.');
    if (!Number.isInteger(soNguoiToiDa) || soNguoiToiDa <= 0 || soNguoiToiDa > 2147483647)
      throw Error('Sức chứa phải là số nguyên dương hợp lệ.');
    return { soPhong, soNguoiToiDa, moTa: String(v.moTa ?? '').trim() };
  }

  function managerRoomFields(room) {
    return [
      { name: 'soPhong', label: 'Mã số phòng', value: room?.soPhong ?? room?.so_phong ?? '', required: true, maxlength: 20 },
      { name: 'soNguoiToiDa', label: 'Sức chứa', type: 'number', value: room?.soNguoiToiDa ?? room?.so_nguoi_toi_da ?? 2, required: true, min: Math.max(1, room?.soNguoiHienTai ?? 0), max: 2147483647, step: 1 },
      { name: 'moTa', label: 'Mô tả', type: 'textarea', value: room?.moTa ?? room?.mo_ta ?? '', maxlength: 500 },
    ];
  }

  function addManagerRoom() {
    if (!managerCan('PHONG_THEM') || managerWritePending) return;
    const site = managerSiteId();
    openModal({ title: 'Thêm phòng trong khu phụ trách',
      fields: [...managerRoomFields(), { name: 'giaThue', label: 'Giá thuê ban đầu (đ/tháng)', type: 'number', required: true, min: 0.01, max: 9999999999.99, step: 0.01 }],
      onSubmit: async values => {
        if (!managerCan('PHONG_THEM') || managerSiteId() !== site) throw Error('Phân công hoặc quyền đã thay đổi. Hãy tải lại.');
        const giaThue = Number(values.giaThue);
        if (!Number.isFinite(giaThue) || giaThue <= 0 || giaThue > 9999999999.99) throw Error('Giá thuê phải lớn hơn 0 và trong giới hạn hợp lệ.');
        await window.bridge.call('PHONG_THEM', { khuTroId: site, ...managerRoomValues(values), giaThue });
        await renderManagerRooms();
      }
    });
  }

  function editSelectedManagerRoom(roomId) {
    if (!managerCan('PHONG_CAP_NHAT')) { UIChrome.showToast('Chủ trọ chưa cấp quyền sửa phòng.'); return; }
    const targetId = roomId == null ? selectedRoomId : Number(roomId);
    const room = managerRooms.find(r => Number(r.id) === targetId);
    if (!room) { UIChrome.showToast('Vui lòng chọn một phòng.'); return; }
    selectManagerRoom(Number(room.id));
    openModal({
      title: 'Sửa phòng ' + (room.soPhong ?? room.so_phong),
      fields: [...managerRoomFields(room),
        { name: 'trangThai', label: 'Trạng thái', type: 'select', value: room.trangThai ?? room.trang_thai ?? 'Trong', options: [
          { value: 'Trong', label: 'Phòng trống' }, { value: 'DaThue', label: 'Đang thuê' }, { value: 'BaoTri', label: 'Bảo trì' }] }],
      onSubmit: async v => {
        if (!managerCan('PHONG_CAP_NHAT')) throw Error('Chủ trọ chưa cấp quyền sửa phòng.');
        if (!['Trong', 'DaThue', 'BaoTri'].includes(v.trangThai)) throw Error('Trạng thái phòng không hợp lệ.');
        await window.bridge.call('PHONG_CAP_NHAT', { phongId: Number(room.id), ...managerRoomValues(v), trangThai: v.trangThai });
        UIChrome.showToast('Đã cập nhật phòng.');
        await renderManagerRooms();
      }
    });
  }

  let deletingRoom = false;
  async function deleteSelectedManagerRoom() {
    if (deletingRoom) return;
    if (!managerCan('PHONG_XOA') || !managerSiteId()) { UIChrome.showToast('Chủ trọ phải cấp quyền xóa phòng trong khu được phân công.'); return; }
    const room = managerRooms.find(r => Number(r.id) === selectedRoomId);
    if (!room) { UIChrome.showToast('Vui lòng chọn một phòng.'); return; }
    deletingRoom = true;
    syncManagerButtons();
    try {
      if (!await confirmDialog(`Xóa phòng ${room.soPhong ?? room.so_phong}? Chỉ xóa được phòng không còn cư dân và hợp đồng mở.`)) return;
      await window.bridge.call('PHONG_XOA', { phongId: Number(room.id) });
      UIChrome.showToast('Đã xóa phòng.');
      selectManagerRoom(null);
      await renderManagerRooms();
    } catch (e) { UIChrome.showToast(e.message); }
    finally { deletingRoom = false; syncManagerButtons(); }
  }

  let managerTenants = [];
  let selectedManagerTenantId = null;
  let managerTenantRooms = [];
  let tenantsRequest = 0;
  function selectManagerTenant(id) {
    selectedManagerTenantId = managerTenants.some(t => Number(t.id) === Number(id)) ? Number(id) : null;
    updateManagerRowSelection('khach_thue-body', selectedManagerTenantId);
    syncManagerButtons();
  }
  function openManagerTenantDocs(id) {
    window.TamTruFiles.open({ taiKhoanId: Number(id), canEdit: false });
  }

  async function renderManagerTenants() {
    const body = document.getElementById('khach_thue-body');
    if (!body) return;
    const canAct = ['KHACH_THUE_CAP_NHAT', 'KHACH_THUE_CHUYEN_PHONG', 'KHACH_THUE_TRA_PHONG', 'TAI_KHOAN_DAT_LAI_MAT_KHAU'].some(managerCan);
    const columns = canAct ? 5 : 4;
    const actionHeader = body.closest?.('table')?.querySelector('thead th:last-child');
    if (actionHeader) actionHeader.hidden = !canAct;
    const request = ++tenantsRequest;
    const selection = selectedManagerTenantId;
    managerTenants = [];
    managerTenantRooms = [];
    selectManagerTenant(null);
    set('tenant-count', 'Đang tải…');
    body.innerHTML = managerTableState(columns,'Đang tải người thuê…');
    try {
      const rooms = roomsInManagerScope(await window.bridge.call('PHONG_LAY_TAT_CA', {}) || []);
      if (request !== tenantsRequest) return;
      // ponytail: API đọc theo phòng nên dùng N+1; thêm endpoint theo khu nếu số phòng lớn.
      // Không gọi phongId=0: danh sách chưa gán phòng hiện không có ranh giới khu.
      const lists = await Promise.all(rooms.map(async r => {
        const tenants = await window.bridge.call('KHACH_THUE_LAY_THEO_PHONG', { phongId: Number(r.id) }) || [];
        return tenants.map(t => ({ ...t, phongId: Number(r.id), soPhong: r.soPhong ?? r.so_phong }));
      }));
      if (request !== tenantsRequest) return;
      managerTenants = lists.flat();
      managerTenantRooms = rooms;
      const roomFilter = document.getElementById('tenant-room');
      if (roomFilter) {
        const keep = roomFilter.value;
        roomFilter.innerHTML = '<option value="">Tất cả phòng trong khu</option>' + rooms.map(r =>
          `<option value="${Number(r.id)}">${esc(r.soPhong ?? r.so_phong ?? r.id)}</option>`).join('');
        roomFilter.value = rooms.some(r => String(r.id) === keep) ? keep : '';
      }
      const q = (document.getElementById('tenant-search')?.value || '').toLowerCase().trim();
      const tamTru = document.getElementById('tenant-tam-tru')?.value || '';
      const rows = managerTenants.filter(t => (!roomFilter?.value || String(t.phongId) === roomFilter.value) &&
        (!tamTru || t.daDangKyTamTru === (tamTru === 'true')) &&
        (!q || [t.hoTen, t.cccd, t.soDienThoai].some(v => String(v ?? '').toLowerCase().includes(q))));
      selectedManagerTenantId = rows.some(t => Number(t.id) === selection) ? selection : null;
      body.innerHTML = rows.map(t => {
        const id = Number(t.id);
        const name = esc(t.hoTen ?? '');
        const actions = [
          managerCan('KHACH_THUE_CAP_NHAT') ? `<button type="button" class="btn btn-outline btn-sm" data-tenant-action="edit" data-tenant-id="${id}" aria-label="Sửa hồ sơ ${name}" title="Sửa hồ sơ" onclick="event.stopPropagation();editSelectedManagerTenant(${id})">${editIcon}</button>` : '',
          managerCan('KHACH_THUE_CHUYEN_PHONG') ? `<button type="button" class="btn btn-outline btn-sm" data-tenant-action="move" data-tenant-id="${id}" aria-label="Chuyển phòng cho ${name}" title="Chuyển phòng" onclick="event.stopPropagation();moveSelectedManagerTenant(${id})">${moveIcon}</button>` : '',
          managerCan('KHACH_THUE_TRA_PHONG') ? `<button type="button" class="btn btn-danger btn-sm" data-tenant-action="checkout" data-tenant-id="${id}" aria-label="Trả phòng cho ${name}" title="Trả phòng" onclick="event.stopPropagation();checkoutSelectedManagerTenant(${id})">${checkoutIcon}</button>` : '',
          managerCan('TAI_KHOAN_DAT_LAI_MAT_KHAU') ? `<button type="button" class="btn btn-outline btn-sm" data-tenant-action="password" data-tenant-id="${id}" aria-label="Đặt lại mật khẩu cho ${name}" title="Đặt lại mật khẩu" onclick="event.stopPropagation();resetTenantPasswordUI(${id})">${keyIcon}</button>` : '',
        ].join('');
        const residence = [
          managerCan('TAM_TRU_FILE_DANH_SACH') ? `<button type="button" class="btn btn-outline btn-sm" data-residence-action="docs" data-tenant-id="${id}" aria-label="Xem hồ sơ tạm trú của ${name}" title="Xem hồ sơ tạm trú" onclick="event.stopPropagation();openManagerTenantDocs(${id})">${folderIcon}</button>` : '',
          managerCan('KHACH_THUE_CAP_NHAT_TAM_TRU') ? `<button type="button" class="btn btn-outline btn-sm" data-residence-action="toggle" data-tenant-id="${id}" aria-label="Đổi trạng thái tạm trú của ${name}" title="Đổi trạng thái nội bộ" onclick="event.stopPropagation();updateManagerTenantTamTru(${id})">${editIcon}</button>` : '',
        ].join('');
        const meta = [t.cccd, fmtDateOnly(t.ngaySinh), t.soDienThoai, t.queQuan]
          .filter(v => v && v !== '—').map(v => esc(v)).join(' · ');
        return `<tr data-id="${id}" class="${selectedManagerTenantId === id ? 'sel' : ''}" onclick="selectManagerTenant(${id})">
        <td>${esc(t.soPhong ?? '—')}</td>
        <td class="tenant-profile"><button type="button" class="manager-row-choice" aria-pressed="${selectedManagerTenantId === id}" onclick="event.stopPropagation();selectManagerTenant(${id})">${name}</button>${meta ? `<div class="tenant-meta">${meta}</div>` : ''}</td>
        <td>${typeof t.biKhoa === 'boolean' ? `<span class="tag ${t.biKhoa ? 'bad' : 'done'}" title="${esc(t.biKhoa ? t.lyDoKhoa ?? '' : '')}">${t.biKhoa ? 'Đã khóa' : 'Hoạt động'}</span>` : '—'}</td>
        <td><div class="tenant-residence"><span class="tag ${t.daDangKyTamTru ? 'done' : 'warn'}">${t.daDangKyTamTru ? 'Đã nộp' : 'Chưa nộp'}</span>${residence}</div></td>
        ${canAct ? `<td class="tenant-actions">${actions}</td>` : ''}
      </tr>`;
      }).join('') || managerTableState(columns,q || roomFilter?.value || tamTru
        ? 'Không có người thuê phù hợp với bộ lọc. Hãy đổi phòng, tạm trú hoặc từ khóa.'
        : 'Chưa có người thuê trong khu.');
      syncManagerButtons();
      const count = document.getElementById('tenant-count');
      if (count) count.textContent = `Tổng: ${rows.length} bản ghi`;
    } catch (e) {
      if (request !== tenantsRequest) return;
      managerTenants = [];
      await showManagerLoadError(e, body, columns, 'tenant-count', 'renderManagerTenants', () => request === tenantsRequest);
    }
  }

  function managerTenantForAction(action, id = selectedManagerTenantId) {
    if (!managerCan(action)) { UIChrome.showToast('Chủ trọ chưa cấp quyền thực hiện thao tác này.'); return null; }
    const tenant = managerTenants.find(t => Number(t.id) === Number(id));
    if (!tenant) UIChrome.showToast('Vui lòng chọn người thuê trong bảng.');
    return tenant;
  }

  function editSelectedManagerTenant(id = selectedManagerTenantId) {
    const t = managerTenantForAction('KHACH_THUE_CAP_NHAT', id);
    if (!t) return;
    openModal({
      title: 'Sửa hồ sơ — ' + t.hoTen,
      fields: [
        { name: 'hoTen', label: 'Họ tên', value: t.hoTen ?? '', required: true, maxlength: 100 },
        { name: 'ngaySinh', label: 'Ngày sinh', type: 'date', value: (t.ngaySinh ?? '').slice(0, 10), required: true, min: '1000-01-01', max: (() => { const d = new Date(); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })() },
        { name: 'cccd', label: 'CCCD (12 số)', value: t.cccd ?? '', required: true, minlength: 12, maxlength: 12, pattern: '[0-9]{12}', title: 'CCCD phải gồm đúng 12 chữ số.' },
        { name: 'soDienThoai', label: 'Số điện thoại', type: 'tel', value: t.soDienThoai ?? '', required: true, minlength: 9, maxlength: 15, pattern: '[0-9]{9,15}', title: 'SĐT phải gồm 9 đến 15 chữ số.' },
        { name: 'queQuan', label: 'Quê quán', value: t.queQuan ?? '', required: true, maxlength: 200 },
        { name: 'noiLamViec', label: 'Nơi học / làm', value: t.noiLamViec ?? '', maxlength: 200 },
      ],
      onSubmit: async v => {
        if (!managerCan('KHACH_THUE_CAP_NHAT')) throw Error('Chủ trọ chưa cấp quyền sửa hồ sơ.');
        const payload = { taiKhoanId: Number(t.id) };
        for (const name of ['hoTen', 'ngaySinh', 'cccd', 'soDienThoai', 'queQuan', 'noiLamViec']) payload[name] = String(v[name] ?? '').trim();
        if (!payload.hoTen || !payload.queQuan) throw Error('Vui lòng nhập họ tên và quê quán.');
        if (!/^\d{12}$/.test(payload.cccd)) throw Error('CCCD phải gồm đúng 12 chữ số.');
        if (!/^[0-9]{9,15}$/.test(payload.soDienThoai)) throw Error('Số điện thoại không hợp lệ.');
        const birth = new Date(payload.ngaySinh + 'T00:00:00');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.ngaySinh) || !Number.isFinite(birth.getTime()) || payload.ngaySinh < '1000-01-01' || birth >= new Date(new Date().setHours(0, 0, 0, 0)))
          throw Error('Ngày sinh phải là ngày trong quá khứ.');
        await window.bridge.call('KHACH_THUE_CAP_NHAT', payload);
        UIChrome.showToast('Đã cập nhật hồ sơ.');
        await renderManagerTenants();
      },
    });
  }

  function moveSelectedManagerTenant(id = selectedManagerTenantId) {
    const t = managerTenantForAction('KHACH_THUE_CHUYEN_PHONG', id);
    if (!t) return;
    const targets = managerTenantRooms.filter(r => Number(r.id) !== Number(t.phongId) &&
      (r.trangThai ?? r.trang_thai) !== 'BaoTri' && (r.soNguoiHienTai ?? 0) < r.soNguoiToiDa);
    if (!targets.length) { UIChrome.showToast('Không còn phòng đủ chỗ trong khu được phân công.'); return; }
    openModal({
      title: 'Chuyển phòng — ' + t.hoTen,
      fields: [{ name: 'phongId', label: 'Phòng mới trong khu phụ trách', type: 'select', value: String(targets[0].id),
        options: targets.map(r => ({ value: String(r.id), label: r.soPhong ?? r.so_phong ?? String(r.id) })) }],
      onSubmit: async v => {
        if (!managerCan('KHACH_THUE_CHUYEN_PHONG')) throw Error('Chủ trọ chưa cấp quyền chuyển phòng.');
        const phongIdMoi = Number(v.phongId);
        if (!targets.some(r => Number(r.id) === phongIdMoi)) throw Error('Vui lòng chọn phòng mới trong danh sách.');
        await window.bridge.call('KHACH_THUE_CHUYEN_PHONG', { taiKhoanId: Number(t.id), phongIdMoi });
        UIChrome.showToast('Đã chuyển phòng.');
        selectManagerTenant(null);
        await renderManagerTenants();
      },
    });
  }

  async function checkoutSelectedManagerTenant(id = selectedManagerTenantId) {
    if (managerWritePending) return;
    const t = managerTenantForAction('KHACH_THUE_TRA_PHONG', id);
    if (!t) return;
    managerWritePending = true;
    syncManagerButtons();
    try {
      if (!await confirmDialog(`Cho ${t.hoTen} trả phòng ${t.soPhong}? Lịch sử cư trú vẫn được giữ lại.`)) return;
      await window.bridge.call('KHACH_THUE_TRA_PHONG', { taiKhoanId: Number(t.id) });
      UIChrome.showToast('Đã trả phòng.');
      selectManagerTenant(null);
      await renderManagerTenants();
    } catch (e) { UIChrome.showToast(e.message); }
    finally { managerWritePending = false; syncManagerButtons(); }
  }

  async function updateManagerTenantTamTru(id) {
    if (managerWritePending) return;
    const t = managerTenantForAction('KHACH_THUE_CAP_NHAT_TAM_TRU', id);
    if (!t) return;
    managerWritePending = true;
    syncManagerButtons();
    try {
      await window.bridge.call('KHACH_THUE_CAP_NHAT_TAM_TRU', { taiKhoanId: Number(t.id), daDangKyTamTru: !t.daDangKyTamTru });
      UIChrome.showToast('Đã đổi trạng thái tạm trú nội bộ.');
      await renderManagerTenants();
    } catch (e) { UIChrome.showToast(e.message); }
    finally { managerWritePending = false; syncManagerButtons(); }
  }

  function resetTenantPasswordUI(id) {
    if (!managerCan('TAI_KHOAN_DAT_LAI_MAT_KHAU')) { UIChrome.showToast('Chủ trọ chưa cấp quyền đặt lại mật khẩu.'); return; }
    const tenant = managerTenants.find(t => Number(t.id) === Number(id));
    if (!tenant?.tenDangNhap) { UIChrome.showToast('Không tìm thấy tên đăng nhập của người thuê.'); return; }
    openModal({
      title: 'Đặt lại mật khẩu — ' + (tenant.hoTen ?? ''),
      fields: [{ name: 'matKhauMoi', label: 'Mật khẩu mới (tối thiểu 6 ký tự)', type: 'text', required: true, minlength: 6, maxlength: 200 }],
      onSubmit: async v => {
        if ((v.matKhauMoi || '').length < 6) throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
        await window.bridge.call('TAI_KHOAN_DAT_LAI_MAT_KHAU', { tenDangNhap: tenant.tenDangNhap, matKhauMoi: v.matKhauMoi });
        UIChrome.showToast('Đã đặt lại mật khẩu.');
      }
    });
  }
  Object.assign(window, { renderManagerRooms, renderManagerTenants, openManagerTenantDocs, addManagerRoom, editSelectedManagerRoom, selectManagerRoom,
    resetTenantPasswordUI, deleteSelectedManagerRoom, selectManagerTenant,
    editSelectedManagerTenant, moveSelectedManagerTenant, checkoutSelectedManagerTenant, updateManagerTenantTamTru });
  syncManagerButtons();
  await loadManagerPermissions();

  // ── loadOverview ──────────────────────────────────────────────────────────
  async function loadOverview() {
    // 1. Khu trọ
    let areaName = 'Chưa tải được khu phụ trách';
    let hasAssignedSite = null;
    try {
      const khus = await window.bridge.call('KHU_TRO_LAY_TAT_CA', {}) || [];
      const khuList = Array.isArray(khus) ? khus : (khus.items || []);
      hasAssignedSite = khuList.length > 0;
      set('mgKpiKhu', khuList.length);
      areaName = khuList.length === 0 ? 'Chưa được phân công khu'
        : khuList.length === 1 ? (khuList[0].tenKhuTro || khuList[0].ten_khu_tro || 'Khu được phân công')
        : `${khuList.length} khu phụ trách`;
    } catch (e) {
      set('mgKpiKhu', '–');
    }
    document.querySelectorAll('[data-manager-scope]').forEach(el => { el.textContent = areaName; });

    // 2. Phòng khu tôi
    cachedRooms = [];
    const statusChart = document.getElementById('managerRoomStatus');
    if (statusChart) statusChart.innerHTML = '';
    ['mgKpiPhong', 'mgKpiDangThue', 'mgKpiTrong'].forEach(id => set(id, '–'));
    const grid = document.getElementById('managerRoomGrid');
    if (hasAssignedSite === false) {
      if (grid) grid.innerHTML = '<p class="helper-text" role="status">Tài khoản chưa được phân công khu trọ. Hãy liên hệ Chủ trọ và đăng nhập lại sau khi được phân công.</p>';
    } else try {
      const phongs = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
      const list = Array.isArray(phongs) ? phongs : (phongs.items || []);
      cachedRooms = list;
      const getStatus = p => p.trangThai ?? p.trang_thai ?? '';
      const getSoPhong = p => p.soPhong ?? p.so_phong ?? '';
      const dangThue = list.filter(p => getStatus(p) === 'DaThue').length;
      const trong = list.filter(p => getStatus(p) === 'Trong').length;
      set('mgKpiPhong', list.length);
      set('mgKpiDangThue', dangThue);
      set('mgKpiTrong', trong);
      const statusChart = document.getElementById('managerRoomStatus');
      if (statusChart) {
        const counts = [['Đang thuê', dangThue, 'var(--accent)'], ['Trống', trong, 'var(--green-dot)'], ['Bảo trì', list.filter(p => getStatus(p) === 'BaoTri').length, 'var(--red-dot)']];
        statusChart.innerHTML = counts.map(([label, count, color]) => `<div><span>${label}: <b>${count}</b></span><meter class="${statusChart.dataset.chartSeen ? '' : 'chart-enter'}" min="0" max="${Math.max(1, list.length)}" value="${count}" style="accent-color:${color}" aria-label="${label}">${count}</meter></div>`).join('');
      }


      if (grid) {
        if (list.length === 0) {
          grid.innerHTML = '<p class="helper-text">Chưa có phòng nào trong khu được gán.</p>';
        } else {
          grid.innerHTML = list.slice(0, 24).map(p => {
            const st = getStatus(p);
            return `
              <div class="room-tile ${esc(String(st).toLowerCase())}">
                <div class="room-no">${esc(getSoPhong(p))}</div>
                ${roomStatusPill(st)}
              </div>`;
          }).join('');
        }
      }
    } catch (e) {
      if (grid) grid.innerHTML = '<p class="helper-text" role="status">Không tải được danh sách phòng. Hãy thử lại; nếu vẫn lỗi, liên hệ Chủ trọ.</p>';
    }

    // 3. Sự cố khu tôi: thông tin đầy đủ + lọc mức độ/trạng thái.
    try {
      const suCos = await window.bridge.call('SU_CO_LAY_THEO_KHU', {}) || [];
      managerIncidentRows = Array.isArray(suCos) ? suCos : (suCos.items || []);
      renderManagerIncidents();
    } catch (e) {
      const incidentEl = document.getElementById('managerIncidentsList');
      if (incidentEl) incidentEl.innerHTML = '<tr><td colspan="9"><p class="helper-text" role="alert">Không tải được danh sách sự cố. Hãy thử tải lại trang hoặc liên hệ Chủ trọ.</p></td></tr>';
    }

    // 4. Đề xuất của tôi / khu tôi
    try {
      const deXuats = await window.bridge.call('DE_XUAT_LAY_TAT_CA', {}) || [];
      const dxList = Array.isArray(deXuats) ? deXuats : (deXuats.items || []);
      const tbody = document.getElementById('managerProposalsBody')
        || document.querySelector('#managerProposalsCard tbody');
      if (tbody) {
        if (dxList.length === 0) {
          tbody.innerHTML = '<tr><td colspan="4" style="color:var(--text-muted);">Chưa có đề xuất nào.</td></tr>';
        } else {
          tbody.innerHTML = dxList.map(dx => {
            const loai = dx.loai ?? '';
            const nd = dx.noiDung ?? dx.noi_dung ?? '';
            const shortNd = nd.length > 50 ? nd.substring(0, 50) + '…' : nd;
            const tt = dx.trangThai ?? dx.trang_thai ?? '';
            const ph = dx.phanHoi ?? dx.phan_hoi ?? '';
            return `<tr>
              <td>${esc(LOAI_DX_LABEL[loai] || loai)}</td>
              <td title="${esc(nd)}">${esc(shortNd)}</td>
              <td>${deXuatPill(tt)}</td>
              <td>${ph ? esc(ph) : '<span style="color:var(--text-muted);">—</span>'}</td>
            </tr>`;
          }).join('');
        }
      }
    } catch (e) {
      const tbody = document.getElementById('managerProposalsBody')
        || document.querySelector('#managerProposalsCard tbody');
      if (tbody) tbody.innerHTML = '<tr><td colspan="4" style="color:var(--text-muted);">Không tải được đề xuất.</td></tr>';
    }
  }

  // ── Modal: Báo sự cố (SU_CO_TAO) ──────────────────────────────────────────
  function openReportIncidentModal() {
    if (!cachedRooms.length) {
      UIChrome.showToast('Hiện chưa có danh sách phòng để báo sự cố. Vui lòng mở mục Phòng để tải lại rồi thử lại.');
      return;
    }
    const roomField = `<select id="sc-phongId" class="select">
      ${cachedRooms.map(p => `<option value="${Number(p.id)}">Phòng ${esc(p.soPhong ?? p.so_phong ?? p.id)}</option>`).join('')}
    </select>`;

    const html = `
      <div class="field">
        <label for="sc-phongId">Phòng</label>
        ${roomField}
      </div>
      <div class="field">
        <label for="sc-mucDo">Mức độ</label>
        <select id="sc-mucDo" class="select">
          <option value="Thap">Thấp</option>
          <option value="TrungBinh" selected>Trung bình</option>
          <option value="Cao">Cao</option>
          <option value="KhanCap">Khẩn cấp</option>
        </select>
      </div>
      <div class="field">
        <label for="sc-moTa">Mô tả sự cố</label>
        <textarea id="sc-moTa" class="textarea" rows="4" required maxlength="1000" placeholder="Mô tả chi tiết sự cố..."></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-secondary btn-sm" id="sc-cancel-btn">Hủy</button>
        <button type="button" class="btn btn-primary btn-sm" data-validate-submit id="sc-submit-btn">Gửi báo cáo</button>
      </div>`;

    UIChrome.openModal('Báo sự cố phòng', html);
    document.getElementById('sc-cancel-btn')?.addEventListener('click', () => UIChrome.closeModal());
    const submitBtn = document.getElementById('sc-submit-btn');
    submitBtn?.addEventListener('click', async () => {
      const phongId = parseInt(document.getElementById('sc-phongId')?.value || '', 10);
      const mucDo = document.getElementById('sc-mucDo')?.value || 'TrungBinh';
      const moTa = (document.getElementById('sc-moTa')?.value || '').trim();
      if (!Number.isFinite(phongId) || phongId <= 0 || !moTa) {
        UIChrome.showToast('Vui lòng chọn phòng và nhập mô tả sự cố.');
        return;
      }
      try {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang gửi…';
        await window.bridge.call('SU_CO_TAO', { phongId, mucDo, moTa });
        UIChrome.closeModal();
        UIChrome.showToast('Đã báo sự cố thành công.');
        await loadOverview();
      } catch (e) {
        UIChrome.showToast('Lỗi: ' + e.message);
        submitBtn.disabled = false;
        submitBtn.textContent = 'Gửi báo cáo';
      }
    });
  }

  // ── Modal: Cập nhật trạng thái sự cố (SU_CO_CAP_NHAT_TRANG_THAI) ──────────
  function openUpdateIncidentModal(suCoId, currentStatus) {
    const html = `
      <div class="field">
        <label for="scu-trangThai">Trạng thái mới</label>
        <select id="scu-trangThai" class="select">
          <option value="DangXuLy" ${currentStatus === 'Moi' ? 'selected' : ''}>Đang xử lý</option>
          <option value="DaXuLy" ${currentStatus === 'DangXuLy' ? 'selected' : ''}>Đã xử lý</option>
        </select>
      </div>
      <div class="field">
        <label for="scu-ketQua">Kết quả xử lý (tùy chọn)</label>
        <textarea id="scu-ketQua" class="textarea" rows="3" maxlength="1000" placeholder="Ghi chú phương án / kết quả khắc phục..."></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-secondary btn-sm" id="scu-cancel-btn">Hủy</button>
        <button type="button" class="btn btn-primary btn-sm" data-validate-submit id="scu-submit-btn">Lưu cập nhật</button>
      </div>`;

    UIChrome.openModal(`Cập nhật sự cố #${suCoId}`, html);
    document.getElementById('scu-cancel-btn')?.addEventListener('click', () => UIChrome.closeModal());
    const submitBtn = document.getElementById('scu-submit-btn');
    submitBtn?.addEventListener('click', async () => {
      const trangThai = document.getElementById('scu-trangThai')?.value || 'DangXuLy';
      const ketQua = (document.getElementById('scu-ketQua')?.value || '').trim();
      try {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang lưu…';
        await window.bridge.call('SU_CO_CAP_NHAT_TRANG_THAI', {
          suCoId,
          trangThai,
          ketQua: ketQua || undefined,
        });
        UIChrome.closeModal();
        UIChrome.showToast('Đã cập nhật trạng thái sự cố.');
        await loadOverview();
      } catch (e) {
        UIChrome.showToast('Lỗi: ' + e.message);
        submitBtn.disabled = false;
        submitBtn.textContent = 'Lưu cập nhật';
      }
    });
  }

  // ── Modal: Gửi đề xuất (DE_XUAT_TAO) ──────────────────────────────────────
  function openNewProposalModal() {
    const minDate = new Date();
    minDate.setDate(minDate.getDate() + 30);
    const minHandover = `${minDate.getFullYear()}-${String(minDate.getMonth() + 1).padStart(2, '0')}-${String(minDate.getDate()).padStart(2, '0')}`;
    let contracts;
    let contractLoading = false;
    const html = `
      <div class="field">
        <label for="dx-loai">Loại đề xuất</label>
        <select id="dx-loai" class="select">
          <option value="MuaSam">Mua sắm</option>
          <option value="SuaChuaLon">Sửa chữa lớn</option>
          <option value="SuaGia">Sửa giá phòng</option>
          <option value="ChamDutHopDong">Chấm dứt hợp đồng</option>
          <option value="Khac">Khác</option>
        </select>
      </div>
      <div id="dx-termination-fields" hidden>
        <div class="field">
          <label for="dx-hopDongId">Hợp đồng cần chấm dứt (bắt buộc)</label>
          <select id="dx-hopDongId" class="select" disabled><option value="">Chọn hợp đồng</option></select>
        </div>
        <div class="field">
          <label for="dx-ngayBanGiao">Ngày bàn giao dự kiến (báo trước ≥ 30 ngày)</label>
          <input id="dx-ngayBanGiao" class="input" type="date" min="${minHandover}" value="${minHandover}" disabled />
        </div>
      </div>
      <div class="field">
        <label for="dx-noiDung">Nội dung đề xuất</label>
        <textarea id="dx-noiDung" class="textarea" rows="4" required maxlength="1000" placeholder="Trình bày lý do và chi tiết đề xuất gửi Chủ trọ..."></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-secondary btn-sm" id="dx-cancel-btn">Hủy</button>
        <button type="button" class="btn btn-primary btn-sm" data-validate-submit id="dx-submit-btn">Gửi đề xuất</button>
      </div>`;

    UIChrome.openModal('Gửi đề xuất lên Chủ trọ', html);
    document.getElementById('dx-cancel-btn')?.addEventListener('click', () => UIChrome.closeModal());
    const type = document.getElementById('dx-loai');
    const fields = document.getElementById('dx-termination-fields');
    const contract = document.getElementById('dx-hopDongId');
    const handover = document.getElementById('dx-ngayBanGiao');
    type.addEventListener('change', async () => {
      fields.hidden = type.value !== 'ChamDutHopDong';
      handover.disabled = fields.hidden;
      handover.required = !fields.hidden;
      contract.required = !fields.hidden;
      contract.disabled = fields.hidden || (!contracts && contractLoading);
      if (fields.hidden || contracts || contractLoading) return;
      contractLoading = true;
      contract.disabled = true;
      contract.innerHTML = '<option value="">Đang tải hợp đồng…</option>';
      try {
        const rows = await window.bridge.call('HOP_DONG_LAY_TAT_CA', {});
        contracts = (rows || []).filter(c => c.trangThai !== 'ChamDut');
        contract.innerHTML = `<option value="">${contracts.length ? 'Chọn hợp đồng' : 'Không có hợp đồng có thể chọn'}</option>` +
          contracts.map(c => `<option value="${Number(c.id)}">Phòng ${esc(c.soPhong)} — ${esc(c.tenNguoiDaiDien)} (#${Number(c.id)})</option>`).join('');
      } catch (e) {
        contract.innerHTML = '<option value="">Không tải được — chọn lại loại đề xuất để thử</option>';
        UIChrome.showToast('Không tải được hợp đồng: ' + e.message);
      } finally {
        contractLoading = false;
        contract.disabled = fields.hidden;
      }
    });
    const submitBtn = document.getElementById('dx-submit-btn');
    submitBtn.addEventListener('click', async () => {
      const loai = type.value || 'Khac';
      const noiDung = document.getElementById('dx-noiDung').value.trim();
      if (!noiDung) {
        UIChrome.showToast('Vui lòng nhập nội dung đề xuất.');
        return;
      }
      const payload = { loai, noiDung };
      if (loai === 'ChamDutHopDong') {
        const hopDongId = Number(contract.value);
        if (!contracts?.some(c => c.id === hopDongId)) {
          UIChrome.showToast(contract.disabled ? 'Đang tải danh sách hợp đồng.' : 'Vui lòng chọn hợp đồng cần chấm dứt.');
          return;
        }
        const ngayBanGiao = handover.value;
        if (!ngayBanGiao || ngayBanGiao < minHandover) {
          UIChrome.showToast('Ngày bàn giao dự kiến phải ít nhất 30 ngày kể từ hôm nay.');
          return;
        }
        Object.assign(payload, { hopDongId, ngayBanGiao });
      }
      try {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang gửi…';
        await window.bridge.call('DE_XUAT_TAO', payload);
        UIChrome.closeModal();
        UIChrome.showToast('Đã gửi đề xuất chờ Chủ trọ duyệt.');
        await loadOverview();
      } catch (e) {
        UIChrome.showToast('Lỗi: ' + e.message);
        submitBtn.disabled = false;
        submitBtn.textContent = 'Gửi đề xuất';
      }
    });
  }

  document.getElementById('btnManagerReportIssue')?.addEventListener('click', openReportIncidentModal);
  document.getElementById('btnManagerNewProposal')?.addEventListener('click', openNewProposalModal);

  const panes = document.querySelectorAll('.manager-pane');
  const nav = document.querySelectorAll('.nav-btn[data-manager-pane]');
  nav.forEach(btn => btn.addEventListener('click', async () => {
    const pane = document.getElementById(btn.getAttribute('data-manager-pane'));
    if (!pane) return;
    panes.forEach(section => { section.hidden = section !== pane; });
    nav.forEach(link => {
      link.classList.toggle('active', link === btn);
      if (link === btn) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    document.querySelectorAll('.sidebar.open, #drawerBackdrop.open').forEach(el => el.classList.remove('open'));
    pane.parentElement.scrollTop = 0;
    pane.querySelector('h1')?.focus({ preventScroll: true });
    await loadManagerPermissions();
    if (pane.id === 'manager-overview') loadOverview();
    if (pane.id === 'manager-incidents') return loadOverview();
    if (pane.id === 'manager-billing') return loadInvoices();
    if (pane.id === 'tab-phong') renderManagerRooms();
    if (pane.id === 'tab-khach_thue') renderManagerTenants();
  }));

  loadOverview();
  startAutoRefresh(loadOverview, 30000);
});

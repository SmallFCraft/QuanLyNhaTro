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
    document.getElementById('phong-body')?.querySelectorAll('tr[data-id]').forEach(tr =>
      tr.classList.toggle('sel', Number(tr.dataset.id) === selectedRoomId));
    const edit = document.getElementById('btn-edit-room');
    if (edit) edit.disabled = selectedRoomId === null;
  }

  async function renderManagerRooms() {
    const body = document.getElementById('phong-body');
    if (!body) return;
    const request = ++roomsRequest;
    const selection = selectedRoomId;
    managerRooms = [];
    selectManagerRoom(null);
    set('phong-count', 'Đang tải…');
    body.innerHTML = managerTableState(7, 'Đang tải phòng…');
    try {
      const result = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
      if (request !== roomsRequest) return;
      managerRooms = result;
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
          <td><b>${esc(r.soPhong ?? r.so_phong ?? '')}</b></td>
          <td class="num">${fmtMoney(r.giaThue ?? r.gia_thue)}</td>
          <td class="num">${esc(r.soNguoiToiDa ?? r.so_nguoi_toi_da ?? '')}</td>
          <td class="num">${esc(r.soNguoiHienTai ?? 0)}/${esc(r.soNguoiToiDa ?? '')}</td>
          <td><span class="tag ${cls}">${label}</span></td>
          <td>${esc(r.moTa ?? r.mo_ta ?? '')}</td>
          <td><button class="btn btn-outline btn-sm" aria-label="Sửa phòng ${esc(r.soPhong ?? r.so_phong ?? '')}" onclick="event.stopPropagation();editSelectedManagerRoom(${id})"><i class="fas fa-edit" aria-hidden="true"></i></button></td>
        </tr>`;
      }).join('') || managerTableState(7, q || filter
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
      await showManagerLoadError(e, body, 7, 'phong-count', 'renderManagerRooms', () => request === roomsRequest);
    }
  }

  function editSelectedManagerRoom(roomId) {
    const targetId = Number.isFinite(Number(roomId)) ? Number(roomId) : selectedRoomId;
    const room = managerRooms.find(r => Number(r.id) === targetId);
    if (!room) { UIChrome.showToast('Vui lòng chọn một phòng.'); return; }
    selectManagerRoom(Number(room.id));
    openModal({
      title: 'Sửa phòng ' + (room.soPhong ?? room.so_phong),
      fields: [
        { name: 'soPhong', label: 'Số phòng', type: 'text', value: room.soPhong ?? room.so_phong ?? '', required: true },
        { name: 'giaThue', label: 'Giá thuê (đ)', type: 'number', value: room.giaThue ?? room.gia_thue ?? 0, required: true },
        { name: 'soNguoiToiDa', label: 'Sức chứa', type: 'number', value: room.soNguoiToiDa ?? room.so_nguoi_toi_da ?? 2, required: true },
        { name: 'trangThai', label: 'Trạng thái', type: 'select', value: room.trangThai ?? room.trang_thai ?? 'Trong', options: [
          { value: 'Trong', label: 'Phòng trống' }, { value: 'DaThue', label: 'Đang thuê' }, { value: 'BaoTri', label: 'Bảo trì' }] }
      ],
      onSubmit: async v => {
        await window.bridge.call('PHONG_CAP_NHAT', {
          phongId: Number(room.id), soPhong: v.soPhong, giaThue: Number(v.giaThue),
          soNguoiToiDa: Number(v.soNguoiToiDa), trangThai: v.trangThai
        });
        UIChrome.showToast('Đã cập nhật phòng.');
        await renderManagerRooms();
      }
    });
  }

  let managerTenants = [];
  let tenantsRequest = 0;
  async function renderManagerTenants() {
    const body = document.getElementById('khach_thue-body');
    if (!body) return;
    const request = ++tenantsRequest;
    managerTenants = [];
    set('tenant-count', 'Đang tải…');
    body.innerHTML = managerTableState(10, 'Đang tải người thuê…');
    try {
      const rooms = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
      if (request !== tenantsRequest) return;
      // ponytail: API đọc theo phòng nên dùng N+1; thêm endpoint theo khu nếu số phòng lớn.
      // Không gọi phongId=0: danh sách chưa gán phòng hiện không có ranh giới khu.
      const lists = await Promise.all(rooms.map(async r => {
        const tenants = await window.bridge.call('KHACH_THUE_LAY_THEO_PHONG', { phongId: Number(r.id) }) || [];
        return tenants.map(t => ({ ...t, phongId: Number(r.id), soPhong: r.soPhong ?? r.so_phong }));
      }));
      if (request !== tenantsRequest) return;
      managerTenants = lists.flat();
      const roomFilter = document.getElementById('tenant-room');
      if (roomFilter) {
        const keep = roomFilter.value;
        roomFilter.innerHTML = '<option value="">Tất cả phòng trong khu</option>' + rooms.map(r =>
          `<option value="${Number(r.id)}">${esc(r.soPhong ?? r.so_phong ?? r.id)}</option>`).join('');
        roomFilter.value = rooms.some(r => String(r.id) === keep) ? keep : '';
      }
      const q = (document.getElementById('tenant-search')?.value || '').toLowerCase().trim();
      const rows = managerTenants.filter(t => (!roomFilter?.value || String(t.phongId) === roomFilter.value) &&
        (!q || [t.hoTen, t.cccd, t.soDienThoai].some(v => String(v ?? '').toLowerCase().includes(q))));
      body.innerHTML = rows.map(t => `<tr data-id="${Number(t.id)}">
        <td>${esc(t.soPhong ?? '—')}</td><td><span class="tag done">Đang thuê</span></td>
        <td><b>${esc(t.hoTen ?? '')}</b></td><td class="mono">${esc(t.cccd ?? '')}</td>
        <td class="mono">${esc(t.ngaySinh ?? '')}</td><td class="mono">${esc(t.soDienThoai ?? '')}</td>
        <td>${esc(t.queQuan ?? '')}</td><td><span class="tag done">Hoạt động</span></td>
        <td><span class="tag ${t.daDangKyTamTru ? 'done' : 'warn'}">${t.daDangKyTamTru ? 'Đã nộp' : 'Chưa nộp'}</span></td>
        <td><button class="btn btn-outline btn-sm" aria-label="Đặt lại mật khẩu cho ${esc(t.hoTen ?? '')}" onclick="resetTenantPasswordUI(${Number(t.id)})"><i class="fas fa-key" aria-hidden="true"></i></button></td>
      </tr>`).join('') || managerTableState(10, q || roomFilter?.value
        ? 'Không có người thuê phù hợp với bộ lọc. Hãy đổi phòng hoặc từ khóa.'
        : 'Chưa có người thuê trong khu.');
      const count = document.getElementById('tenant-count');
      if (count) count.textContent = `Tổng: ${rows.length} bản ghi`;
    } catch (e) {
      if (request !== tenantsRequest) return;
      managerTenants = [];
      await showManagerLoadError(e, body, 10, 'tenant-count', 'renderManagerTenants', () => request === tenantsRequest);
    }
  }

  function resetTenantPasswordUI(id) {
    const tenant = managerTenants.find(t => Number(t.id) === Number(id));
    if (!tenant?.tenDangNhap) { UIChrome.showToast('Không tìm thấy tên đăng nhập của người thuê.'); return; }
    openModal({
      title: 'Đặt lại mật khẩu — ' + (tenant.hoTen ?? ''),
      fields: [{ name: 'matKhauMoi', label: 'Mật khẩu mới (tối thiểu 6 ký tự)', type: 'text', required: true }],
      onSubmit: async v => {
        if ((v.matKhauMoi || '').length < 6) throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
        await window.bridge.call('TAI_KHOAN_DAT_LAI_MAT_KHAU', { tenDangNhap: tenant.tenDangNhap, matKhauMoi: v.matKhauMoi });
        UIChrome.showToast('Đã đặt lại mật khẩu.');
      }
    });
  }
  window.renderManagerRooms = renderManagerRooms;
  window.renderManagerTenants = renderManagerTenants;
  window.editSelectedManagerRoom = editSelectedManagerRoom;
  window.selectManagerRoom = selectManagerRoom;
  window.resetTenantPasswordUI = resetTenantPasswordUI;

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

    // 3. Sự cố khu tôi (sắp xếp KhanCap trước từ server)
    try {
      const suCos = await window.bridge.call('SU_CO_LAY_THEO_KHU', {}) || [];
      const suCoList = Array.isArray(suCos) ? suCos : (suCos.items || []);
      const incidentEl = document.getElementById('managerIncidentsList');
      if (incidentEl) {
        if (suCoList.length === 0) {
          incidentEl.innerHTML = '<p class="helper-text">Không có sự cố nào trong khu.</p>';
        } else {
          incidentEl.innerHTML = suCoList.map(sc => {
            const id = sc.id;
            const mucDo = sc.mucDo ?? sc.muc_do ?? 'TrungBinh';
            const trangThai = sc.trangThai ?? sc.trang_thai ?? 'Moi';
            const soPhong = sc.soPhong ?? sc.so_phong ?? sc.phongId ?? '';
            const moTa = sc.moTa ?? sc.mo_ta ?? '';
            const ketQua = sc.ketQua ?? sc.ket_qua ?? '';
            const actionBtn = trangThai !== 'DaXuLy'
              ? `<button type="button" class="btn btn-secondary btn-sm" data-update-sc="${Number(id)}" data-sc-status="${esc(trangThai)}">Cập nhật</button>`
              : '';
            return `
              <div class="incident-row" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid rgba(15,23,42,0.06);flex-wrap:wrap;">
                <div style="display:flex;flex-direction:column;gap:4px;min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    ${mucDoPill(mucDo)}
                    <strong>Phòng ${esc(soPhong)}</strong>
                    ${suCoStatusPill(trangThai)}
                  </div>
                  <div style="font-size:13px;color:var(--text);">${esc(moTa)}</div>
                  ${ketQua ? `<div class="helper-text">Kết quả: ${esc(ketQua)}</div>` : ''}
                </div>
                <div>${actionBtn}</div>
              </div>`;
          }).join('');

          incidentEl.querySelectorAll('[data-update-sc]').forEach(btn => {
            btn.addEventListener('click', () => {
              const scId = Number(btn.dataset.updateSc);
              const curStatus = btn.dataset.scStatus;
              openUpdateIncidentModal(scId, curStatus);
            });
          });
        }
      }
    } catch (e) {
      const incidentEl = document.getElementById('managerIncidentsList');
      if (incidentEl) incidentEl.innerHTML = '<p class="helper-text">Không tải được danh sách sự cố.</p>';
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
        <textarea id="sc-moTa" class="textarea" rows="4" maxlength="1000" placeholder="Mô tả chi tiết sự cố..."></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-secondary btn-sm" id="sc-cancel-btn">Hủy</button>
        <button type="button" class="btn btn-primary btn-sm" id="sc-submit-btn">Gửi báo cáo</button>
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
        <button type="button" class="btn btn-primary btn-sm" id="scu-submit-btn">Lưu cập nhật</button>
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
          <select id="dx-hopDongId" class="select"><option value="">Chọn hợp đồng</option></select>
        </div>
        <div class="field">
          <label for="dx-ngayBanGiao">Ngày bàn giao dự kiến (báo trước ≥ 30 ngày)</label>
          <input id="dx-ngayBanGiao" class="input" type="date" min="${minHandover}" value="${minHandover}" required />
        </div>
      </div>
      <div class="field">
        <label for="dx-noiDung">Nội dung đề xuất</label>
        <textarea id="dx-noiDung" class="textarea" rows="4" maxlength="1000" placeholder="Trình bày lý do và chi tiết đề xuất gửi Chủ trọ..."></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-secondary btn-sm" id="dx-cancel-btn">Hủy</button>
        <button type="button" class="btn btn-primary btn-sm" id="dx-submit-btn">Gửi đề xuất</button>
      </div>`;

    UIChrome.openModal('Gửi đề xuất lên Chủ trọ', html);
    document.getElementById('dx-cancel-btn')?.addEventListener('click', () => UIChrome.closeModal());
    const type = document.getElementById('dx-loai');
    const fields = document.getElementById('dx-termination-fields');
    const contract = document.getElementById('dx-hopDongId');
    const handover = document.getElementById('dx-ngayBanGiao');
    type.addEventListener('change', async () => {
      fields.hidden = type.value !== 'ChamDutHopDong';
      if (fields.hidden || contracts || contract.disabled) return;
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
        contract.disabled = false;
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
  nav.forEach(btn => btn.addEventListener('click', () => {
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
    if (pane.id === 'manager-overview') loadOverview();
    if (pane.id === 'manager-incidents') return loadOverview();
    if (pane.id === 'tab-phong') renderManagerRooms();
    if (pane.id === 'tab-khach_thue') renderManagerTenants();
  }));

  loadOverview();
  startAutoRefresh(loadOverview, 30000);
});

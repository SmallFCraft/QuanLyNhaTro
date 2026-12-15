// Màn hình phân quyền chỉ dùng trong cửa sổ Administrator trên server.
let _permsData = null;
let _currentRole = 'QuanLy';
let _permsDraft = new Set();

const ROLE_LABELS = {
  Administrator: { name: 'Quản trị viên', icon: 'M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4Z', desc: 'Tài khoản, phân quyền, cấu hình và nhật ký' },
  ChuTro: { name: 'Chủ trọ', icon: 'M2 7l5 4 5-7 5 7 5-4-3 13H5L2 7Z', desc: 'Giám sát, phân công và phê duyệt' },
  QuanLy: { name: 'Quản lý khu trọ', icon: 'M3 7h18v13H3zM9 7V4h6v3M3 12h18M10 12v2h4v-2', desc: 'Nhân viên phụ trách vận hành' },
  LeTan: { name: 'Lễ tân', icon: 'M3 4h18v16H3zM10 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0M5 16v-1a3 3 0 0 1 6 0v1M14 9h4M14 14h4', desc: 'Xác nhận lịch xem và ghi nhận nhu cầu thuê' },
  NhanVien: { name: 'Nhân viên', icon: 'M2 16h20v3H2zM4 16v-2a8 8 0 0 1 6-7.75M20 16v-2a8 8 0 0 0-6-7.75M10 12V5h4v7', desc: 'Phụ trách phòng và xử lý kỹ thuật' },
  CongAn: { name: 'Công an phường', icon: 'M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4ZM8 12l3 3 5-6', desc: 'Cán bộ kiểm tra cư trú' },
  KhachThue: { name: 'Khách thuê phòng', icon: 'M3 11 12 3l9 8v10H3zM9 21v-6h6v6', desc: 'Người thuê xem hóa đơn' }
};

const PERMISSION_GROUPS = [
  ['Tài khoản & đăng nhập', {
    DANG_NHAP: 'Đăng nhập', DANG_XUAT: 'Đăng xuất', DOI_MAT_KHAU: 'Đổi mật khẩu',
    TAI_KHOAN_LAY_TAT_CA: 'Xem danh sách tài khoản', TAI_KHOAN_TAO: 'Tạo tài khoản',
    TAI_KHOAN_CAP_NHAT: 'Cập nhật tài khoản', TAI_KHOAN_KHOA: 'Khóa tài khoản',
    TAI_KHOAN_MO_KHOA: 'Mở khóa tài khoản', TAI_KHOAN_DAT_LAI_MAT_KHAU: 'Đặt lại mật khẩu tài khoản',
    TAI_KHOAN_XOA: 'Xóa tài khoản'
  }, 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M19 8v6m-3-3h6'],
  ['Phân quyền & cấu hình', {
    PHAN_QUYEN_CUA_TOI: 'Xem quyền thao tác của mình', PHAN_QUYEN_LAY_MA_TRAN: 'Xem phân quyền các vai trò', PHAN_QUYEN_CAP_NHAT_VAI_TRO: 'Cập nhật quyền của vai trò',
    CAU_HINH_LAY: 'Xem cấu hình công khai', CAU_HINH_DAY_DU: 'Xem cấu hình đầy đủ', CAU_HINH_CAP_NHAT: 'Cập nhật cấu hình',
    CAU_HINH_EMAIL_LAY: 'Xem cấu hình SMTP', CAU_HINH_EMAIL_LUU: 'Lưu cấu hình SMTP', CAU_HINH_EMAIL_XOA: 'Xoá cấu hình SMTP đã lưu',
    CAU_HINH_EMAIL_XAC_THUC: 'Bật / tắt xác thực email khi đăng ký'
  }, 'M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4ZM8 12l3 3 5-6'],
  ['Khu trọ', {
    KHU_TRO_LAY_TAT_CA: 'Xem danh sách khu trọ', KHU_TRO_THEM: 'Thêm khu trọ', KHU_TRO_CAP_NHAT: 'Cập nhật khu trọ',
    KHU_TRO_PHAN_CONG_QUAN_LY: 'Phân công quản lý khu trọ', KHU_TRO_UY_QUYEN: 'Ủy quyền hợp đồng cho quản lý',
    KHU_TRO_THU_HOI_UY_QUYEN: 'Thu hồi ủy quyền hợp đồng', KHU_TRO_UY_QUYEN_CUA_TOI: 'Kiểm tra ủy quyền của mình',
    KHU_TRO_XOA: 'Xóa khu trọ', KHU_TRO_NGUNG_HOAT_DONG: 'Ngừng hoạt động khu trọ'
  }, 'M4 21V3h12v18M2 21h20M16 9h4v12M8 7h4M8 11h4M8 15h4M9 21v-3h2v3'],
  ['Phòng', {
    PHONG_LAY_TAT_CA: 'Xem danh sách phòng', PHONG_LAY_CHI_TIET: 'Xem chi tiết phòng',
    PHONG_THEM: 'Thêm phòng', PHONG_CAP_NHAT: 'Cập nhật phòng', PHONG_XOA: 'Xóa phòng'
  }, 'M4 21V3h13v18M2 21h20M13 12h.01'],
  ['Khách thuê', {
    KHACH_THUE_GUI_MA_EMAIL: 'Gửi mã xác minh email', KHACH_THUE_DANG_KY: 'Đăng ký khách thuê', KHACH_THUE_DANG_KY_TRANG_THAI: 'Xem trạng thái xác thực email khi đăng ký', KHACH_THUE_THEM: 'Thêm khách thuê', KHACH_THUE_CAP_NHAT: 'Cập nhật khách thuê',
    KHACH_THUE_CHUYEN_PHONG: 'Chuyển phòng cho khách thuê', KHACH_THUE_TRA_PHONG: 'Trả phòng cho khách thuê',
    KHACH_THUE_XOA: 'Xóa khách thuê', KHACH_THUE_TIM_KIEM: 'Tìm kiếm khách thuê',
    KHACH_THUE_HO_SO_CUA_TOI: 'Xem hồ sơ của mình', KHACH_THUE_CAP_NHAT_LIEN_HE: 'Cập nhật thông tin liên hệ khách thuê',
    KHACH_THUE_LAY_THEO_PHONG: 'Xem khách thuê theo phòng', KHACH_THUE_LAY_TRANG: 'Xem người thuê theo trang (Chủ trọ)'
  }, 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75'],
  ['Hợp đồng & nhận phòng', {
    HOP_DONG_TAO: 'Tạo hợp đồng', HOP_DONG_GIA_HAN: 'Gia hạn hợp đồng', HOP_DONG_CHAM_DUT: 'Chấm dứt hợp đồng',
    HOP_DONG_LAY_TAT_CA: 'Xem danh sách hợp đồng', HOP_DONG_SINH_QR: 'Tạo mã QR nhận phòng', HOP_DONG_CUA_TOI: 'Xem hợp đồng của mình',
    PHU_LUC_LAY: 'Xem phụ lục hợp đồng', PHU_LUC_CAP_NHAT: 'Cập nhật phụ lục hợp đồng', KHACH_THUE_NHAN_PHONG_QR: 'Nhận phòng bằng QR hoặc PIN',
    HOP_DONG_DONG_Y: 'Đồng ý điều khoản hợp đồng', HOP_DONG_TU_CHOI: 'Từ chối điều khoản hợp đồng',
    HOP_DONG_CAP_NHAT_DIEU_KHOAN: 'Gửi lại điều khoản hợp đồng', HOP_DONG_GHI_NHAN_COC: 'Ghi nhận đã thu tiền cọc',
    HOP_DONG_MAU_LAY: 'Xem mẫu hợp đồng', HOP_DONG_MAU_LUU: 'Lưu phiên bản mẫu hợp đồng',
    HOP_DONG_TAI_LIEU_DU_LIEU: 'Lấy thông tin lập tài liệu hợp đồng', HOP_DONG_TAI_LIEU_TAO: 'Lập phiên bản tài liệu hợp đồng',
    HOP_DONG_TAI_LIEU_LAY: 'Xem kho tài liệu hợp đồng', HOP_DONG_TAI_LIEU_TEP_LUU: 'Lưu PDF và bản ký hợp đồng',
    HOP_DONG_TAI_LIEU_TEP_TAI: 'Tải tệp hợp đồng'
  }, 'M14 2H4v20h16V8l-6-6ZM14 2v6h6M8 13h8M8 17h5'],
  ['Điện nước', { DIEN_NUOC_LAY_KY_TRUOC: 'Xem chỉ số điện nước kỳ trước', DIEN_NUOC_GHI_SO: 'Ghi chỉ số điện nước' }, 'm13 2-9 12h7l-1 8 10-13h-7l1-7Z'],
  ['Hóa đơn & đối soát', {
    HOA_DON_TAO: 'Tạo hóa đơn', HOA_DON_LAY_TAT_CA: 'Xem danh sách hóa đơn', HOA_DON_THANH_TOAN: 'Ghi nhận thanh toán hóa đơn',
    HOA_DON_CUA_TOI: 'Xem hóa đơn của mình', HOA_DON_KIEM_TRA: 'Kiểm tra thanh toán của khách thuê',
    DOI_SOAT_CHAY: 'Chạy đối soát thanh toán'
  }, 'M5 3h14v18l-3-2-4 2-4-2-3 2V3ZM9 7h6M9 11h6M9 15h3'],
  ['Đặt lịch & công việc', {
    PHONG_LAY_TRONG_PUBLIC: 'Xem phòng trống công khai', KHACH_THUE_DAT_LICH: 'Đặt lịch xem phòng',
    DAT_LICH_TRA_CUU: 'Tra cứu lịch bằng mã riêng', DAT_LICH_NHAN: 'Nhận lịch vào tài khoản', DAT_LICH_CUA_TOI: 'Xem lịch của mình',
    DAT_LICH_NHU_CAU: 'Ghi nhận khách chờ phản hồi hoặc không thuê',
    DAT_LICH_CHUYEN_THUE: 'Chuyển yêu cầu thuê', DAT_LICH_XAC_NHAN: 'Xác nhận CCCD và tài khoản', DAT_LICH_LAY: 'Xem danh sách yêu cầu thuê',
    LICH_KIEM_TRA_LAY: 'Xem danh sách lịch hẹn', LICH_KIEM_TRA_DUYET: 'Xác nhận lịch xem phòng', LICH_KIEM_TRA_TU_CHOI: 'Từ chối lịch hẹn',
    LICH_KIEM_TRA_NHAN_VIEN: 'Xem danh sách nhân viên', LICH_KIEM_TRA_GAN_NV: 'Phân công nhân viên phụ trách phòng',
    LICH_KIEM_TRA_CUA_TOI: 'Xem phòng phụ trách kỹ thuật', LICH_KIEM_TRA_NHAN_VIEC: 'Bắt đầu dẫn khách xem phòng', LICH_KIEM_TRA_HOAN_THANH: 'Ghi kết quả buổi xem phòng'
  }, 'M3 5h18v16H3V5ZM16 3v4M8 3v4M3 11h18M8 15l3 3 5-5'],
  ['Tạm trú & lịch sử cư trú', {
    KHACH_THUE_CAP_NHAT_TAM_TRU: 'Cập nhật tình trạng tạm trú', XUAT_HO_SO_TAM_TRU: 'Xuất hồ sơ tạm trú', LICH_SU_CU_TRU_LAY: 'Xem lịch sử cư trú',
    TAM_TRU_FILE_NOP: 'Nộp tệp hồ sơ tạm trú', TAM_TRU_FILE_DANH_SACH: 'Xem danh sách tệp hồ sơ tạm trú',
    TAM_TRU_FILE_LAY: 'Xem nội dung tệp hồ sơ tạm trú', TAM_TRU_FILE_XOA: 'Xóa tệp hồ sơ tạm trú'
  }, 'M3 4h18v16H3V4ZM10 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0M5 16v-1a3 3 0 0 1 6 0v1M14 8h4M14 12h4M14 16h2'],
  ['Đề xuất', { DE_XUAT_TAO: 'Tạo đề xuất', DE_XUAT_LAY_TAT_CA: 'Xem danh sách đề xuất', DE_XUAT_DUYET: 'Duyệt đề xuất', DE_XUAT_TU_CHOI: 'Từ chối đề xuất' }, 'M9 18h6M9 21h6M8 14a6 6 0 1 1 8 0c-1 1-1 2-1 4H9c0-2 0-3-1-4Z'],
  ['Sự cố', { SU_CO_TAO: 'Báo sự cố', SU_CO_LAY_THEO_KHU: 'Xem sự cố theo khu trọ', SU_CO_CAP_NHAT_TRANG_THAI: 'Cập nhật trạng thái sự cố' }, 'm12 3 10 18H2L12 3ZM12 9v5M12 17h.01'],
  ['Báo cáo doanh thu', { BAO_CAO_TONG_QUAN: 'Xem báo cáo tổng quan doanh thu' }, 'M3 3v18h18M7 16v-5M12 16V7M17 16v-8'],
  ['Nhật ký', { NHAT_KY_LAY: 'Xem nhật ký hệ thống' }, 'M3 5h18v16H3V5ZM16 3v4M8 3v4M3 11h18M8 15l3 3 5-5']
];

function permissionMatrixKey(value) {
  if (Array.isArray(value)) return `[${value.map(permissionMatrixKey).sort().join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort()
    .map(key => `${JSON.stringify(key)}:${permissionMatrixKey(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

async function loadPerms() {
  try {
    const res = await window.bridge.call('PHAN_QUYEN_LAY_MA_TRAN', {});
    if (!res || permissionMatrixKey(res) === permissionMatrixKey(_permsData)) return;
    _permsData = res;
    renderPermsRoleSelector();
    selectPermsRole(_currentRole);
  } catch (err) {
    toast(err.message, 'err');
  }
}

function renderPermsRoleSelector() {
  const c = document.getElementById('permsRoles');
  if (!c || !_permsData) return;
  c.innerHTML = Object.entries(ROLE_LABELS).map(([vaiTro, meta]) => {
    const on = vaiTro === _currentRole ? ' active' : '';
    return `<button type="button" class="perms-vai_tro-btn${on}" onclick="selectPermsRole('${vaiTro}')">
      <svg class="perms-role-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${meta.icon}" /></svg>
      <span class="vai_tro-title">${meta.name}</span>
      <span class="vai_tro-desc">${meta.desc}</span>
    </button>`;
  }).join('');
}

function actionsForRole(vaiTro) {
  const effective = _permsData?.hieuLuc || [];
  const active = effective.filter(x => (x.vaiTro || x.VaiTro) === vaiTro).map(x => x.hanhDong || x.HanhDong).filter(Boolean);
  if ((_permsData?.vaiTroTuyChinh || []).includes(vaiTro)) return active;
  if (active.length) return active;
  const defaults = _permsData?.macDinh || [];
  return defaults.find(x => (x.vaiTro || x.VaiTro) === vaiTro)?.hanhDong || [];
}

// Trần quyền vai trò do máy chủ công bố; thiếu hoTro (máy chủ cũ) thì không khóa.
function supportedForRole(vaiTro) {
  const hoTro = _permsData?.hoTro;
  if (!Array.isArray(hoTro)) return null;
  return new Set((hoTro.find(x => (x.vaiTro || x.VaiTro) === vaiTro)?.hanhDong) || []);
}

function selectPermsRole(vaiTro) {
  _currentRole = vaiTro;
  renderPermsRoleSelector();
  _permsDraft = new Set(actionsForRole(vaiTro));
  renderPermsCheckboxes();
}

function togglePermAction(input) {
  if (input.checked) _permsDraft.add(input.dataset.code);
  else _permsDraft.delete(input.dataset.code);
  const group = input.closest('.perm-group-card');
  const inputs = [...group.querySelectorAll('input[type="checkbox"]')];
  group.querySelector('.perm-group-count').textContent =
    `${inputs.filter(item => item.checked).length}/${inputs.length} quyền đã chọn`;
}

function renderPermsCheckboxes() {
  const container = document.getElementById('permsGroups');
  if (!container || !_permsData) return;

  const catalog = new Map((_permsData.danhSachHanhDong || _permsData.DanhSachHanhDong || [])
    .map(item => [item.hanhDong || item.HanhDong || item.action, item]).filter(([code]) => code));
  const codes = new Set(catalog.keys());
  (_permsData.macDinh || []).forEach(role => (role.hanhDong || []).forEach(code => codes.add(code)));
  (_permsData.hieuLuc || []).forEach(item => {
    const code = item.hanhDong || item.HanhDong;
    if (code) codes.add(code);
  });
  (_permsData.hoTro || []).forEach(role => (role.hanhDong || role.HanhDong || []).forEach(code => codes.add(code)));
  const supported = supportedForRole(_currentRole);
  const protectedCodes = _currentRole === 'Administrator'
    ? ['DANG_NHAP', 'PHAN_QUYEN_LAY_MA_TRAN', 'PHAN_QUYEN_CAP_NHAT_VAI_TRO'] : [];
  const groups = PERMISSION_GROUPS.map(([title, labels, icon]) => [title,
    Object.keys(labels).filter(code => codes.has(code)).map(code => ({ code, desc: labels[code], blocked: supported !== null && !supported.has(code), locked: protectedCodes.includes(code) || code === 'PHAN_QUYEN_CUA_TOI' })), icon]);
  const known = new Set(PERMISSION_GROUPS.flatMap(([, labels]) => Object.keys(labels)));
  groups.push(['Khác', [...codes].filter(code => !known.has(code)).map(code => {
    const item = catalog.get(code);
    return { code, desc: item?.moTa || item?.MoTa || item?.description || 'Quyền chưa có mô tả', blocked: supported !== null && !supported.has(code), locked: code === 'PHAN_QUYEN_CUA_TOI' };
  }), 'M4 4h5v5H4V4ZM15 4h5v5h-5V4ZM4 15h5v5H4v-5ZM15 15h5v5h-5v-5Z']);

  container.innerHTML = groups.filter(([, items]) => items.length).map(([title, items, icon]) => `
    <details class="perm-group-card">
      <summary class="perm-group-header">
        <span class="perm-group-heading">
          <svg class="perm-group-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icon}" /></svg>
          <span class="perm-group-title">${esc(title)}</span>
        </span>
        <button type="button" class="btn btn-outline btn-sm" onclick="event.preventDefault();event.stopPropagation();resetPermsGroup(this)">Reset mặc định</button>
        <span class="perm-group-count">${items.filter(item => _permsDraft.has(item.code)).length}/${items.length} quyền đã chọn</span>
      </summary>
      <div class="perm-items-grid">${items.map(({ code, desc, blocked, locked }) => `
        <label class="perm-item${blocked ? ' perm-item-blocked' : ''}">
          <input type="checkbox" ${_permsDraft.has(code) ? 'checked' : ''} ${blocked || locked ? 'disabled' : ''} title="${blocked ? 'Không áp dụng cho vai trò này' : locked ? 'Quyền nền, không thể thu hồi' : ''}" onchange="togglePermAction(this)" data-code="${esc(code)}">
          <div class="perm-info">
            <span class="perm-desc">${esc(desc)}</span>
            ${blocked ? '<span class="perm-desc">Không áp dụng cho vai trò này</span>' : locked ? '<span class="perm-desc">Quyền nền, không thể thu hồi</span>' : ''}
          </div>
        </label>`).join('')}
      </div>
    </details>`).join('');
}

async function resetPermsGroup(button) {
  if (!_permsData) return;
  const role = _currentRole;
  const draft = _permsDraft;
  const group = button.closest('.perm-group-card');
  const title = group.querySelector('.perm-group-title').textContent;
  const defaults = _permsData.macDinh?.find(item => (item.vaiTro || item.VaiTro) === role)?.hanhDong;
  if (!Array.isArray(defaults)) { toast('Không tải được quyền mặc định của vai trò này.', 'err'); return; }
  if (!await confirmDialog(`Khôi phục quyền mặc định nhóm “${title}” của ${ROLE_LABELS[role].name}? Thay đổi chỉ được ghi khi bấm Lưu phân quyền.`)) return;
  if (draft !== _permsDraft) return;
  group.querySelectorAll('input[type="checkbox"]').forEach(input => {
    if (input.disabled) return;
    input.checked = defaults.includes(input.dataset.code);
    togglePermAction(input);
  });
  toast('Đã khôi phục nhóm về mặc định. Bấm Lưu phân quyền để áp dụng.', 'info');
}

function resetPermsDraft() {
  if (!_permsData) return;
  selectPermsRole(_currentRole);
  toast('Đã khôi phục trạng thái ban đầu.', 'info');
}

async function saveRolePermissions() {
  if (!_permsData) return;
  const currentRole = _currentRole;
  const effective = _permsData.hieuLuc || [];
  const rolePermissions = effective.filter(x => x.vaiTro === currentRole).map(x => x.hanhDong);
  const current = new Set(rolePermissions.length || (_permsData.vaiTroTuyChinh || []).includes(currentRole)
    ? rolePermissions
    : _permsData.macDinh?.find(x => x.vaiTro === currentRole)?.hanhDong || []);
  const supported = supportedForRole(currentRole);
  const draft = supported ? new Set([..._permsDraft].filter(x => supported.has(x))) : _permsDraft;
  const protectedCodes = currentRole === 'Administrator'
    ? ['DANG_NHAP', 'PHAN_QUYEN_LAY_MA_TRAN', 'PHAN_QUYEN_CAP_NHAT_VAI_TRO'] : [];
  const thuHoi = [...current].filter(x => !draft.has(x) && !protectedCodes.includes(x) && x !== 'PHAN_QUYEN_CUA_TOI');
  const capQuyen = [...draft].filter(x => !current.has(x) && x !== 'PHAN_QUYEN_CUA_TOI');
  try {
    const res = await window.bridge.call('PHAN_QUYEN_CAP_NHAT_VAI_TRO', {
      VaiTro: currentRole,
      ThuHoi: thuHoi,
      CapQuyen: capQuyen
    });
    _permsData.hieuLuc = effective.filter(x => x.vaiTro !== currentRole)
      .concat([...new Set([...current].filter(x => !thuHoi.includes(x)).concat(capQuyen))]
        .map(hanhDong => ({ vaiTro: currentRole, hanhDong })));
    _permsData.vaiTroTuyChinh = [...new Set([...(_permsData.vaiTroTuyChinh || []), currentRole])];
    toast(res?.message || `Đã cập nhật phân quyền cho vai trò ${ROLE_LABELS[currentRole]?.name || currentRole}!`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

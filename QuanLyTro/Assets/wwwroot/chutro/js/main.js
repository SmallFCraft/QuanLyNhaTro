// Khung và điều hướng màn hình Chủ trọ. Tiện ích dùng chung ở ../shared/js/ui.js.
const LANDLORD_TITLES = {
  dash: 'Tổng quan vận hành cơ sở',
  khu_tro: 'Khu trọ',
  de_xuat: 'Đề xuất chờ duyệt',
  phong: 'Danh sách phòng trọ',
  hop_dong: 'Hợp đồng & khách thuê',
  reports: 'Thống kê doanh thu',
  su_co: 'Quản lý sự cố',
  tai_khoan: 'Quản lý tài khoản',
  perms: 'Quản lý phân quyền',
  cai_dat: 'Cài đặt nhận tiền & QR thanh toán',
  nhat_ky: 'Nhật ký hệ thống'
};

const LANDLORD_LOADERS = {
  dash: () => window.loadBaoCaoTongQuan(),
  khu_tro: () => loadSiteAssignments(),
  de_xuat: () => window.loadLandlordProposals(),
  phong: () => loadRooms(),
  hop_dong: () => loadContracts(),
  reports: () => loadReports(),
  su_co: () => loadIncidents(),
  tai_khoan: () => refreshAccountsPane(),
  perms: () => loadPerms(),
  cai_dat: () => loadCaiDat(),
  nhat_ky: () => loadNhatKy(true)
};

let _currentTab = 'dash';

async function loadLandlordTab(tabKey) {
  _currentTab = tabKey || _currentTab;
  document.getElementById('modtitle').textContent = LANDLORD_TITLES[_currentTab] || '';
  Object.keys(LANDLORD_TITLES).forEach(k => {
    const el = document.getElementById('tab-' + k);
    if (el) el.hidden = (k !== _currentTab);
  });
  document.querySelectorAll('#chutro .tabs .tab').forEach(t => {
    t.classList.toggle('on', t.dataset.tab === _currentTab);
  });
  try {
    const loader = LANDLORD_LOADERS[_currentTab];
    // Nhật ký tự làm mới 5s chỉ khi đang mở tab đó.
    if (_currentTab === 'nhat_ky') window.startNhatKyAutoRefresh?.();
    else window.stopNhatKyAutoRefresh?.();
    await loader?.();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function initBillingMonths() {
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  for (const id of ['inv-month']) {
    const input = document.getElementById(id);
    if (input && !input.value) input.value = month;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initBillingMonths();
  // auth.js điều hướng sang đây kèm ?u=<tên đã encode> và ?vai_tro=ChuTro|QuanLy.
  const params = new URLSearchParams(window.location.search);
  const name = params.get('u');
  if (name) document.getElementById('uname').textContent = name;
  applyLandlordRoleView(params.get('vai_tro') || 'ChuTro');
  loadLandlordTab('dash');

  // ponytail: tự động làm mới tab hiện tại mỗi 30s + khi quay lại cửa sổ — thay nút F5 / Tải lại.
  startAutoRefresh(() => _currentTab === 'nhat_ky' ? undefined : loadLandlordTab(_currentTab), 30000);
});

/**
 * Giao diện thích ứng theo vai trò. Server vẫn là nơi quyết định quyền cuối cùng ở mọi TCP hanh_dong —
 * đây chỉ là ẩn/hiện cho đúng trải nghiệm.
 * - ChuTro: hiện tab Phân quyền, huy hiệu Chủ trọ (Toàn quyền).
 * - QuanLy: ẩn tab Phân quyền, huy hiệu Quản lý cơ sở.
 */
function applyLandlordRoleView(vai_tro) {
  const isManager = vai_tro === 'QuanLy';
  const badge = document.getElementById('user-vai_tro-badge');
  const statusRole = document.getElementById('statusRole');
  const permsBtn = document.getElementById('tabbtn-perms');

  if (badge) {
    badge.innerHTML = isManager
      ? '<i class="fas fa-user-tie"></i> Quản lý cơ sở'
      : '<i class="fas fa-crown"></i> Chủ trọ (Toàn quyền)';
  }
  if (statusRole) statusRole.textContent = isManager ? 'Quản lý cơ sở' : 'Chủ trọ (ChuTro)';
  if (permsBtn) permsBtn.style.display = isManager ? 'none' : '';
  // Cài đặt nhận tiền cũng chỉ Chủ trọ: đổi STK là đổi nơi khách chuyển tiền.
  const caiDatBtn = document.getElementById('tabbtn-cai_dat');
  if (caiDatBtn) caiDatBtn.style.display = isManager ? 'none' : '';
  // Nhật ký hệ thống chỉ Chủ trọ: chứa hành vi của toàn bộ người dùng.
  const nhatKyBtn = document.querySelector('[data-tab="nhat_ky"]');
  if (nhatKyBtn) nhatKyBtn.hidden = isManager;
  if (isManager && _currentTab === 'nhat_ky') loadLandlordTab('dash');
  document.title = isManager ? 'Quản Lý Khu Trọ — Quản lý cơ sở' : 'Quản Lý Khu Trọ — Chủ trọ';
}

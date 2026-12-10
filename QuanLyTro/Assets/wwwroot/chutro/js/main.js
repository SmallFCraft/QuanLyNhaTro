// Khung giám sát Chủ trọ; nghiệp vụ vận hành nằm ở giao diện Quản lý.
const LANDLORD_TITLES = {
  dash: 'Tổng quan vận hành cơ sở',
  khu_tro: 'Khu trọ',
  de_xuat: 'Đề xuất chờ duyệt',
  phong: 'Danh sách phòng trọ',
  hop_dong: 'Hợp đồng & khách thuê',
  reports: 'Thống kê doanh thu',
  su_co: 'Theo dõi sự cố',
  tai_khoan: 'Quản lý tài khoản'
};

const LANDLORD_LOADERS = {
  dash: () => window.loadBaoCaoTongQuan(),
  khu_tro: () => loadSiteAssignments(),
  de_xuat: () => window.loadLandlordProposals(),
  phong: () => loadRooms(),
  hop_dong: () => loadContracts(),
  reports: () => loadReports(),
  su_co: () => loadIncidents(),
  tai_khoan: () => refreshAccountsPane()
};

let _currentTab = 'dash';

async function loadLandlordTab(tabKey) {
  if (tabKey && !Object.hasOwn(LANDLORD_TITLES, tabKey)) return;
  _currentTab = tabKey || _currentTab;
  document.getElementById('modtitle').textContent = LANDLORD_TITLES[_currentTab];
  Object.keys(LANDLORD_TITLES).forEach(k => {
    const el = document.getElementById('tab-' + k);
    if (el) el.hidden = (k !== _currentTab);
  });
  document.querySelectorAll('#chutro .tabs .tab').forEach(t => {
    t.classList.toggle('on', t.dataset.tab === _currentTab);
  });
  try { await LANDLORD_LOADERS[_currentTab]?.(); }
  catch (err) { toast(err.message, 'err'); }
}

function applyLandlordRoleView() {
  const badge = document.getElementById('user-vai_tro-badge');
  const statusRole = document.getElementById('statusRole');
  if (badge) badge.textContent = 'Chủ trọ — giám sát và phê duyệt';
  if (statusRole) statusRole.textContent = 'Chủ trọ (ChuTro)';
  document.title = 'Quản lý nhà trọ — Chủ trọ';
}

document.addEventListener('DOMContentLoaded', () => {
  const name = new URLSearchParams(window.location.search).get('u');
  if (name) document.getElementById('uname').textContent = name;
  applyLandlordRoleView();
  loadLandlordTab('dash');
  startAutoRefresh(() => loadLandlordTab(_currentTab), 30000);
});

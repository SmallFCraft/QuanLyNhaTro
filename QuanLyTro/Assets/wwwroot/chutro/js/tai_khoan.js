// Trang Tài khoản của Chủ trọ: một mô-đun cho ba bảng Staff, Đã thuê và Chưa thuê.
let _accounts = [];            // nhân sự của trang hiện tại (máy chủ đã lọc và cắt trang)
let _sites = [];
let _accountLoadVersion = 0;
let _accountLoadFailed = false;
let _accountSearchTimer = null;
const ACCOUNT_ROLE_LABELS = { ChuTro: 'Chủ trọ', QuanLy: 'Quản lý', LeTan: 'Lễ tân', NhanVien: 'Nhân viên', KhachThue: 'Khách thuê', CongAn: 'Công an' };

// Mỗi mục chỉ dựng DOM khi được mở và mỗi trang 100 dòng: 10k bản ghi không đổ hết vào một innerHTML.
const ACCOUNT_PAGE = 100;
let _accountPage = 1;
let _accountTotal = 0;
let _accountUnfilteredTotal = 0;

function accountFilters(page) {
  const keyword = (document.getElementById('account-search')?.value || '').trim();
  const query = { page, pageSize: ACCOUNT_PAGE };
  if (keyword) query.keyword = keyword;
  return query;
}

function applyStaffPage(result) {
  _accounts = result?.rows || [];
  _accountPage = result?.page || 1;
  _accountTotal = result?.total || 0;
  _accountUnfilteredTotal = result?.unfilteredTotal ?? _accountTotal;
}

// Mở lại trang chỉ là tải trang Staff hiện tại; khu trọ đi kèm để sửa quản lý không gửi khu trọ rỗng.
function loadAccounts() {
  return loadStaffPage();
}

function pagerRow(colspan, page, pages, total, goExpr) {
  if (pages <= 1) return '';
  const start = (page - 1) * ACCOUNT_PAGE + 1;
  const end = Math.min(total, page * ACCOUNT_PAGE);
  const at = (n, label, hint) => `<button type="button" class="btn btn-outline btn-sm" onclick="${goExpr(n)}"${page === n || n < 1 || n > pages ? ' disabled' : ''} aria-label="${hint}">${label}</button>`;
  return `<tr class="pager"><td colspan="${colspan}"><div class="pager-bar">
    ${at(1, '«', 'Trang đầu')} ${at(page - 1, '‹', 'Trang trước')}
    <span class="pager-info">Trang ${page}/${pages} · ${start}–${end} / ${total}</span>
    ${at(page + 1, '›', 'Trang sau')} ${at(pages, '»', 'Trang cuối')}
  </div></td></tr>`;
}

function groupIsOpen(id) {
  const group = document.getElementById(id);
  return !group || group.open;
}

function renderAccounts() {
  const body = document.getElementById('account-body');
  if (!body) return;
  if (_accountLoadFailed) {
    body.innerHTML = '<tr><td colspan="6" role="status">Không tải được tài khoản. Hãy chọn Tải lại.</td></tr>';
    const count = document.getElementById('account-count');
    if (count) count.textContent = '—';
    return;
  }
  const filtering = !!(document.getElementById('account-search')?.value || '').trim();
  const count = document.getElementById('account-count');
  if (count) count.textContent = filtering ? `${_accountTotal}/${_accountUnfilteredTotal}` : String(_accountTotal);
  if (!groupIsOpen('group-staff')) {
    body.innerHTML = '<tr><td colspan="6">Nhấn để mở danh sách tài khoản.</td></tr>';
    return;
  }
  const pages = Math.max(1, Math.ceil(_accountTotal / ACCOUNT_PAGE));
  const pager = pagerRow(6, _accountPage, pages, _accountTotal, n => `goAccountPage(${n})`);
  body.innerHTML = _accounts.map(a => `<tr>
    <td>${escapeHtml(a.tenDangNhap)}</td><td>${escapeHtml(a.hoTen)}</td><td>${escapeHtml(ACCOUNT_ROLE_LABELS[a.vaiTro] || 'Chưa xác định')}</td>
    <td>${a.khuTroId ? escapeHtml(_sites.find(s => s.id === a.khuTroId)?.tenKhuTro || '') : '—'}</td>
    <td>${a.biKhoa ? `Đã khóa${a.lyDoKhoa ? `: ${escapeHtml(a.lyDoKhoa)}` : ''}` : 'Hoạt động'}</td>
    <td class="account-actions"><button type="button" class="btn btn-outline btn-sm" onclick="editAccount(${a.id})">Sửa</button>
    <button class="btn btn-outline btn-sm" onclick="resetAccountPassword(${a.id})">Đặt lại mật khẩu</button>
    ${a.biKhoa ? `<button class="btn btn-outline btn-sm" onclick="unlockAccount(${a.id})">Mở khóa</button>` : `<button class="btn btn-danger btn-sm" onclick="lockAccount(${a.id})">Khóa</button>`}</td>
  </tr>`).join('') + pager || '<tr><td colspan="6">Không có tài khoản.</td></tr>';
}

function goAccountPage(page) {
  _accountPage = page;
  return loadStaffPage();
}

function searchAccounts() {
  _accountPage = 1;
  ++_accountLoadVersion;
  clearTimeout(_accountSearchTimer);
  _accountSearchTimer = setTimeout(loadStaffPage, 300);
}

async function loadStaffPage() {
  const version = ++_accountLoadVersion;
  try {
    const [staff, sites] = await Promise.all([
      window.bridge.call('TAI_KHOAN_LAY_TAT_CA', accountFilters(_accountPage)),
      window.bridge.call('KHU_TRO_LAY_TAT_CA', {})
    ]);
    if (version !== _accountLoadVersion) return;
    applyStaffPage(staff);
    _sites = sites || [];
    _accountLoadFailed = false;
    renderAccounts();
  } catch (err) {
    if (version !== _accountLoadVersion) return;
    _accountLoadFailed = true;
    toast(err.message, 'err');
    renderAccounts();
  }
}

function addStaffAccount() {
  openModal({
    title: 'Tạo tài khoản quản lý / lễ tân',
    fields: [
      { name: 'tenDangNhap', label: 'Tên đăng nhập', required: true, maxlength: 50 },
      { name: 'hoTen', label: 'Họ tên', required: true, maxlength: 100 },
      { name: 'matKhau', label: 'Mật khẩu ban đầu', type: 'password', required: true, minlength: 6, maxlength: 200 },
      { name: 'vaiTro', label: 'Vai trò', type: 'select', options: [{ value: 'QuanLy', label: 'Quản lý' }, { value: 'LeTan', label: 'Lễ tân / thu tiền' }] }
    ],
    onSubmit: async values => {
      await window.bridge.call('TAI_KHOAN_TAO', values);
      toast('Đã tạo tài khoản. Gán khu ở mục Khu trọ nếu là Quản lý.', 'ok');
      await loadAccounts();
    }
  });
}

async function editAccount(id) {
  const a = _accounts.find(x => Number(x.id) === Number(id));
  if (!a) return;
  const roleOptions = ['QuanLy','LeTan'].map(x => `<option value="${x}" ${a.vaiTro === x ? 'selected' : ''}>${ACCOUNT_ROLE_LABELS[x]}</option>`).join('');
  const siteOptions = `<option value="">Không gán</option>` + _sites.map(s => `<option value="${s.id}" ${a.khuTroId === s.id ? 'selected' : ''}>${escapeHtml(s.tenKhuTro)}</option>`).join('');
  const html = `<div class="field"><label for="acc-name">Tên hiển thị</label><input class="input" id="acc-name" value="${escapeHtml(a.hoTen)}" maxlength="100"></div>
    <div class="field"><label for="acc-role">Vai trò</label><select class="select" id="acc-role">${roleOptions}</select></div>
    <div class="field"><label for="acc-site">Khu trọ</label><select class="select" id="acc-site">${siteOptions}</select></div>
    <label class="acc-lock-row" style="display:flex;align-items:center;gap:8px;min-height:44px;margin-bottom:13px;cursor:pointer;">
      <input id="acc-locked" type="checkbox" ${a.biKhoa ? 'checked' : ''}> Tài khoản bị khóa
    </label>
    <div class="field"><label for="acc-lock-reason">Lý do khóa</label><input class="input" id="acc-lock-reason" value="${escapeHtml(a.lyDoKhoa || '')}" maxlength="200"></div>
    <div style="display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:16px;">
      <button type="button" class="btn btn-secondary" id="acc-cancel">Hủy</button>
      <button type="button" class="btn btn-primary" id="acc-save" data-validate-submit>Lưu</button>
    </div>`;
  UIChrome.openModal('Sửa tài khoản', html);
  const siteEl = document.getElementById('acc-site');
  const roleEl = document.getElementById('acc-role');
  // Giữ lựa chọn khu trong bản nháp để quay lại QuanLy không mất khu, nhưng chỉ gửi khi vai trò là QuanLy.
  let draftSite = siteEl?.value ?? '';
  function syncSiteByRole() {
    if (!siteEl || !roleEl) return;
    if (roleEl.value === 'QuanLy') {
      siteEl.disabled = false;
      siteEl.value = draftSite;
    } else {
      if (!siteEl.disabled) draftSite = siteEl.value; // chỉ chốt lúc rời QuanLy
      siteEl.value = '';
      siteEl.disabled = true;
    }
  }
  syncSiteByRole();
  roleEl?.addEventListener('change', syncSiteByRole);
  document.getElementById('acc-cancel')?.addEventListener('click', () => UIChrome.closeModal());
  document.getElementById('acc-save')?.addEventListener('click', async () => {
    try {
      const roleVal = document.getElementById('acc-role').value;
      const siteVal = document.getElementById('acc-site').value;
      await window.bridge.call('TAI_KHOAN_CAP_NHAT', {
        taiKhoanId: id, hoTen: document.getElementById('acc-name').value,
        vaiTro: roleVal,
        khuTroId: roleVal === 'QuanLy' && siteVal ? Number(siteVal) : null,
        biKhoa: document.getElementById('acc-locked').checked,
        lyDoKhoa: document.getElementById('acc-lock-reason').value
      });
      UIChrome.closeModal(); UIChrome.showToast('Đã cập nhật tài khoản.'); await loadAccounts();
    } catch (e) { UIChrome.showToast('Lỗi: ' + e.message); }
  });
}

// Khóa/mở khóa và đặt lại mật khẩu dùng chung cho tài khoản nhân viên và khách thuê.
function targetAccount(id) {
  return _accounts.find(x => x.id === Number(id)) || findTenant(id) || null;
}
function lockAccount(id) {
  const a = targetAccount(id);
  if (!a) return;
  openModal({
    title: `Khóa tài khoản — ${a.hoTen}`,
    fields: [{ name: 'lyDoKhoa', label: 'Lý do khóa', required: true, minlength: 1, maxlength: 200, placeholder: 'Ví dụ: chưa thanh toán tiền phòng' }],
    onSubmit: async v => {
      const lyDo = (v.lyDoKhoa || '').trim();
      if (!lyDo) throw new Error('Vui lòng nhập lý do khóa.');
      await window.bridge.call('TAI_KHOAN_KHOA', { tenDangNhap: a.tenDangNhap, lyDo });
      toast('Đã khóa tài khoản.', 'ok');
      await refreshAccountsPane();
    }
  });
}
async function unlockAccount(id) {
  const a = targetAccount(id);
  if (!a || !await confirmDialog(`Mở khóa tài khoản của ${a.hoTen}?`)) return;
  try {
    await window.bridge.call('TAI_KHOAN_MO_KHOA', { tenDangNhap: a.tenDangNhap });
    toast('Đã mở khóa tài khoản.', 'ok');
    await refreshAccountsPane();
  } catch (e) { toast(e.message, 'err'); }
}
function resetAccountPassword(id) {
  const a = targetAccount(id);
  if (!a) return;
  openModal({
    title: `Đặt lại mật khẩu — ${a.hoTen}`,
    fields: [{ name: 'matKhauMoi', label: 'Mật khẩu mới (6–200 ký tự)', type: 'password', required: true, minlength: 6, maxlength: 200 }],
    onSubmit: async v => {
      if (!v.matKhauMoi || v.matKhauMoi.length < 6 || v.matKhauMoi.length > 200 || !/\S/.test(v.matKhauMoi)) throw new Error('Mật khẩu phải từ 6 đến 200 ký tự, không chỉ khoảng trắng.');
      await window.bridge.call('TAI_KHOAN_DAT_LAI_MAT_KHAU', { tenDangNhap: a.tenDangNhap, matKhauMoi: v.matKhauMoi });
      toast('Đã đặt lại mật khẩu.', 'ok');
    }
  });
}

let _assignmentSites = [];
let _assignmentAccounts = [];
let _assignmentRequest = 0;

async function loadSiteAssignments() {
  const body = document.getElementById('site-assignment-body');
  if (!body) return;
  const request = ++_assignmentRequest;
  _assignmentSites = [];
  _assignmentAccounts = [];
  body.innerHTML = '<tr><td colspan="5" role="status">Đang tải khu trọ…</td></tr>';
  try {
    const [sites, accounts] = await Promise.all([
      window.bridge.call('KHU_TRO_LAY_TAT_CA', {}),
      window.bridge.call('TAI_KHOAN_LAY_TAT_CA', {})
    ]);
    if (request !== _assignmentRequest) return;
    _assignmentSites = sites || [];
    _assignmentAccounts = accounts || [];
    body.innerHTML = _assignmentSites.map(site => {
      const manager = _assignmentAccounts.find(a => a.id === site.quanLyTaiKhoanId);
      return `<tr><td>${escapeHtml(site.tenKhuTro)}</td><td>${escapeHtml(site.diaChi || '—')}</td>
        <td>${manager ? escapeHtml(manager.hoTen || manager.tenDangNhap) + (manager.biKhoa ? ' (Đã khóa)' : '') : 'Chưa phân công'}</td>
        <td>${site.biNgungHoatDong ? 'Ngừng hoạt động' : 'Hoạt động'}</td>
        <td><div class="site-actions"><button type="button" class="btn btn-outline btn-sm" onclick="editSite(${Number(site.id)})">Sửa</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="assignSiteManager(${Number(site.id)})"${site.biNgungHoatDong ? ' disabled' : ''}>Phân công quản lý</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="editSiteDelegation(${Number(site.id)})"${!manager || manager.biKhoa || site.biNgungHoatDong ? ' disabled' : ''}>Ủy quyền hợp đồng</button>
          <button type="button" class="btn btn-outline btn-sm" onclick="revokeSiteDelegation(${Number(site.id)})"${!manager ? ' disabled' : ''}>Thu hồi ủy quyền</button>
          <button type="button" class="btn btn-danger btn-sm" onclick="deleteSite(${Number(site.id)}, this)">Xóa</button></div></td></tr>`;
    }).join('') || '<tr><td colspan="5">Chưa có khu trọ. Chọn “Thêm khu trọ” để tạo khu đầu tiên.</td></tr>';
  } catch (error) {
    if (request !== _assignmentRequest) return;
    body.innerHTML = '<tr><td colspan="5" role="status">Không tải được khu trọ và phân công. Hãy thử Tải lại hoặc kiểm tra quyền truy cập.</td></tr>';
  }
}

function editSite(id) {
  const site = _assignmentSites.find(s => s.id === id);
  if (id !== undefined && !site) return;
  openModal({
    title: site ? `Sửa khu trọ — ${site.tenKhuTro}` : 'Thêm khu trọ',
    fields: [
      { name: 'tenKhuTro', label: 'Tên khu trọ (bắt buộc)', value: site?.tenKhuTro, required: true, maxlength: 100 },
      { name: 'diaChi', label: 'Địa chỉ (bắt buộc)', value: site?.diaChi, required: true, maxlength: 200 }
    ],
    onSubmit: async values => {
      const tenKhuTro = values.tenKhuTro?.trim();
      const diaChi = values.diaChi?.trim();
      if (!tenKhuTro || tenKhuTro.length > 100) throw new Error('Tên khu trọ cần từ 1 đến 100 ký tự.');
      if (!diaChi || diaChi.length > 200) throw new Error('Địa chỉ cần từ 1 đến 200 ký tự.');
      const payload = { tenKhuTro, diaChi };
      if (site) payload.khuTroId = site.id;
      await window.bridge.call(site ? 'KHU_TRO_CAP_NHAT' : 'KHU_TRO_THEM', payload);
      toast(site ? 'Đã cập nhật khu trọ.' : 'Đã thêm khu trọ.', 'ok');
      await loadSiteAssignments();
    }
  });
}

async function deleteSite(id, button) {
  const site = _assignmentSites.find(s => s.id === id);
  if (!site) return;
  if (button) button.disabled = true;
  try {
    if (!await confirmDialog(`Xóa khu trọ “${site.tenKhuTro}”? Chỉ xóa được khu không còn phòng.`)) return;
    await window.bridge.call('KHU_TRO_XOA', { khuTroId: site.id });
    toast('Đã xóa khu trọ.', 'ok');
    await loadSiteAssignments();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    if (button) button.disabled = false;
  }
}

function editSiteDelegation(id) {
  const site = _assignmentSites.find(s => s.id === id && !s.biNgungHoatDong);
  if (!site) return;
  const manager = _assignmentAccounts.find(a => a.id === site.quanLyTaiKhoanId);
  if (!manager || manager.biKhoa) {
    toast('Khu này chưa có quản lý hoạt động.', 'warn');
    return;
  }
  openModal({
    title: 'Ủy quyền hợp đồng — ' + site.tenKhuTro,
    description: 'Cấp quyền trong ứng dụng cho quản lý lập/sửa điều khoản, ghi nhận cọc và cấp mã nhận phòng tại khu này trong thời hạn đã chọn. Số tham chiếu phải lấy từ thỏa thuận ủy quyền đã có giữa chủ trọ và quản lý. Ứng dụng hiện chỉ lưu số tham chiếu và thời hạn; chưa tạo, đính kèm hoặc xác minh văn bản đã ký. Việc bấm xác nhận không thay thế thỏa thuận ủy quyền.',
    submitLabel: 'Xác nhận ủy quyền',
    fields: [
      { name: 'soVanBan', label: 'Số tham chiếu thỏa thuận ủy quyền đã có', required: true, maxlength: 100 },
      { name: 'ngayBatDau', label: 'Ngày bắt đầu', type: 'date', required: true },
      { name: 'ngayKetThuc', label: 'Ngày kết thúc', type: 'date', required: true }
    ],
    onSubmit: async values => {
      if (values.ngayKetThuc < values.ngayBatDau) throw new Error('Ngày kết thúc không được trước ngày bắt đầu.');
      await window.bridge.call('KHU_TRO_UY_QUYEN', { khuTroId: site.id, quanLyId: manager.id, soVanBan: values.soVanBan.trim(), ngayBatDau: values.ngayBatDau, ngayKetThuc: values.ngayKetThuc });
      toast('Đã cấp ủy quyền.', 'ok');
      await loadSiteAssignments();
    }
  });
}

async function revokeSiteDelegation(id) {
  const site = _assignmentSites.find(s => s.id === id);
  if (!site || !site.quanLyTaiKhoanId) return;
  if (!await confirmDialog(`Thu hồi ủy quyền hợp đồng của quản lý tại khu “${site.tenKhuTro}”?`)) return;
  await window.bridge.call('KHU_TRO_THU_HOI_UY_QUYEN', { khuTroId: site.id, quanLyId: site.quanLyTaiKhoanId });
  toast('Đã thu hồi ủy quyền.', 'ok');
  await loadSiteAssignments();
}

function assignSiteManager(id) {
  const site = _assignmentSites.find(s => s.id === id && !s.biNgungHoatDong);
  if (!site) return;
  const managers = _assignmentAccounts.filter(a => a.vaiTro === 'QuanLy' && !a.biKhoa);
  if (!managers.length) {
    toast('Chưa có tài khoản Quản lý đang hoạt động. Hãy thiết lập vai trò tại Tài khoản trước.', 'err');
    return;
  }
  openModal({
    title: 'Phân công quản lý — ' + site.tenKhuTro,
    description: 'Gán mới sẽ thay quản lý hiện tại và bỏ khu cũ của người được chọn. Quản lý cần đăng nhập lại sau khi đổi khu.',
    submitLabel: 'Xác nhận phân công',
    fields: [{ name: 'tenDangNhapQuanLy', label: 'Quản lý phụ trách', type: 'select', options: [
      { value: '', label: 'Chọn quản lý' },
      ...managers.map(a => ({ value: a.tenDangNhap, label: `${a.hoTen || a.tenDangNhap} (${a.tenDangNhap}) — ${_assignmentSites.find(s => s.id === a.khuTroId)?.tenKhuTro || 'Chưa được gán khu'}` }))
    ] }],
    onSubmit: async values => {
      if (!managers.some(a => a.tenDangNhap === values.tenDangNhapQuanLy)) throw new Error('Vui lòng chọn tài khoản quản lý đang hoạt động.');
      await window.bridge.call('KHU_TRO_PHAN_CONG_QUAN_LY', { khuTroId: id, tenDangNhapQuanLy: values.tenDangNhapQuanLy });
      toast('Đã phân công. Quản lý cần đăng nhập lại.', 'ok');
      await loadSiteAssignments();
    }
  });
}

// Hồ sơ người thuê trên trang Tài khoản: Đã thuê (có phòng) và Chưa thuê (chưa có phòng).
// Mỗi bảng đọc đúng một trang từ máy chủ; lọc và đếm chạy trong MySQL nên 10k hồ sơ không tải hết về máy.
let _tenantRows = { active: [], pending: [] };
let _tenantTotal = { active: 0, pending: 0 };
let _tenantPage = { active: 1, pending: 1 };
let _timKiemTimer = null;
let _tenantLoadVersion = 0;
let _tenantLoadFailed = false;

function tenantPageQuery(key) {
  const room = document.getElementById('tenant-room')?.value || '';
  const residence = document.getElementById('tenant-residence')?.value || '';
  const keyword = document.getElementById('tenant-search')?.value?.trim() || '';
  const query = { loai: key === 'active' ? 'daThue' : 'chuaThue', page: _tenantPage[key], pageSize: ACCOUNT_PAGE };
  if (keyword) query.keyword = keyword;
  if (residence) query.tamTru = residence === 'true';
  if (key === 'active' && room && room !== 'pending') query.phongId = Number(room);
  return query;
}

async function loadTenantRooms() {
  const phong = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
  const sel = document.getElementById('tenant-room');
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = '<option value="">Tất cả</option>' + phong.map(r =>
    `<option value="${esc(r.id)}">${esc(r.soPhong)} (${r.soNguoiHienTai ?? 0}/${r.soNguoiToiDa})</option>`).join('')
    + '<option value="pending">-- Chưa gán phòng --</option>';
  sel.value = [...sel.options].some(o => o.value === keep) ? keep : '';
}

async function loadTenantPage(key, version = _tenantLoadVersion) {
  const room = document.getElementById('tenant-room')?.value || '';
  // Bộ lọc phòng chỉ áp cho bảng Đã thuê; bảng còn lại không thể khớp khi đang lọc theo phòng.
  if (room && ((key === 'pending' && room !== 'pending') || (key === 'active' && room === 'pending'))) {
    _tenantRows[key] = [];
    _tenantTotal[key] = 0;
    _tenantPage[key] = 1;
    return;
  }
  const result = await window.bridge.call('KHACH_THUE_LAY_TRANG', tenantPageQuery(key)) || { rows: [], total: 0 };
  if (version !== _tenantLoadVersion) return;
  _tenantRows[key] = result.rows || [];
  _tenantTotal[key] = result.total || 0;
  _tenantPage[key] = result.page || 1;
}

async function reloadTenantTables() {
  const version = ++_tenantLoadVersion;
  _tenantLoadFailed = false;
  try {
    await Promise.all([loadTenantPage('active', version), loadTenantPage('pending', version)]);
    if (version === _tenantLoadVersion) renderTenantRows();
  } catch (err) {
    if (version !== _tenantLoadVersion) return;
    _tenantLoadFailed = true;
    for (const id of ['tenant-active-body', 'tenant-pending-body']) {
      const body = document.getElementById(id);
      if (body) body.innerHTML = `<tr><td colspan="${document.body?.dataset.role === 'ChuTro' ? 4 : 5}" role="status">Không tải được người thuê. Hãy chọn Tải lại.</td></tr>`;
    }
    toast(err.message, 'err');
  }
}

async function loadTenants() {
  await loadTenantRooms().catch(err => toast(err.message, 'err'));
  await reloadTenantTables();
}

// SVG nội tuyến: CSS chỉ ánh xạ glyph cho một phần lớp Font Awesome, các icon hồ sơ/khóa sẽ trắng nếu dùng <i>.
const TENANT_ICON = {
  'fa-edit': 'm4 16 12-12 4 4L8 20H4zM13 7l4 4',
  'fa-arrows-alt-h': 'M3 8h18m-5-5 5 5-5 5M21 16H3m5-5-5 5 5 5',
  'fa-sign-out-alt': 'M12 4H4v16h8m-1-8h10m-4-4 4 4-4 4',
  'fa-trash': 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6m4-6v6',
  'fa-key': 'M8 3a5 5 0 1 1 0 10A5 5 0 0 1 8 3m4 7 9 9m-3-3 3-3m-6 0 3-3',
  'fa-lock': 'M5 11h14v9H5zM8 11V7a4 4 0 0 1 8 0v4',
  'fa-lock-open': 'M5 11h14v9H5zM8 11V7a4 4 0 0 1 7-2',
  'fa-folder-open': 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'
};

function tenantActionButton(fn, id, title, icon, danger = false) {
  return `<button type="button" class="btn ${danger ? 'btn-danger' : 'btn-outline'} btn-sm" onclick="${fn}(${id})" title="${title}" aria-label="${title}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="${TENANT_ICON[icon]}"/></svg></button>`;
}

function tenantRow(t) {
  const hasRoom = t.phongId != null;
  const roomTag = hasRoom
    ? `<span class="tag rent">${esc(t.soPhong || ('P.' + t.phongId))}</span>`
    : '<span class="tag warn">Chưa gán</span>';
  // Thông tin phụ gộp một dòng dưới tên để bảng đủ hẹp cho cửa sổ 1280px.
  const meta = [t.cccd, fmtDateOnly(t.ngaySinh), t.soDienThoai, t.queQuan]
    .filter(v => v && v !== '—').map(esc).join(' · ');
  // Tài khoản đăng nhập (bi_khoa) đi kèm hồ sơ trong cùng lần đọc trang.
  const lockKnown = typeof t.biKhoa === 'boolean';
  const lockTag = !lockKnown ? '—' : t.biKhoa
    ? `<span class="tag unpaid" title="${esc(t.lyDoKhoa || 'Không có lý do')}"><i class="fas fa-lock"></i> Đã khóa</span>`
    : '<span class="tag done"><i class="fas fa-user-check"></i> Hoạt động</span>';
  const residenceTag = `<span class="tag ${t.daDangKyTamTru ? 'done' : 'warn'}">${t.daDangKyTamTru ? 'Đã nộp' : 'Chưa nộp'}</span>`;
  const actions = document.body?.dataset.role === 'ChuTro' ? '' : [
    tenantActionButton('editTenant', t.id, 'Sửa hồ sơ', 'fa-edit'),
    hasRoom ? tenantActionButton('moveTenant', t.id, 'Chuyển phòng', 'fa-arrows-alt-h') : '',
    hasRoom ? tenantActionButton('checkoutTenant', t.id, 'Trả phòng', 'fa-sign-out-alt', true) : '',
    hasRoom ? '' : tenantActionButton('deleteTenant', t.id, 'Xóa hồ sơ', 'fa-trash', true),
    tenantActionButton('resetTenantPassword', t.id, 'Đặt lại mật khẩu', 'fa-key'),
    lockKnown ? tenantActionButton(t.biKhoa ? 'unlockAccount' : 'lockAccount', t.id, t.biKhoa ? 'Mở khóa tài khoản' : 'Khóa tài khoản đăng nhập', t.biKhoa ? 'fa-lock-open' : 'fa-lock') : '',
  ].join('');

  return `
      <tr data-id="${t.id}">
        <td><div class="tenant-room-status">${roomTag}${tenantStatusTag(t.trangThaiHopDong, hasRoom)}</div></td>
        <td class="tenant-profile"><b>${esc(t.hoTen)}</b>${meta ? `<div class="tenant-meta">${meta}</div>` : ''}</td>
        <td>${lockTag}<div class="tenant-meta">${esc(t.tenDangNhap)}</div></td>
        <td><div class="tenant-residence">${residenceTag}${tenantActionButton('openTenantDocs', t.id, 'Xem hồ sơ tạm trú', 'fa-folder-open')}</div></td>
        ${document.body?.dataset.role === 'ChuTro' ? '' : `<td class="tenant-actions">${actions}</td>`}
      </tr>`;
}

function renderTenantRows() {
  if (_tenantLoadFailed) return;
  const columns = document.body?.dataset.role === 'ChuTro' ? 4 : 5;
  for (const key of ['active', 'pending']) {
    const body = document.getElementById(`tenant-${key}-body`);
    if (!body) continue;
    const count = document.getElementById(`tenant-${key}-count`);
    if (count) count.textContent = String(_tenantTotal[key]);
    if (!groupIsOpen(`group-${key}`)) {
      body.innerHTML = `<tr><td colspan="${columns}">Nhấn để mở danh sách người thuê.</td></tr>`;
      continue;
    }
    const pages = Math.max(1, Math.ceil(_tenantTotal[key] / ACCOUNT_PAGE));
    const pager = pagerRow(columns, _tenantPage[key], pages, _tenantTotal[key], n => `goTenantPage('${key}', ${n})`);
    body.innerHTML = (_tenantRows[key].map(tenantRow).join('') || `<tr><td colspan="${columns}">Không có người thuê phù hợp.</td></tr>`) + pager;
  }
}

async function goTenantPage(key, page) {
  if (!['active', 'pending'].includes(key)) return;
  _tenantPage[key] = page;
  await reloadTenantTables();
}

function filterTenants() {
  _tenantPage = { active: 1, pending: 1 };
  return reloadTenantTables();
}

function openTenantDocs(id) {
  window.TamTruFiles.open({ taiKhoanId: Number(id), canEdit: false });
}

const tenantFields = (t, phong, includeAccount = false) => [
  ...(includeAccount ? [{ name: 'tenDangNhap', label: 'Tên đăng nhập', required: true, maxlength: 50 }] : []),
  { name: 'hoTen', label: 'Họ tên', value: t?.hoTen ?? '', required: true, maxlength: 100 },
  { name: 'ngaySinh', label: 'Ngày sinh', type: 'date', min: '1000-01-01', max: (() => { const d = new Date(); d.setDate(d.getDate() - 1); return d.toLocaleDateString('sv-SE'); })(), value: (t?.ngaySinh ?? '').slice(0, 10), required: true },
  { name: 'cccd', label: 'CCCD (12 số)', value: t?.cccd ?? '', required: true, pattern: '[0-9]{12}', maxlength: 12 },
  { name: 'matKhau', label: 'Mật khẩu', type: 'password', minlength: 6, maxlength: 200, value: '', placeholder: t ? 'Để trống = giữ nguyên' : 'Để trống = 6 số cuối CCCD' },
  { name: 'soDienThoai', label: 'SĐT', value: t?.soDienThoai ?? t?.so_dien_thoai ?? '', required: true, pattern: '[0-9]{9,15}', maxlength: 15 },
  { name: 'queQuan', label: 'Quê quán', value: t?.queQuan ?? t?.que_quan ?? '', required: true, maxlength: 200 },
  { name: 'noiLamViec', label: 'Nơi học/làm', maxlength: 200, value: t?.noiLamViec ?? t?.noi_lam_viec ?? '' },
  {
    name: 'phongId', label: 'Phòng', type: 'select', value: String(t?.phongId ?? phong[0]?.value ?? ''),
    options: phong.map(r => ({ value: r.value, label: r.label }))
  },
  {
    name: 'daDangKyTamTru', label: 'Tạm trú', type: 'select',
    value: t?.daDangKyTamTru ? 'true' : 'false',
    options: [{ value: 'false', label: 'Chưa nộp' }, { value: 'true', label: 'Đã nộp' }]
  }
];

function tenantPayload(values, id) {
  const pId = values.phongId !== undefined && values.phongId !== null && String(values.phongId).trim() !== ''
    ? Number(values.phongId)
    : null;
  return {
    id: id ?? 0,
    phongId: Number.isFinite(pId) && pId > 0 ? pId : null,
    hoTen: values.hoTen,
    ngaySinh: values.ngaySinh,
    cccd: values.cccd,
    soDienThoai: values.soDienThoai ?? values.so_dien_thoai,
    queQuan: values.queQuan ?? values.que_quan,
    noiLamViec: (values.noiLamViec ?? values.noi_lam_viec) || null,
    daDangKyTamTru: values.daDangKyTamTru === 'true'
  };
}

async function freeRooms() {
  const phong = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
  return phong
    .filter(r => r.trangThai !== 'BaoTri' && (r.soNguoiHienTai ?? 0) < r.soNguoiToiDa)
    .map(r => ({ value: String(r.id), label: `${r.soPhong} (${r.soNguoiHienTai ?? 0}/${r.soNguoiToiDa})` }));
}

async function addTenant() {
  try {
    const phong = [];
    openModal({
      title: 'Thêm người thuê',
      fields: tenantFields(null, phong, true).filter(f => f.name !== 'phongId'),
      onSubmit: async v => {
        const digits = String(v.cccd || '').replace(/\D/g, '');
        const matKhau = (v.matKhau || '').trim() || digits.slice(-6);
        const payload = { tenDangNhap: v.tenDangNhap, matKhau, hoTen: v.hoTen, cccd: v.cccd, ngaySinh: v.ngaySinh,
          soDienThoai: v.soDienThoai, queQuan: v.queQuan, noiLamViec: v.noiLamViec || null,
          daDangKyTamTru: v.daDangKyTamTru === 'true' };
        await window.bridge.call('KHACH_THUE_THEM', payload);
        toast(`Đã tạo hồ sơ ${v.hoTen}. Chưa bàn giao phòng; hãy xác nhận yêu cầu thuê và lập hợp đồng.`, 'ok');
        await refreshAccountsPane();
      }
    });
  } catch (err) {
    toast(err.message, 'err');
  }
}

function findTenant(id) {
  return [..._tenantRows.active, ..._tenantRows.pending].find(t => t.id === Number(id));
}

async function fetchTenantProfile(id) {
  const t = findTenant(id);
  if (!t) return null;
  const tenants = await window.bridge.call('KHACH_THUE_LAY_THEO_PHONG', { phongId: t.phongId ?? 0 }) || [];
  const profile = tenants.find(x => x.id === Number(id));
  return profile ? { ...profile, soPhong: t.soPhong } : null;
}

async function editTenant(id) {
  if (!findTenant(id)) { toast('Vui lòng chọn người thuê cần sửa.', 'err'); return; }
  let t;
  try {
    t = await fetchTenantProfile(id);
  } catch (err) {
    toast(err.message, 'err');
    return;
  }
  if (!t) { toast('Vui lòng chọn người thuê cần sửa.', 'err'); return; }
  // Khách chờ gán phòng không có id phòng thật — không được build option value "null" (submit ra NaN).
  const phongOptions = t.phongId == null
    ? [{ value: '', label: '— Chưa có hợp đồng —' }]
    : [{ value: String(t.phongId), label: t.soPhong || ('P.' + t.phongId) }];
  openModal({
    title: `Sửa — ${t.hoTen}`,
    fields: tenantFields(t, phongOptions),
    onSubmit: async v => {
      const pwd = (v.matKhau || '').trim() || null;
      if (pwd && pwd.length < 6) throw new Error('Mật khẩu mới phải có ít nhất 6 ký tự.');
      await window.bridge.call('KHACH_THUE_CAP_NHAT', { taiKhoanId: t.id, ...tenantPayload(v, t.id), ...(pwd ? { matKhauMoi: pwd } : {}) });
      toast('Đã lưu hồ sơ.', 'ok');
      await refreshAccountsPane();
    }
  });
}

async function moveTenant(id) {
  const t = findTenant(id);
  if (!t) { toast('Vui lòng chọn người thuê cần chuyển phòng.', 'err'); return; }
  if (t.phongId == null) { toast('Lần nhận phòng đầu tiên cần hợp đồng và QR/PIN.', 'warn'); return; }
  try {
    const phong = await freeRooms();
    const target = phong.filter(r => r.value !== String(t.phongId));
    if (!target.length) { toast('Không còn phòng trống để chuyển.', 'err'); return; }
    openModal({
      title: `Chuyển phòng — ${t.hoTen}`,
      fields: [{ name: 'phongId', label: 'Phòng mới', type: 'select', value: target[0].value, options: target }],
      onSubmit: async v => {
        await window.bridge.call('KHACH_THUE_CHUYEN_PHONG', { taiKhoanId: t.id, phongIdMoi: Number(v.phongId) });
        toast(`Đã chuyển ${t.hoTen}.`, 'ok');
        await refreshAccountsPane();
      }
    });
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function checkoutTenant(id) {
  const t = findTenant(id);
  if (!t) { toast('Vui lòng chọn người thuê cần trả phòng.', 'err'); return; }
  // Khách chưa được gán phòng thì không có gì để trả — server trả 0 rows và UI sẽ báo "thành công" giả.
  if (t.phongId == null) { toast(`${t.hoTen} chưa được gán vào phòng nào.`, 'warn'); return; }
  if (!await confirmDialog(`Cho ${t.hoTen} trả phòng?`)) return;
  try {
    await window.bridge.call('KHACH_THUE_TRA_PHONG', { taiKhoanId: t.id });
    toast(`Đã cho ${t.hoTen} trả phòng.`, 'ok');
    await refreshAccountsPane();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function deleteTenant(id) {
  const t = findTenant(id);
  if (!t) { toast('Vui lòng chọn hồ sơ cần xóa.', 'err'); return; }
  if (!await confirmDialog(`Xóa hồ sơ của ${t.hoTen}? Chỉ xóa được hồ sơ đã trả phòng.`)) return;
  try {
    await window.bridge.call('KHACH_THUE_XOA', { taiKhoanId: t.id });
    toast(`Đã xóa hồ sơ ${t.hoTen}.`, 'ok');
    await refreshAccountsPane();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function resetTenantPassword(id) {
  const t = findTenant(id);
  if (!t || !await confirmDialog(`Đặt lại mật khẩu mặc định cho ${t.hoTen}?`)) return;
  const digits = String(t.cccd || '').replace(/\D/g, '');
  const pwd = digits.length > 6 ? digits.slice(-6) : digits;
  try {
    await window.bridge.call('TAI_KHOAN_DAT_LAI_MAT_KHAU', { tenDangNhap: t.tenDangNhap, matKhauMoi: pwd });
    toast(`Đã đặt lại mật khẩu mặc định cho ${t.hoTen}.`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

// Tìm tên / CCCD / SĐT trên toàn bộ dữ liệu; máy chủ lọc trước khi cắt trang.
function timKiemNguoiThue() {
  ++_tenantLoadVersion;
  clearTimeout(_timKiemTimer);
  _timKiemTimer = setTimeout(filterTenants, 300);
}

// Mục đóng thì không dựng bảng; mở ra mới render (xem renderAccounts/renderTenantRows).
for (const [groupId, render] of [['group-staff', renderAccounts], ['group-active', renderTenantRows], ['group-pending', renderTenantRows]]) {
  document.getElementById(groupId)?.addEventListener?.('toggle', event => { if (event.target.open) render(); });
}

// Làm mới cả ba bảng của trang: nhân viên và hai danh sách người thuê.
function refreshAccountsPane() {
  return Promise.all([loadAccounts(), loadTenants()]);
}

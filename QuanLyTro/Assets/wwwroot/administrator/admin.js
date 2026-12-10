let _currentTab = 'nhat_ky';
let adminSetupRequired = false;
let adminServerReady = false;
let adminAccounts = [];
let adminAccountPage = 1;
const adminEl = id => document.getElementById(id);

async function checkAdminStatus() {
  adminServerReady = false;
  adminEl('login-submit').disabled = true;
  adminEl('login-error').textContent = '';
  try {
    const state = await window.bridge.call('ADMIN_SETUP_STATUS');
    if (state.ready === false) throw new Error(state.message);
    adminServerReady = true;
    adminSetupRequired = state.required;
    adminEl('login-title').textContent = state.required ? 'Tạo Administrator đầu tiên' : 'Đăng nhập Administrator';
    adminEl('login-description').textContent = state.required
      ? 'CSDL chưa có Administrator. Chỉ tạo tài khoản quản trị đầu tiên một lần; thao tác này không tạo lại CSDL và không thay đổi cấu hình hiện có.'
      : 'Dùng tài khoản Administrator đã có để quản trị tài khoản, phân quyền, cấu hình và nhật ký máy chủ.';
    adminEl('confirmation-field').hidden = !state.required;
    adminEl('confirmation').required = state.required;
    adminEl('password').minLength = state.required ? 12 : 1;
    adminEl('password').autocomplete = state.required ? 'new-password' : 'current-password';
    adminEl('login-submit').textContent = state.required ? 'Tạo tài khoản và đăng nhập' : 'Đăng nhập';
    adminEl('login-submit').disabled = false;
    adminEl('login-error').textContent = '';
  } catch (error) {
    adminSetupRequired = false;
    adminEl('confirmation-field').hidden = true;
    adminEl('confirmation').required = false;
    adminEl('login-title').textContent = 'Kết nối server';
    adminEl('login-description').textContent = 'Chờ server kết nối CSDL. Nếu khởi động thất bại, kiểm tra MySQL, cấu hình kết nối và nhật ký trong thư mục logs cạnh ứng dụng.';
    adminEl('login-error').textContent = error.message;
  }
}

async function selectAdminPane(pane) {
  if (!['nhat_ky', 'accounts', 'perms', 'cai_dat'].includes(pane)) return;
  _currentTab = pane;
  document.querySelectorAll('#admin-panes > section, #admin-panes > div').forEach(el => { el.hidden = el.id !== `tab-${pane}`; });
  document.querySelectorAll('[data-pane]').forEach(button => {
    button.classList.toggle('active', button.dataset.pane === pane);
    if (button.dataset.pane === pane) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.getElementById('admin-sidebar')?.classList.remove('open');
  document.getElementById('drawerBackdrop')?.classList.remove('open');
  stopNhatKyAutoRefresh();
  if (pane === 'nhat_ky') { startNhatKyAutoRefresh(); await loadNhatKy(true); }
  if (pane === 'accounts') await loadAdminAccounts();
  if (pane === 'perms') await loadPerms();
  if (pane === 'cai_dat') await loadCaiDat();
  adminEl(`tab-${pane}`).querySelector('h1,button,input')?.focus();
}

async function loadAdminAccounts() {
  try {
    const data = await window.bridge.call('TAI_KHOAN_LAY_TAT_CA', { page: adminAccountPage, pageSize: 50, keyword: adminEl('account-keyword').value.trim() });
    adminAccounts = data.rows;
    adminAccountPage = data.page;
    adminEl('admin-accounts').innerHTML = adminAccounts.map(a => `<tr><td>${esc(a.tenDangNhap)}</td><td>${esc(a.hoTen)}</td><td>${esc(a.vaiTro)}</td><td>${a.biKhoa ? 'Đã khóa' : 'Hoạt động'}</td><td><button class="btn btn-outline btn-sm" data-account-edit="${a.id}">Sửa</button>${['Administrator', 'ChuTro'].includes(a.vaiTro) ? '' : `<button class="btn btn-outline btn-sm" data-account-reset="${a.id}">Đặt lại mật khẩu</button><button class="btn btn-outline btn-sm" data-account-lock="${a.id}">${a.biKhoa ? 'Mở khóa' : 'Khóa'}</button>`}</td></tr>`).join('') || '<tr><td colspan="5">Không có tài khoản.</td></tr>';
    adminEl('account-page').textContent = `Trang ${data.page}/${Math.max(1, Math.ceil(data.total / 50))} · ${data.total} tài khoản`;
    adminEl('account-prev').disabled = data.page <= 1;
    adminEl('account-next').disabled = data.page * 50 >= data.total;
    adminEl('account-error').textContent = '';
  } catch (error) { adminEl('account-error').textContent = error.message; }
}

function adminAccountForm(account) {
  const roles = account?.vaiTro === 'Administrator' ? ['Administrator'] : account?.vaiTro === 'ChuTro' ? ['ChuTro'] : [...(!account ? ['ChuTro'] : []), 'QuanLy', 'LeTan', 'NhanVien', 'CongAn'];
  openModal({ title: account ? 'Sửa tài khoản' : 'Tạo tài khoản', fields: [
    ...(!account ? [{ name: 'tenDangNhap', label: 'Tên đăng nhập', required: true, maxlength: 50 }, { name: 'matKhau', label: 'Mật khẩu ban đầu', type: 'password', required: true, minlength: 6, maxlength: 200 }] : []),
    { name: 'hoTen', label: 'Họ tên', value: account?.hoTen, required: true, maxlength: 100 },
    { name: 'vaiTro', label: 'Vai trò', value: account?.vaiTro, type: 'select', options: roles.map(value => ({ value, label: ({ Administrator: 'Quản trị viên', ChuTro: 'Chủ trọ', QuanLy: 'Quản lý khu', LeTan: 'Lễ tân / thu tiền', NhanVien: 'Nhân viên', CongAn: 'Công an' })[value] })) },
    { name: 'chuyenMon', label: 'Chuyên môn (chỉ Nhân viên)', value: account?.chuyenMon, type: 'select', options: [{ value: '', label: 'Không có' }, { value: 'KyThuat', label: 'Kỹ thuật' }, { value: 'VeSinh', label: 'Vệ sinh' }] }
  ], onSubmit: async values => {
    const payload = { ...values, chuyenMon: values.vaiTro === 'NhanVien' ? values.chuyenMon || null : null };
    await window.bridge.call(account ? 'TAI_KHOAN_CAP_NHAT' : 'TAI_KHOAN_TAO', account ? { ...payload, taiKhoanId: account.id } : payload);
    await loadAdminAccounts();
  } });
}

async function adminAccountAction(kind, id) {
  const account = adminAccounts.find(a => a.id === Number(id));
  if (!account) return;
  if (kind === 'edit') return adminAccountForm(account);
  if (kind === 'reset') return openModal({ title: 'Đặt lại mật khẩu', fields: [{ name: 'matKhauMoi', label: 'Mật khẩu mới', type: 'password', required: true, minlength: 6, maxlength: 200 }], onSubmit: values => window.bridge.call('TAI_KHOAN_DAT_LAI_MAT_KHAU', { ...values, tenDangNhap: account.tenDangNhap }) });
  if (account.biKhoa) {
    if (await confirmDialog(`Mở khóa ${account.tenDangNhap}?`)) await window.bridge.call('TAI_KHOAN_MO_KHOA', { tenDangNhap: account.tenDangNhap });
    return loadAdminAccounts();
  }
  openModal({ title: 'Khóa tài khoản', fields: [{ name: 'lyDo', label: 'Lý do khóa', required: true, maxlength: 200 }], onSubmit: async values => {
    await window.bridge.call('TAI_KHOAN_KHOA', { ...values, tenDangNhap: account.tenDangNhap });
    await loadAdminAccounts();
  } });
}

async function enterAdminWorkspace() {
  adminEl('password').value = adminEl('confirmation').value = '';
  adminEl('login-panel').hidden = true;
  adminEl('workspace').hidden = false;
  adminEl('logout').hidden = false;
  await selectAdminPane('nhat_ky');
}

document.addEventListener('DOMContentLoaded', async () => {
  adminEl('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = adminEl('login-submit');
    if (button.disabled) return;
    button.disabled = true;
    try {
      if (adminSetupRequired) {
        await window.bridge.call('ADMIN_SETUP', { username: adminEl('username').value, password: adminEl('password').value, confirmation: adminEl('confirmation').value });
        await checkAdminStatus();
        if (!adminServerReady) return;
      }
      await window.bridge.call('DANG_NHAP', { tenDangNhap: adminEl('username').value, matKhau: adminEl('password').value });
      await enterAdminWorkspace();
    } catch (error) { adminEl('login-error').textContent = error.message; }
    finally { button.disabled = !adminServerReady; }
  });
  adminEl('logout').addEventListener('click', async () => {
    try {
      await window.bridge.call('DANG_XUAT');
      stopNhatKyAutoRefresh();
      adminEl('workspace').hidden = adminEl('logout').hidden = true;
      adminEl('login-panel').hidden = false;
      adminEl('nhatKyBody').innerHTML = '';
      adminEl('admin-accounts').innerHTML = '';
      _currentTab = '';
      _cauHinh = null;
      _permsData = null;
      adminEl('cfg-api_token').value = '';
      adminEl('username').focus();
    } catch (error) { toast(error.message, 'err'); }
  });
  document.querySelectorAll('[data-pane]').forEach(button => button.addEventListener('click', () => selectAdminPane(button.dataset.pane)));
  adminEl('account-refresh').addEventListener('click', loadAdminAccounts);
  adminEl('account-create').addEventListener('click', () => adminAccountForm());
  adminEl('account-keyword').addEventListener('change', () => { adminAccountPage = 1; loadAdminAccounts(); });
  adminEl('account-prev').addEventListener('click', () => { adminAccountPage--; loadAdminAccounts(); });
  adminEl('account-next').addEventListener('click', () => { adminAccountPage++; loadAdminAccounts(); });
  adminEl('admin-accounts').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    for (const kind of ['edit', 'reset', 'lock']) {
      const id = button.getAttribute(`data-account-${kind}`);
      if (id) adminAccountAction(kind, id).catch(error => toast(error.message, 'err'));
    }
  });
  await checkAdminStatus();
  if (!adminServerReady || adminSetupRequired) return;
  const button = adminEl('login-submit');
  button.disabled = true;
  button.textContent = 'Đang kiểm tra phiên…';
  try {
    const permissions = await window.bridge.call('PHAN_QUYEN_CUA_TOI');
    if (permissions?.vaiTro === 'Administrator') await enterAdminWorkspace();
  } catch { /* Phiên không còn hợp lệ: giữ form đăng nhập. */ }
  finally {
    button.disabled = !adminServerReady;
    button.textContent = 'Đăng nhập';
  }
});

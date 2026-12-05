// Standalone functions and cache for the owner account pane.
let _accounts = [];
let _sites = [];
const ACCOUNT_ROLE_LABELS = { ChuTro: 'Chủ trọ', QuanLy: 'Quản lý', LeTan: 'Lễ tân', NhanVien: 'Nhân viên', KhachThue: 'Khách thuê', CongAn: 'Công an' };

async function loadAccounts() {
  const [accounts, sites] = await Promise.all([
    window.bridge.call('TAI_KHOAN_LAY_TAT_CA', {}),
    window.bridge.call('KHU_TRO_LAY_TAT_CA', {})
  ]);
  _accounts = accounts || [];
  _sites = sites || [];
  renderAccounts();
}

function renderAccounts() {
  const body = document.getElementById('account-body');
  if (!body) return;
  const q = (document.getElementById('account-search')?.value || '').trim().toLowerCase();
  const rows = _accounts.filter(a => !q || `${a.tenDangNhap} ${a.hoTen} ${a.vaiTro}`.toLowerCase().includes(q));
  body.innerHTML = rows.map(a => `<tr>
    <td>${escapeHtml(a.tenDangNhap)}</td><td>${escapeHtml(a.hoTen)}</td><td>${escapeHtml(ACCOUNT_ROLE_LABELS[a.vaiTro] || 'Chưa xác định')}</td>
    <td>${a.khuTroId ? escapeHtml(_sites.find(s => s.id === a.khuTroId)?.tenKhuTro || '') : '—'}</td>
    <td>${a.biKhoa ? `Đã khóa${a.lyDoKhoa ? `: ${escapeHtml(a.lyDoKhoa)}` : ''}` : 'Hoạt động'}</td>
    <td><button class="btn btn-outline btn-sm" onclick="editAccount(${a.id})">Sửa</button>
    <button class="btn btn-outline btn-sm" onclick="resetAccountPassword(${a.id})">Đặt lại mật khẩu</button>
    ${a.biKhoa ? `<button class="btn btn-outline btn-sm" onclick="unlockAccount(${a.id})">Mở khóa</button>` : `<button class="btn btn-danger btn-sm" onclick="lockAccount(${a.id})">Khóa</button>`}</td>
  </tr>`).join('') || '<tr><td colspan="6">Không có tài khoản.</td></tr>';
}

async function editAccount(id) {
  const a = _accounts.find(x => x.id === id);
  if (!a) return;
  const roleOptions = ['ChuTro','QuanLy','LeTan','NhanVien','KhachThue','CongAn'].map(x => `<option value="${x}" ${a.vaiTro === x ? 'selected' : ''}>${ACCOUNT_ROLE_LABELS[x]}</option>`).join('');
  const siteOptions = `<option value="">Không gán</option>` + _sites.map(s => `<option value="${s.id}" ${a.khuTroId === s.id ? 'selected' : ''}>${escapeHtml(s.tenKhuTro)}</option>`).join('');
  const html = `<div class="field"><label for="acc-name">Tên hiển thị</label><input class="input" id="acc-name" value="${escapeHtml(a.hoTen)}"></div>
    <div class="field"><label for="acc-role">Vai trò</label><select class="select" id="acc-role">${roleOptions}</select></div>
    <div class="field"><label for="acc-site">Khu trọ</label><select class="select" id="acc-site">${siteOptions}</select></div>
    <label class="acc-lock-row" style="display:flex;align-items:center;gap:8px;min-height:44px;margin-bottom:13px;cursor:pointer;">
      <input id="acc-locked" type="checkbox" ${a.biKhoa ? 'checked' : ''}> Tài khoản bị khóa
    </label>
    <div class="field"><label for="acc-lock-reason">Lý do khóa</label><input class="input" id="acc-lock-reason" value="${escapeHtml(a.lyDoKhoa || '')}"></div>
    <div style="display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:16px;">
      <button type="button" class="btn btn-secondary" id="acc-cancel">Hủy</button>
      <button type="button" class="btn btn-primary" id="acc-save">Lưu</button>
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

async function lockAccount(id) {
  const a = _accounts.find(x => x.id === id); if (!a) return;
  const lyDo = prompt('Lý do khóa tài khoản:'); if (!lyDo?.trim()) return;
  try { await window.bridge.call('TAI_KHOAN_KHOA', { tenDangNhap: a.tenDangNhap, lyDo: lyDo.trim() }); await loadAccounts(); }
  catch (e) { UIChrome.showToast('Lỗi: ' + e.message); }
}
async function unlockAccount(id) {
  const a = _accounts.find(x => x.id === id); if (!a) return;
  try { await window.bridge.call('TAI_KHOAN_MO_KHOA', { tenDangNhap: a.tenDangNhap }); await loadAccounts(); }
  catch (e) { UIChrome.showToast('Lỗi: ' + e.message); }
}
async function resetAccountPassword(id) {
  const a = _accounts.find(x => x.id === id); if (!a) return;
  const matKhauMoi = prompt(`Mật khẩu mới cho ${a.tenDangNhap} (ít nhất 6 ký tự):`); if (!matKhauMoi) return;
  try { await window.bridge.call('TAI_KHOAN_DAT_LAI_MAT_KHAU', { tenDangNhap: a.tenDangNhap, matKhauMoi }); UIChrome.showToast('Đã đặt lại mật khẩu.'); }
  catch (e) { UIChrome.showToast('Lỗi: ' + e.message); }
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
      { name: 'tenKhuTro', label: 'Tên khu trọ (bắt buộc)', value: site?.tenKhuTro, required: true },
      { name: 'diaChi', label: 'Địa chỉ (bắt buộc)', value: site?.diaChi, required: true }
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

document.addEventListener('DOMContentLoaded', () => document.getElementById('account-search')?.addEventListener('input', renderAccounts));
window.loadAccounts = loadAccounts;

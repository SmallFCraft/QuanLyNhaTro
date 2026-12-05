// ChuTro "Người thuê" tab — full CRUD. Helpers esc/toast/openModal/confirmDialog from ui.js.

let tenantCache = [];
// Map phongId → trạng thái HĐ mạnh nhất của phòng đó. Dựng ở loadTenants(), đọc ở renderTenants().
let _contractByPhong = new Map();
// Kết quả tìm kiếm chỉ là tập id; cache đầy đủ vẫn giữ để bộ lọc phòng/tạm trú áp dụng cùng lúc.
let _tenantSearchIds = null;
let _timKiemTimer = null;
let _timKiemVersion = 0;

function selectedTenantId() {
  const sel = document.querySelector('#khach_thue-body tr.sel');
  return sel ? Number(sel.dataset.id) : null;
}

async function loadTenants() {
  const sel = document.getElementById('tenant-room');
  const body = document.getElementById('khach_thue-body');
  try {
    // BR-17/BR-19: khách tự đăng ký có phong_id IS NULL — phải hỏi riêng (phongId: 0),
    // nếu không họ vô hình trong tab này dù màn lập hợp đồng vẫn thấy.
    const [phong, pending, contracts] = await Promise.all([
      (async () => (await window.bridge.call('PHONG_LAY_TAT_CA', {})) || [])(),
      (async () => (await window.bridge.call('KHACH_THUE_LAY_THEO_PHONG', { phongId: 0 })) || [])(),
      (async () => (await window.bridge.call('HOP_DONG_LAY_TAT_CA', {}).catch(() => [])) || [])()
    ]);
    // Trạng thái thuê suy từ hợp đồng, không từ phong_id: HĐ ChoNhanPhong = chưa nhận phòng,
    // HĐ HieuLuc = đang thuê, có phòng mà không HĐ = treo.
    _contractByPhong = contractStatusByRoom(contracts);
    // ponytail: KHACH_THUE_LAY_THEO_PHONG là hanh_dong đọc duy nhất (BR-16) nên phải hỏi từng phòng (N+1).
    // Thêm TENANT_GET_ALL vào ma trận quyền khi số phòng lớn.
    const lists = await Promise.all(phong.map(async r => {
      const khach_thue = (await window.bridge.call('KHACH_THUE_LAY_THEO_PHONG', { phongId: r.id })) || [];
      // Gán phongId từ phòng đang hỏi: ta biết chắc họ thuộc phòng này, không phụ thuộc field server trả.
      return khach_thue.map(t => ({ ...t, phongId: t.phongId ?? r.id, soPhong: r.soPhong }));
    }));
    // Khách chờ gán phòng đứng trước danh sách: chủ trọ thấy họ ngay khi mở tab.
    tenantCache = [
      ...pending.map(t => ({ ...t, phongId: null, soPhong: null })),
      ...lists.flat()
    ];
    const cntBadge = document.getElementById('cnt-khach_thue');
    if (cntBadge) cntBadge.textContent = tenantCache.length;
    // Rebuild room filter dropdown, keep selection, có option "Tất cả" + "Chờ nhận phòng".
    if (sel) {
      const keep = sel.value;
      const opts = [
        `<option value="">-- Tất cả (${tenantCache.length} người) --</option>`,
        `<option value="pending">-- Chờ nhận phòng (${pending.length}) --</option>`,
        ...phong.map(r =>
          `<option value="${esc(r.id)}">${esc(r.soPhong)} (${r.soNguoiHienTai ?? 0}/${r.soNguoiToiDa})</option>`)
      ];
      sel.innerHTML = opts.join('');
      if (keep !== undefined && keep !== null && keep !== '') {
        sel.value = keep;
      } else {
        sel.value = '';
      }
    }
    const keyword = document.getElementById('tenant-search')?.value?.trim() || '';
    if (keyword) {
      const token = ++_timKiemVersion;
      try {
        const results = await window.bridge.call('KHACH_THUE_TIM_KIEM', { keyword }) || [];
        if (token === _timKiemVersion) _tenantSearchIds = new Set(results.map(t => t.id));
      } catch (err) {
        if (token === _timKiemVersion) toast(err.message, 'err');
      }
    }
    renderTenantRows();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function renderTenantRows() {
  const sel = document.getElementById('tenant-room');
  const body = document.getElementById('khach_thue-body');
  if (!body) return;
  const filterVal = sel && sel.value ? String(sel.value) : '';
  const residence = document.getElementById('tenant-residence')?.value || '';
  const rows = tenantCache.filter(t =>
    (!filterVal || (filterVal === 'pending' ? t.phongId == null : String(t.phongId) === filterVal)) &&
    (!residence || !!t.daDangKyTamTru === (residence === 'true')) &&
    (_tenantSearchIds === null || _tenantSearchIds.has(t.id))
  );

  body.innerHTML = rows.map(t => {
    const hasRoom = t.phongId != null;
    const roomTag = hasRoom
      ? `<span class="tag rent">${esc(t.soPhong || ('P.' + t.phongId))}</span>`
      : `<span class="tag warn">Chưa gán</span>`;
    // Trạng thái suy từ HĐ của phòng (ui.js:tenantStatusTag), không từ phong_id:
    // khách giữ phong_id sau khi HĐ chấm dứt từng hiện "Đang thuê" dù hợp đồng đã ChamDut.
    const hd = hasRoom ? _contractByPhong.get(Number(t.phongId)) : null;
    const statusTag = tenantStatusTag(hd, hasRoom);
    // Tài khoản đăng nhập (bi_khoa) — độc lập với trạng thái thuê: khách bị khóa vẫn đang thuê.
    const lockTag = t.biKhoa
      ? `<span class="tag unpaid" title="${esc(t.lyDoKhoa || 'Không có lý do')}"><i class="fas fa-lock"></i> Đã khóa</span>`
      : `<span class="tag done"><i class="fas fa-user-check"></i> Hoạt động</span>`;

    return `
      <tr data-id="${t.id}" onclick="this.parentNode.querySelectorAll('tr').forEach(r=>r.classList.remove('sel'));this.classList.add('sel');updateTenantFoot()">
        <td>${roomTag}</td>
        <td>${statusTag}</td>
        <td><b>${esc(t.hoTen)}</b></td>
        <td class="mono">${esc(t.cccd)}</td>
        <td class="mono">${fmtDateOnly(t.ngaySinh)}</td>
        <td class="mono">${esc(t.soDienThoai)}</td>
        <td>${esc(t.queQuan)}</td>
        <td>${lockTag}</td>
        <td><span class="tag ${t.daDangKyTamTru ? 'done' : 'warn'}">${t.daDangKyTamTru ? 'Đã nộp' : 'Chưa nộp'}</span></td>
        <td>
          <button class="btn btn-outline btn-sm" onclick="event.stopPropagation();resetTenantPassword(${t.id})" title="Đặt lại mật khẩu mặc định (6 số cuối CCCD)"><i class="fas fa-key"></i></button>
          <button class="btn btn-outline btn-sm" onclick="event.stopPropagation();toggleTenantLock(${t.id})" title="${t.biKhoa ? 'Mở khóa tài khoản' : 'Khóa tài khoản đăng nhập'}"><i class="fas fa-${t.biKhoa ? 'lock-open' : 'lock'}"></i></button>
        </td>
      </tr>`;
  }).join('') || `<tr><td colspan="10" style="text-align:center;color:var(--dim)">Không có người dùng nào</td></tr>`;
  updateTenantFoot(rows.length);
}

function updateTenantFoot(count = document.querySelectorAll('#khach_thue-body tr[data-id]').length) {
  const sel = tenantCache.find(t => t.id === selectedTenantId());
  for (const action of ['edit', 'move', 'checkout', 'delete']) {
    const button = document.getElementById(`btn-${action}-tenant`);
    if (button) button.disabled = !sel;
  }
  const foot = document.querySelector('#tab-khach_thue .tblfoot span');
  if (foot) foot.innerHTML = `Tổng: ${count} bản ghi <span class="sep">|</span> <span class="sel-txt">Chọn: ${sel ? esc(sel.hoTen) : '—'}</span>`;
}

const tenantFields = (t, phong, includeAccount = false) => [
  ...(includeAccount ? [{ name: 'tenDangNhap', label: 'Tên đăng nhập', required: true }] : []),
  { name: 'hoTen', label: 'Họ tên', value: t?.hoTen ?? '', required: true },
  { name: 'ngaySinh', label: 'Ngày sinh', type: 'date', value: (t?.ngaySinh ?? '').slice(0, 10), required: true },
  { name: 'cccd', label: 'CCCD (12 số)', value: t?.cccd ?? '', required: true },
  { name: 'matKhau', label: 'Mật khẩu', type: 'text', value: '', placeholder: t ? 'Để trống = giữ nguyên' : 'Để trống = 6 số cuối CCCD' },
  { name: 'soDienThoai', label: 'SĐT', value: t?.soDienThoai ?? t?.so_dien_thoai ?? '', required: true },
  { name: 'queQuan', label: 'Quê quán', value: t?.queQuan ?? t?.que_quan ?? '', required: true },
  { name: 'noiLamViec', label: 'Nơi học/làm', value: t?.noiLamViec ?? t?.noi_lam_viec ?? '' },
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
        await loadTenants();
      }
    });
  } catch (err) {
    toast(err.message, 'err');
  }
}

function findTenant(id) {
  return tenantCache.find(t => t.id === Number(id));
}

async function fetchTenantProfile(id) {
  for (const room of await window.bridge.call('PHONG_LAY_TAT_CA', {}) || []) {
    const tenants = await window.bridge.call('KHACH_THUE_LAY_THEO_PHONG', { phongId: room.id }) || [];
    const tenant = tenants.find(x => x.id === Number(id));
    if (tenant) return { ...tenant, soPhong: room.soPhong };
  }
  return (await window.bridge.call('KHACH_THUE_LAY_THEO_PHONG', { phongId: 0 }) || []).find(x => x.id === Number(id)) || findTenant(id);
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
      await loadTenants();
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
        await loadTenants();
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
    await loadTenants();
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
    await loadTenants();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function toggleTenantLock(id) {
  const t = findTenant(id);
  if (!t) { toast('Vui lòng chọn người thuê.', 'err'); return; }
  const moKhoa = !!t.biKhoa;
  if (moKhoa) {
    if (!await confirmDialog(`Mở khóa tài khoản của ${t.hoTen}?`)) return;
    await applyLock(t.id, false, null);
    return;
  }
  // Khóa bắt buộc có lý do: hiện trong tooltip và trong thông báo đăng nhập của khách.
  openModal({
    title: `Khóa tài khoản — ${t.hoTen}`,
    fields: [{ name: 'lyDoKhoa', label: 'Lý do khóa', value: '', required: true, placeholder: 'Ví dụ: chưa thanh toán tiền phòng' }],
    onSubmit: async v => applyLock(t.id, true, v.lyDoKhoa)
  });
}

async function applyLock(id, biKhoa, lyDoKhoa) {
  const t = findTenant(id);
  if (!t?.tenDangNhap) { toast('Không tìm thấy tên đăng nhập của khách thuê.', 'err'); return; }
  try {
    await window.bridge.call(biKhoa ? 'TAI_KHOAN_KHOA' : 'TAI_KHOAN_MO_KHOA',
      biKhoa ? { tenDangNhap: t.tenDangNhap, lyDo: lyDoKhoa } : { tenDangNhap: t.tenDangNhap });
    toast(biKhoa ? 'Đã khóa tài khoản.' : 'Đã mở khóa tài khoản.', 'ok');
    await loadTenants();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function resetTenantPassword(id) {
  const t = findTenant(id);
  if (!t) return;
  const digits = String(t.cccd || '').replace(/\D/g, '');
  const pwd = digits.length > 6 ? digits.slice(-6) : digits;
  try {
    await window.bridge.call('TAI_KHOAN_DAT_LAI_MAT_KHAU', { tenDangNhap: t.tenDangNhap, matKhauMoi: pwd });
    toast(`Đã đặt lại mật khẩu mặc định cho ${t.hoTen}.`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

// Tìm kiếm theo tên / CCCD / SĐT trên máy chủ. Chỉ lưu tập id để không thay cache đầy đủ;
// bộ lọc phòng và tạm trú vẫn áp dụng được sau khi tìm. Phản hồi cũ bị bỏ qua.
function timKiemNguoiThue(tuKhoa) {
  clearTimeout(_timKiemTimer);
  const token = ++_timKiemVersion;
  _timKiemTimer = setTimeout(async () => {
    const q = (tuKhoa || '').trim();
    if (!q) {
      _tenantSearchIds = null;
      renderTenantRows();
      return;
    }
    try {
      const ket_qua = (await window.bridge.call('KHACH_THUE_TIM_KIEM', { keyword: q })) || [];
      if (token !== _timKiemVersion) return;
      _tenantSearchIds = new Set(ket_qua.map(t => t.id));
      renderTenantRows();
    } catch (err) {
      if (token !== _timKiemVersion) return;
      toast(err.message, 'err');
    }
  }, 300);
}

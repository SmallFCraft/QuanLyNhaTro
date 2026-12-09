// ChuTro "Hợp đồng" tab — full CRUD. Helpers esc/fmtMoney/fmtDateOnly/toast/openModal/confirmDialog from ui.js.

const CONTRACT_STATUS = {
  ChoNhanPhong: { label: 'Chờ nhận phòng', tag: 'warn' },
  HieuLuc: { label: 'Đang hiệu lực', tag: 'rent' },
  HetHan: { label: 'Hết hạn', tag: 'bad' },
  ChamDut: { label: 'Đã thanh lý', tag: 'bad' }
};
const EXPIRING_DAYS = 30;

let contractCache = [];
let contractFilter = 'All';

function selectedContractId() {
  const sel = document.querySelector('#hop_dong-body tr.sel');
  return sel ? Number(sel.dataset.id) : null;
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function addMonthsIso(value, months) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const date = new Date(year, month - 1 + months, 1);
  date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const plusDaysIso = (days = 30) => {
  const d = new Date();
  d.setDate(d.getDate() + Number(days));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const daysLeft = c => Math.round(
  (new Date(String(c.ngayKetThuc ?? c.endDate).slice(0, 10)) - new Date(todayIso())) / 86400000);

const isExpiring = c => (c.trangThai ?? c.trang_thai) === 'HieuLuc' && daysLeft(c) >= 0 && daysLeft(c) <= EXPIRING_DAYS;

// MucHopDongItem: { contract/hopDong, soPhong/roomNumber, representativeName/tenNguoiDaiDien }
const flatten = item => {
  const inner = item.contract || item.hopDong || item.HopDong || item;
  return {
    ...inner,
    soPhong: item.soPhong ?? item.roomNumber ?? inner.soPhong,
    representativeName: item.representativeName ?? item.tenNguoiDaiDien ?? inner.representativeName ?? inner.tenNguoiDaiDien ?? '—',
    trangThai: inner.trangThai ?? inner.trang_thai,
    giaThue: inner.giaThue ?? inner.gia_thue,
    tienCoc: inner.tienCoc ?? inner.tien_coc,
    ghiChu: inner.ghiChu ?? inner.ghi_chu
  };
};

async function loadContracts() {
  try {
    contractCache = (await window.bridge.call('HOP_DONG_LAY_TAT_CA', {}) || []).map(flatten);
    buildContractFilter();
    updateContractKpis();
    renderContracts();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function buildContractFilter() {
  const sel = document.getElementById('contract-filter');
  if (!sel) return;
  const count = {
    All: contractCache.length,
    ChoNhanPhong: contractCache.filter(c => (c.trangThai ?? c.trang_thai) === 'ChoNhanPhong').length,
    HieuLuc: contractCache.filter(c => (c.trangThai ?? c.trang_thai) === 'HieuLuc').length,
    Expiring: contractCache.filter(isExpiring).length,
    Closed: contractCache.filter(c => (c.trangThai ?? c.trang_thai) === 'ChamDut').length
  };
  sel.innerHTML = [
    ['All', `Tất cả hợp đồng (${count.All})`],
    ['ChoNhanPhong', `Chờ nhận phòng (${count.ChoNhanPhong})`],
    ['HieuLuc', `Đang hiệu lực (${count.HieuLuc})`],
    ['Expiring', `Sắp hết hạn ≤ ${EXPIRING_DAYS} ngày (${count.Expiring})`],
    ['Closed', `Đã thanh lý (${count.Closed})`]
  ].map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
  contractFilter = 'All';
  sel.value = 'All';
}

function filteredContracts() {
  const q = (document.getElementById('contract-search')?.value || '').trim().toLowerCase();
  let rows = contractCache;
  if (contractFilter === 'ChoNhanPhong') rows = rows.filter(c => (c.trangThai ?? c.trang_thai) === 'ChoNhanPhong');
  else if (contractFilter === 'HieuLuc') rows = rows.filter(c => (c.trangThai ?? c.trang_thai) === 'HieuLuc');
  else if (contractFilter === 'Expiring') rows = rows.filter(isExpiring);
  else if (contractFilter === 'Closed') rows = rows.filter(c => (c.trangThai ?? c.trang_thai) === 'ChamDut');
  if (q) rows = rows.filter(c =>
    (c.soPhong || '').toLowerCase().includes(q) ||
    (c.representativeName || '').toLowerCase().includes(q) ||
    (c.ghiChu || c.ghi_chu || '').toLowerCase().includes(q));
  return rows;
}

function updateContractKpis() {
  const vals = document.querySelectorAll('#tab-hop_dong .kpis .kpi .val');
  if (vals.length < 3) return;
  const active = contractCache.filter(c => (c.trangThai ?? c.trang_thai) === 'HieuLuc');
  const deposit = active.reduce((sum, c) => sum + Number(c.tienCoc || 0), 0);
  vals[0].innerHTML = `${active.length} <span style="font-size:11px;font-weight:400;color:var(--muted)">/ ${contractCache.length} HĐ</span>`;
  vals[1].innerHTML = `${String(contractCache.filter(isExpiring).length).padStart(2, '0')} <span style="font-size:11px;font-weight:400;color:var(--muted)">≤ ${EXPIRING_DAYS} ngày</span>`;
  vals[2].innerHTML = `${esc(fmtMoney(deposit))} <span style="font-size:11px;font-weight:400;color:var(--muted)">đ</span>`;
}

function renderContracts() {
  const body = document.getElementById('hop_dong-body');
  if (!body) return;
  const rows = filteredContracts();
  const selectedId = selectedContractId();
  body.innerHTML = rows.map(c => {
    const stVal = c.trangThai ?? c.trang_thai;
    const left = stVal === 'HieuLuc' ? daysLeft(c) : null;
    const leftText = left === null ? '—' : left >= 0 ? `${left} ngày` : 'Quá hạn';
    const st = CONTRACT_STATUS[stVal] || { label: stVal, tag: 'warn' };
    const urgent = isExpiring(c);
    const tag = urgent ? 'warn' : st.tag;
    const label = stVal === 'ChoNhanPhong' ? ({ ChoKhachDongY: 'Chờ khách đồng ý', ChoXacNhanCoc: 'Chờ xác nhận tiền cọc', SanSangCapMa: 'Đủ điều kiện cấp mã' }[c.tinhTrangDongThuan] || st.label) : urgent ? 'Sắp hết hạn' : st.label;
    const extra = stVal === 'ChoNhanPhong' ? `<div class="muted" style="font-size:12px;margin-top:4px">Điều khoản v${esc(c.phienBanDieuKhoan ?? '—')}${c.phanHoi ? ` · ${esc(c.phanHoi)}` : ''}</div>` : '';
    return `
      <tr data-id="${c.id}"${c.id === selectedId ? ' class="sel"' : ''} onclick="this.parentNode.querySelectorAll('tr').forEach(r=>r.classList.remove('sel'));this.classList.add('sel');updateContractFoot()">
        <td><button type="button" class="contract-select" aria-label="Chọn hợp đồng phòng ${esc(c.soPhong ?? c.phongId)}">${esc(c.soPhong ?? c.phongId)}</button></td>
        <td>${esc(c.representativeName ?? '—')}${extra}</td>
        <td class="num">${esc(c.soNguoi ?? 1)}</td>
        <td class="mono">${fmtDateOnly(c.ngayBatDau)}</td>
        <td class="mono">${fmtDateOnly(c.ngayKetThuc)}</td>
        <td class="num ${urgent ? 'due-red' : ''}">${esc(leftText)}</td>
        <td class="num">${esc(fmtMoney(c.giaThue))}</td>
        <td class="num">${esc(fmtMoney(c.tienCoc))}</td>
        <td><span class="tag ${tag}">${esc(label)}</span></td>
      </tr>`;
  }).join('') || `<tr><td colspan="9" class="contract-empty">${contractCache.length
    ? '<b>Không có hợp đồng phù hợp.</b><p>Thử đổi trạng thái hoặc xóa từ khóa tìm kiếm.</p>'
    : '<b>Chưa có hợp đồng.</b><p>Chọn “Lập hợp đồng” để bắt đầu từ yêu cầu thuê đã xác nhận.</p>'}</td></tr>`;
  updateContractFoot();
}

function updateContractFoot() {
  const id = selectedContractId();
  const c = contractCache.find(x => x.id === id);
  const actions = document.getElementById('contract-actions');
  if (actions) actions.hidden = !c;
  if (phuLucHopDongId !== (c?.id ?? null)) {
    const panel = document.getElementById('phu_luc');
    if (panel) panel.hidden = true;
    phuLucHopDongId = null;
    phuLucCache = null;
  }
  const foot = document.getElementById('contract-foot');
  if (foot) foot.textContent = `${c ? `${c.soPhong ?? c.phongId} — ${c.representativeName}` : 'Chưa chọn hợp đồng — chọn một dòng để thao tác.'} · ${filteredContracts().length} hợp đồng`;
}

function findContract(id) {
  return contractCache.find(c => c.id === Number(id));
}

async function createContract() {
  const intake = document.getElementById('contract-intake');
  if (intake) intake.open = true;
  document.getElementById('rental-workflow')?.scrollIntoView({ block: 'start' });
  await window.RentalWorkflow.load();
  toast('Chọn yêu cầu thuê đã được quản lý xác nhận để lập hợp đồng.', 'info');
}

/** BR-18: hiện QR + PIN dùng một lần cho hợp đồng đang chờ nhận phòng. */
async function showContractQr(id) {
  if (!id) { toast('Hãy chọn một hợp đồng trước.', 'warn'); return; }
  try {
    const qr = await window.bridge.call('HOP_DONG_SINH_QR', { hopDongId: Number(id) });
    const c = findContract(id);
    // findContract trả về item đã flatten() nên dùng trường representativeName (không phải tenNguoiDaiDien).
    const tenDaiDien = c ? (c.representativeName || c.tenNguoiDaiDien || '') : '';
    const title = c ? `Mã nhận phòng — ${c.soPhong || ''} ${tenDaiDien}`.trim() : 'Mã nhận phòng';

    const root = document.getElementById('modal-root');
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `
      <div class="modal">
        <div class="modal-hdr">${esc(title)}</div>
        <div class="modal-body" style="text-align:center">
          <div id="qrBox" style="min-height:220px;display:flex;align-items:center;justify-content:center"></div>
          <div style="margin-top:10px">
            <div class="muted" style="font-size:12px">Mã PIN dự phòng (nhập tay nếu không quét được)</div>
            <div class="mono" id="qrPin" style="font-size:24px;letter-spacing:6px;font-weight:700"></div>
          </div>
          <div class="muted" style="font-size:12px;margin-top:8px">
            Mã dùng một lần — khách đăng nhập bằng CCCD người đại diện rồi quét hoặc nhập PIN.
          </div>
          <div class="modal-ft">
            <button type="button" class="btn btn-outline btn-sm" data-cancel>Đóng</button>
            <button type="button" class="btn btn-outline btn-sm" data-download><i class="fas fa-download"></i> Tải ảnh QR</button>
            <button type="button" class="btn btn-primary btn-sm" data-print><i class="fas fa-print"></i> In phiếu</button>
          </div>
        </div>
      </div>`;

    const close = () => back.remove();
    back.querySelector('[data-cancel]').addEventListener('click', close);
    back.addEventListener('click', e => { if (e.target === back) close(); });
    root.appendChild(back);

    const img = document.createElement('img');
    img.alt = 'Mã QR nhận phòng';
    img.width = 220;
    img.height = 220;
    buildQrImage(img, qr.qrDataString);
    back.querySelector('#qrBox').appendChild(img);
    back.querySelector('#qrPin').textContent = qr.maPin;

    back.querySelector('[data-download]').addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = img.src;
      a.download = `QR-${qr.hopDongId}.png`;
      a.click();
    });
    back.querySelector('[data-print]').addEventListener('click', () => printQrCard(title, img.src, qr.maPin));
  } catch (err) {
    toast(err.message, 'err');
  }
}

/** Vẽ QR từ thư viện qrcode-generator (qrcode(0,'M')) lên <img>. */
function buildQrImage(img, payload) {
  const qr = qrcode(0, 'M');
  qr.addData(payload);
  qr.make();
  img.src = qr.createDataURL(6, 8);
}

let qrPrintFrame = null;
/** In phiếu QR + PIN bằng iframe ẩn trong trang (hoạt động ổn định trên WebView2 không bị chặn popup). */
function printQrCard(title, imgSrc, pin) {
  if (!qrPrintFrame || !qrPrintFrame.isConnected) {
    qrPrintFrame = document.createElement('iframe');
    qrPrintFrame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(qrPrintFrame);
  }
  const frame = qrPrintFrame;
  const doc = frame.contentWindow?.document;
  if (!doc) {
    toast('Không mở được khung in.', 'err');
    return;
  }
  doc.open();
  doc.write(`
    <!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head>
    <body style="font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px">
      <h3>${esc(title)}</h3>
      <img src="${imgSrc}" width="240" height="240" style="display:block;margin:12px auto">
      <p style="font-size:12px;color:#666;margin:8px 0 4px">Mã PIN nhận phòng</p>
      <p style="font-size:28px;letter-spacing:6px;font-weight:700;margin:0">${esc(pin)}</p>
    </body></html>`);
  doc.close();
  setTimeout(() => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch {
      toast('Không thể kích hoạt hộp thoại in.', 'err');
    }
  }, 200);
}

/** Gửi điều khoản mới cho khách; phiên bản tăng và mọi mã đã phát bị vô hiệu. */
function resendTerms(id) {
  const c = findContract(id);
  if (!c) { toast('Vui lòng chọn hợp đồng cần gửi điều khoản.', 'err'); return; }
  openModal({
    title: `Điều khoản — phòng ${c.soPhong ?? c.phongId}`,
    fields: [{ name: 'dieuKhoan', label: 'Nội dung điều khoản gửi khách (bắt buộc)', type: 'textarea', required: true, minlength: 1, maxlength: 10000, value: c.dieuKhoan ?? '' }],
    onSubmit: async v => {
      await window.bridge.call('HOP_DONG_CAP_NHAT_DIEU_KHOAN', { hopDongId: c.id, dieuKhoan: v.dieuKhoan });
      toast('Đã gửi điều khoản mới. Khách cần đồng ý lại trước khi cấp mã.', 'ok');
      await loadContracts();
    }
  });
}

/** Ghi nhận quản lý đã thu đủ tiền cọc của hợp đồng chờ nhận phòng. */
function recordDeposit(id) {
  const c = findContract(id);
  if (!c) { toast('Vui lòng chọn hợp đồng cần ghi nhận cọc.', 'err'); return; }
  openModal({
    title: `Ghi nhận tiền cọc — phòng ${c.soPhong ?? c.phongId}`,
    fields: [{ name: 'soTien', label: `Số tiền đã thu (cọc ${fmtMoney(c.tienCoc)} đ)`, type: 'number', required: true, min: Number(c.tienCoc ?? 0), max: 9999999999.99, step: 0.01, value: String(c.tienCoc ?? 0) }],
    onSubmit: async v => {
      await window.bridge.call('HOP_DONG_GHI_NHAN_COC', { hopDongId: c.id, soTien: Number(v.soTien) });
      toast('Đã ghi nhận tiền cọc.', 'ok');
      await loadContracts();
    }
  });
}

function renewContract(id) {
  const c = findContract(id);
  if (!c) { toast('Vui lòng chọn hợp đồng cần gia hạn.', 'err'); return; }
  const currentEnd = String(c.ngayKetThuc ?? c.endDate).slice(0, 10);
  openModal({
    title: `Gia hạn — phòng ${c.soPhong ?? c.phongId}`,
    description: 'Chọn nhanh để cộng từ ngày đang chọn; lần đầu tính từ ngày kết thúc hiện tại.',
    fields: [{ name: 'newEndDate', label: 'Ngày kết thúc mới', type: 'date', value: currentEnd, monthSteps: [1, 3, 6, 12], required: true }],
    onSubmit: async v => {
      if (!v.newEndDate || v.newEndDate <= currentEnd) throw new Error('Ngày kết thúc mới phải sau ngày kết thúc hiện tại.');
      await window.bridge.call('HOP_DONG_GIA_HAN', { hopDongId: c.id, newEndDate: v.newEndDate });
      toast('Đã gia hạn hợp đồng.', 'ok');
      await loadContracts();
    }
  });
}

function terminateContract(id) {
  const c = findContract(id);
  if (!c) { toast('Vui lòng chọn hợp đồng cần chấm dứt.', 'err'); return; }
  const conHan = (c.trangThai ?? c.trang_thai) === 'ChoNhanPhong' || daysLeft(c) > 0;

  const fields = [
    {
      name: 'ngayBanGiao',
      label: 'Ngày bàn giao dự kiến (quy định báo trước ≥ 30 ngày)',
      type: 'date',
      value: plusDaysIso(30),
      min: plusDaysIso(30),
      required: true
    },
    {
      name: 'ghiChu',
      label: 'Lý do chấm dứt (bắt buộc)',
      value: c.ghiChu ?? c.ghi_chu ?? '',
      required: true,
      minlength: 1, maxlength: 255,
      placeholder: 'Nhập căn cứ chấm dứt hợp đồng...'
    }
  ];

  openModal({
    title: `Chấm dứt — phòng ${c.soPhong ?? c.phongId}${conHan ? ' (trước hạn)' : ''}`,
    fields,
    onSubmit: async v => {
      const lyDo = (v.ghiChu || '').trim();
      if (!lyDo || lyDo.length > 255) throw new Error('Lý do chấm dứt phải có từ 1 đến 255 ký tự.');
      const ngay = v.ngayBanGiao;
      if (!ngay || ngay < plusDaysIso(30)) {
        throw new Error('Ngày bàn giao dự kiến phải ít nhất 30 ngày kể từ hôm nay.');
      }
      await window.bridge.call('HOP_DONG_CHAM_DUT', { hopDongId: c.id, lyDo, ngayBanGiao: ngay });
      toast('Đã chấm dứt hợp đồng.', 'ok');
      await loadContracts();
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('contract-filter')
    ?.addEventListener('change', e => { contractFilter = e.target.value; renderContracts(); });
  document.getElementById('contract-search')
    ?.addEventListener('input', renderContracts);
});

// ---- Phụ lục hợp đồng: người ở chung (PHU_LUC_LAY / PHU_LUC_CAP_NHAT) ----
let phuLucCache = null;   // PhuLucHopDongDto của hợp đồng đang chọn
let phuLucHopDongId = null;

async function moPhuLuc() {
  const id = selectedContractId();
  if (!id) { toast('Vui lòng chọn hợp đồng trước.', 'err'); return; }
  const panel = document.getElementById('phu_luc');
  if (panel && !panel.hidden && phuLucHopDongId === id) { panel.hidden = true; return; }
  try {
    phuLucCache = await window.bridge.call('PHU_LUC_LAY', { hopDongId: id });
    phuLucHopDongId = id;
    if (panel) panel.hidden = false;
    renderPhuLuc();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function renderPhuLuc() {
  const body = document.getElementById('phu_luc-body');
  if (!body) return;
  const ds = phuLucCache?.nguoiOCung || [];
  body.innerHTML = ds.map((n, i) => `
    <tr data-idx="${i}" onclick="this.parentNode.querySelectorAll('tr').forEach(r=>r.classList.remove('sel'));this.classList.add('sel')">
      <td><b>${esc(n.hoTen)}</b></td>
      <td class="mono">${esc(n.cccd)}</td>
      <td class="mono">${fmtDateOnly(n.ngaySinh)}</td>
      <td>${esc(n.queQuan || '')}</td>
      <td>${esc(n.noiLamViec || '—')}</td>
      <td class="mono">${esc(n.soDienThoai || '—')}</td>
    </tr>`).join('') || `<tr><td colspan="6" style="text-align:center;color:var(--dim)">Chưa có người ở chung</td></tr>`;
  const foot = document.getElementById('phu_luc-foot');
  if (foot) foot.textContent = phuLucCache ? `Phòng ${phuLucCache.soPhong} — ${phuLucCache.tenNguoiDaiDien || '—'}` : 'Chưa chọn hợp đồng';
  const cnt = document.getElementById('phu_luc-count');
  if (cnt) cnt.textContent = ds.length;
}

const phuLucFields = n => [
  { name: 'hoTen', label: 'Họ tên', value: n?.hoTen ?? '', required: true, minlength: 1, maxlength: 100 },
  { name: 'cccd', label: 'CCCD (12 số)', value: n?.cccd ?? '', required: true, minlength: 12, maxlength: 12, pattern: '[0-9]{12}', title: 'CCCD phải gồm đúng 12 chữ số.' },
  { name: 'ngaySinh', label: 'Ngày sinh', type: 'date', value: (n?.ngaySinh ?? '').slice(0, 10), required: true, min: '1000-01-01', max: plusDaysIso(-1) },
  { name: 'queQuan', label: 'Quê quán', value: n?.queQuan ?? '', required: true, maxlength: 200 },
  { name: 'noiLamViec', label: 'Nơi học/làm', value: n?.noiLamViec ?? '', maxlength: 200 },
  { name: 'soDienThoai', label: 'SĐT', type: 'tel', value: n?.soDienThoai ?? '', minlength: 9, maxlength: 15, pattern: '[0-9]{9,15}', title: 'SĐT phải gồm 9 đến 15 chữ số.' }
];

async function luuPhuLuc(nguoiOCung = phuLucCache?.nguoiOCung || []) {
  if (!phuLucHopDongId) return;
  await window.bridge.call('PHU_LUC_CAP_NHAT', {
    hopDongId: phuLucHopDongId,
    nguoiOCung: nguoiOCung.map(n => ({
      hopDongId: phuLucHopDongId,
      hoTen: n.hoTen, cccd: n.cccd, ngaySinh: n.ngaySinh,
      queQuan: n.queQuan, noiLamViec: n.noiLamViec, soDienThoai: n.soDienThoai?.trim() || null
    }))
  });
  phuLucCache.nguoiOCung = nguoiOCung;
  toast('Đã lưu phụ lục hợp đồng.', 'ok');
  renderPhuLuc();
}

function themNguoiOChung() {
  if (!phuLucHopDongId) { toast('Vui lòng chọn hợp đồng trước.', 'err'); return; }
  const contractId = phuLucHopDongId;
  openModal({
    title: 'Thêm người ở chung',
    fields: phuLucFields(null),
    onSubmit: async v => {
      if (phuLucHopDongId !== contractId || !phuLucCache) throw new Error('Hợp đồng đã thay đổi. Hãy đóng biểu mẫu và mở lại phụ lục.');
      await luuPhuLuc([...phuLucCache.nguoiOCung, { ...v, hopDongId: contractId }]);
    }
  });
}

async function xoaNguoiOChung() {
  const row = document.querySelector('#phu_luc-body tr.sel');
  if (!row || !phuLucHopDongId) { toast('Vui lòng chọn người cần xóa.', 'err'); return; }
  const idx = Number(row.dataset.idx);
  const nguoi = phuLucCache.nguoiOCung[idx];
  if (!await confirmDialog(`Xóa ${nguoi.hoTen} khỏi phụ lục?`, 'Xóa người ở chung', 'err')) return;
  phuLucCache.nguoiOCung.splice(idx, 1);
  await luuPhuLuc();
}

/** Bản in phụ lục: Bên A (chủ trọ từ cấu hình), Bên B (đại diện), danh sách người ở chung. */
async function inPhuLuc() {
  const id = phuLucHopDongId || selectedContractId();
  if (!id) { toast('Vui lòng chọn hợp đồng trước.', 'err'); return; }
  try {
    const [pl, cauHinh] = await Promise.all([
      window.bridge.call('PHU_LUC_LAY', { hopDongId: id }),
      window.bridge.call('CAU_HINH_LAY', {}).catch(() => ({}))
    ]);
    const tenChuTro = pl.tenChuTro || cauHinh.chuTaiKhoan || '—';
    const ds = pl.nguoiOCung || [];
    const rows = ds.map((n, i) => `<tr>
        <td style="text-align:center">${i + 1}</td><td>${esc(n.hoTen)}</td><td>${esc(n.cccd)}</td>
        <td>${esc(fmtDateOnly(n.ngaySinh))}</td><td>${esc(n.queQuan || '')}</td>
        <td>${esc(n.noiLamViec || '')}</td><td>${esc(n.soDienThoai || '')}</td>
      </tr>`).join('') || '<tr><td colspan="7" style="text-align:center">Không có người ở chung</td></tr>';

    if (!qrPrintFrame || !qrPrintFrame.isConnected) {
      qrPrintFrame = document.createElement('iframe');
      qrPrintFrame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      document.body.appendChild(qrPrintFrame);
    }
    const doc = qrPrintFrame.contentWindow?.document;
    if (!doc) { toast('Không mở được khung in.', 'err'); return; }
    doc.open();
    doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Phụ lục hợp đồng</title></head>
      <body style="font-family:system-ui,sans-serif;padding:24px;color:#111">
        <h2 style="text-align:center;margin:0 0 4px">PHỤ LỤC HỢP ĐỒNG THUÊ PHÒNG TRỌ</h2>
        <p style="text-align:center;margin:0 0 20px;color:#555">Phòng ${esc(pl.soPhong)}</p>
        <p><b>Bên A (Chủ trọ):</b> ${esc(tenChuTro)}</p>
        <p><b>Bên B (Người thuê):</b> ${esc(pl.tenNguoiDaiDien || '—')} — CCCD: ${esc(pl.cccdNguoiDaiDien || '—')}</p>
        <p style="margin-top:18px"><b>Người ở chung:</b></p>
        <table border="1" cellspacing="0" cellpadding="6" style="width:100%;border-collapse:collapse;font-size:12px">
          <thead><tr><th>STT</th><th>Họ tên</th><th>CCCD</th><th>Ngày sinh</th><th>Quê quán</th><th>Nơi làm việc</th><th>SĐT</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <table style="width:100%;margin-top:40px;text-align:center;font-size:13px"><tr>
          <td><b>Bên A</b><br><i>(Ký, ghi rõ họ tên)</i></td>
          <td><b>Bên B</b><br><i>(Ký, ghi rõ họ tên)</i></td>
        </tr></table>
      </body></html>`);
    doc.close();
    setTimeout(() => {
      try {
        qrPrintFrame.contentWindow.focus();
        qrPrintFrame.contentWindow.print();
      } catch { toast('Không thể kích hoạt hộp thoại in.', 'err'); }
    }, 200);
  } catch (err) {
    toast(err.message, 'err');
  }
}

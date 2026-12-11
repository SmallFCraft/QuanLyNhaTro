function addMonthsIso(value, months) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  const date = new Date(year, month - 1 + months, 1);
  date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function validateEmail(value) {
  const raw = String(value ?? '');
  if ([...raw].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return false;
  const email = raw.trim();
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/i.test(email) || email.length > 254) return false;
  const [local, domain] = email.split('@');
  return local.length <= 64 && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..') && domain.split('.').every(label => label.length <= 63);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function fmtMoney(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString('vi-VN') : '0';
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtDateOnly(iso) {
  if (!iso) return '—';
  const s = String(iso).slice(0, 10).split('-');
  return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : String(iso);
}

function getModalRoot() {
  let root = document.getElementById('modal-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'modal-root';
    document.body.appendChild(root);
  }
  return root;
}

function toast(msg, kind) {
  const root = getModalRoot();
  const el = document.createElement('div');
  el.className = `toast ${kind || 'info'}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

/**
 * Tự động làm mới toàn trang: định kỳ + khi quay lại tab. Thay các nút "F5 / Đồng bộ / Tải lại".
 * Bỏ qua khi modal đang mở (tránh nuốt thao tác nhập liệu) và khi lượt trước còn chạy (tránh chồng request).
 */
function startAutoRefresh(fn, ms = 30000) {
  let running = false;
  const tick = async () => {
    if (running || document.hidden) return;
    // Bỏ qua khi đang mở modal nhập liệu hoặc người dùng đang gõ trong input/textarea/select.
    if (document.querySelector('#modal-root .modal-back, #modal-root .modal, #appModal.open')) return;
    const active = document.activeElement;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return;
    running = true;
    try { await fn(); } finally { running = false; }
  };
  setInterval(tick, ms);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}

function validateInput(input) {
  if (input.willValidate === false || input.disabled || input.readOnly || !input.setAttribute || ['checkbox', 'radio', 'file', 'hidden', 'submit', 'button'].includes(input.type)) return true;
  const value = String(input.value ?? '');
  const min = input.getAttribute('minlength'), max = input.getAttribute('maxlength');
  let message = input.required && !value.trim() ? 'Vui lòng nhập hoặc chọn giá trị.' : '';
  if (!message && value && min !== null && value.length < Number(min)) message = `Cần ít nhất ${min} ký tự.`;
  if (!message && max !== null && value.length > Number(max)) message = `Tối đa ${max} ký tự.`;
  if (!message && value && input.type === 'email' && !validateEmail(value)) message = 'Vui lòng nhập địa chỉ email hợp lệ.';
  const validity = input.validity;
  if (!message && validity && !validity.valid) {
    message = validity.rangeUnderflow ? `Giá trị phải từ ${input.getAttribute('min')} trở lên.` :
      validity.rangeOverflow ? `Giá trị không được vượt quá ${input.getAttribute('max')}.` :
      validity.stepMismatch ? 'Giá trị không đúng bước số cho phép.' :
      validity.typeMismatch ? 'Vui lòng nhập đúng định dạng.' :
      validity.patternMismatch ? input.title || 'Giá trị không đúng định dạng yêu cầu.' : 'Giá trị không hợp lệ.';
  }
  input.setAttribute('aria-invalid', String(!!message));
  if (input.id) {
    const id = input.id + 'Error';
    let error = document.getElementById(id);
    if (message && !error) {
      error = document.createElement('small');
      error.id = id;
      error.className = 'field-validation-error';
      error.setAttribute('role', 'status');
      input.insertAdjacentElement('afterend', error);
      input.setAttribute('aria-describedby', [...new Set([...(input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean), id])].join(' '));
    }
    if (error) error.textContent = message;
  }
  return !message;
}

function validateForm(form) {
  let first;
  for (const input of form.querySelectorAll('input, select, textarea')) {
    if (!validateInput(input) && !first) first = input;
  }
  first?.focus();
  return !first;
}

if (typeof document !== 'undefined') for (const event of ['input', 'change', 'focusout']) {
  document.addEventListener(event, e => {
    const input = e.target;
    if (input?.matches?.('input, select, textarea') && input.closest('.modal-back, #appModal.open, .cfg-form')) validateInput(input);
  });
}

function openModal({ title, fields, onSubmit, description = '', submitLabel = 'Lưu', readOnly = false }) {
  const root = getModalRoot();
  const back = document.createElement('div');
  back.className = 'modal-back';
  const rows = (fields || []).map(f => {
    const id = 'mf_' + f.name;
    let ctrl;
    if (f.type === 'select') {
      const opts = (f.options || []).map(o =>
        `<option value="${esc(o.value)}"${String(o.value) === String(f.value ?? '') ? ' selected' : ''}>${esc(o.label)}</option>`
      ).join('');
      ctrl = `<select class="inp" id="${id}" name="${esc(f.name)}"${f.disabled ? ' disabled' : ''}${f.required ? ' required' : ''}>${opts}</select>`;
    } else if (f.type === 'textarea') {
      ctrl = `<textarea class="textarea" id="${id}" name="${esc(f.name)}"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}${f.disabled ? ' disabled' : ''}${f.required ? ' required' : ''}${f.maxlength ? ` maxlength="${Number(f.maxlength)}"` : ''}>${esc(f.value ?? '')}</textarea>`;
    } else {
      ctrl = `<input class="inp" id="${id}" name="${esc(f.name)}" type="${f.type || 'text'}"
        value="${esc(f.value ?? '')}"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ''}${f.disabled ? ' disabled' : ''}${f.readonly ? ' readonly' : ''}${f.required ? ' required' : ''}${f.min !== undefined ? ` min="${esc(f.min)}"` : ''}${f.max !== undefined ? ` max="${esc(f.max)}"` : ''}${f.maxlength ? ` maxlength="${Number(f.maxlength)}"` : ''}>`;
    }
    const constraints = `${f.minlength !== undefined ? ` minlength="${Number(f.minlength)}"` : ''}${f.pattern ? ` pattern="${esc(f.pattern)}"` : ''}${f.title ? ` title="${esc(f.title)}"` : ''}${f.step !== undefined ? ` step="${esc(f.step)}"` : ''}`;
    ctrl = ctrl.replace(/^<(input|textarea)\b/, `<$1${constraints}`);
    const steps = f.type === 'date' && f.monthSteps ? `<div class="modal-date-steps">${f.monthSteps.map(months =>
      `<button type="button" class="btn btn-outline btn-sm" data-months="${months}" data-date-field="${id}">+${months} tháng</button>`).join('')}</div>` : '';
    return `<div class="modal-row"><label for="${id}">${esc(f.label)}</label>${ctrl}${steps}</div>`;
  }).join('');

  back.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title || 'Nhập thông tin')}">
      <div class="modal-hdr">${esc(title || '')}</div>
      <form class="modal-body" novalidate>${description ? `<p class="helper-text">${esc(description)}</p>` : ''}${rows}
        <div class="modal-ft">
          <button type="button" class="btn btn-outline btn-sm" data-cancel>${readOnly ? 'Đóng' : 'Hủy'}</button>
          ${readOnly ? '' : `<button type="submit" class="btn btn-primary btn-sm">${esc(submitLabel)}</button>`}
        </div>
      </form>
    </div>`;

  (fields || []).filter(field => field.monthSteps).forEach(field => {
    const input = back.querySelector('#mf_' + field.name);
    back.querySelectorAll(`[data-date-field="mf_${field.name}"]`).forEach(button => {
      button.addEventListener('click', () => {
        const base = input.value || field.value;
        if (!base) return;
        input.value = addMonthsIso(base, Number(button.dataset.months));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
  });
  const previous = document.activeElement;
  let submitting = false;
  const submit = back.querySelector('button[type="submit"]');
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); previous?.focus(); };
  const dismiss = () => { if (!submitting) close(); };
  const onKey = event => {
    if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
    if (event.key !== 'Tab') return;
    const controls = Array.from(back.querySelectorAll('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])'));
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  back.querySelector('[data-cancel]').addEventListener('click', dismiss);
  back.addEventListener('click', e => { if (e.target === back) dismiss(); });
  back.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (readOnly || submitting || !validateForm(e.target)) return;
    submitting = true;
    if (submit) submit.disabled = true;
    const values = {};
    new FormData(e.target).forEach((v, k) => { values[k] = typeof v === 'string' ? v.trim() : v; });
    try {
      await onSubmit(values);
      close();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      submitting = false;
      if (submit) submit.disabled = false;
    }
  });
  document.addEventListener('keydown', onKey);
  root.appendChild(back);
  const first = back.querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
  if (first) first.focus();
  else back.querySelector('[data-cancel]').focus();
  return close;
}

/**
 * Hộp thoại thông báo nội bộ — thay window.alert (Chromium chèn tiêu đề tên miền).
 * kind: 'info' (mặc định) | 'ok' | 'warn' | 'err' — đổi màu icon + tiêu đề theo theme.
 */
function alertDialog(msg, title, kind) {
  const root = getModalRoot();
  if (!root) { toast(msg, kind === 'ok' ? 'ok' : 'err'); return Promise.resolve(); }
  const tone = kind || 'info';
  const icons = { info: 'fa-circle-info', ok: 'fa-circle-check', warn: 'fa-triangle-exclamation', err: 'fa-circle-exclamation' };
  const titles = { info: 'Thông báo', ok: 'Thành công', warn: 'Cảnh báo', err: 'Lỗi' };
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `
    <div class="modal dlg dlg-${esc(tone)}" role="alertdialog" aria-modal="true">
      <div class="dlg-body">
        <div class="dlg-icon"><i class="fas ${icons[tone] || icons.info}"></i></div>
        <div class="dlg-text">
          <div class="dlg-title">${esc(title || titles[tone] || titles.info)}</div>
          <div class="dlg-msg">${esc(msg)}</div>
        </div>
      </div>
      <div class="dlg-ft">
        <button type="button" class="btn btn-primary btn-sm" data-ok>Đã hiểu</button>
      </div>
    </div>`;
  return new Promise(resolve => {
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); resolve(); };
    const onKey = e => { if (e.key === 'Escape' || e.key === 'Enter') close(); };
    back.querySelector('[data-ok]').addEventListener('click', close);
    back.addEventListener('click', e => { if (e.target === back) close(); });
    document.addEventListener('keydown', onKey);
    root.appendChild(back);
    back.querySelector('[data-ok]').focus();
  });
}

/** Hộp thoại xác nhận nội bộ — thay window.confirm. Trả về Promise<boolean>. */
function confirmDialog(msg, title, kind) {
  const root = getModalRoot();
  if (!root) return Promise.resolve(false);
  const tone = kind || 'warn';
  const icons = { info: 'fa-circle-info', warn: 'fa-triangle-exclamation', err: 'fa-circle-exclamation' };
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `
    <div class="modal dlg dlg-${esc(tone)}" role="alertdialog" aria-modal="true">
      <div class="dlg-body">
        <div class="dlg-icon"><i class="fas ${icons[tone] || icons.warn}"></i></div>
        <div class="dlg-text">
          <div class="dlg-title">${esc(title || 'Xác nhận thao tác')}</div>
          <div class="dlg-msg">${esc(msg)}</div>
        </div>
      </div>
      <div class="dlg-ft">
        <button type="button" class="btn btn-outline btn-sm" data-cancel>Hủy</button>
        <button type="button" class="btn btn-danger btn-sm" data-ok>Đồng ý</button>
      </div>
    </div>`;
  return new Promise(resolve => {
    const done = v => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => {
      if (e.key === 'Escape') done(false);
      if (e.key === 'Enter') done(true);
    };
    back.querySelector('[data-cancel]').addEventListener('click', () => done(false));
    back.querySelector('[data-ok]').addEventListener('click', () => done(true));
    back.addEventListener('click', e => { if (e.target === back) done(false); });
    document.addEventListener('keydown', onKey);
    root.appendChild(back);
    back.querySelector('[data-ok]').focus();
  });
}

/**
 * Trạng thái hợp đồng của từng phòng — một sự thật dùng chung cho các tab
 * Phòng / Người thuê (BR-18/BR-19): HieuLuc > ChoNhanPhong > ChamDut.
 * Input: items thô từ HOP_DONG_LAY_TAT_CA (MucHopDongItem hoặc HopDongDto).
 * Trả về Map(phongId → trạng thái mạnh nhất).
 */
function contractStatusByRoom(items) {
  const rank = s => (s === 'HieuLuc' ? 3 : s === 'ChoNhanPhong' ? 2 : s === 'ChamDut' ? 1 : 0);
  const byRoom = new Map();
  for (const item of items || []) {
    const c = item.contract || item.hopDong || item;
    const st = c.trangThai ?? c.trang_thai;
    const pid = Number(c.phongId ?? c.phong_id);
    if (!Number.isFinite(pid)) continue;
    if (rank(st) > rank(byRoom.get(pid))) byRoom.set(pid, st);
  }
  return byRoom;
}

// Suy trạng thái hiển thị từ trạng thái HĐ của phòng:
// 'HieuLuc' → Đang thuê, 'ChoNhanPhong' (kể cả ham muốn) → Chờ nhận phòng,
// còn lại (HetHan/ChamDut/mất HĐ) → Treo HĐ, null (chưa gán phòng) → Chờ nhận phòng.
function tenantStatusTag(contractState, hasRoom) {
  if (!hasRoom || contractState === 'ChoNhanPhong')
    return `<span class="tag warn"><i class="fas fa-clock"></i> Chờ nhận phòng</span>`;
  if (contractState === 'HieuLuc')
    return `<span class="tag done"><i class="fas fa-check-circle"></i> Đang thuê</span>`;
  return `<span class="tag warn" title="Người thuê vẫn có phòng nhưng hợp đồng không còn hiệu lực. Vui lòng kiểm tra để gia hạn hoặc làm thủ tục trả phòng."><i class="fas fa-exclamation-triangle"></i> Cần kiểm tra hợp đồng</span>`;
}

// QR dùng ảnh Quick Link của VietQR (img.vietqr.io) để có đúng giao diện thẻ
// VietQR: logo ngân hàng, số tài khoản, số tiền, nội dung. Dịch vụ giới hạn
// 10 ảnh/10 giây mỗi IP nên màn xem trước phải debounce khi người dùng gõ.
// BIN đối chiếu bảng BIN NAPAS (vd: Vietcombank 970436, MBBank 970422,
// Techcombank 970407, ACB 970416, BIDV 970418, VPBank 970432, TPBank 970423,
// Sacombank 970403, VietinBank 970415, Agribank 970405, LPBank 970449,
// SHB 970443, HDBank 970437, VIB 970441, SeABank 970440, MSB 970426,
// OCB 970448, Eximbank 970431, KienLongBank 970452, NCB 970419).
const VIETQR_BIN_BY_BANK = {
  'vietcombank': '970436', 'vcb': '970436',
  'mbbank': '970422', 'mb': '970422',
  'techcombank': '970407', 'tcb': '970407',
  'acb': '970416', 'bidv': '970418',
  'vpbank': '970432', 'vpb': '970432',
  'tpbank': '970423', 'tpb': '970423',
  'sacombank': '970403', 'stb': '970403',
  'vietinbank': '970415', 'ctg': '970415',
  'agribank': '970405',
  'lpbank': '970449', 'lpb': '970449',
  'shb': '970443', 'hdbank': '970437', 'hdb': '970437',
  'vib': '970441', 'seabank': '970440', 'seab': '970440',
  'msb': '970426', 'ocb': '970448',
  'eximbank': '970431', 'eib': '970431',
  'kienlongbank': '970452', 'klb': '970452',
  'ncb': '970419'
};

function vietQrBin(bank) {
  if (!bank) return '';
  const key = String(bank).toLowerCase().replace(/[^a-z0-9]/g, '');
  return VIETQR_BIN_BY_BANK[key] || '';
}

// Mẫu ảnh Quick Link. Giá trị cũ đã lưu trong DB (compact/qronly/standee)
// vẫn được ánh xạ; rỗng hoặc lạ → Compact2 (đủ logo, QR và thông tin chuyển khoản).
function vietQrTemplate(mau) {
  return { compact: 'compact', qronly: 'qr_only', standee: 'print' }[mau] || 'compact2';
}

// URL ảnh VietQR; trả '' khi thiếu ngân hàng (không có trong bảng BIN) hoặc số tài khoản.
function vietQrImageUrl(cfg, amount, des) {
  const s = cfg || {};
  const bin = vietQrBin(s.nganHang || s.bank);
  const acc = String(s.soTaiKhoan || s.acc || '').trim();
  if (!bin || !acc) return '';
  const q = [];
  const hasAmount = Number.isFinite(amount) && amount >= 1000 && amount <= 499000000;
  if (hasAmount) q.push('amount=' + Math.round(amount));
  const memo = boDauMemo(des);
  if (memo) q.push('addInfo=' + encodeURIComponent(memo));
  const name = String(s.chuTaiKhoan || '').trim();
  if (name) q.push('accountName=' + encodeURIComponent(name));
  const tpl = vietQrTemplate(s.templateQr ?? s.mauQr);
  return `https://img.vietqr.io/image/${bin}-${encodeURIComponent(acc)}-${tpl}.svg${q.length ? '?' + q.join('&') : ''}`;
}
// Nội dung chuyển khoản chỉ nhận chữ/số không dấu — bỏ dấu trước khi đưa vào ảnh.

function boDauMemo(text) {
  return String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

window.alert = msg => toast(msg, 'err');

async function logout() {
  try { await window.bridge.call('DANG_XUAT', {}); } catch { /* phien da het han */ }
  window.location.href = '../auth/index.html';
}

function observeSelectSearch() {
  if (typeof MutationObserver === 'undefined') return;
  const controls = new WeakMap();
  const normalize = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
  const scan = () => document.querySelectorAll('select').forEach(select => {
    if (select.matches('[multiple], [size], [data-no-search]')) return;
    let control = controls.get(select);
    if (!control && select.options.length < 8) return;
    if (!control) {
      const wrapper = document.createElement('div');
      wrapper.className = 'select-search';
      const popup = document.createElement('div');
      popup.className = 'select-search-popup';
      popup.setAttribute('popover', 'auto');
      const input = document.createElement('input');
      input.type = 'search'; input.className = 'inp'; input.autocomplete = 'off';
      input.placeholder = 'Tìm trong danh sách…';
      const label = select.labels?.[0]?.textContent || select.getAttribute('aria-label') || 'danh sách';
      input.setAttribute('aria-label', `Tìm ${label.trim()}`);
      const list = document.createElement('div');
      list.className = 'select-search-options';
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', label.trim());
      const status = document.createElement('span');
      status.className = 'helper-text'; status.setAttribute('role', 'status');
      popup.append(input, list, status);
      select.before(wrapper);
      wrapper.append(select, popup);
      const close = () => { popup.hidePopover(); select.focus(); };
      const render = () => {
        const query = normalize(input.value);
        const options = [...select.options].map((option, index) => ({ option, index }))
          .filter(({ option }) => !option.hidden && !option.parentElement?.hidden && normalize(option.textContent).includes(query));
        list.replaceChildren(...options.map(({ option, index }) => {
          const button = document.createElement('button');
          button.type = 'button'; button.textContent = option.textContent;
          button.disabled = option.disabled || option.parentElement?.disabled;
          button.setAttribute('aria-pressed', String(index === select.selectedIndex));
          button.addEventListener('click', () => {
            select.selectedIndex = index;
            select.dispatchEvent(new Event('input', { bubbles: true }));
            select.dispatchEvent(new Event('change', { bubbles: true }));
            close();
          });
          return button;
        }));
        const message = options.length ? '' : 'Không tìm thấy lựa chọn phù hợp.';
        if (status.textContent !== message) status.textContent = message;
      };
      const open = event => {
        if (select.disabled || typeof popup.showPopover !== 'function') return;
        event.preventDefault();
        const rect = select.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom - 8;
        const height = Math.min(320, Math.max(below, rect.top - 8));
        popup.style.width = `${Math.min(rect.width, window.innerWidth - 16)}px`;
        popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8))}px`;
        popup.style.top = `${below >= height ? rect.bottom + 4 : Math.max(8, rect.top - height - 4)}px`;
        popup.style.maxHeight = `${height}px`;
        input.value = '';
        render();
        popup.showPopover();
        input.focus();
      };
      select.addEventListener('pointerdown', event => {
        if (event.button === 0 && !select.disabled && typeof popup.showPopover === 'function') event.preventDefault();
      });
      select.addEventListener('click', open);
      select.addEventListener('keydown', event => {
        if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) open(event);
      });
      input.addEventListener('input', render);
      popup.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key === 'Tab') popup.hidePopover();
        if (event.key === 'Enter' && event.target === input) {
          event.preventDefault();
          list.querySelector('button:not(:disabled)')?.click();
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const buttons = [...list.querySelectorAll('button:not(:disabled)')];
          const index = buttons.indexOf(document.activeElement);
          buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
        }
      });
      input.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); close(); } });
      control = { wrapper, popup };
      controls.set(select, control);
    }
    if (control.wrapper.hidden !== select.hidden) control.wrapper.hidden = select.hidden;
    if (select.disabled || select.hidden) control.popup.hidePopover();
  });
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
  scan();
}
if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', observeSelectSearch);

// Nhật ký sự kiện server (NHAT_KY_LAY): tệp trong thư mục logs, mới nhất trước, tự cập nhật.
let _nhatKyOffset = 0;
let _nhatKyLevel = '';
let _nhatKyKeyword = '';
let _nhatKyTotal = 0;
let _nhatKyTimer = null;
const NHAT_KY_PAGE_SIZE = 50;
const NHAT_KY_REFRESH_MS = 5000;
const NHAT_KY_LEVEL = { WARN: 'CẢNH BÁO', ERROR: 'LỖI' };

function nhatKyRow(e) {
  const muc = e.mucDo || '';
  const ketQua = e.ketQua
    ? `<span class="nk-kq ${e.ketQua === 'OK' ? 'ok' : 'fail'}">${esc(e.ketQua)}</span>`
    : '<span class="nk-dash">—</span>';
  const ms = Number.isFinite(e.thoiGianMs)
    ? `<span class="nk-ms${e.thoiGianMs >= 500 ? ' slow' : ''}">${e.thoiGianMs} ms</span>`
    : '<span class="nk-dash">—</span>';
  return `<tr>
    <td class="mono nk-time">${esc(fmtDate(e.taoLuc))}</td>
    <td><span class="nk-muc ${esc(muc)}">${esc(NHAT_KY_LEVEL[muc] || muc || '—')}</span></td>
    <td class="nk-ip mono">${esc(e.clientIp || '—')}</td>
    <td class="nk-action mono">${esc(e.hanhDong || '—')}</td>
    <td>${ketQua}</td>
    <td class="num">${ms}</td>
    <td class="nhat-ky-content">${esc(e.noiDung)}</td>
  </tr>`;
}

function nhatKyQuery(offset) {
  return window.bridge.call('NHAT_KY_LAY', {
    mucDo: _nhatKyLevel || undefined,
    tuKhoa: _nhatKyKeyword || undefined,
    pageSize: NHAT_KY_PAGE_SIZE,
    offset
  });
}

function applyNhatKyCounts(data) {
  const soInfo = Number(data?.soInfo ?? 0);
  const soWarn = Number(data?.soWarn ?? 0);
  const soError = Number(data?.soError ?? 0);
  document.getElementById('nhatKyCountAll').textContent = soInfo + soWarn + soError;
  document.getElementById('nhatKyCountInfo').textContent = soInfo;
  document.getElementById('nhatKyCountWarn').textContent = soWarn;
  document.getElementById('nhatKyCountError').textContent = soError;
}

function setNhatKyFoot(shown, total) {
  document.getElementById('nhatKyFoot').textContent = `${shown} / ${total} sự kiện`;
  document.getElementById('nhatKyLoadMore').hidden = shown >= total;
}

function nhatKyEmptyMarkup() {
  const msg = _nhatKyKeyword
    ? `Không có sự kiện nào khớp “${esc(_nhatKyKeyword)}”.`
    : _nhatKyLevel ? 'Không có sự kiện nào ở mức này.' : 'Chưa có sự kiện nào.';
  return `<tr><td colspan="7" class="nhat-ky-empty">${msg}</td></tr>`;
}

// Tải lại từ đầu, thay cả bảng. Dùng cho lọc, tìm kiếm và tự làm mới.
async function loadNhatKy(reset = true) {
  const body = document.getElementById('nhatKyBody');
  if (!body) return;
  if (reset) _nhatKyOffset = 0;
  try {
    const data = await nhatKyQuery(_nhatKyOffset);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    applyNhatKyCounts(data);
    // total đã tính theo cả mức lẫn từ khoá; soMuc bỏ qua từ khoá nên chỉ dùng để đếm chip.
    _nhatKyTotal = Number(data.total ?? 0);
    _nhatKyOffset = rows.length;
    body.innerHTML = rows.length ? rows.map(nhatKyRow).join('') : nhatKyEmptyMarkup();
    setNhatKyFoot(_nhatKyOffset, _nhatKyTotal);
  } catch (err) {
    body.innerHTML = `<tr><td colspan="7" class="nhat-ky-empty">Không tải được nhật ký: ${esc(err.message)}</td></tr>`;
    document.getElementById('nhatKyFoot').textContent = '—';
    document.getElementById('nhatKyLoadMore').hidden = true;
  }
}

// Chỉ nối thêm khi đang xem Tất cả và không tìm kiếm — như vậy dòng mới luôn ở đầu
// và bộ lọc/từ khoá không làm bảng nhảy.
async function refreshNhatKyLive() {
  if (document.hidden || _nhatKyLevel || _nhatKyKeyword) return;
  try {
    const data = await nhatKyQuery(0);
    const rows = Array.isArray(data.rows) ? data.rows : [];
    applyNhatKyCounts(data);
    _nhatKyTotal = Number(data.total ?? 0);
    const body = document.getElementById('nhatKyBody');
    // total tăng thêm n dòng nghĩa là n sự kiện mới nằm ở đầu danh sách.
    const fresh = rows.slice(0, Math.max(0, _nhatKyTotal - _nhatKyOffset));
    if (!fresh.length) return;
    if (!_nhatKyOffset) body.innerHTML = '';
    body.insertAdjacentHTML('afterbegin', fresh.map(nhatKyRow).join(''));
    _nhatKyOffset += fresh.length;
    setNhatKyFoot(_nhatKyOffset, _nhatKyTotal);
  } catch { /* lần sau thử lại; lỗi mạng không được làm hỏng bảng đang xem */ }
}

function startNhatKyAutoRefresh() {
  if (_nhatKyTimer) return;
  _nhatKyTimer = setInterval(refreshNhatKyLive, NHAT_KY_REFRESH_MS);
}

function stopNhatKyAutoRefresh() {
  clearInterval(_nhatKyTimer);
  _nhatKyTimer = null;
}

function applyNhatKyFilter(level) {
  _nhatKyLevel = level;
  document.querySelectorAll('#nhatKyFilter .nk-chip').forEach(btn => {
    const on = btn.dataset.level === level;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('nhatKyFilter')?.addEventListener('click', ev => {
    const btn = ev.target.closest('.nk-chip');
    if (!btn || btn.dataset.level === _nhatKyLevel) return;
    applyNhatKyFilter(btn.dataset.level);
    loadNhatKy(true);
  });

  // Gõ là lọc sau khi ngừng gõ 300ms, không spam server mỗi ký tự.
  let debounce = null;
  document.getElementById('nhatKySearch')?.addEventListener('input', ev => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      _nhatKyKeyword = ev.target.value.trim();
      loadNhatKy(true);
    }, 300);
  });

  document.getElementById('nhatKyLoadMore')?.addEventListener('click', async () => {
    try {
      const data = await nhatKyQuery(_nhatKyOffset);
      const rows = Array.isArray(data.rows) ? data.rows : [];
      document.getElementById('nhatKyBody').insertAdjacentHTML('beforeend', rows.map(nhatKyRow).join(''));
      _nhatKyOffset += rows.length;
      setNhatKyFoot(_nhatKyOffset, _nhatKyTotal);
    } catch (err) { toast('Lỗi: ' + err.message, 'err'); }
  });

  // Quay lại cửa sổ thì làm mới ngay thay vì đợi nhịp kế tiếp.
  window.addEventListener('focus', () => { if (_currentTab === 'nhat_ky') refreshNhatKyLive(); });
});

window.loadNhatKy = loadNhatKy;
window.startNhatKyAutoRefresh = startNhatKyAutoRefresh;
window.stopNhatKyAutoRefresh = stopNhatKyAutoRefresh;

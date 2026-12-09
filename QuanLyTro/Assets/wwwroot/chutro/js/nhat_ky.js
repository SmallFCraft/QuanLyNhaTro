// Nhật ký sự kiện server (NHAT_KY_LAY): tệp trong thư mục logs, mới nhất trước, tự cập nhật.
let _nhatKyPage = 1;
let _nhatKyLevel = '';
let _nhatKyKeyword = '';
let _nhatKyTotal = 0;
let _nhatKyTimer = null;
let _nhatKyRequest = 0;
let _nhatKyLoading = false;
const NHAT_KY_PAGE_SIZE = 50;
const NHAT_KY_REFRESH_MS = 5000;
const NHAT_KY_LEVEL = { WARN: 'CẢNH BÁO', ERROR: 'LỖI' };

// Không lặp các trường đã có cột riêng; giữ nguyên nội dung thô phía server để tìm kiếm.
function nhatKyDetail(e) {
  const parts = String(e.noiDung ?? '').split(' | ');
  if (e.clientIp) {
    const client = parts.at(-1)?.startsWith('server=') ? -2 : -1;
    if (parts.at(client)?.startsWith('client=')) parts.splice(client);
    else if (parts[1] === 'Client kết nối' && parts.length === 3) {
      const endpoint = parts[2];
      if (endpoint === e.clientIp || endpoint.startsWith(`[${e.clientIp}]:`)
        || (!e.clientIp.includes(':') && endpoint.startsWith(`${e.clientIp}:`))) parts.pop();
    }
  }
  if (e.hanhDong && parts[1] === e.hanhDong) {
    const hasResult = Number.isFinite(e.thoiGianMs) && parts[2] === e.ketQua && parts[3] === `${e.thoiGianMs} ms`;
    parts.splice(1, hasResult ? 3 : 1);
  }
  return parts.join(' | ');
}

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
    <td class="nhat-ky-content">${esc(nhatKyDetail(e) || '—')}</td>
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

function setNhatKyFoot(total) {
  const pages = Math.max(1, Math.ceil(total / NHAT_KY_PAGE_SIZE));
  document.getElementById('nhatKyFoot').textContent = total
    ? `${(_nhatKyPage - 1) * NHAT_KY_PAGE_SIZE + 1}–${Math.min(total, _nhatKyPage * NHAT_KY_PAGE_SIZE)} / ${total} sự kiện`
    : '0 sự kiện';
  document.getElementById('nhatKyPager').hidden = pages <= 1;
  document.getElementById('nhatKyPageInfo').textContent = `Trang ${_nhatKyPage}/${pages}`;
  document.getElementById('nhatKyPrev').disabled = _nhatKyPage <= 1;
  document.getElementById('nhatKyNext').disabled = _nhatKyPage >= pages;
}

function nhatKyEmptyMarkup() {
  const msg = _nhatKyKeyword
    ? `Không có sự kiện nào khớp “${esc(_nhatKyKeyword)}”.`
    : _nhatKyLevel ? 'Không có sự kiện nào ở mức này.' : 'Chưa có sự kiện nào.';
  return `<tr><td colspan="7" class="nhat-ky-empty">${msg}</td></tr>`;
}

// Tải đúng một trang; lần tải cũ không được ghi đè bộ lọc hoặc trang vừa chọn.
async function loadNhatKy(reset = true, quiet = false) {
  const body = document.getElementById('nhatKyBody');
  if (!body) return;
  if (reset) _nhatKyPage = 1;
  const request = ++_nhatKyRequest;
  _nhatKyLoading = true;
  try {
    const data = await nhatKyQuery((_nhatKyPage - 1) * NHAT_KY_PAGE_SIZE);
    if (request !== _nhatKyRequest) return;
    const total = Number(data.total ?? 0);
    const lastPage = Math.max(1, Math.ceil(total / NHAT_KY_PAGE_SIZE));
    if (_nhatKyPage > lastPage) {
      _nhatKyPage = lastPage;
      return loadNhatKy(false, quiet);
    }
    const rows = Array.isArray(data.rows) ? data.rows.slice(0, NHAT_KY_PAGE_SIZE) : [];
    body.innerHTML = rows.length ? rows.map(nhatKyRow).join('') : nhatKyEmptyMarkup();
    applyNhatKyCounts(data);
    _nhatKyTotal = total;
    setNhatKyFoot(total);
  } catch (err) {
    if (request !== _nhatKyRequest || quiet) return;
    body.innerHTML = `<tr><td colspan="7" class="nhat-ky-empty">Không tải được nhật ký: ${esc(err.message)} <button type="button" class="btn btn-outline btn-sm" onclick="loadNhatKy(false)">Thử lại</button></td></tr>`;
    setNhatKyFoot(_nhatKyTotal);
    document.getElementById('nhatKyFoot').textContent = `Không tải được trang ${_nhatKyPage}`;
  } finally {
    if (request === _nhatKyRequest) _nhatKyLoading = false;
  }
}

// Chỉ tự cập nhật trang đầu, không làm xáo trang cũ hoặc kết quả lọc đang xem.
function refreshNhatKyLive() {
  if (document.hidden || _nhatKyLevel || _nhatKyKeyword || _nhatKyPage !== 1 || _nhatKyLoading) return;
  return loadNhatKy(false, true);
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

  const goPage = delta => {
    if (delta < 0 ? _nhatKyPage <= 1 : _nhatKyPage * NHAT_KY_PAGE_SIZE >= _nhatKyTotal) return;
    _nhatKyPage += delta;
    loadNhatKy(false);
  };
  document.getElementById('nhatKyPrev')?.addEventListener('click', () => goPage(-1));
  document.getElementById('nhatKyNext')?.addEventListener('click', () => goPage(1));

  // Quay lại cửa sổ thì làm mới ngay thay vì đợi nhịp kế tiếp.
  window.addEventListener('focus', () => { if (_currentTab === 'nhat_ky') refreshNhatKyLive(); });
});

window.loadNhatKy = loadNhatKy;
window.startNhatKyAutoRefresh = startNhatKyAutoRefresh;
window.stopNhatKyAutoRefresh = stopNhatKyAutoRefresh;

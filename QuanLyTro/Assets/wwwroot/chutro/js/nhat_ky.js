// Nhật ký kỹ thuật: dữ liệu do máy chủ ghi, không tạo sự kiện từ thao tác điều hướng UI.
let _nhatKyPage = 1;
let _nhatKyLevel = '';
let _nhatKyKeyword = '';
let _nhatKyTotal = 0;
let _nhatKyTimer = null;
let _nhatKyRequest = 0;
let _nhatKyLifecycle = 0;
let _nhatKyLoading = false;
let _nhatKyPaused = false;
const NHAT_KY_PAGE_SIZE = 50;
const NHAT_KY_REFRESH_MS = 5000;
const NHAT_KY_LEVEL = { WARN: 'CẢNH BÁO', ERROR: 'LỖI' };
const NHAT_KY_TYPES = { server: 'Máy chủ', connection: 'Kết nối', request: 'Request', auth: 'Xác thực', database: 'Cơ sở dữ liệu', error: 'Lỗi hệ thống' };
const NHAT_KY_FILTERS = ['tuNgay', 'denNgay', 'loai', 'hanhDong', 'clientIp', 'ketQua'];

function nhatKyDetail(e) {
  const parts = String(e.noiDung ?? '').split(' | ');
  if (e.clientIp) {
    const client = parts.at(-1)?.startsWith('server=') ? -2 : -1;
    if (parts.at(client)?.startsWith('client=')) parts.splice(client);
    else if (['Client kết nối', 'Client ngắt kết nối'].includes(parts[1]) && parts.length === 3) {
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
  const muc = ['INFO', 'WARN', 'ERROR'].includes(e.mucDo) ? e.mucDo : '';
  const ketQua = e.ketQua
    ? `<span class="nk-kq ${e.ketQua === 'OK' ? 'ok' : 'fail'}">${esc(e.ketQua)}</span>`
    : '<span class="nk-dash">—</span>';
  const ms = Number.isFinite(e.thoiGianMs)
    ? `<span class="nk-ms${e.thoiGianMs >= 500 ? ' slow' : ''}">${e.thoiGianMs} ms</span>`
    : '<span class="nk-dash">—</span>';
  const fields = [
    ['Thời điểm (giờ máy chủ)', e.taoLuc], ['Loại', NHAT_KY_TYPES[e.loai]],
    ['Kết nối', e.connectionId], ['Request ID', e.requestId],
    ['Client endpoint', e.clientEndpoint], ['Server endpoint', e.serverEndpoint],
    ['Kích thước request', Number.isFinite(e.bytes) ? `${e.bytes} bytes` : null]
  ];
  const detail = `<details class="nk-details"><summary>Chi tiết sự kiện</summary><dl>${fields.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value ?? '—')}</dd></div>`).join('')}</dl><pre>${esc(e.noiDung || '—')}</pre></details>`;
  const time = fmtDate(e.taoLuc) + (e.taoLuc?.match?.(/\d{2}:\d{2}:(\d{2})/) ? `:${e.taoLuc.match(/\d{2}:\d{2}:(\d{2})/)[1]}` : '');
  return `<tr>
    <td class="mono nk-time">${esc(time)}</td>
    <td><span class="nk-muc ${muc}">${esc(NHAT_KY_LEVEL[muc] || muc || '—')}</span><span class="nk-kind">${esc(NHAT_KY_TYPES[e.loai] || 'Máy chủ')}</span></td>
    <td class="nk-ip mono">${esc(e.clientIp || '—')}</td>
    <td class="nk-action mono">${esc(e.hanhDong || 'Sự kiện máy chủ')}</td>
    <td>${ketQua}</td>
    <td class="num">${ms}</td>
    <td><div class="nhat-ky-content">${esc(nhatKyDetail(e) || '—')}</div>${detail}</td>
  </tr>`;
}

function nhatKyQuery(offset) {
  const filters = Object.fromEntries(NHAT_KY_FILTERS.map(id => [id, document.getElementById(id)?.value?.trim() || undefined]));
  return window.bridge.call('NHAT_KY_LAY', {
    ...filters, anDocNen: document.getElementById('anDocNen')?.checked || false,
    mucDo: _nhatKyLevel || undefined, tuKhoa: _nhatKyKeyword || undefined,
    pageSize: NHAT_KY_PAGE_SIZE, offset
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

function nhatKyServerState(snapshot) {
  const values = {
    nkStatus: snapshot ? 'Đang lắng nghe TCP' : 'Trạng thái chưa xác minh',
    nkDatabase: snapshot ? 'Đã kết nối' : 'Chưa xác minh',
    nkStarted: snapshot ? fmtDate(snapshot.khoiDongLuc) : '—',
    nkPort: snapshot?.congTcp ?? '—', nkLan: snapshot?.ipLan || '—', nkConnections: snapshot?.soKetNoi ?? '—'
  };
  for (const [id, value] of Object.entries(values)) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }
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
  return '<tr><td colspan="7" class="nhat-ky-empty">Không có sự kiện phù hợp. Thử bỏ bớt bộ lọc hoặc mở rộng khoảng ngày.</td></tr>';
}

async function loadNhatKy(reset = true, quiet = false) {
  const body = document.getElementById('nhatKyBody');
  if (!body) return;
  if (reset) _nhatKyPage = 1;
  const request = ++_nhatKyRequest;
  _nhatKyLoading = true;
  const status = document.getElementById('nhatKyLive');
  if (status && !quiet) status.textContent = 'Đang tải nhật ký…';
  try {
    const data = await nhatKyQuery((_nhatKyPage - 1) * NHAT_KY_PAGE_SIZE);
    if (request !== _nhatKyRequest || (quiet && document.querySelector?.('#nhatKyBody details[open]'))) return;
    const total = Number(data.total ?? 0);
    const lastPage = Math.max(1, Math.ceil(total / NHAT_KY_PAGE_SIZE));
    if (_nhatKyPage > lastPage) {
      _nhatKyPage = lastPage;
      return loadNhatKy(false, quiet);
    }
    const rows = Array.isArray(data.rows) ? data.rows.slice(0, NHAT_KY_PAGE_SIZE) : [];
    body.innerHTML = rows.length ? rows.map(nhatKyRow).join('') : nhatKyEmptyMarkup();
    applyNhatKyCounts(data);
    nhatKyServerState(data.mayChu);
    _nhatKyTotal = total;
    setNhatKyFoot(total);
    if (status) status.textContent = `${_nhatKyPaused ? 'Đã tạm dừng' : 'Đã cập nhật'} · ${new Date().toLocaleTimeString('vi-VN')}`;
  } catch (err) {
    if (request !== _nhatKyRequest) return;
    nhatKyServerState(null);
    if (status) status.textContent = 'Không làm mới được. Dữ liệu đang hiển thị có thể đã cũ.';
    if (quiet) return;
    body.innerHTML = `<tr><td colspan="7" class="nhat-ky-empty">Không tải được nhật ký: ${esc(err.message)} <button type="button" class="btn btn-outline btn-sm" onclick="loadNhatKy(false)">Thử lại</button></td></tr>`;
    setNhatKyFoot(_nhatKyTotal);
    document.getElementById('nhatKyFoot').textContent = `Không tải được trang ${_nhatKyPage}`;
  } finally {
    if (request === _nhatKyRequest) _nhatKyLoading = false;
  }
}

function refreshNhatKyLive() {
  if (_nhatKyPaused || document.hidden || _nhatKyLevel || _nhatKyKeyword || _nhatKyPage !== 1 || _nhatKyLoading ||
      NHAT_KY_FILTERS.some(id => document.getElementById(id)?.value) || document.querySelector?.('#nhatKyBody details[open]')) return;
  return loadNhatKy(false, true);
}

function startNhatKyAutoRefresh() {
  if (_nhatKyTimer) return;
  _nhatKyTimer = setInterval(refreshNhatKyLive, NHAT_KY_REFRESH_MS);
}

function stopNhatKyAutoRefresh() {
  clearInterval(_nhatKyTimer);
  _nhatKyTimer = null;
  ++_nhatKyLifecycle;
  ++_nhatKyRequest;
  _nhatKyLoading = false;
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
  let debounce = null;
  document.getElementById('nhatKySearch')?.addEventListener('input', ev => {
    clearTimeout(debounce);
    const generation = _nhatKyLifecycle;
    debounce = setTimeout(() => {
      if (generation !== _nhatKyLifecycle) return;
      _nhatKyKeyword = ev.target.value.trim();
      loadNhatKy(true);
    }, 300);
  });
  document.getElementById('nhatKyFilters')?.addEventListener('submit', ev => {
    ev.preventDefault();
    clearTimeout(debounce);
    _nhatKyKeyword = document.getElementById('nhatKySearch').value.trim();
    loadNhatKy(true);
  });
  document.getElementById('nhatKyClear')?.addEventListener('click', () => {
    clearTimeout(debounce);
    for (const id of [...NHAT_KY_FILTERS, 'nhatKySearch']) document.getElementById(id).value = '';
    document.getElementById('anDocNen').checked = false;
    _nhatKyKeyword = '';
    applyNhatKyFilter('');
    loadNhatKy(true);
  });
  document.getElementById('nhatKyPause')?.addEventListener('click', ev => {
    _nhatKyPaused = !_nhatKyPaused;
    clearTimeout(debounce);
    ++_nhatKyLifecycle;
    ++_nhatKyRequest;
    _nhatKyLoading = false;
    const button = document.getElementById('nhatKyPause');
    button.textContent = _nhatKyPaused ? 'Tiếp tục theo dõi' : 'Tạm dừng cập nhật';
    button.setAttribute?.('aria-pressed', String(_nhatKyPaused));
    document.getElementById('nhatKyLive').textContent = _nhatKyPaused ? 'Đã tạm dừng · giữ nguyên trang đang xem' : 'Đang tải…';
    if (!_nhatKyPaused) loadNhatKy(false);
  });
  document.getElementById('nhatKyRefresh')?.addEventListener('click', () => loadNhatKy(false));
  const goPage = delta => {
    if (delta < 0 ? _nhatKyPage <= 1 : _nhatKyPage * NHAT_KY_PAGE_SIZE >= _nhatKyTotal) return;
    _nhatKyPage += delta;
    loadNhatKy(false);
  };
  document.getElementById('nhatKyPrev')?.addEventListener('click', () => goPage(-1));
  document.getElementById('nhatKyNext')?.addEventListener('click', () => goPage(1));
  window.addEventListener('focus', () => { if (_currentTab === 'nhat_ky') refreshNhatKyLive(); });
});

window.loadNhatKy = loadNhatKy;
window.startNhatKyAutoRefresh = startNhatKyAutoRefresh;
window.stopNhatKyAutoRefresh = stopNhatKyAutoRefresh;

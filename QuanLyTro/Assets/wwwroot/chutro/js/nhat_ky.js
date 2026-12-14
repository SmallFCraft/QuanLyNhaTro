// Nhật ký kỹ thuật: dữ liệu do máy chủ ghi, không tạo sự kiện từ thao tác điều hướng UI.
let _nhatKyPage = 1;
let _nhatKyLevel = 'ERROR';
let _nhatKyKeyword = '';
let _nhatKyApplied;
let _nhatKySeen;
let _nhatKyLastUpdate = '';
let _nhatKyTimer = null;
let _nhatKyRequest = 0;
let _nhatKyLifecycle = 0;
let _nhatKyLoading = false;
let _nhatKyPaused = false;
let _nhatKyQuiet = false;
const NHAT_KY_PAGE_SIZE = 25;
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
    ['Địa chỉ IP client', e.clientIp], ['Hành động', e.hanhDong], ['Kết quả', e.ketQua],
    ['Thời gian xử lý', Number.isFinite(e.thoiGianMs) ? `${e.thoiGianMs} ms` : null],
    ['Kết nối', e.connectionId], ['Request ID', e.requestId],
    ['Client endpoint', e.clientEndpoint], ['Server endpoint', e.serverEndpoint],
    ['Kích thước request', Number.isFinite(e.bytes) ? `${e.bytes} bytes` : null]
  ];
  const detail = `<details class="nk-details"><summary>Chi tiết sự kiện</summary><dl>${fields.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value ?? '—')}</dd></div>`).join('')}</dl><pre>${esc(e.noiDung || '—')}</pre></details>`;
  const stamp = String(e.taoLuc ?? '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  const time = stamp ? `${stamp[3]}/${stamp[2]}/${stamp[1]} ${stamp[4]}` : fmtDate(e.taoLuc);
  return `<tr>
    <td class="mono nk-time">${esc(time)}</td>
    <td><span class="nk-muc ${muc}">${esc(NHAT_KY_LEVEL[muc] || muc || '—')}</span><span class="nk-kind">${esc(NHAT_KY_TYPES[e.loai] || 'Máy chủ')}</span></td>
    <td class="nk-ip mono">${esc(e.clientIp || '—')}</td>
    <td class="nk-action mono">${esc(e.hanhDong || 'Sự kiện máy chủ')}</td>
    <td>${ketQua}</td>
    <td class="num">${ms}</td>
    <td><div class="nhat-ky-content">${esc(nhatKyDetail(e) || '—')}</div><div class="nk-compact"><span>${esc([e.hanhDong, e.ketQua].filter(Boolean).join(' · ') || e.noiDung || 'Sự kiện máy chủ')}</span>${e.clientIp ? `<span class="mono">${esc(e.clientIp)}</span>` : ''}</div>${detail}</td>
  </tr>`;
}

function nhatKyFilters() {
  const filters = Object.fromEntries(NHAT_KY_FILTERS.map(id => [id, document.getElementById(id)?.value?.trim() || undefined]));
  return { ...filters, anDocNen: document.getElementById('anDocNen')?.checked || false };
}

function nhatKyQuery(params) {
  return window.bridge.call('NHAT_KY_LAY', {
    ..._nhatKyApplied, mucDo: _nhatKyLevel || undefined, tuKhoa: _nhatKyKeyword || undefined,
    ...params, search: _nhatKyKeyword
  });
}

function nhatKyReading(body, params) {
  return params.start > 0 || (params.sortKey && !(params.sortKey === 'taoLuc' && params.sortDir === 'desc')) ||
    body.closest?.('.legacy-panes')?.scrollTop > 0 || body.closest?.('.tblwrap')?.scrollTop > 0 ||
    document.querySelector?.('#nhatKyBody details[open]') || body.contains?.(document.activeElement);
}

function nhatKyStatus(text, state) {
  const live = document.getElementById('nhatKyLive');
  if (live.textContent !== text) live.textContent = text;
  live.setAttribute?.('data-state', state);
}

function nhatKySnapshot(data, hold) {
  const latest = { time: data.loiMoiNhat || '', count: data.soLoiKhop ?? data.soError ?? 0 };
  const notice = document.getElementById('nhatKyNew');
  if (hold && _nhatKySeen) {
    notice.hidden = !(latest.time > _nhatKySeen.time || latest.count > _nhatKySeen.count);
  } else {
    _nhatKySeen = latest;
    notice.hidden = true;
  }
  nhatKyServerState(data.mayChu);
  _nhatKyLastUpdate = new Date().toLocaleTimeString('vi-VN');
  document.getElementById('nhatKyUpdated').textContent = `Kiểm tra lúc ${_nhatKyLastUpdate}`;
  if (_nhatKyPaused) nhatKyStatus('Đã tạm dừng', 'paused');
  else nhatKyStatus(hold ? 'Đang theo dõi · Giữ nguyên bảng' : 'Đang theo dõi · 5 giây/lần', 'live');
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

async function loadNhatKy(reset = true, quiet = false) {
  const body = document.getElementById('nhatKyBody');
  if (!body) return;
  _nhatKyApplied ??= nhatKyFilters();
  if (reset) {
    ++_nhatKyRequest;
    _nhatKySeen = null;
    document.getElementById('nhatKyNew').hidden = true;
  }
  _nhatKyQuiet = quiet;
  const existing = window.AppTables.get(body);
  if (existing) return reset ? existing.reload() : existing.refresh(true);
  const handle = window.AppTables.rows(body, {
    keys: ['taoLuc', 'mucDo', 'clientIp', 'hanhDong', 'ketQua', 'thoiGianMs', 'noiDung'],
    search: false, poll: false, topics: [],
    row: nhatKyRow,
    language: { emptyTable: 'Không có sự kiện phù hợp. Thử bỏ bớt bộ lọc hoặc mở rộng khoảng ngày.',
      zeroRecords: 'Không có sự kiện phù hợp. Thử bỏ bớt bộ lọc hoặc mở rộng khoảng ngày.' },
    load: async params => {
      const request = ++_nhatKyRequest;
      const background = _nhatKyQuiet;
      _nhatKyQuiet = false;
      _nhatKyLoading = true;
      try {
        const data = await nhatKyQuery(params);
        if (request !== _nhatKyRequest || (background && document.hidden)) return;
        // Kiểm tra lại sau khi chờ máy chủ: người xem có thể vừa mở chi tiết.
        if (background && nhatKyReading(body, params)) {
          window.AppTables.validate?.(data);
          nhatKySnapshot(data, true);
          return; // Không gọi draw: giữ chính các dòng đang đọc, không chỉ vị trí cuộn.
        }
        return data;
      } catch (error) {
        if (request === _nhatKyRequest) throw error;
      } finally { if (request === _nhatKyRequest) _nhatKyLoading = false; }
    },
    onData: data => {
      applyNhatKyCounts(data);
      nhatKySnapshot(data, false);
    },
    onDraw: api => {
      const page = api.page.info();
      document.getElementById('nhatKyFoot').textContent = `${page.recordsDisplay} sự kiện`;
    },
    onError: () => {
      nhatKyServerState(null);
      nhatKyStatus('Không thể cập nhật · Dữ liệu có thể đã cũ', 'error');
    }
  });
  return handle.ready;
}

function refreshNhatKyLive() {
  if (_nhatKyPaused || document.hidden || _nhatKyLoading || !window.AppTables.get(document.getElementById('nhatKyBody'))) return;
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
  _nhatKyQuiet = false;
  _nhatKySeen = null;
  document.getElementById('nhatKyNew').hidden = true;
  const body = document.getElementById('nhatKyBody');
  window.AppTables.get(body)?.destroy();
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
  const advanced = document.getElementById('nhatKyAdvanced');
  const toggle = document.getElementById('nhatKyToggle');
  toggle?.addEventListener('click', () => {
    advanced.hidden = !advanced.hidden;
    toggle.setAttribute('aria-expanded', String(!advanced.hidden));
  });
  function applyFilters() {
    clearTimeout(debounce);
    _nhatKyKeyword = document.getElementById('nhatKySearch').value.trim();
    _nhatKyApplied = nhatKyFilters();
    const { tuNgay, denNgay, ...others } = _nhatKyApplied;
    const active = Object.values(others).filter(Boolean).length + (tuNgay || denNgay ? 1 : 0);
    toggle.textContent = active ? `Nâng cao (${active})` : 'Nâng cao';
    loadNhatKy(true);
  }
  document.getElementById('nhatKyFilters')?.addEventListener('submit', ev => {
    ev.preventDefault();
    applyFilters();
  });
  document.getElementById('nhatKyClear')?.addEventListener('click', () => {
    for (const id of [...NHAT_KY_FILTERS, 'nhatKySearch']) document.getElementById(id).value = '';
    window.DatePicker?.refresh();
    document.getElementById('anDocNen').checked = false;
    applyNhatKyFilter('');
    applyFilters();
  });
  document.getElementById('nhatKyNew')?.addEventListener('click', () => {
    const body = document.getElementById('nhatKyBody');
    const table = window.AppTables.get(body);
    if (!table) return;
    table.api.order?.([]);
    applyNhatKyFilter('ERROR');
    document.querySelector?.('#nhatKyFilter [data-level="ERROR"]')?.focus?.({ preventScroll: true });
    for (const selector of ['.legacy-panes', '.tblwrap']) {
      const parent = body.closest?.(selector);
      if (parent) parent.scrollTop = 0;
    }
    loadNhatKy(true);
  });
  document.getElementById('nhatKyPause')?.addEventListener('click', () => {
    _nhatKyPaused = !_nhatKyPaused;
    clearTimeout(debounce);
    ++_nhatKyLifecycle;
    ++_nhatKyRequest;
    _nhatKyLoading = false;
    const button = document.getElementById('nhatKyPause');
    button.textContent = _nhatKyPaused ? 'Tiếp tục theo dõi' : 'Tạm dừng cập nhật';
    button.setAttribute?.('aria-pressed', String(_nhatKyPaused));
    nhatKyStatus(_nhatKyPaused ? 'Đã tạm dừng' : 'Đang kiểm tra…', _nhatKyPaused ? 'paused' : 'loading');
    if (!_nhatKyPaused) refreshNhatKyLive();
  });
  document.getElementById('nhatKyRefresh')?.addEventListener('click', () => loadNhatKy(false));
  window.addEventListener('focus', () => { if (_currentTab === 'nhat_ky') refreshNhatKyLive(); });
});

window.loadNhatKy = loadNhatKy;
window.startNhatKyAutoRefresh = startNhatKyAutoRefresh;
window.stopNhatKyAutoRefresh = stopNhatKyAutoRefresh;

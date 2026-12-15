// Màn hình Công an phường (BR-16): khung 3 tab + điều hướng.
// Tiện ích dùng chung ở ../shared/js/ui.js.
const POLICE_TITLES = {
  citizens: 'Tra cứu công dân',
  residence: 'Báo cáo lưu trú & tạm trú',
  statistics: 'Thống kê phường',
  history: 'Lịch sử biến động lưu trú'
};

// Cache client-side dùng chung cho tab Công dân và Tạm trú.
let policeCache = null;
let policeRoomsCache = null;
let _currentPTab = 'citizens';
let wardRequest = 0;

async function loadPoliceTab(tabKey) {
  _currentPTab = tabKey || _currentPTab;
  document.getElementById('ptitle').textContent = POLICE_TITLES[tabKey] || '';
  Object.keys(POLICE_TITLES).forEach(k => {
    const el = document.getElementById('ptab-' + k);
    if (el) el.hidden = (k !== tabKey);
  });
  document.querySelectorAll('#congan .tabs .tab').forEach(t => {
    t.classList.toggle('on', t.dataset.ptab === tabKey);
  });

  if (tabKey === 'statistics') return loadWardStatistics();
  ++wardRequest;
  try {
    if (tabKey === 'citizens' || tabKey === 'residence') {
      await ensurePoliceCache();
      syncRoomDropdowns();
      if (tabKey === 'citizens') renderCitizens();
      else renderResidence();
    }
    if (tabKey === 'history') {
      await ensurePoliceCache();
      syncRoomDropdowns();
      await loadHistory();
    }
  } catch (err) {
    // Lỗi mạng / thiếu quyền: bảng phải nói rõ lý do, KHÔNG được để lại dòng mẫu tĩnh
    // khiến người dùng tưởng là dữ liệu thật.
    toast(err.message, 'err');
    renderPoliceError(err.message);
  }
}

async function loadWardStatistics() {
  const request = ++wardRequest;
  const report = document.getElementById('police-statistics-report');
  const status = document.getElementById('police-statistics-status');
  if (report.hidden) status.textContent = 'Đang tải thống kê…';
  try {
    // Bản phân trang có tên khu và tính cả phòng đã có hợp đồng chờ nhận.
    const rooms = [];
    const sites = new Map();
    const emptySite = () => ({ rooms: 0, DaThue: 0, Trong: 0, BaoTri: 0 });
    const totals = emptySite();
    const length = 25;
    let roomCount;
    do {
      const start = rooms.length;
      const page = window.AppTables.validate(await window.bridge.call('PHONG_LAY_TAT_CA', { table: true, start, length }));
      if (request !== wardRequest) return;
      roomCount ??= page.recordsTotal;
      if (page.start !== start || page.recordsTotal !== roomCount || page.data.length !== Math.min(length, roomCount - start))
        throw new Error('Danh sách phòng đã thay đổi.');
      rooms.push(...page.data);
    } while (rooms.length < roomCount);

    for (const { khuTroId, tenKhuTro, trangThai } of rooms) {
      if (!['DaThue', 'Trong', 'BaoTri'].includes(trangThai)) throw new Error('Trạng thái phòng không hợp lệ.');
      if (!sites.has(khuTroId)) sites.set(khuTroId, { ...emptySite(), name: tenKhuTro || `Khu ${khuTroId}` });
      const site = sites.get(khuTroId);
      site.rooms++; site[trangThai]++;
      totals.rooms++; totals[trangThai]++;
    }

    const { summary } = await window.bridge.call('XUAT_HO_SO_TAM_TRU', { table: true, start: 0, length: 1 });
    if (request !== wardRequest) return;
    const { total, registered } = summary || {};
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(registered) || registered < 0 || registered > total)
      throw new Error('Số liệu hồ sơ không hợp lệ.');
    const share = count => total ? `${count} (${(count / total).toLocaleString('vi-VN', { style: 'percent', maximumFractionDigits: 1 })})` : '0 (—)';
    policeRoomsCache = rooms;
    document.getElementById('stat-sites').textContent = sites.size;
    document.getElementById('stat-rooms').textContent = totals.rooms;
    document.getElementById('stat-residents').textContent = total;
    document.getElementById('stat-submitted').textContent = share(registered);
    document.getElementById('stat-pending').textContent = share(total - registered);
    const row = ({ name, rooms, DaThue, Trong, BaoTri }) => `<tr><th scope="row">${esc(name)}</th>` +
      [rooms, DaThue, Trong, BaoTri].map(n => `<td class="num">${n}</td>`).join('') + '</tr>';
    document.getElementById('police-statistics-body').innerHTML = Array.from(sites.values(), row).join('') || '<tr><td colspan="5">Chưa có phòng trong phạm vi được cấp quyền.</td></tr>';
    document.getElementById('police-statistics-total').innerHTML = sites.size ? row({ name: 'Tổng cộng', ...totals }) : '';
    status.textContent = '';
    report.hidden = false;
  } catch (error) {
    if (request !== wardRequest) return;
    report.hidden = true;
    status.textContent = `Không tải được thống kê: ${error.message} Mở lại mục Thống kê phường để thử lại.`;
  }
}

/** Không thay nội dung báo cáo khi một tab tra cứu gặp lỗi. */
function renderPoliceError(message) {
  const cols = { citizens: 8, residence: 9, history: 6 };
  for (const [tab, span] of Object.entries(cols)) {
    const body = document.querySelector(`#ptab-${tab} tbody`);
    if (body) {
      body.innerHTML = `<tr><td colspan="${span}" style="text-align:center;color:var(--dim)">Không tải được dữ liệu: ${esc(message)}</td></tr>`;
    }
  }
  renderPoliceKpis();
}

async function ensurePoliceCache() {
  if (policeRoomsCache) return;
  policeRoomsCache = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
}

/**
 * 4 thẻ KPI + badge tab đều suy từ cache thật — không còn số tĩnh trong index.html.
 * "Người đang lưu trú" = khách có phòng (không tính khách tự đăng ký chờ gán phòng,
 * vì server chặn Công an không đọc được danh sách đó — BR-16).
 */
function policeContractLabel(status) {
  return ({ HieuLuc: 'Đang hiệu lực', ChoNhanPhong: 'Chờ nhận phòng', ChamDut: 'Đã chấm dứt' })[status] || 'Chưa có hợp đồng';
}

function renderPoliceKpis(summary) {
  const all = policeCache || [];
  const phong = policeRoomsCache || [];
  const total = summary?.total ?? all.length;
  const registered = summary?.registered ?? all.filter(t => t.daDangKyTamTru).length;
  const unregistered = total - registered;
  const rate = total ? (registered * 100) / total : 0;

  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set('kpi-rooms', phong.length);
  set('kpi-tenants', total);
  set('kpi-tenants-sub', `Trên ${phong.length} phòng`);
  set('kpi-registered', registered);
  set('kpi-registered-sub', total ? `${rate.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%` : '—');
  set('kpi-unregistered', unregistered);
  set('cnt-residence', unregistered);
}

/** Dựng option phòng từ danh sách thật, giữ lựa chọn đang có. */
function syncRoomDropdowns() {
  const phong = policeRoomsCache || [];
  const opts = [
    '<option value="">Tất cả phòng</option>',
    ...phong.map(r => {
      return `<option value="${esc(r.id)}">${esc(r.tenKhuTro || 'Khu ' + r.khuTroId)} · ${esc(r.soPhong)}</option>`;
    })
  ].join('');
  for (const id of ['p-room-filter', 'p-res-room-filter', 'p-hist-room']) {
    const sel = document.getElementById(id);
    if (!sel) continue;
    const keep = sel.value;
    sel.innerHTML = opts;
    sel.value = keep;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  // auth.js điều hướng sang đây kèm ?u=<tên đã encode>.
  const name = new URLSearchParams(window.location.search).get('u');
  if (name) document.getElementById('pname').textContent = name;
  loadPoliceTab('citizens');

  // Sidebar: mỗi mục mở đúng pane/tab thật của shell (trước đây data-police-view không có handler).
  document.querySelectorAll('.sidebar [data-police-tab]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const loading = loadPoliceTab(btn.dataset.policeTab);
      document.querySelectorAll('.sidebar .nav-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelector('.sidebar')?.classList.remove('open');
      await loading;
    });
  });

  // ponytail: tự động làm mới toàn trang — thay nút sync tay. Reset cache buộc nạp lại từ server.
  startAutoRefresh(async () => {
    if (_currentPTab === 'statistics') return loadWardStatistics();
    const rooms = await window.bridge.call('PHONG_LAY_TAT_CA', {});
    policeRoomsCache = rooms || [];
    syncRoomDropdowns();
    const body = document.querySelector(`#ptab-${_currentPTab} tbody`);
    const handle = window.AppTables.get(body);
    if (handle) return handle.refresh();
    return loadPoliceTab(_currentPTab);
  }, 30000);
});
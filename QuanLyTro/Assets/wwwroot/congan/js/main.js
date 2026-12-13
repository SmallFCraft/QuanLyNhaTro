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

  try {
    if (tabKey === 'statistics') {
      const body = document.getElementById('police-statistics-body');
      body.innerHTML = '<tr><td colspan="2">Đang tải thống kê…</td></tr>';
      await ensurePoliceCache();
      const result = await window.bridge.call('XUAT_HO_SO_TAM_TRU', { table: true, start: 0, length: 1 });
      const { total, registered } = result.summary;
      body.innerHTML = [['Tổng số phòng', policeRoomsCache.length], ['Người đang lưu trú', total],
        ['Đã nộp hồ sơ tạm trú', registered], ['Chưa nộp hồ sơ tạm trú', total - registered]]
        .map(([label, count]) => `<tr><th scope="row">${esc(label)}</th><td class="num">${esc(count)}</td></tr>`).join('');
    }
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

/** Xóa mọi dòng mẫu và hiện đúng một dòng lý do cho cả 3 tab. */
function renderPoliceError(message) {
  const cols = { citizens: 8, residence: 9, history: 6, statistics: 2 };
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
      const residents = r.soNguoiHienTai ?? 0;
      return `<option value="${esc(r.soPhong)}">${esc(r.soPhong)} (${residents}/${r.soNguoiToiDa})</option>`;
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
      await loadPoliceTab(btn.dataset.policeTab);
      document.querySelectorAll('.sidebar .nav-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelector('.sidebar')?.classList.remove('open');
    });
  });

  // ponytail: tự động làm mới toàn trang — thay nút sync tay. Reset cache buộc nạp lại từ server.
  startAutoRefresh(async () => {
    const rooms = await window.bridge.call('PHONG_LAY_TAT_CA', {});
    policeRoomsCache = rooms || [];
    syncRoomDropdowns();
    const body = document.querySelector(`#ptab-${_currentPTab} tbody`);
    const handle = window.AppTables.get(body);
    if (handle) return handle.refresh();
    return loadPoliceTab(_currentPTab);
  }, 30000);
});
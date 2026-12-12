const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');
const html = read('chutro/index.html');
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('async function loadBaoCaoTongQuan'));

const isoIn = days => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Nạp đúng script nội tuyến trang Chủ trọ + ui.js + hop_dong.js trong một ngữ cảnh; bridge trả data theo action.
async function dashboard(data, start = true) {
  assert.ok(inline, 'thiếu script tổng quan của Chủ trọ');
  const nodes = new Map();
  const el = () => ({
    _text: '',
    get textContent() { return this._text; },
    set textContent(value) { this._text = String(value); },
    innerHTML: '', style: {}, dataset: {}, hidden: false,
    addEventListener() {}, querySelectorAll: () => [], scrollIntoView() {}
  });
  const ready = [];
  let refresh;
  const ctx = {
    setInterval: () => 0, setTimeout,
    window: { bridge: { call: async (action, params = {}) => {
      if (!(action in data)) throw new Error('không có action ' + action);
      if (!params.table) return data[action];
      let rows = data[action];
      if (action === 'DE_XUAT_LAY_TAT_CA') rows = rows.filter(r => r.trangThai === 'ChoDuyet').sort((a, b) => b.taoLuc.localeCompare(a.taoLuc));
      if (action === 'HOP_DONG_LAY_TAT_CA') rows = rows.filter(r => r.contract.trangThai === 'HieuLuc' && r.contract.ngayKetThuc >= isoIn(0) && r.contract.ngayKetThuc <= isoIn(30)).sort((a, b) => a.contract.ngayKetThuc.localeCompare(b.contract.ngayKetThuc));
      return { data: rows.slice(0, params.length), summary: { pending: rows.length } };
    } } },
    document: {
      getElementById: id => (nodes.has(id) ? nodes.get(id) : nodes.set(id, el()).get(id)),
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener(type, fn) { if (type === 'DOMContentLoaded') ready.push(fn); }
    }
  };
  runInNewContext(read('shared/js/ui.js'), ctx);
  runInNewContext(read('shared/js/charts.js'), ctx);
  ctx.startAutoRefresh = fn => { refresh = fn; };
  runInNewContext(inline, ctx);
  runInNewContext(read('chutro/js/hop_dong.js'), ctx);
  if (start) { ready.forEach(fn => fn()); await ctx.window.loadBaoCaoTongQuan(); }
  await new Promise(r => setTimeout(r, 30));
  return {
    ctx,
    refresh: () => Promise.all([refresh(), ctx.window.loadBaoCaoTongQuan()]),
    text: id => nodes.get(id)?.textContent,
    html: id => nodes.get(id)?.innerHTML,
    width: id => nodes.get(id)?.style.width
  };
}

const REPORT = {
  tongKhu: 3, tongPhong: 48, phongTrong: 12, phongDangThue: 32, phongBaoTri: 4, tyLeLapDay: 87.5, tongHoaDonChuaThu: 4,
  doanhThuTheoKhu: [{ tenKhuTro: 'Khu A' }, { tenKhuTro: 'Khu B' }, { tenKhuTro: 'Khu C' }],
  doanhThu6Thang: [
    { kyCuoc: '2026-07', tongThu: 85200000 }, { kyCuoc: '2026-08', tongThu: 88400000 }, { kyCuoc: '2026-09', tongThu: 89600000 },
    { kyCuoc: '2026-10', tongThu: 91800000 }, { kyCuoc: '2026-11', tongThu: 94100000 }, { kyCuoc: '2026-12', tongThu: 96400000 }
  ]
};

test('Tổng quan Chủ trọ: thẻ KPI có ô icon, dòng phụ, thanh tiến trình và nút mở báo cáo', () => {
  const dash = html.slice(html.indexOf('<div id="tab-dash">'), html.indexOf('<div id="tab-de_xuat"'));
  const badges = [...dash.matchAll(/class="kpi-icon-badge([^"]*)"[^>]*data-ui-icon="([a-z_]+)"/g)].map(m => m[2]);
  assert.deepEqual(badges, ['apartment', 'meeting_room', 'check', 'attach_money']);
  for (const id of ['ctKpiKhuSub', 'ctKpiPhongSub', 'ctKpiLapDayBar']) assert.ok(dash.includes(`id="${id}"`), id);
  assert.match(dash, /class="kpi-progress" aria-hidden="true"><span id="ctKpiLapDayBar"/);
  assert.match(dash, /data-tab="reports">Xem báo cáo chi tiết</);
  const css = read('shared/css/base.css');
  assert.match(css, /\[data-ui-icon\]::before/, 'thiếu rule icon dùng chung');
  for (const name of badges) assert.match(css, new RegExp(`\\[data-ui-icon="${name}"\\] \\{ --nav-icon:`), name);
  assert.match(css, /\.kpi-progress > span \{[^}]*background: var\(--green-dot\)/);
});

test('Tổng quan Chủ trọ: KPI, dòng phụ và thanh lấp đầy lấy số từ báo cáo', async () => {
  const page = await dashboard({ BAO_CAO_TONG_QUAN: REPORT });
  assert.equal(page.text('ctKpiKhu'), '3');
  assert.equal(page.text('ctKpiKhuSub'), 'Khu A, Khu B, Khu C');
  assert.equal(page.text('ctKpiPhong'), '48');
  assert.equal(page.text('ctKpiPhongSub'), '32 đang thuê · 12 trống · 4 bảo trì');
  assert.equal(page.text('ctKpiLapDay'), '87,5%');
  assert.equal(page.width('ctKpiLapDayBar'), '87.5%');
  assert.equal(page.text('ctDashboardSubtitle'), 'Toàn bộ 3 khu trọ · 48 phòng · Dữ liệu kỳ 2026-12');
  assert.equal(page.text('ctKpiDoanhThu'), '96.400.000 đ');
});

test('Tổng quan Chủ trọ: donut dùng màu xanh dương/xanh lá/đỏ và chú thích dạng cột', async () => {
  const page = await dashboard({ BAO_CAO_TONG_QUAN: REPORT });
  const svg = page.html('roomDonutChart');
  assert.match(svg, /tổng phòng/);
  const order = [...svg.matchAll(/class="room-slice ([a-z-]+)"/g)].map(m => m[1]);
  assert.deepEqual(order, ['thue', 'bao-tri', 'trong']);
  assert.equal(page.text('ctDonutTotal'), '48 phòng');
  assert.equal(page.text('ctDonutSubtitle'), 'Phân bố trên 48 phòng');
  const legend = html.slice(html.indexOf('class="legend-list'), html.indexOf('</ul>', html.indexOf('class="legend-list')));
  assert.deepEqual([...legend.matchAll(/<b id="(ctLegend[A-Za-z]+)">/g)].map(m => m[1]), ['ctLegendDaThue', 'ctLegendTrong', 'ctLegendBaoTri']);
  assert.equal(page.text('ctLegendDaThue'), '32');
  assert.equal(page.text('ctLegendTrong'), '12');
  assert.equal(page.text('ctLegendBaoTri'), '4');
});

test('Tổng quan Chủ trọ: doanh thu vẽ cột, tô đậm kỳ cuối và ghi trục theo triệu', async () => {
  const page = await dashboard({ BAO_CAO_TONG_QUAN: REPORT });
  const svg = page.html('revenueLineChart');
  assert.equal([...svg.matchAll(/<rect /g)].length, 6, '6 cột');
  assert.equal([...svg.matchAll(/class="rev-bar is-last"/g)].length, 1, 'chỉ cột cuối được tô đậm');
  assert.match(svg, /<polyline /);
  for (const tick of ['75tr', '80tr', '85tr', '90tr', '95tr', '100tr']) assert.ok(svg.includes(`>${tick}<`), tick);
  assert.match(svg, />12\/26</);
  assert.match(svg, />96,4</);
  assert.equal(page.text('ctRevenueSubtitle'), 'Thực thu từ 07/26 đến 12/26');
});

test('Tổng quan Chủ trọ: thẻ đề xuất chỉ hiện đề xuất chờ duyệt, mới nhất trước', async () => {
  const proposals = [
    { id: 1, loai: 'SuaGia', trangThai: 'DaDuyet', taoLuc: '2026-12-10T09:00:00' },
    { id: 2, loai: 'MuaSam', trangThai: 'ChoDuyet', taoLuc: '2026-12-08T09:00:00' },
    { id: 3, loai: 'SuaChuaLon', trangThai: 'ChoDuyet', taoLuc: '2026-12-09T09:00:00' }
  ];
  const page = await dashboard({ BAO_CAO_TONG_QUAN: REPORT, DE_XUAT_LAY_TAT_CA: proposals });
  const items = [...page.html('ctDashProposals').matchAll(/<li /g)].length;
  assert.equal(items, 2);
  assert.ok(page.html('ctDashProposals').indexOf('Sửa chữa lớn') < page.html('ctDashProposals').indexOf('Mua sắm'));
  assert.doesNotMatch(page.html('ctDashProposals'), /Sửa giá/);
});

test('Tổng quan Chủ trọ: thẻ hợp đồng chỉ giữ HĐ còn hiệu lực và hết hạn trong 30 ngày, sớm nhất trước', async () => {
  const hd = (id, ngayKetThuc, trangThai = 'HieuLuc') => ({ soPhong: 'P10' + id, representativeName: 'Khách ' + id, contract: { id, trangThai, ngayKetThuc } });
  const contracts = [hd(1, isoIn(20)), hd(2, isoIn(5)), hd(3, isoIn(60)), hd(4, isoIn(3), 'ChamDut'), hd(5, isoIn(-2))];
  const page = await dashboard({ HOP_DONG_LAY_TAT_CA: contracts });
  const list = page.html('ctDashExpiring');
  assert.equal([...list.matchAll(/<li /g)].length, 2);
  assert.ok(list.indexOf('P102') < list.indexOf('P101'));
  assert.match(list, /còn 5 ngày/);
  assert.match(page.text('ctDashExpiringTitle'), /≤ 30 ngày/);
});

test('Tổng quan Chủ trọ: thẻ dưới báo rỗng hoặc lỗi thay vì để trống', async () => {
  const empty = await dashboard({ BAO_CAO_TONG_QUAN: REPORT, DE_XUAT_LAY_TAT_CA: [], HOP_DONG_LAY_TAT_CA: [] });
  assert.match(empty.html('ctDashProposals'), /Không có đề xuất chờ duyệt/);
  assert.match(empty.html('ctDashExpiring'), /Không có hợp đồng nào sắp hết hạn/);

  const failed = await dashboard({});
  assert.match(failed.html('ctDashExpiring'), /Không tải được hợp đồng/);
  assert.match(failed.html('ctDashProposals'), /Không tải được đề xuất/);
});

test('nút data-tab ngoài sidebar vẫn highlight đúng mục sidebar', () => {
  const makeNav = tab => {
    const b = { dataset: { tab }, active: false };
    b.classList = { toggle: (name, on) => { if (name === 'active') b.active = on; } };
    return b;
  };
  const nav = ['dash', 'reports', 'de_xuat'].map(makeNav);
  let click;
  const ctx = {
    URLSearchParams,
    window: { location: { search: '' }, QuanLyTroBridge: { invoke: async () => ({}) }, loadLandlordTab: tab => ctx.clicked = tab },
    document: {
      addEventListener(type, fn) { if (type === 'click') click = fn; },
      querySelector: () => null, querySelectorAll: sel => (sel === '.nav-btn' ? nav : []),
      getElementById: () => null, createElement: () => ({})
    }
  };
  runInNewContext(read('shared/js/app-shell.js'), ctx);
  const button = { dataset: { tab: 'reports' } };
  click({ target: { closest: sel => (sel === '[data-tab]' ? button : null) } });
  assert.equal(ctx.clicked, 'reports');
  assert.deepEqual(nav.filter(b => b.active).map(b => b.dataset.tab), ['reports']);
});

test('biểu đồ dựng lại vẫn có hiệu ứng khi quay về tổng quan', async () => {
  const page = await dashboard({ BAO_CAO_TONG_QUAN: REPORT });
  const ids = ['roomDonutChart', 'revenueLineChart'];
  await page.refresh();
  for (const id of ids) assert.match(page.html(id), /class="chart-enter/);
  for (const id of ids) page.ctx.document.getElementById(id).dataset.chartSeen = '1';
  await page.refresh();
  for (const id of ids) assert.match(page.html(id), /class="chart-enter/);
});

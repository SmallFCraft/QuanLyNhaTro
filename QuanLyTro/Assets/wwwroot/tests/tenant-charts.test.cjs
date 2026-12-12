const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
function screen() {
  const node = () => ({ innerHTML: '', textContent: '', dataset: {}, setAttribute() {}, appendChild(child) { this.children ||= []; this.children.push(child); } });
  const ids = Object.fromEntries(['util-kpis', 'util-charts', 'util-prices', 'tenant-history-chart', 'tenant-history-scope'].map(id => [id, node()]));
  const ctx = { window: {}, document: { addEventListener() {}, getElementById: id => ids[id] || null, querySelectorAll: () => [], createElementNS: node, createElement: node }, esc: s => String(s), fmtMoney: n => Number(n).toLocaleString('vi-VN') };
  const helper = join(root, 'shared/js/charts.js');
  if (existsSync(helper)) runInNewContext(readFileSync(helper, 'utf8'), ctx);
  runInNewContext(readFileSync(join(root, 'khachthue/js/khach_thue.js'), 'utf8'), ctx);
  return { ctx, ids };
}
test('KPI chỉ cộng điện nước, xếp kỳ cao nhất theo tiện ích và hiện đơn giá theo người', () => {
  const { ctx, ids } = screen();
  runInNewContext(`currentTenantInvoices = [
    {kyCuoc:'2026-11',tongTien:9000000,tienDien:'100000',tienNuoc:'20000',trangThai:'DaThu'},
    {kyCuoc:'2026-12',tongTien:2000000,tienDien:200000,tienNuoc:40000,trangThai:'ChuaThu'}
  ]; tenantHistoryTotal=2; tenantChiSo={giaDien:4000,giaNuoc:20000,hinhThucNuoc:'DauNguoi'}; renderTenantUtilities();`, ctx);
  const values = [...ids['util-kpis'].innerHTML.matchAll(/class="val">([^<]+)/g)].map(m => m[1]);
  assert.deepEqual(values, ['2', '180.000 đ', '240.000 đ', '120.000 đ']);
  assert.match(ids['util-kpis'].innerHTML, /12\/2026/);
  assert.match(ids['util-prices'].innerHTML, /4.000 đ \/ kWh điện/);
  assert.match(ids['util-prices'].innerHTML, /20.000 đ \/ người/);
  assert.match(ids['util-charts'].children[0].innerHTML, /<svg[^>]+role="img"/);
  assert.doesNotMatch(ids['util-charts'].children[0].innerHTML, /chart-horizontal/);
});
test('Chuẩn hóa đầu người đồng nhất đơn vị giữa chỉ số và biểu đồ', () => {
  const { ctx } = screen();
  const readings = ctx.normalizeChiSo({ HinhThucNuoc: 'DauNguoi', SoNguoiNuoc: 3, GiaNuoc: 20000 });
  assert.equal(readings.hinhThucNuoc, 'Nguoi');
  assert.equal(readings.soNguoiNuoc, 3);
});

test('Lịch sử tái sử dụng cột SVG có đường lưới, trục triệu đồng và tooltip tiền chính xác', () => {
  const html = readFileSync(join(root, 'khachthue/index.html'), 'utf8');
  assert.ok(/class="card tenant-history-chart-card"/.test(html), 'Lịch sử cần dùng card có khung');
  const { ctx, ids } = screen();
  ctx.renderTenantHistoryChart([{ kyCuoc: '2026-11', tongTien: 2962000, trangThai: 'ChuaThu' }]);
  const chart = ids['tenant-history-chart'].innerHTML;
  assert.match(chart, /<svg[^>]+role="img"/);
  assert.match(chart, /class="rev-grid"/);
  assert.match(chart, /2,96tr/);
  assert.match(chart, /Chưa thanh toán: 2.962.000 đ/);
  assert.equal((chart.match(/<rect /g) || []).length, 1);
  assert.doesNotMatch(chart, /chart-track|chart-horizontal/);
});

test('Sản lượng cột SVG lấy đơn giá riêng và đơn vị nước theo hình thức', () => {
  const { ctx } = screen();
  const chart = runInNewContext(`tenantChiSo={giaDien:4000,giaNuoc:20000,hinhThucNuoc:'DauNguoi'}; buildTenantChart([{kyCuoc:'2026-01',tienDien:8000,tienNuoc:60000}]);`, ctx);
  assert.match(chart.innerHTML, /<svg/);
  assert.match(chart.innerHTML, /Điện: 2 kWh/);
  assert.match(chart.innerHTML, /Nước: 3 người/);
});

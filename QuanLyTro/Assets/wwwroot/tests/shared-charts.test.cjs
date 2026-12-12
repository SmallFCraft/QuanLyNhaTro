const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const file = join(__dirname, '../shared/js/charts.js');
function charts() {
  assert.ok(existsSync(file), 'thiếu helper biểu đồ dùng chung');
  const ctx = { window: {} };
  runInNewContext(readFileSync(file, 'utf8'), ctx);
  return ctx.window.AppCharts;
}
test('SVG dùng số hữu hạn, thoát nhãn và cho bàn phím đọc từng cột', () => {
  const chart = charts().columns([{ label: '<img>', values: [50, 2] }, { label: 'B', values: [Infinity, -5] }], {
    series: [{ label: 'Điện', unit: 'kWh' }, { label: 'Nước', unit: 'm³' }], independent: true, animation: false
  });
  assert.doesNotMatch(chart, /NaN|Infinity|<img>/);
  assert.match(chart, /&lt;img&gt;/);
  assert.match(chart, /tabindex="0"/);
  assert.match(chart, /aria-label=/);
  assert.match(chart, /Điện: 50 kWh/);
  assert.match(chart, /Nước: 2 m³/);
  assert.doesNotMatch(chart, /class="chart-enter/);
});
test('Cột SVG nối các đỉnh cùng series bằng đường xu hướng', () => {
  const svg = charts().columns([{ label: 'A', values: [100, 10] }, { label: 'B', values: [120, 12] }], {
    series: [{ label: 'Điện', unit: 'kWh' }, { label: 'Nước', unit: 'm³' }], independent: true
  });
  assert.equal((svg.match(/<polyline class="rev-line"/g) || []).length, 2);
  assert.match(svg, /points="[^\"]+,[^\"]+ [^\"]+,[^\"]+"/);
});

test('Đường tổng nối các kỳ đổi trạng thái nhưng không nối qua kỳ thiếu dữ liệu', () => {
  const c = charts(), options = { line: 'total', series: [{ label: 'Đã thu' }, { label: 'Chưa thu' }] };
  const rows = [{ label: 'A', values: [100, null] }, { label: 'B', values: [null, 120] }];
  assert.equal((c.columns(rows, options).match(/<polyline/g) || []).length, 1);
  assert.doesNotMatch(c.columns([rows[0], { label: 'Thiếu', values: [null, null] }, rows[1]], options), /<polyline/);
  assert.doesNotMatch(c.columns([rows[0]], options), /<polyline/);
});

test('Donut rỗng không vẽ dữ liệu giả, vòng có tổng và nhãn bàn phím', () => {
  const c = charts();
  assert.doesNotMatch(c.donut([{ label: 'A', value: 0 }]), /<circle/);
  const svg = c.donut([{ label: 'A', value: 3 }, { label: 'B', value: 1 }], { label: 'Phòng' });
  assert.match(svg, /A: 3 \(75%\)/);
  assert.match(svg, /tabindex="0"/);
  assert.match(svg, />4<\/text>/);
});
test('Renderer donut cũ cũng dùng animation và bàn phím chung', () => {
  const host = { innerHTML: '' };
  const ctx = { window: { AppCharts: charts() }, document: { getElementById: () => host }, esc: String };
  runInNewContext(readFileSync(join(__dirname, '../chutro/js/dash.js'), 'utf8'), ctx);
  ctx.renderPie('legacy', [{ label: 'Đã thu', value: 3, color: '#15803D' }], 'Rỗng');
  assert.match(host.innerHTML, /chart-enter/);
  assert.match(host.innerHTML, /tabindex="0"/);
});

test('Kỳ không tiêu thụ giữ dấu ở đường cơ sở và tooltip giá trị 0', () => {
  const svg = charts().columns([{ label: '01/2026', values: [0, 0] }], { independent: true, series: [{ label: 'Điện', unit: 'kWh' }, { label: 'Nước', unit: 'm³' }] });
  const heights = [...svg.matchAll(/<rect\b[^>]*height="([^"]+)"/g)].map(m => Number(m[1]));
  assert.equal(heights.length, 2);
  assert.ok(heights.every(h => h >= 1));
  assert.match(svg, /Điện: 0 kWh/);
  assert.match(svg, /Nước: 0 m³/);
});

test('Chú giải donut giữ giá trị tiền tệ nhìn thấy được', () => {
  const legend = charts().legend([{ label: 'Đã thu', value: 3000000, display: '3.000.000 đ', color: '#15803D' }]);
  assert.match(legend, /Đã thu/);
  assert.match(legend, /3\.000\.000 đ/);
});

test('Cột SVG bỏ ô không áp dụng nhưng giữ số 0 thật và nhãn an toàn', () => {
  const svg = charts().columns([{ label: '<img>', values: [100, null] }, { label: 'B', values: [null, 0] }], {
    series: [{ label: 'Đã thu', unit: 'đ' }, { label: 'Chưa thu', unit: 'đ' }], legend: false
  });
  assert.equal((svg.match(/<rect\b/g) || []).length, 2);
  assert.match(svg, /&lt;img&gt; — Đã thu: 100 đ/);
  assert.match(svg, /B — Chưa thu: 0 đ/);
  assert.doesNotMatch(svg, /<img>|B — Đã thu|&lt;img&gt; — Chưa thu|NaN|chart-horizontal/);
});

test('Replay bỏ trạng thái nhìn thấy để observer chạy lại cả DOM được giữ nguyên', () => {
  const c = charts();
  const node = { dataset: {}, classList: { remove(v) { this.removed = v; } }, getBoundingClientRect() { return {}; } };
  c.replay({ querySelectorAll: () => [node] });
  assert.equal(node.classList.removed, 'chart-visible');
  assert.equal(node.dataset.chartReplay, '1');
});

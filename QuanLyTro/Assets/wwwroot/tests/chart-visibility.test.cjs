const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { join } = require('node:path');
test('chart chờ vào viewport, chạy một lần và bắt được dữ liệu tải muộn', () => {
  let ready, intersect, mutate;
  const observed = [], removed = [];
  const host = { dataset: {} };
  const chart = () => ({ classList: { add(name) { this.name = name; } }, closest: sel => (sel === '[id]' ? host : null) });
  let charts = [chart()];
  const ctx = { URLSearchParams, window: { location: { search: '' } }, document: {
    addEventListener(type, fn) { if (type === 'DOMContentLoaded' && fn.name === 'observeCharts') ready = fn; },
    querySelectorAll: () => charts, documentElement: {}
  }, IntersectionObserver: class { constructor(fn) { intersect = fn; } observe(e) { observed.push(e); } unobserve(e) { removed.push(e); } },
  MutationObserver: class { constructor(fn) { mutate = fn; } observe() {} } };
  runInNewContext(readFileSync(join(__dirname, '../shared/js/app-shell.js'), 'utf8'), ctx);
  assert.ok(ready, 'thiếu observer chart');
  ready();
  assert.equal(observed.length, 1);
  intersect([{ target: charts[0], isIntersecting: false }]);
  assert.equal(charts[0].classList.name, undefined);
  intersect([{ target: charts[0], isIntersecting: true }]);
  assert.equal(charts[0].classList.name, 'chart-visible');
  assert.equal(host.dataset.chartSeen, '1');
  assert.equal(removed.length, 1);
  charts = [chart()]; mutate();
  assert.equal(observed.length, 2);
  charts[0].dataset = { chartReplay: '1' };
  mutate();
  assert.equal(observed.length, 3, 'DOM giữ nguyên được quan sát lại khi quay về tab');
  assert.equal(charts[0].dataset.chartReplay, undefined);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createContext, runInContext } = require('node:vm');

const root = join(__dirname, '..');
const html = readFileSync(join(root, 'chutro/index.html'), 'utf8');

function screen() {
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)]
    .map(([, id]) => [id, { dataset: {}, textContent: '', innerHTML: '' }]));
  const select = elements['rep-month'];
  Object.defineProperty(select, 'innerHTML', {
    get() { return this.markup; },
    set(markup) {
      this.markup = markup;
      this.options = [...markup.matchAll(/<option\b([^>]*)>([^<]*)<\/option>/g)]
        .map(([, attributes, text]) => attributes.match(/value="([^"]*)"/)?.[1] ?? text);
      this.value = this.options[0] || '';
    },
  });
  select.innerHTML = html.match(/<select\b[^>]*\bid="rep-month"[^>]*>([\s\S]*?)<\/select>/)[1];
  const bar = { innerHTML: 'old chart' }, meter = { style: {} }, errors = [], calls = [];
  const page = { elements, bar, errors, calls, read: () => ({ tongSoPhong: 4, phongDaThue: 2, soTienDaThu: 3000000, soTienChuaThu: 1000000 }) };
  const context = createContext({
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [2026, 11, 7])); } },
    document: {
      getElementById: id => elements[id] || null,
      querySelector: selector => selector.endsWith('.chartbar') ? bar : meter,
    },
    window: { bridge: { async call(action, data) {
      assert.equal(action, 'BAO_CAO_TONG_QUAN');
      calls.push(data.kyCuoc);
      return page.read(data.kyCuoc);
    } } },
    fmtMoney: value => Number(value).toLocaleString('vi-VN'), esc: String,
    toast: message => errors.push(message),
  });
  runInContext(readFileSync(join(root, 'shared/js/charts.js'), 'utf8'), context);
  for (const file of ['utils.js', 'reports.js']) {
    runInContext(readFileSync(join(root, 'chutro/js', file), 'utf8'), context);
  }
  page.load = () => runInContext('loadReports()', context);
  elements['rep-mode'] = { value: 'month' };
  elements['rep-year'] = { value: '2026' };
  return page;
}

test('Thống kê giữ tháng hiện tại sau khi chọn kỳ cũ và qua năm mới', async () => {
  const p = screen(), select = p.elements['rep-month'];
  await p.load();
  assert.ok(select.options.includes('12/2026'));
  select.value = '01/2026';
  await p.load();
  assert.equal(select.value, '01/2026');
  assert.ok(select.options.includes('12/2026'), 'Chọn tháng cũ không được làm mất tháng mới hơn');
  assert.deepEqual(p.calls.slice(-4), ['2025-10', '2025-11', '2025-12', '2026-01']);
  select.value = '12/2026';
  await p.load();
  assert.equal(p.calls.at(-1), '2026-12');
});

test('Bảng thống kê cộng đủ bốn kỳ, giữ số 0 thực và không để dữ liệu mẫu', async () => {
  const p = screen();
  p.read = month => ({ tongSoPhong: 4, phongDaThue: 2, soTienDaThu: month === '2026-12' ? 0 : 3000000, soTienChuaThu: 1000000 });
  await p.load();
  const body = p.elements['rep-table-body'];
  assert.ok(body, 'Bảng doanh thu phải nối với dữ liệu thực');
  assert.match(body.innerHTML, /12\/2026<\/td><td class="num">0<\/td>/);
  assert.match(body.innerHTML, /Tổng<\/td><td class="num">9\.000\.000<\/td>.*4\.000\.000.*13\.000\.000/);
  assert.equal(p.elements['rep-paid'].textContent, '0 đ');
  assert.deepEqual(p.errors, []);
});

test('Kỳ tải lỗi không thành 0 hoặc tổng thiếu; tải lại phục hồi báo cáo', async () => {
  const p = screen();
  await p.load();
  p.read = month => { if (month === '2026-10') throw Error('Mất kết nối'); return { soTienDaThu: 3000000, soTienChuaThu: 1000000 }; };
  await p.load();
  assert.ok(p.elements['rep-table-body']);
  assert.match(p.elements['rep-table-body'].innerHTML, /Không tải được.*Xem/);
  assert.doesNotMatch(p.elements['rep-table-body'].innerHTML, /<td[^>]*>0<\/td>|Tổng<\/td>|12\.000\.000/);
  assert.doesNotMatch(p.bar.innerHTML, /class="b/);
  assert.equal(p.elements['rep-paid'].textContent, '—');
  assert.equal(p.errors.length, 1);
  p.read = () => ({ tongSoPhong: 4, phongDaThue: 2, soTienDaThu: 3000000, soTienChuaThu: 1000000 });
  await p.load();
  assert.match(p.elements['rep-table-body'].innerHTML, /Tổng<\/td><td class="num">12\.000\.000<\/td>.*4\.000\.000.*16\.000\.000/);
});

test('Phản hồi kỳ thiếu dữ liệu không bị hiểu thành doanh thu 0', async () => {
  for (const incomplete of [null, { soTienDaThu: 3000000 }]) {
    const p = screen();
    p.read = month => month === '2026-10' ? incomplete : { soTienDaThu: 3000000, soTienChuaThu: 1000000 };
    await p.load();
    assert.equal(p.errors.length, 1);
    assert.match(p.elements['rep-table-body'].innerHTML, /Không tải được/);
  }
});

test('Phản hồi đến muộn không ghi đè báo cáo của kỳ đang chọn', async () => {
  const p = screen();
  const sel = p.elements['rep-month'];
  const data = p.read();
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  p.read = month => month === '2026-12' ? pending : data;
  const olderRequest = p.load();
  sel.value = '08/2026';
  await p.load();
  resolve(data);
  await olderRequest;
  assert.match(p.elements['rep-paid-label'].textContent, /08\/2026/);
  assert.match(p.elements['rep-table-body'].innerHTML, /^<tr><td class="mono">08\/2026/);
});

test('Theo năm lấy đủ 12 tháng, cộng KPI và bảng không lẫn năm khác', async () => {
  const p = screen();
  p.elements['rep-mode'].value = 'year';
  p.elements['rep-year'].value = '2025';
  p.read = month => ({ tongSoPhong: 4, phongDaThue: 2, soTienDaThu: Number(month.slice(5)) * 1000000, soTienChuaThu: 100000 });
  await p.load();
  assert.deepEqual(p.calls, Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`));
  assert.equal(p.elements['rep-paid'].textContent, '78.000.000 đ');
  assert.equal(p.elements['rep-unpaid'].textContent, '1.200.000 đ');
  assert.match(p.elements['rep-paid-label'].textContent, /2025/);
  assert.match(p.elements['rep-table-body'].innerHTML, /01\/2025/);
  assert.match(p.elements['rep-table-body'].innerHTML, /12\/2025/);
  assert.doesNotMatch(p.elements['rep-table-body'].innerHTML, /2024|2026/);
  assert.equal((p.bar.innerHTML.match(/class="b /g) || []).length, 12);
  p.read = month => month === '2025-06' ? null : { soTienDaThu: 1, soTienChuaThu: 0 };
  await p.load();
  assert.equal(p.elements['rep-paid'].textContent, '—');
  assert.match(p.elements['rep-table-body'].innerHTML, /Không tải được/);
});

test('Tổng phải thu và tỷ lệ thu cùng kỳ KPI, xóa sạch khi tải lỗi', async () => {
  const p = screen();
  for (const id of ['rep-total', 'rep-rate', 'rep-scope', 'rep-chart-range', 'rep-axis-top']) p.elements[id] ||= {};
  await p.load();
  assert.equal(p.elements['rep-total'].textContent, '4.000.000 đ');
  assert.match(p.elements['rep-rate'].textContent, /75%/);
  assert.match(p.elements['rep-scope'].textContent, /12\/2026/);
  assert.match(p.elements['rep-chart-range'].textContent, /09\/2026.*12\/2026/);
  p.read = () => ({ soTienDaThu: 0, soTienChuaThu: 0 });
  await p.load();
  assert.equal(p.elements['rep-total'].textContent, '0 đ');
  assert.match(p.elements['rep-rate'].textContent, /Chưa có/);
  p.read = () => null;
  await p.load();
  assert.equal(p.elements['rep-total'].textContent, '—');
  assert.equal(p.elements['rep-rate'].textContent, '—');
});

test('Đường xu hướng nối đúng đỉnh cột và giữ số 0 ở đường cơ sở', async () => {
  const p = screen();
  p.read = month => ({ soTienDaThu: month === '2026-12' ? 0 : 3000000, soTienChuaThu: 0 });
  await p.load();
  assert.match(p.bar.innerHTML, /class="report-trend"/);
  assert.match(p.bar.innerHTML, /points="150,0 450,0 750,0 1050,220"/);
  assert.equal((p.bar.innerHTML.match(/<circle /g) || []).length, 4);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'shared', 'js', 'date-format.js'), 'utf8');
const input = (type, title = '') => ({ nodeType: 1, type, title, lang: '',
  matches: () => ['date', 'datetime-local', 'month', 'time'].includes(type), querySelectorAll: () => [] });

function page(inputs) {
  const doc = { readyState: 'loading', listeners: {}, documentElement: {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelectorAll: () => inputs.filter(i => i.matches()) };
  let callback;
  runInNewContext(source, { document: doc, MutationObserver: class {
    constructor(fn) { callback = fn; }
    observe(target, options) { assert.equal(target, doc.documentElement); assert.equal(options.subtree, true); }
  } });
  doc.listeners.DOMContentLoaded();
  return nodes => callback([{ addedNodes: nodes }]);
}

test('Gắn lang vi-VN và nhãn Việt cho ô tĩnh, giữ giá trị ISO và title sẵn có', () => {
  const date = { ...input('date'), value: '2028-02-29' };
  const month = input('month');
  const time = input('time', 'Giờ hẹn');
  const text = input('text');
  page([date, month, time, text]);
  assert.equal(date.lang, 'vi-VN');
  assert.equal(date.value, '2028-02-29');
  assert.equal(date.title, 'Định dạng dd/MM/yyyy');
  assert.equal(month.title, 'Chọn tháng và năm');
  assert.equal(time.title, 'Giờ hẹn');
  assert.equal(text.lang, '');
});

test('Phủ cả input thêm trực tiếp và input bên trong modal, bỏ qua text node', () => {
  const added = page([]);
  const datetime = input('datetime-local');
  const nested = input('date');
  added([datetime, { nodeType: 1, querySelectorAll: () => [nested] }, { nodeType: 3 }]);
  assert.equal(datetime.lang, 'vi-VN');
  assert.equal(datetime.title, 'dd/MM/yyyy, giờ và phút');
  assert.equal(nested.lang, 'vi-VN');
});

test('Ô tháng native đủ rộng cho nhãn tháng dài theo vi-VN', () => {
  const css = readFileSync(join(__dirname, '..', 'shared', 'css', 'base.css'), 'utf8');
  const rule = css.match(/input\[type="month"\]\s*\{[^}]*\}/)?.[0] ?? '';
  const minWidth = Number(rule.match(/min-width:\s*(\d+)px/)?.[1]);
  // "Tháng Mười Một 2026" ≈ 150px + lề + biểu tượng lịch; dưới ngưỡng này Chromium cắt chữ.
  assert.ok(minWidth >= 200, `min-width ô tháng phải ≥ 200px, hiện: ${minWidth}`);
});

test('Mọi trang HTML đều nạp helper ngày giờ và khai báo vi-VN', () => {
  const { readdirSync } = require('node:fs');
  const root = join(__dirname, '..');
  for (const file of readdirSync(root, { recursive: true }).filter(file => file.endsWith('.html'))) {
    const html = readFileSync(join(root, file), 'utf8');
    assert.match(html, /<html lang="vi-VN">/, file);
    assert.match(html, /<script src="(?:\.\.\/)?shared\/js\/date-format\.js\?v=11" defer><\/script>/, file);
  }
});

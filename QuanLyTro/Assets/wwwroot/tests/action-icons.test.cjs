const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('nút động giữ nội dung và handler, cập nhật icon khi đổi trạng thái', () => {
  let ready, mutate;
  const attrs = {}, classes = new Set();
  const button = { textContent: 'Duyệt', dataset: {}, onclick: () => 42,
    matches: () => false,
    classList: { add: x => classes.add(x), remove: x => classes.delete(x) },
    setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; },
    hasAttribute: k => k in attrs,
    style: { setProperty() {} }
  };
  const handler = button.onclick;
  const ctx = { window: { location: { search: '' } }, document: {
    addEventListener: (type, fn) => { if (fn.name === 'observeActionButtons') ready = fn; },
    querySelectorAll: () => [button], documentElement: {}
  }, MutationObserver: class { constructor(fn) { mutate = fn; } observe() {} } };
  runInNewContext(readFileSync(join(__dirname, '../shared/js/chrome.js'), 'utf8'), ctx);
  assert.ok(ready, 'thiếu bộ đồng bộ icon');
  ready();
  assert.equal(button.dataset.actionIcon, 'approve');
  assert.equal(attrs['aria-label'], 'Duyệt');
  assert.equal(button.textContent, 'Duyệt');
  assert.equal(button.onclick, handler);
  button.textContent = 'Đang gửi…'; mutate();
  assert.equal(classes.has('action-icon'), false);
  button.textContent = 'Từ chối'; mutate();
  assert.equal(button.dataset.actionIcon, 'reject');
  assert.equal(attrs['aria-label'], 'Từ chối');
  button.textContent = 'Sửa'; mutate();
  assert.equal(button.dataset.actionIcon, 'edit');
});

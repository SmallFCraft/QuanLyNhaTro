const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('dropdown chỉ hiện tìm kiếm khi mở, lọc không dấu và chọn qua select gốc', () => {
  let ready, scan;
  const make = () => ({ children: [], attrs: {}, value: '', hidden: false, style: {},
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(k, fn) { this[k] = fn; },
    focus() { this.focused = true; },
    showPopover() { this.open = true; }, hidePopover() { this.open = false; },
    getBoundingClientRect() { return { left: 10, top: 20, bottom: 60, width: 250 }; }
  });
  const select = { ...make(), options: [], labels: [{ textContent: 'Phòng' }],
    matches: () => false, getAttribute: () => null,
    before(node) { this.wrapper = node; }, value: '2', selectedIndex: 2,
    dispatchEvent(event) { this.events = [...(this.events || []), event.type]; } };
  const ctx = { document: { addEventListener: (event, fn) => { if (fn.name === 'observeSelectSearch') ready = fn; },
    querySelectorAll: () => [select], createElement: make, documentElement: {} },
    MutationObserver: class { constructor(fn) { scan = fn; } observe() {} },
    window: { innerHeight: 800, innerWidth: 1000 }, Event: class { constructor(type) { this.type = type; } } };
  runInNewContext(readFileSync(join(__dirname, '../shared/js/ui.js'), 'utf8'), ctx);
  ready();
  assert.equal(select.wrapper, undefined);
  select.options = Array.from({ length: 10 }, (_, i) => ({ textContent: i === 2 ? 'Phòng Đặng' : 'M' + i, value: String(i), hidden: i === 9, disabled: i === 8 }));
  scan();
  const popup = select.wrapper.children.find(node => node.attrs.popover === 'auto');
  assert.ok(popup, 'search must live inside a closed popover');
  assert.ok(!popup.open);
  select.pointerdown({ button: 0, preventDefault() {} });
  assert.ok(!popup.open, 'do not open before pointerup light-dismiss');
  select.click({ preventDefault() {} });
  assert.equal(popup.open, true);
  const [input, list, status] = popup.children;
  input.value = 'dang'; input.input();
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].textContent, 'Phòng Đặng');
  assert.equal(select.options[1].hidden, false, 'filter must not mutate native options');
  input.value = 'missing'; input.input();
  assert.match(status.textContent, /Không tìm thấy/);
  input.value = ''; input.input();
  assert.equal(list.children.length, 9);
  assert.equal(list.children[8].disabled, true);
  list.children[3].click();
  assert.equal(select.selectedIndex, 3);
  assert.deepEqual(select.events, ['input', 'change']);
  assert.equal(popup.open, false);
  select.options.push({ textContent: 'Phòng mới', value: '10' }); scan();
  assert.equal(select.wrapper.children.length, 2);
  select.keydown({ key: 'ArrowDown', preventDefault() {} });
  assert.equal(list.children.length, 10);
  input.keydown({ key: 'Escape', preventDefault() {} });
  assert.equal(popup.open, false);
  select.disabled = true; scan();
  select.pointerdown({ button: 0, preventDefault() {} });
  assert.equal(popup.open, false);
});

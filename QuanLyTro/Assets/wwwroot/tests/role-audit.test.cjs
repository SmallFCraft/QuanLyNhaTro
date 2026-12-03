const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const source = file => readFileSync(join(__dirname, '..', file), 'utf8');

function shell(role, call) {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, { id, hidden: false, textContent: '', innerHTML: '', value: '', classList: { toggle() {}, remove() {} } });
    return elements.get(id);
  };
  const ctx = { document: { getElementById: get, querySelectorAll: () => [], addEventListener() {} }, window: { bridge: { call } }, esc: s => String(s ?? ''), toast() {}, console };
  runInNewContext(source(`${role}/main.js`), ctx);
  return { ctx, get };
}

for (const [role, loader, tab] of [['letan', 'loadLeTanTab', 'schedule'], ['nhanvien', 'loadNhanVienTab', 'tasks']]) {
  test(`${role}: tab loader waits for its actual request`, async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const { ctx } = shell(role, () => pending);
    const result = ctx[loader](tab);
    assert.equal(typeof result?.then, 'function', 'auto-refresh must await the returned promise');
    let done = false;
    result.then(() => { done = true; });
    await Promise.resolve();
    assert.equal(done, false);
    release([]);
    await result;
  });

  test(`${role}: failed loads replace loading or stale actions with an error`, async () => {
    const { ctx, get } = shell(role, async () => { throw Error('Mất kết nối máy chủ'); });
    await ctx[loader](tab);
    const html = get(role === 'letan' ? 'ltab-lich' : 'ntab-viec').innerHTML;
    assert.match(html, /Mất kết nối máy chủ/);
    assert.doesNotMatch(html, /onclick="(?:duyetLich|nhanViec)/);
  });
}

test('Receptionist sees assigned employee, site, and can reject an approved appointment', async () => {
  const { ctx, get } = shell('letan', async action => action === 'LICH_KIEM_TRA_LAY'
    ? [{ id: 7, soPhong: '101', tenKhu: 'Khu B', trangThai: 'DaDuyet', nhanVienId: 4, nhanVienTen: 'Người được giao', thoiGian: '2026-12-10T09:00:00' }]
    : [{ id: 4, hoTen: 'Người được giao', chuyenMon: 'KyThuat' }]);
  await ctx.napLich();
  const html = get('ltab-lich').innerHTML;
  assert.match(html, /Khu B/);
  assert.match(html, /value="4" selected/);
  assert.match(html, /tuChoiLich\(7\)/);
  assert.match(html, /<th>Thao tác<\/th>/);
  assert.match(html, /<td><div class="table-actions">/);
});

test('Role shells enable shared icons and put the page heading before rental intake', () => {
  for (const role of ['chutro', 'quanly', 'letan', 'nhanvien', 'congan', 'khachthue']) {
    assert.match(source(`${role}/index.html`), /<body[^>]*class="[^"]*\bglass-role-compat\b/, role);
  }
  for (const role of ['letan', 'quanly']) {
    const html = source(`${role}/index.html`);
    assert.ok(html.indexOf('class="page-header"') < html.indexOf('id="rental-workflow"'), role);
  }
});

test('Rental intake groups its title, description and refresh in the card header', async () => {
  const host = { dataset: { role: 'LeTan' }, innerHTML: '' };
  const ctx = { document: { getElementById: () => host, addEventListener() {} }, window: { bridge: { call: async () => [] } } };
  runInNewContext(source('shared/js/rental-workflow.js'), ctx);
  await ctx.window.RentalWorkflow.load();
  assert.match(host.innerHTML, /class="card-header"><div><h2 class="card-title">/);
  assert.match(host.innerHTML, /class="page-subtitle"/);
  assert.match(host.innerHTML, /data-rental="refresh">[^<]*<\/button><\/div><div class="table-wrap">/);
});

test('Manager dashboard has its own vertical scroll area', () => {
  assert.match(source('quanly/quanly.css'), /\.shell-main\s*>\s*main\.content\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
});

test('Staff tasks and incident choices identify the site as well as room number', async () => {
  const { ctx, get } = shell('nhanvien', async action => action === 'LICH_KIEM_TRA_CUA_TOI'
    ? [{ id: 1, phongId: 9, soPhong: '101', tenKhu: 'Khu B', trangThai: 'DaDuyet', thoiGian: '2026-12-10T09:00:00' }] : []);
  let modal;
  ctx.openModal = value => { modal = value; };
  await ctx.napViec();
  assert.match(get('ntab-viec').innerHTML, /Khu B/);
  await ctx.openStaffIssueModal();
  assert.match(modal.fields[0].options[0].label, /Khu B.*101/);
});

test('History CSV sends the same room and event filters as the visible preview', async () => {
  const calls = [];
  const fields = { 'p-from': { value: '2026-12-01' }, 'p-to': { value: '2026-12-10' }, 'p-hist-room': { value: '101' }, 'p-hist-type': { value: 'TraPhong' } };
  const ctx = {
    document: { getElementById: id => fields[id], querySelector: () => null, createElement: () => ({ click() {} }) },
    window: { bridge: { call: async (action, data) => { calls.push({ action, ...data }); return []; } } },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, Blob: class {}, toast() {}, alertDialog() {},
  };
  runInNewContext(source('congan/js/history.js'), ctx);
  await ctx.loadHistory();
  await ctx.exportHistory();
  assert.deepEqual(calls[1], calls[0]);
  assert.equal(calls[1].soPhong, '101');
  assert.equal(calls[1].loaiBienDong, 'TraPhong');
});

test('Auto-refresh pauses for either modal family, including focus on a dialog button', async () => {
  let tick, calls = 0, modal = '#appModal.open';
  const ctx = {
    document: {
      hidden: false, activeElement: { tagName: 'BUTTON' }, addEventListener() {},
      querySelector: selector => modal && selector.split(',').map(s => s.trim()).includes(modal) ? {} : null,
    },
    window: {}, setInterval: fn => { tick = fn; },
  };
  runInNewContext(source('shared/js/ui.js'), ctx);
  ctx.startAutoRefresh(async () => { calls++; });
  await tick();
  assert.equal(calls, 0, 'UIChrome dialog must pause refresh even when no input is focused');
  modal = '#modal-root .modal-back';
  await tick();
  assert.equal(calls, 0);
  modal = null;
  await tick();
  assert.equal(calls, 1, 'refresh resumes after the dialog closes');
});

test('Shared form blocks overlapping submits and exposes dialog semantics', async () => {
  const handlers = {};
  const button = { disabled: false, focus() {} };
  const nodes = { '[data-cancel]': { addEventListener() {}, focus() {} }, 'button[type="submit"]': button, 'form': { addEventListener: (type, fn) => { handlers[type] = fn; } } };
  let html = '', calls = 0, release;
  const back = { set innerHTML(value) { html = value; }, get innerHTML() { return html; }, className: '', addEventListener() {}, remove() {}, querySelector: selector => nodes[selector] || null, querySelectorAll: () => [nodes['[data-cancel]'], button] };
  const ctx = { document: { getElementById: () => ({ appendChild() {} }), createElement: () => back, activeElement: null, addEventListener() {}, removeEventListener() {} }, window: {}, FormData: class { forEach() {} }, setTimeout };
  runInNewContext(source('shared/js/ui.js'), ctx);
  ctx.openModal({ title: 'Báo sự cố', fields: [], onSubmit: () => { calls++; return new Promise(resolve => { release = resolve; }); } });
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-modal="true"/);
  const event = { preventDefault() {}, target: {} };
  const first = handlers.submit(event);
  const second = handlers.submit(event);
  assert.equal(calls, 1, 'one pending submit must produce only one operation');
  assert.equal(button.disabled, true);
  release();
  await Promise.all([first, second]);
});

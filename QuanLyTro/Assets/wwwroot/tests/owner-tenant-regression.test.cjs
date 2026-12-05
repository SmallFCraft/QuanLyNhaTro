const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const html = readFileSync(join(root, 'chutro/index.html'), 'utf8');
const js = readFileSync(join(root, 'chutro/js/khach_thue.js'), 'utf8');
const tenant = (id, hoTen, extra = {}) => ({ id, hoTen, cccd: '', soDienThoai: '', daDangKyTamTru: false, contract: 'HieuLuc', ...extra });
const rooms = [
  { id: 0, soPhong: '—', tenants: [tenant(5, 'Chờ Một', { daDangKyTamTru: true })] },
  { id: 22, soPhong: 'P222', tenants: [tenant(4, 'Phòng Hai', { daDangKyTamTru: true })] },
  { id: 11, soPhong: 'P111', tenants: [
    tenant(1, 'An Một'), tenant(2, 'anh) X', { cccd: 'Binh9', soDienThoai: 'Binh8' }),
    tenant(3, 'An Một', { daDangKyTamTru: true })] },
];
const people = rooms.flatMap(room => room.tenants.map(t => t.id)).sort((a, b) => a - b);

async function screen({ searchFails = false } = {}) {
  let rows = [];
  const calls = [], toasts = [], modals = [], foot = {};
  const buttons = Object.fromEntries(['edit', 'move', 'checkout', 'delete'].map(action => [`btn-${action}-tenant`, { disabled: true }]));
  const body = {
    get innerHTML() { return this.html; },
    set innerHTML(value) {
      this.html = value;
      rows = [...value.matchAll(/<tr data-id="(\d+)"[^>]*onclick="([^"]+)"/g)].map(([, id, handler]) => {
        const classes = new Set();
        return { dataset: { id }, handler, parentNode: { querySelectorAll: () => rows },
          classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } };
      });
    },
  };
  const els = { ...buttons, 'khach_thue-body': body, 'tenant-room': { value: '' },
    'tenant-residence': { value: '' }, 'tenant-search': { value: '' }, 'cnt-khach_thue': {} };
  let timer;
  const ctx = {
    document: { getElementById: id => els[id] ?? null,
      querySelector: selector => selector.includes('tr.sel') ? rows.find(r => r.classList.contains('sel')) ?? null : foot,
      querySelectorAll: () => rows },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data });
      if (action === 'PHONG_LAY_TAT_CA') return rooms.filter(r => r.id !== 0).map(r => ({ id: r.id, soPhong: r.soPhong }));
      if (action === 'KHACH_THUE_LAY_THEO_PHONG') return rooms.find(r => r.id === data.phongId)?.tenants ?? [];
      if (action === 'KHACH_THUE_TIM_KIEM') {
        if (searchFails) throw Error('Mất kết nối');
        return data.keyword === 'An' ? [{ id: 1 }, { id: 3 }] : [];
      }
      return [];
    } } },
    toast: (message, kind) => toasts.push({ message, kind }), openModal: modal => modals.push(modal),
    esc: value => String(value ?? ''), fmtDateOnly: () => '—', contractStatusByRoom: () => new Map(), tenantStatusTag: () => '',
    setTimeout: fn => { timer = fn; return 1; }, clearTimeout: () => { timer = null; },
  };
  runInNewContext(js, ctx);
  await ctx.loadTenants();
  return { ctx, els, body, foot, buttons, calls, toasts, modals,
    async search(q) { els['tenant-search'].value = q; ctx.timKiemNguoiThue(q); if (timer) await timer(); },
    settle() { if (timer) return timer(); },
    click(id) {
      const row = rows.find(r => Number(r.dataset.id) === id);
      assert.ok(row);
      runInNewContext(`(function(){${row.handler}}).call(row)`, { row, updateTenantFoot: () => ctx.updateTenantFoot() });
    },
    shown() { return [...body.innerHTML.matchAll(/<tr data-id="(\d+)"/g)].map(m => Number(m[1])).sort((a, b) => a - b); },
  };
}

test('Owner tenant filters compose empty, pending, room and residence states', async () => {
  const s = await screen();
  const expect = wanted => {
    assert.deepEqual(s.shown(), wanted);
    assert.match(s.foot.innerHTML, new RegExp(`Tổng: ${wanted.length} bản ghi`));
  };
  expect(people);
  for (const [room, residence, wanted] of [
    ['pending', '', [5]], ['', '', people],
    ['pending', 'true', [5]], ['pending', 'false', []],
    ['', 'true', [3, 4, 5]], ['', 'false', [1, 2]],
  ]) {
    s.els['tenant-room'].value = room;
    s.els['tenant-residence'].value = residence;
    s.ctx.renderTenantRows();
    expect(wanted);
  }
  s.els['tenant-room'].value = '11'; s.els['tenant-residence'].value = ''; s.ctx.renderTenantRows(); expect([1, 2, 3]);
  s.els['tenant-residence'].value = 'true'; s.ctx.renderTenantRows(); expect([3]);
  s.els['tenant-room'].value = '0'; s.els['tenant-residence'].value = ''; s.ctx.renderTenantRows(); expect([]);
  s.els['tenant-room'].value = '22'; s.ctx.renderTenantRows(); expect([4]);
  s.els['tenant-residence'].value = 'false'; s.ctx.renderTenantRows(); expect([]);
});

test('Owner tenant keyword search declines stale responses, survives filters and reloads', async () => {
  const s = await screen();
  const expect = wanted => assert.deepEqual(s.shown(), wanted);
  await s.search('An'); expect([1, 3]);
  s.els['tenant-residence'].value = 'true'; s.ctx.renderTenantRows(); expect([3]);
  s.els['tenant-room'].value = 'pending'; s.ctx.renderTenantRows(); expect([]);
  s.els['tenant-room'].value = ''; s.els['tenant-residence'].value = ''; s.ctx.renderTenantRows(); expect([1, 3]);
  await s.ctx.loadTenants(); expect([1, 3]);
  await s.search('  '); expect(people);
  await s.search('zzz'); expect([]);
  assert.match(s.body.innerHTML, /Không có người dùng nào/);

  let release;
  const bridgeCall = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async (action, data) => action === 'KHACH_THUE_TIM_KIEM'
    ? new Promise(resolve => { release = () => resolve([{ id: 99, hoTen: 'Kết quả cũ' }]); }) : [];
  s.els['tenant-search'].value = 'cũ'; s.ctx.timKiemNguoiThue('cũ'); const stale = s.settle();
  s.els['tenant-search'].value = ''; s.ctx.timKiemNguoiThue(''); await s.settle(); expect(people);
  release(); await stale; expect(people);
  s.ctx.window.bridge.call = bridgeCall;
  await s.search('An'); expect([1, 3]);

  const failing = await screen({ searchFails: true });
  await failing.search('An');
  assert.deepEqual(failing.shown(), people);
  assert.match(failing.toasts.at(-1).message, /Mất kết nối/);
});

test('Owner tenant row selection refreshes footer and enables actions; filtering clears selection', async () => {
  const s = await screen();
  assert.ok(Object.values(s.buttons).every(b => b.disabled));
  s.click(1);
  assert.equal(s.ctx.selectedTenantId(), 1);
  assert.ok(Object.values(s.buttons).every(b => !b.disabled));
  assert.match(s.foot.innerHTML, /Chọn: An Một/);
  s.click(2);
  assert.equal(s.ctx.selectedTenantId(), 2);
  assert.match(s.foot.innerHTML, /Chọn: anh\) X/);
  s.els['tenant-residence'].value = 'true'; s.ctx.renderTenantRows();
  assert.equal(s.ctx.selectedTenantId(), null);
  assert.ok(Object.values(s.buttons).every(b => b.disabled));
  assert.match(s.foot.innerHTML, /Chọn: —/);
});

test('Owner tenant edit guards no selection before prefetch and toasts prefetch errors', async () => {
  const s = await screen();
  s.calls.length = 0;
  await s.ctx.editTenant(null);
  assert.equal(s.calls.length, 0);
  assert.match(s.toasts.at(-1).message, /chọn người thuê/);
  s.ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
  await s.ctx.editTenant(1);
  assert.deepEqual(s.toasts.at(-1), { message: 'Mất kết nối', kind: 'err' });
  assert.equal(s.modals.length, 0);
});

test('Owner tenant native filters and action SVGs retain labels and initial disabled semantics', () => {
  const tab = html.slice(html.indexOf('<div id="tab-khach_thue"'), html.indexOf('<!-- CONTRACTS -->'));
  const filter = tab.match(/<select[^>]*id="tenant-residence"[^>]*>([\s\S]*?)<\/select>/);
  assert.ok(filter, 'Missing native residence select');
  assert.deepEqual([...filter[1].matchAll(/value="([^"]*)"/g)].map(m => m[1]), ['', 'true', 'false']);
  assert.match(tab, /<label[^>]*for="tenant-residence"/);
  assert.match(tab.match(/<select[^>]*id="tenant-room"[^>]*>/)[0], /onchange="renderTenantRows\(\)"/);
  for (const [action, label] of [['add', 'Thêm'], ['edit', 'Sửa'], ['move', 'Chuyển phòng'], ['checkout', 'Trả phòng'], ['delete', 'Xóa hồ sơ']]) {
    const button = [...tab.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(m => m[0]).find(b => b.includes(`onclick="${action}Tenant(`));
    assert.ok(button, action);
    assert.match(button, /<svg[^>]*aria-hidden="true"/);
    assert.doesNotMatch(button, /class="fas/);
    assert.ok(button.includes(label));
    if (action !== 'add') { assert.match(button, /\bdisabled\b/); assert.ok(button.includes(`id="btn-${action}-tenant"`)); }
  }
});

test('Owner reload recomputes active server keyword matches after profile changes', async () => {
  const s = await screen();
  await s.search('An');
  assert.deepEqual(s.shown(), [1, 3]);
  const call = s.ctx.window.bridge.call;
  s.ctx.window.bridge.call = async (action, data) => action === 'KHACH_THUE_TIM_KIEM'
    ? [{ id: 2 }, { id: 3 }] : call(action, data);
  await s.ctx.loadTenants();
  assert.deepEqual(s.shown(), [2, 3]);
});

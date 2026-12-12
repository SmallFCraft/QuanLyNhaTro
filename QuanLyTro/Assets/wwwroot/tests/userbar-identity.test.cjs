const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');

const SHELLS = ['chutro', 'quanly', 'letan', 'nhanvien', 'congan', 'administrator'];

function node(className = '', text = '') {
  return {
    className, textContent: text, children: [], attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelector(sel) {
      const want = sel.slice(1);
      for (const c of this.children) {
        if (c.className.split(' ').includes(want)) return c;
        const hit = c.querySelector(sel);
        if (hit) return hit;
      }
      return null;
    },
    prepend(n) { this.children.unshift(n); },
    insertBefore(n, ref) { this.children.splice(this.children.indexOf(ref), 0, n); }
  };
}

function load(search, bar) {
  let ready;
  const body = node();
  if (bar) body.children.push(bar);
  const ctx = {
    URLSearchParams,
    window: { location: { search } },
    document: {
      addEventListener(type, fn) { if (type === 'DOMContentLoaded') ready = fn; },
      querySelector: sel => body.querySelector(sel),
      querySelectorAll: () => [],
      createElement: () => node()
    }
  };
  ctx.window.document = ctx.document;
  runInNewContext(read('shared/js/app-shell.js'), ctx);
  return { chrome: ctx.window.UIChrome, ready: () => ready && ready() };
}

test('initials lấy chữ đầu của họ và tên, an toàn với dấu và chuỗi rỗng', () => {
  const { chrome } = load('');
  assert.equal(chrome.initials('Nguyễn Văn An'), 'NA');
  assert.equal(chrome.initials('  an  '), 'A');
  assert.equal(chrome.initials('đỗ ánh'), 'ĐÁ');
  assert.equal(chrome.initials('Ánh Tràn'), 'ÁT');
  assert.equal(chrome.initials(''), '?');
  assert.equal(chrome.initials(null), '?');
});

test('periodLabel hiển thị kỳ theo tháng/năm có số 0 đứng đầu', () => {
  const { chrome } = load('');
  assert.equal(chrome.periodLabel(new Date(2026, 0, 5)), 'Kỳ 01/2026');
  assert.equal(chrome.periodLabel(new Date(2026, 11, 31)), 'Kỳ 12/2026');
});

test('decorateUserbar thêm chip kỳ và avatar từ ?u=, không nhân đôi khi gọi lại', () => {
  const bar = node('userbar-right');
  const name = node('user-name', 'Chủ trọ');
  const logout = node('icon-btn danger');
  bar.children.push(name, logout);
  const { chrome, ready } = load('?vai_tro=ChuTro&u=' + encodeURIComponent('Nguyễn Văn An'), bar);
  ready();
  chrome.decorateUserbar();
  const classes = bar.children.map(c => c.className);
  assert.deepEqual(classes, ['period-chip', 'user-avatar', 'user-name', 'icon-btn danger']);
  assert.equal(bar.children[1].textContent, 'NA');
  assert.equal(bar.children[1].attrs['aria-hidden'], 'true');
  assert.match(bar.children[0].textContent, /^Kỳ \d{2}\/\d{4}$/);
});

test('decorateUserbar dùng tên đang hiển thị khi không có ?u= và bỏ qua khi thiếu userbar', () => {
  const bar = node('userbar-right');
  bar.children.push(node('user-name', 'Lễ tân'));
  load('', bar).ready();
  assert.equal(bar.querySelector('.user-avatar').textContent, 'LT');
  assert.doesNotThrow(() => load('', null).ready());
});

test('cả 6 trang vai trò có user-name trong header và tải app-shell.js bản mới', () => {
  for (const shell of SHELLS) {
    const html = read(shell + '/index.html');
    const right = html.match(/<div class="userbar-right">([\s\S]*?)<\/header>/);
    assert.ok(right, shell + ': thiếu userbar-right');
    assert.match(right[1], /class="user-name"/, shell + ': thiếu user-name');
    const version = Number(html.match(/shared\/js\/app-shell\.js\?v=(\d+)"/)?.[1]);
    assert.ok(version >= 17, shell + ': chưa tăng phiên bản app-shell.js');
  }
  assert.match(read('congan/index.html'), /class="user-name" id="pname"/);
  const css = read('shared/css/base.css');
  assert.match(css, /\.user-avatar\s*\{/);
  assert.match(css, /\.period-chip\s*\{/);
  assert.match(css, /\.nav-badge:empty\s*\{\s*display:\s*none/);
});

// Nạp đúng script nội tuyến của trang Chủ trọ với DOM và bridge giả; DE_XUAT_LAY_TAT_CA trả state.rows.
async function landlordOverview(state) {
  const html = read('chutro/index.html');
  const src = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('async function loadLandlordProposals'));
  assert.ok(src, 'thiếu script tổng quan của Chủ trọ');
  const nodes = new Map();
  const el = () => ({ textContent: '', innerHTML: '', querySelectorAll: () => [], addEventListener() {} });
  let ready;
  const ctx = {
    esc: s => String(s ?? ''), fmtDate: () => '', fmtMoney: v => String(v),
    window: { AppTables: { get: () => null, rows: (_, options) => { options.onData({ summary: { pending: state.rows.filter(row => row.trangThai === 'ChoDuyet').length } }); } }, bridge: { call: async action => (action === 'DE_XUAT_LAY_TAT_CA' ? { data: state.rows.filter(row => row.trangThai === 'ChoDuyet'), summary: { pending: state.rows[0]?.soChoDuyet ?? state.rows.filter(row => row.trangThai === 'ChoDuyet').length } } : {}) } },
    document: {
      getElementById: id => (nodes.has(id) ? nodes.get(id) : nodes.set(id, el()).get(id)),
      querySelectorAll: () => [],
      addEventListener(type, fn) { if (type === 'DOMContentLoaded') ready = fn; }
    }
  };
  runInNewContext(src, ctx);
  const settle = () => new Promise(r => setTimeout(r, 20));
  ready(); // trang tải xong
  await settle();
  return {
    text: id => nodes.get(id)?.textContent,
    reloadProposals: async () => { await ctx.window.loadLandlordProposals(); }
  };
}

test('badge Đề xuất trên sidebar có số ngay khi tải trang và rỗng khi không còn chờ duyệt', async () => {
  assert.match(read('chutro/index.html'), /id="navPendingBadge"[^>]*><\/span>/, 'HTML không viết sẵn số 0');

  const state = { rows: [{ soChoDuyet: 3 }, { trangThai: 'DaDuyet' }] };
  const page = await landlordOverview(state);
  assert.equal(page.text('navPendingBadge'), '3');

  state.rows = [{ trangThai: 'DaDuyet' }];
  await page.reloadProposals();
  assert.equal(page.text('navPendingBadge'), '');
});

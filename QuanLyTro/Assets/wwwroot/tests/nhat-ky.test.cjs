const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const source = readFileSync(join(__dirname, '../chutro/js/nhat_ky.js'), 'utf8');

function journal(rows = []) {
  const els = new Map();
  const get = id => {
    if (!els.has(id)) els.set(id, { addEventListener(type, fn) { this[type] = fn; } });
    return els.get(id);
  };
  const document = {
    getElementById: get, addEventListener: (_, fn) => fn(),
    querySelectorAll: selector => selector === '#nhatKyBody tr' ? (get('nhatKyBody').innerHTML?.match(/<tr>/g) ?? []) : []
  };
  const window = { addEventListener() {}, bridge: { call: async (_, { start: offset, length: pageSize }) => ({
    rows: rows.slice(offset, offset + pageSize), total: rows.length, soInfo: rows.length
  }) } };
  const ctx = { window, document, esc: String, fmtDate: String, setTimeout, clearTimeout, setInterval, clearInterval };
  window.AppTables = require('./account-table-harness.cjs')(ctx);
  runInNewContext(source, ctx);
  return { ctx, get };
}

test('Bộ lọc tới server; tạm dừng không mất bộ lọc và không phát thêm request', async () => {
  const { ctx, get } = journal();
  const calls = [];
  ctx.window.bridge.call = async (_, query) => { calls.push(query); return { total: 0, rows: [] }; };
  for (const [key, val] of Object.entries({ tuNgay: '2026-12-01', denNgay: '2026-12-10', loai: 'request', clientIp: '::1', hanhDong: 'PHONG_LAY_TRONG_PUBLIC', ketQua: 'Thất bại' })) get(key).value = val;
  get('anDocNen').checked = true;
  await ctx.loadNhatKy(true);
  assert.equal(calls[0].table, true);
  assert.equal(calls[0].length, 25);
  assert.equal(calls[0].loai, 'request');
  assert.equal(calls[0].tuNgay, '2026-12-01');
  assert.equal(calls[0].denNgay, '2026-12-10');
  assert.equal(calls[0].clientIp, '::1');
  assert.equal(calls[0].hanhDong, 'PHONG_LAY_TRONG_PUBLIC');
  assert.equal(calls[0].ketQua, 'Thất bại');
  assert.equal(calls[0].anDocNen, true);
  get('nhatKyPause').click();
  await ctx.refreshNhatKyLive();
  assert.equal(calls.length, 1);
  get('nhatKyPause').click();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].clientIp, '::1');
});

test('Tổng quan chỉ dùng snapshot hiện tại; lỗi làm mới không để số cũ thành trạng thái đang chạy', async () => {
  const { ctx, get } = journal();
  ctx.window.bridge.call = async () => ({ rows: [], total: 0, soError: 2, mayChu: { congTcp: 4321, ipLan: '192.0.2.4', soKetNoi: 0, khoiDongLuc: '2026-12-10T08:00:00+07:00' } });
  await ctx.loadNhatKy();
  assert.equal(String(get('nkConnections').textContent), '0');
  assert.equal(String(get('nkPort').textContent), '4321');
  assert.equal(get('nkLan').textContent, '192.0.2.4');
  assert.match(get('nkDatabase').textContent, /Đã kết nối/);
  ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
  await ctx.loadNhatKy(false, true);
  assert.notEqual(String(get('nkConnections').textContent), '0');
  assert.doesNotMatch(get('nkDatabase').textContent, /Đã kết nối/);
  assert.match(get('nkStatus').textContent, /chưa xác minh|không xác minh/i);
});

test('Mở chi tiết khi đang chờ cập nhật không bị phản hồi nền đóng lại', async () => {
  const { ctx, get } = journal([{ noiDung: 'log-đang-đọc' }]);
  await ctx.loadNhatKy();
  const before = get('nhatKyBody').innerHTML;
  let resolve;
  ctx.window.bridge.call = () => new Promise(done => { resolve = done; });
  const pending = ctx.refreshNhatKyLive();
  ctx.document.querySelector = () => ({ open: true });
  resolve({ rows: [{ noiDung: 'log-mới' }], total: 2 });
  await pending;
  assert.equal(get('nhatKyBody').innerHTML, before);
});

test('Tạm dừng hoặc rời trang loại bỏ phản hồi đang chờ', async () => {
  for (const cancel of ['pause', 'leave']) {
    const { ctx, get } = journal([{ noiDung: 'trước' }]);
    await ctx.loadNhatKy();
    const before = get('nhatKyBody').innerHTML;
    let resolve;
    ctx.window.bridge.call = () => new Promise(done => { resolve = done; });
    const pending = ctx.loadNhatKy(false, true);
    if (cancel === 'pause') get('nhatKyPause').click();
    else { ctx.clearInterval = () => {}; ctx.stopNhatKyAutoRefresh(); }
    resolve({ rows: [{ noiDung: 'sau' }], total: 2 });
    await pending;
    assert.equal(get('nhatKyBody').innerHTML, before);
  }
});

test('Rời trang hủy tìm kiếm đang chờ debounce, không gửi request sau đăng xuất', async () => {
  const { ctx, get } = journal();
  const queued = new Map();
  let id = 0, calls = 0;
  ctx.setTimeout = fn => { queued.set(++id, fn); return id; };
  ctx.clearTimeout = key => queued.delete(key);
  ctx.clearInterval = () => {};
  ctx.window.bridge.call = async () => { calls++; return { rows: [], total: 0 }; };
  get('nhatKySearch').input({ target: { value: 'đang gõ' } });
  ctx.stopNhatKyAutoRefresh();
  for (const fn of queued.values()) fn();
  await new Promise(done => setImmediate(done));
  assert.equal(calls, 0);
});

test('Cập nhật nền không làm mất từ khóa vừa gõ', async () => {
  const { ctx, get } = journal();
  let callback;
  const queries = [];
  ctx.setTimeout = fn => { callback = fn; };
  ctx.clearTimeout = () => {};
  ctx.window.bridge.call = async (_, query) => { queries.push(query); return { rows: [], total: 0 }; };
  get('nhatKySearch').input({ target: { value: 'từ-khóa' } });
  await ctx.refreshNhatKyLive();
  callback();
  await new Promise(done => setImmediate(done));
  assert.equal(queries.at(-1).tuKhoa, 'từ-khóa');
});

test('Chi tiết chỉ giữ dữ liệu chưa tách cột, kể cả khi log không có server=', () => {
  const { ctx } = journal();
  const entry = { hanhDong: 'NHAT_KY_LAY', ketQua: 'OK', thoiGianMs: 4, clientIp: '127.0.0.1' };
  const row = e => ctx.nhatKyRow(e).match(/class="nhat-ky-content">([^<]*)</)[1];
  const raw = 'conn-1 | NHAT_KY_LAY | OK | 4 ms | request=abc | bytes=160 | client=127.0.0.1:60968';
  for (const noiDung of [raw, raw + ' | server=127.0.0.1:8888']) {
    assert.equal(row({ ...entry, noiDung }), 'conn-1 | request=abc | bytes=160');
  }
  assert.equal(row({ hanhDong: 'Client kết nối', clientIp: '::1', noiDung: 'conn-2 | Client kết nối | ::1' }), 'conn-2');
  assert.equal(row({ noiDung: 'Lỗi kết nối | 127.0.0.1:3306' }), 'Lỗi kết nối | 127.0.0.1:3306');
});

test('130 log chia trang 25 dòng; nền giữ trang và tải lại trang đầu', async () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ noiDung: `log-${i}` }));
  const { ctx, get } = journal(rows);
  await ctx.loadNhatKy(true);
  const table = ctx.window.AppTables.get(get('nhatKyBody'));
  const page = (count, first) => {
    const visible = [...get('nhatKyBody').innerHTML.matchAll(/class="nhat-ky-content">([^<]*)</g)];
    assert.equal(visible.length, count);
    assert.equal(visible[0][1], first);
  };
  page(25, 'log-0');
  await table.api.page(1).draw(); page(25, 'log-25');
  await ctx.refreshNhatKyLive(); page(25, 'log-25');
  await table.api.page(5).draw(); page(5, 'log-125');
  await ctx.loadNhatKy(true);
  rows.unshift({ noiDung: 'log-mới' });
  await ctx.refreshNhatKyLive(); page(25, 'log-mới');
  assert.equal(get('nhatKyFoot').textContent, '131 sự kiện');
});

test('Tải trang lỗi giữ dòng cũ và thử lại đúng trang', async () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ noiDung: `log-${i}` }));
  const { ctx, get } = journal(rows);
  await ctx.loadNhatKy(true);
  const call = ctx.window.bridge.call, table = ctx.window.AppTables.get(get('nhatKyBody'));
  ctx.window.bridge.call = async () => { throw new Error('Mất kết nối'); };
  await table.api.page(1).draw();
  assert.equal(get('nhatKyBody').tableError, 'Mất kết nối');
  assert.match(get('nhatKyBody').innerHTML, /log-0/);
  ctx.window.bridge.call = call;
  await ctx.loadNhatKy(false);
  assert.match(get('nhatKyBody').innerHTML, /class="nhat-ky-content">log-25</);
});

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

test('Bộ lọc nâng cao có lựa chọn Máy chủ và Thành công, nút bỏ lọc dùng được khi thu gọn', () => {
  const html = readFileSync(join(__dirname, '../administrator/index.html'), 'utf8');
  const form = html.split('<form id="nhatKyFilters"')[1].split('</form>')[0];
  assert.ok(form.split('id="loai"')[1].split('</select>')[0].includes('<option value="server">Máy chủ</option>'));
  assert.ok(form.split('id="ketQua"')[1].split('</select>')[0].includes('<option value="OK">Thành công</option>'));
  assert.ok(form.split('id="nhatKyAdvanced"')[0].includes('id="nhatKyClear"'));
});

test('Dòng lỗi desktop giữ nguyên 7 cột, nội dung chính và thông tin phụ đều sẵn cho giao diện hẹp', () => {
  const { ctx } = journal();
  const row = ctx.nhatKyRow({ taoLuc: '2026-12-14 08:00:01.000', mucDo: 'ERROR', loai: 'error', clientIp: '192.0.2.8', hanhDong: 'HOADON_TAO', ketQua: 'Thất bại', thoiGianMs: 14, noiDung: 'Kết nối dịch vụ thanh toán thất bại' });
  const cells = row.match(/<tr>([\s\S]*?)<\/tr>/)[1].match(/<td(?:\s[^>]*)?>[\s\S]*?<\/td>/g);
  assert.equal(cells.length, 7);
  assert.match(cells[0], /14\/12\/2026 08:00:01/);
  assert.match(cells[1], /class="nk-muc ERROR"/);
  assert.match(cells[6], /Kết nối dịch vụ thanh toán thất bại/);
  assert.match(cells[6], /HOADON_TAO · Thất bại/);
  assert.match(cells[6], /192\.0\.2\.8/);
  assert.match(cells[6], /summary>Chi tiết sự kiện/);
  assert.match(cells[6], /<dt>Địa chỉ IP client<\/dt><dd>192\.0\.2\.8<\/dd>/);
  assert.match(cells[6], /<dt>Hành động<\/dt><dd>HOADON_TAO<\/dd>/);
});

test('Thời gian sự kiện giữ giờ máy chủ thay vì múi giờ của trình duyệt', () => {
  const { ctx } = journal();
  ctx.fmtDate = () => '00/00/0000 00:00';
  const row = ctx.nhatKyRow({ taoLuc: '2026-12-14 08:00:01.234', mucDo: 'ERROR', noiDung: 'Lỗi mẫu' });
  assert.match(row, /08:00:01/);
  assert.doesNotMatch(row, /00:00:00/);
});

test('Mặc định mở Lỗi, khoảng ngày đã áp dụng vẫn có dấu hiệu khi thu gọn, Bỏ lọc xóa cả ngày', async () => {
  const { ctx, get } = journal();
  const queries = [];
  ctx.window.bridge.call = async (_, q) => { queries.push(q); return { rows: [], total: 0 }; };
  await ctx.loadNhatKy();
  assert.equal(queries[0].mucDo, 'ERROR');
  get('tuNgay').value = '2026-12-08';
  get('denNgay').value = '2026-12-10';
  get('nhatKySearch').value = '';
  get('nhatKyFilters').submit({ preventDefault() {} });
  await new Promise(done => setImmediate(done));
  assert.match(get('nhatKyToggle').textContent, /\(1\)/);
  await ctx.refreshNhatKyLive();
  assert.equal(queries.at(-1).denNgay, '2026-12-10');
  get('nhatKyClear').click();
  assert.equal(queries.at(-1).tuNgay, undefined);
  assert.equal(queries.at(-1).denNgay, undefined);
  assert.equal(queries.at(-1).mucDo, undefined);
});

test('Khi đọc giữ nguyên dòng dù tăng số sự kiện thường, lỗi cùng mili giây vẫn được báo', async () => {
  const { ctx, get } = journal();
  let errors = 1;
  ctx.window.bridge.call = async () => ({ rows: [{ noiDung: 'mẫu' }], total: 2, soLoiKhop: errors, loiMoiNhat: '08:00:00.001' });
  await ctx.loadNhatKy();
  ctx.document.querySelector = selector => selector.includes('details[open]') ? {} : null;
  await ctx.refreshNhatKyLive();
  assert.equal(get('nhatKyNew').hidden, true);
  errors++;
  await ctx.refreshNhatKyLive();
  assert.equal(get('nhatKyNew').hidden, false);
  get('nhatKyPause').click();
  const held = get('nhatKyBody').innerHTML;
  await ctx.refreshNhatKyLive();
  assert.equal(get('nhatKyBody').innerHTML, held);
});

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

test('Mỗi 5 giây hiện lỗi mới ở đầu bảng, giữ mức, từ khóa và bộ lọc đã áp dụng', async () => {
  const { ctx, get } = journal();
  let tick, interval;
  ctx.setInterval = (fn, ms) => { tick = fn; interval = ms; return 1; };
  ctx.startNhatKyAutoRefresh();
  assert.equal(interval, 5000);
  let count = 0;
  ctx.window.bridge.call = async (_, q) => {
    assert.equal(q.mucDo, 'ERROR');
    assert.equal(q.search, 'hoadon');
    assert.equal(q.loai, 'request');
    return { rows: [{ mucDo: 'ERROR', noiDung: `lỗi ${++count}` }], total: count, soError: count };
  };
  ctx.applyNhatKyFilter('ERROR');
  get('loai').value = 'request';
  get('nhatKySearch').value = 'hoadon';
  get('nhatKyFilters').submit({ preventDefault() {} });
  await new Promise(done => setImmediate(done));
  assert.match(get('nhatKyBody').innerHTML, /lỗi 1/);
  get('loai').value = 'auth'; // Chưa bấm Áp dụng.
  await tick();
  assert.match(get('nhatKyBody').innerHTML, /lỗi 2/);
  assert.match(get('nhatKyLive').textContent, /Đang theo dõi/);
  assert.equal(get('nhatKyNew').hidden, true);
});

test('Cuộn xuống: chỉ báo lỗi khớp, không vẽ lại; Xem trở về đầu và hiện lỗi', async () => {
  const { ctx, get } = journal();
  const pane = { scrollTop: 0 };
  const body = get('nhatKyBody');
  body.closest = selector => selector === '.legacy-panes' ? pane : null;
  let latest = '', errors = 0, count = 1;
  ctx.window.bridge.call = async (_, q) => ({
    rows: [{ mucDo: latest ? 'ERROR' : 'INFO', noiDung: latest || 'đang đọc' }],
    total: 1, soError: count, soLoiKhop: errors, loiMoiNhat: latest
  });
  await ctx.loadNhatKy();
  pane.scrollTop = 440;
  const before = body.innerHTML;
  count++;
  await ctx.refreshNhatKyLive();
  assert.equal(get('nhatKyNew').hidden, true, 'Lỗi ngoài bộ lọc không được báo');
  latest = '2026-12-11 08:00:02.000'; errors++;
  await ctx.refreshNhatKyLive();
  assert.equal(body.innerHTML, before);
  assert.equal(pane.scrollTop, 440);
  assert.equal(get('nhatKyNew').hidden, false);
  get('nhatKyNew').click();
  await new Promise(done => setImmediate(done));
  assert.equal(pane.scrollTop, 0);
  assert.match(body.innerHTML, /08:00:02/);
  assert.equal(get('nhatKyNew').hidden, true);
});

test('Mở chi tiết giữa lượt tải: vẫn báo lỗi mới, không thay dòng cho đến khi đóng', async () => {
  const { ctx, get } = journal();
  let open = false;
  ctx.document.querySelector = selector => selector.includes('details[open]') && open ? {} : null;
  let stamp = '08:00:00';
  ctx.window.bridge.call = async () => ({ rows: [{ mucDo: 'ERROR', noiDung: stamp }], total: 1, soLoiKhop: 1, loiMoiNhat: stamp });
  await ctx.loadNhatKy();
  stamp = '08:00:01';
  const pending = ctx.refreshNhatKyLive();
  open = true;
  await pending;
  await ctx.refreshNhatKyLive();
  assert.match(get('nhatKyBody').innerHTML, /08:00:00/);
  assert.equal(get('nhatKyNew').hidden, false);
  open = false;
  await ctx.refreshNhatKyLive();
  assert.match(get('nhatKyBody').innerHTML, /08:00:01/);
  assert.equal(get('nhatKyNew').hidden, true);
});

test('Đọc trang sau vẫn nhận báo lỗi và bấm Xem quay lại trang đầu', async () => {
  const { ctx, get } = journal();
  let n = 0;
  ctx.window.bridge.call = async (_, q) => ({ rows: [{ noiDung: q.start ? 'trang hai' : `đầu ${n}` }], total: 26, soLoiKhop: n, loiMoiNhat: n ? '08:00:00' : '' });
  await ctx.loadNhatKy();
  const table = ctx.window.AppTables.get(get('nhatKyBody'));
  await table.api.page(1).draw();
  n++;
  await ctx.refreshNhatKyLive();
  assert.match(get('nhatKyBody').innerHTML, /trang hai/);
  assert.equal(get('nhatKyNew').hidden, false);
  get('nhatKyNew').click();
  await new Promise(done => setImmediate(done));
  assert.match(get('nhatKyBody').innerHTML, /đầu 1/);
});

test('Tạm dừng bỏ qua cả lỗi trả về muộn, tiếp tục không đóng chi tiết', async () => {
  const { ctx, get } = journal([{ noiDung: 'đang đọc' }]);
  await ctx.loadNhatKy();
  let fail;
  ctx.window.bridge.call = () => new Promise((_, reject) => { fail = reject; });
  const pending = ctx.refreshNhatKyLive();
  get('nhatKyPause').click();
  fail(new Error('phản hồi quá hạn'));
  await pending;
  assert.match(get('nhatKyLive').textContent, /tạm dừng/i);
  assert.equal(get('nhatKyBody').tableError, '');
  ctx.document.querySelector = () => ({ open: true });
  ctx.window.bridge.call = async () => ({ rows: [{ noiDung: 'mới' }], total: 1, soError: 1 });
  get('nhatKyPause').click();
  await new Promise(done => setImmediate(done));
  assert.match(get('nhatKyBody').innerHTML, /đang đọc/);
  assert.equal(get('nhatKyNew').hidden, false);
  ctx.stopNhatKyAutoRefresh();
  assert.equal(get('nhatKyNew').hidden, true);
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
  assert.equal(table.api.page.info().recordsDisplay, 131);
  assert.equal(get('nhatKyFoot').textContent, undefined, 'Không ghi thêm tổng sự kiện dưới phân trang');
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

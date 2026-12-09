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
  const window = { addEventListener() {}, bridge: { call: async (_, { offset, pageSize }) => ({
    rows: rows.slice(offset, offset + pageSize), total: rows.length, soInfo: rows.length
  }) } };
  const ctx = { window, document, esc: String, fmtDate: String };
  runInNewContext(source, ctx);
  return { ctx, get };
}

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

test('130 log chia 50/50/30; trang đầu vẫn cập nhật khi đã đủ 50 dòng', async () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ noiDung: `log-${i}` }));
  const { ctx, get } = journal(rows);
  const actions = id => get(id).click();
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const page = (n, count, first) => {
    assert.equal(get('nhatKyPageInfo').textContent, `Trang ${n}/3`);
    const visible = [...get('nhatKyBody').innerHTML.matchAll(/class="nhat-ky-content">([^<]*)</g)];
    assert.equal(visible.length, count);
    assert.equal(visible[0][1], first);
  };
  await ctx.loadNhatKy(true);
  page(1, 50, 'log-0');
  actions('nhatKyNext'); await settle(); page(2, 50, 'log-50');
  await ctx.refreshNhatKyLive(); page(2, 50, 'log-50');
  actions('nhatKyNext'); await settle(); page(3, 30, 'log-100');
  assert.equal(get('nhatKyNext').disabled, true);
  actions('nhatKyPrev'); await settle(); page(2, 50, 'log-50');
  await ctx.loadNhatKy(true);
  rows.unshift({ noiDung: 'log-mới' });
  await ctx.refreshNhatKyLive(); page(1, 50, 'log-mới');
  assert.equal(get('nhatKyFoot').textContent, '1–50 / 131 sự kiện');
});

test('Tải trang lỗi vẫn giữ điều hướng và cho thử lại đúng trang', async () => {
  const rows = Array.from({ length: 130 }, (_, i) => ({ noiDung: `log-${i}` }));
  const { ctx, get } = journal(rows);
  await ctx.loadNhatKy(true);
  const call = ctx.window.bridge.call;
  ctx.window.bridge.call = async () => { throw new Error('Mất kết nối'); };
  get('nhatKyNext').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(get('nhatKyBody').innerHTML, /Mất kết nối/);
  assert.equal(get('nhatKyPager').hidden, false);
  assert.equal(get('nhatKyPageInfo').textContent, 'Trang 2/3');
  assert.equal(get('nhatKyPrev').disabled, false);
  const retry = get('nhatKyBody').innerHTML.match(/<button[^>]+onclick="([^"]+)"/);
  assert.ok(retry, 'Trang lỗi cần nút thử lại');
  ctx.window.bridge.call = call;
  await runInNewContext(retry[1], ctx);
  assert.match(get('nhatKyBody').innerHTML, /class="nhat-ky-content">log-50</);
  assert.equal(get('nhatKyFoot').textContent, '51–100 / 130 sự kiện');
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('tenant incidents use paged scoped action and keep escaped results without write controls', async () => {
  let options, reloads = 0;
  const body = {};
  const ctx = { window: { AppTables: { get: () => null, rows: (_, config) => { options = config; return {}; } },
      bridge: { call: () => { throw new Error('screen must not fetch all incidents'); } } },
    document: { addEventListener() {}, getElementById: () => body },
    esc: value => String(value ?? '').replaceAll('<', '&lt;').replaceAll('>', '&gt;') };
  runInNewContext(readFileSync(join(__dirname, '../khachthue/js/khach_thue.js'), 'utf8'), ctx);
  await ctx.loadTenantIncidents();
  assert.ok(options);
  assert.equal(options.action, 'SU_CO_LAY_THEO_KHU');
  assert.deepEqual(Array.from(options.keys), ['soPhong', 'moTa', 'mucDo', 'trangThai', 'taoLuc', '']);
  const html = options.row({ soPhong: 'T101', mucDo: 'Cao', trangThai: 'DaXuLy', ketQua: '<fixed>', xuLyXongLuc: '2026-12-11', moTa: '<img>' });
  assert.match(html, /Đã xử lý/);
  assert.match(html, /&lt;fixed&gt;/);
  assert.match(html, /Hoàn tất: 2026-12-11/);
  assert.doesNotMatch(html, /<img>|onclick=/);
  ctx.window.AppTables.get = () => ({ reload: () => { reloads++; } });
  await ctx.loadTenantIncidents();
  assert.equal(reloads, 1);
});

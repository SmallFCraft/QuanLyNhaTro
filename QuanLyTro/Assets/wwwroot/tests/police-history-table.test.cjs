const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('police history does not show a stale total or ten-row preview limit', () => {
  const html = readFileSync(join(__dirname, '../congan/index.html'), 'utf8');
  const pane = html.split('id="ptab-history"')[1].split('</main>')[0];
  assert.doesNotMatch(pane, /Tổng: 0 bản ghi|Xem trước 10 dòng/);
});

test('Bộ lọc lịch sử có tên nhóm nhưng không thêm dòng nhãn như biểu mẫu Nhật ký', () => {
  const police = readFileSync(join(__dirname, '../congan/index.html'), 'utf8');
  const range = police.split('id="ptab-history"')[1].split('</fieldset>')[0];
  assert.match(range, /<fieldset[^>]*data-date-range[^>]*aria-label="Khoảng ngày biến động"/);
  assert.doesNotMatch(range, /<legend/);
  assert.match(range, /id="p-from"[\s\S]+id="p-to"/);
  assert.match(readFileSync(join(__dirname, '../administrator/index.html'), 'utf8'), /<legend>Khoảng ngày \(giờ máy chủ\)<\/legend>/);
});

test('police history mounts SQL paging while CSV retains the same filters without paging', async () => {
  const fields = { 'p-from': { value: '2026-12-01' }, 'p-to': { value: '2026-12-10' }, 'p-hist-room': { value: '101' }, 'p-hist-type': { value: 'TraPhong' } };
  const calls = [];
  let options;
  const body = {};
  const window = { bridge: { call: async (action, params) => { calls.push({ action, params }); return []; } },
    AppTables: { get: () => null, rows: (_, config) => { options = config; return {}; }, bind() {} } };
  const ctx = { window, document: { getElementById: id => fields[id], querySelector: selector => selector.endsWith('tbody') ? body : null, createElement: () => ({ click() {} }) },
    esc: value => String(value ?? '').replaceAll('<', '&lt;'), fmtDateOnly: value => value, Blob: class {}, URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} }, toast() {}, alertDialog() {} };
  runInNewContext(readFileSync(join(__dirname, '../congan/js/history.js'), 'utf8'), ctx);
  await ctx.loadHistory();
  assert.ok(options, 'mount the shared paged adapter');
  assert.equal(options.action, 'LICH_SU_CU_TRU_LAY');
  assert.notEqual(options.search, false, 'history needs shared search because its external toolbar only has filters');
  assert.equal(options.keys.length, 6);
  assert.equal(calls.length, 0, 'no full-list request on screen load');
  const html = options.row({ hoTen: '<unsafe>', loaiBienDong: 'TraPhong', ngayBienDong: '2026-12-01' });
  assert.match(html, /Trả phòng/);
  assert.match(html, /&lt;unsafe>/);
  await ctx.exportHistory();
  assert.equal(calls.length, 1);
  assert.equal(JSON.stringify(calls[0].params), JSON.stringify(options.filters()));
  assert.equal(calls[0].params.table, undefined);
  fields['p-from'].value = '';
  fields['p-to'].value = '';
  assert.equal(options.filters().from, '');
  assert.equal(options.filters().to, '');
  fields['p-to'].value = '2026-12-10';
  assert.equal(options.filters().from, '');
  await ctx.exportHistory();
  assert.equal(calls[1].params.from, '');
  assert.equal(calls[1].params.to, '2026-12-10');
});

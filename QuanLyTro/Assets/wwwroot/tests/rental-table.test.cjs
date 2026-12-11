const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('Tiếp nhận dùng trang 25 lịch và metadata hợp đồng cùng trang, không tải cả kho hợp đồng', async () => {
  const calls = [], host = { dataset: { role: 'ChuTro' }, innerHTML: '' };
  const ctx = { document: { getElementById: () => host, addEventListener() {} },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data });
      if (action !== 'DAT_LICH_LAY') throw Error('Không được tải cả danh sách phụ');
      return { recordsTotal: 57, recordsFiltered: 57, data: [{ datLichId: 26, hopDongId: 7,
        hopDongTrangThai: 'ChoNhanPhong', tienCoc: 100, cocDaThu: false,
        phienBanDieuKhoan: 3, tinhTrangDongThuan: 'ChoXacNhanCoc' }] };
    } } }, esc: s => String(s ?? ''), fmtDate: String };
  const body = require('./rental-table-harness.cjs')(ctx, host);
  runInNewContext(readFileSync(join(__dirname, '../shared/js/rental-workflow.js'), 'utf8'), ctx);
  await ctx.window.RentalWorkflow.load();
  await ctx.window.AppTables.get(body)?.ready;
  assert.equal(calls[0].data?.table, true);
  assert.equal(calls[0].data.length, 25);
  assert.match(body.innerHTML, /Chờ xác nhận tiền cọc/);
  assert.match(body.innerHTML, /Điều khoản v3/);
  assert.match(body.innerHTML, /data-rental="deposit"/);
  assert.match(body.innerHTML, /data-rental="code"[^>]* disabled/);
  await ctx.window.AppTables.get(body).api.page(1).draw();
  assert.equal(calls.at(-1).data.start, 25);
  await ctx.window.RentalWorkflow.load();
  assert.equal(calls.at(-1).data.start, 25);
  assert.ok(calls.every(c => c.action === 'DAT_LICH_LAY'));
});

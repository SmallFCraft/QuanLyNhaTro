const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('Lịch sử hóa đơn tải 25 dòng và đổi trang không thay kỳ thanh toán', async () => {
  const body = { innerHTML: '' }, calls = [];
  const latest = { id: 99, kyCuoc: '2026-12', tongTien: 100, trangThai: 'ChuaThu' };
  const older = { id: 12, kyCuoc: '2026-01', tongTien: 50, trangThai: 'DaThu' };
  const ctx = { document: { addEventListener() {}, getElementById: id => id === 'tenant-history-body' ? body : null },
    window: { bridge: { call: async (action, params) => {
      calls.push({ action, params });
      return { recordsTotal: 57, recordsFiltered: 57, data: [older] };
    } } }, esc: String, fmtMoney: String, fmtDate: String, fmtKyCuoc: String };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  runInNewContext(readFileSync(join(__dirname, '../khachthue/js/khach_thue.js'), 'utf8'), ctx);
  runInNewContext(`tenantLatestInvoice = ${JSON.stringify(latest)}; currentTenantInvoices = [tenantLatestInvoice];`, ctx);
  ctx.renderTenantHistory([latest]);
  await ctx.window.AppTables.get(body)?.ready;
  assert.equal(calls[0]?.params.table, true);
  assert.equal(calls[0].params.length, 25);
  await ctx.window.AppTables.get(body).api.page(1).draw();
  assert.equal(calls.at(-1).params.start, 25);
  assert.match(body.innerHTML, /showInvoiceDetail\(12\)/);
  assert.equal(runInNewContext('tenantLatestInvoice.id', ctx), 99);
  assert.equal(runInNewContext('currentTenantInvoices[0].id', ctx), 99);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('Lịch sử hóa đơn tải 25 dòng và đổi trang không thay kỳ thanh toán', async () => {
  const body = { innerHTML: '' }, calls = [];
  const latest = { id: 99, kyCuoc: '2026-12', tongTien: 100, trangThai: 'ChuaThu' };
  const older = { id: 12, kyCuoc: '2026-01', tongTien: 50, trangThai: 'DaThu' };
  const els = { 'tenant-history-chart': { innerHTML: '' }, 'tenant-history-scope': { textContent: '' } };
  const ctx = { document: { addEventListener() {}, getElementById: id => id === 'tenant-history-body' ? body : (els[id] || null) },
    window: { bridge: { call: async (action, params) => {
      calls.push({ action, params });
      return { recordsTotal: 57, recordsFiltered: 57, data: [older] };
    } } }, esc: String, fmtMoney: String, fmtDate: String, fmtKyCuoc: v => String(v) };
  runInNewContext(readFileSync(join(__dirname, '../shared/js/charts.js'), 'utf8'), ctx);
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
  assert.match(els['tenant-history-chart'].innerHTML, /01\/2026 — Đã thanh toán: 50 đ/);
  assert.equal(els['tenant-history-scope'].textContent, '1 kỳ đang hiển thị');
  assert.equal(runInNewContext('tenantLatestInvoice.id', ctx), 99);
  assert.equal(runInNewContext('currentTenantInvoices[0].id', ctx), 99);
  const previousChart = els['tenant-history-chart'].innerHTML;
  ctx.window.bridge.call = async () => { throw Error('Mất kết nối'); };
  await ctx.window.AppTables.get(body).refresh();
  assert.match(body.innerHTML, /showInvoiceDetail\(12\)/);
  assert.equal(els['tenant-history-chart'].innerHTML, previousChart);
  assert.match(els['tenant-history-scope'].textContent, /lần tải trước/);
});

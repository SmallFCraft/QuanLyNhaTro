const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('police filters distinguish rooms with the same number in different sites', async () => {
  for (const [file, render, prefix] of [['citizens', 'renderCitizens', 'p'], ['residence', 'renderResidence', 'p-res']]) {
    let options;
    const fields = { [`${prefix}-room-filter`]: { value: '12' }, [`${prefix}-status-filter`]: { value: 'all' } };
    const records = [{ phongId: 11, soPhong: '101', hoTen: 'Site A' }, { phongId: 12, soPhong: '101', hoTen: 'Site B' }];
    const captured = {};
    const ctx = { document: { getElementById: id => fields[id], querySelector: () => ({}),
      createElement: () => ({ click() {} }), body: { appendChild() {}, removeChild() {} } },
      window: { AppTables: { get: () => null, bind() {}, rows: (_, config) => { options = config; return {}; } },
        bridge: { call: async () => records } },
      renderPoliceKpis() {}, policeContractLabel: () => '', fmtDateOnly: () => '', esc: String,
      Blob: class { constructor(parts) { captured.csv = parts.join(''); } }, URL: { createObjectURL: () => '', revokeObjectURL() {} }, toast() {}, alertDialog() {} };
    runInNewContext(readFileSync(join(__dirname, `../congan/js/${file}.js`), 'utf8'), ctx);
    ctx[render]();
    assert.equal(options.filters().phongId, 12);
    await ctx[file === 'citizens' ? 'exportCitizens' : 'exportResidence']();
    assert.match(captured.csv, /Site B/);
    assert.doesNotMatch(captured.csv, /Site A/);
  }
});

for (const [file, render, exportName, prefix, columns] of [
  ['citizens', 'renderCitizens', 'exportCitizens', 'p', 8],
  ['residence', 'renderResidence', 'exportResidence', 'p-res', 9],
]) {
  test(`${file} pages on screen and exports every matching resident, including co-residents`, async () => {
    let options;
    const requests = [], captured = {};
    const fields = { [`${prefix}-room-filter`]: { value: 'P101' }, [`${prefix}-status-filter`]: { value: 'unregistered' }, 'p-search': { value: 'Guest' } };
    const records = Array.from({ length: 31 }, (_, i) => ({ id: -i - 1, hoTen: `Guest ${i + 1}`, cccd: '000000000001', soPhong: 'P101', daDangKyTamTru: false, laNguoiDaiDien: false }));
    records.push({ hoTen: 'Other', soPhong: 'P102', daDangKyTamTru: false });
    const ctx = { document: { addEventListener() {}, getElementById: id => fields[id], querySelector: () => ({}),
      createElement: () => ({ click() {} }), body: { appendChild() {}, removeChild() {} } },
      window: { bridge: { call: async (action, params) => { requests.push({ action, params }); return records; } },
        AppTables: { get: () => null, rows: (_, config) => { options = config; return {}; }, bind() {} } },
      esc: value => String(value ?? '').replaceAll('<', '&lt;'), fmtDateOnly: value => value ?? '',
      policeContractLabel: () => 'Đang hiệu lực', renderPoliceKpis() {}, policeCache: records,
      Blob: class { constructor(parts) { captured.csv = parts.join(''); } },
      URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} }, toast() {}, alertDialog() {} };
    runInNewContext(readFileSync(join(__dirname, `../congan/js/${file}.js`), 'utf8'), ctx);
    ctx[render]();
    assert.ok(options, 'screen must mount the shared server-side adapter');
    assert.equal(requests.length, 0, 'screen must not fetch all residents');
    assert.equal(options.action, 'XUAT_HO_SO_TAM_TRU');
    assert.equal(options.search === false, file === 'citizens', 'only citizens has an external search field');
    assert.equal(options.keys.length, columns);
    const filters = options.filters();
    assert.equal(filters.room, 'P101');
    assert.equal(filters.tamTru, false);
    if (file === 'citizens') assert.equal(filters.search, 'guest');
    assert.match(options.row({ hoTen: '<Guest>', laNguoiDaiDien: false }), /&lt;Guest>[\s\S]*Người ở cùng/);
    await ctx[exportName]();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].action, 'XUAT_HO_SO_TAM_TRU');
    assert.equal(requests[0].params.table, undefined, 'export is not restricted to the current page');
    assert.match(captured.csv, /Guest 31/);
    assert.doesNotMatch(captured.csv, /Other/);
    ctx.window.bridge.call = async () => { throw new Error('Mất kết nối'); };
    let error;
    ctx.alertDialog = message => { error = message; };
    await ctx[exportName]();
    assert.equal(error, 'Mất kết nối');
  });
}

test('residence keeps the original filters and export next to the table search across reloads', () => {
  const tools = {}, row = [];
  const search = { after(node) { row.push(node); } };
  let handle;
  const ctx = {
    document: {
      getElementById: id => id === 'residence-tools' ? tools : null,
      querySelector: selector => selector === '#ptab-residence .dt-search' ? search : {},
    },
    window: { AppTables: { get: () => handle, rows: () => (handle = { reload() {} }), bind() {} } },
  };
  runInNewContext(readFileSync(join(__dirname, '../congan/js/residence.js'), 'utf8'), ctx);
  ctx.renderResidence();
  ctx.renderResidence();
  assert.equal(row.length, 1);
  assert.equal(row[0], tools);
});

test('police periodic refresh keeps room totals and the current page', async () => {
  let initialize, refresh;
  const fields = { ptitle: { textContent: '' } };
  const handle = { refresh() {} };
  const ctx = { document: { addEventListener: (_, fn) => { initialize = fn; }, getElementById: id => fields[id],
      querySelectorAll: () => [], querySelector: () => ({}) },
    window: { location: { search: '' }, AppTables: { get: () => handle }, bridge: { call: async () => [{ soPhong: 'P101', soNguoiToiDa:2 }] } },
    URLSearchParams, esc: String, startAutoRefresh: fn => { refresh = fn; }, renderCitizens() {}, renderResidence() {}, toast() {} };
  runInNewContext(readFileSync(join(__dirname, '../congan/js/main.js'), 'utf8'), ctx);
  initialize();
  await ctx.loadPoliceTab('citizens');
  await refresh();
  ctx.renderPoliceKpis({ total: 57, registered: 29 });
  fields['kpi-rooms'] = { textContent: '' };
  ctx.renderPoliceKpis({ total: 57, registered: 29 });
  assert.equal(fields['kpi-rooms'].textContent, 1);
});

test('police shell does not preload the full residence report to open a tab', async () => {
  const calls = [];
  const ctx = { document: { addEventListener() {}, getElementById: () => ({ value: '', textContent: '' }), querySelectorAll: () => [] },
    window: { bridge: { call: async action => { calls.push(action); return []; } } },
    renderCitizens() {}, renderResidence() {}, loadHistory() {}, toast() {} };
  runInNewContext(readFileSync(join(__dirname, '../congan/js/main.js'), 'utf8'), ctx);
  await ctx.loadPoliceTab('citizens');
  assert.deepEqual(calls, ['PHONG_LAY_TAT_CA']);
});

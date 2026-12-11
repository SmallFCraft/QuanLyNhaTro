const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('owner incidents load paged SQL through shared adapter and bind filters', async () => {
  const calls = [], bindings = [];
  let options;
  const elements = { 'incident-body': {}, 'incident-khu': { value: '', innerHTML: '' }, 'incident-trangthai': { value: 'Moi' }, 'incident-search': { value: 'water' } };
  const window = { bridge: { call: async (action, data) => { calls.push({ action, data }); return action === 'KHU_TRO_LAY_TAT_CA' ? [] : []; } },
    AppTables: { get: () => null, rows: (body, config) => { options = config; return { reload() {} }; }, bind: (handle, selectors) => bindings.push(selectors) } };
  const ctx = { window, document: { body: { dataset: { role: 'ChuTro' } }, getElementById: id => elements[id], addEventListener() {} }, fmtDate: value => value, toast() {} };
  runInNewContext(readFileSync(join(__dirname, '../chutro/js/su_co.js'), 'utf8'), ctx);
  await window.loadIncidents();
  assert.ok(options, 'the list must mount the shared adapter');
  assert.equal(options.action, 'SU_CO_LAY_THEO_KHU');
  assert.equal(options.filters().search, 'water');
  assert.equal(options.filters().trangThai, 'Moi');
  assert.equal(options.keys.length, 7);
  assert.equal(bindings.length, 1);
  assert.equal(calls.filter(x => x.action === 'SU_CO_LAY_THEO_KHU').length, 0, 'no legacy full-fetch request');
  const html = options.row({ id: 1, moTa: '<unsafe>', trangThai: 'Moi', mucDo: 'KhanCap' });
  assert.match(html, /&lt;unsafe&gt;/);
  assert.doesNotMatch(html, /onclick=/, 'owner remains read-only');
});

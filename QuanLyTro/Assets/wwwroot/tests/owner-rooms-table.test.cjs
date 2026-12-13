const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const source = readFileSync(join(__dirname, '../chutro/js/phong.js'), 'utf8');

test('room rows preserve contract warnings and owner read-only view', () => {
  const ctx = { document: { addEventListener() {}, body: { dataset: { role: 'ChuTro' } } }, esc: String, fmtMoney: String };
  runInNewContext(source, ctx);
  const base = { id: 1, soPhong: '101', soNguoiHienTai: 1, trangThai: 'DaThue' };
  assert.match(ctx.roomRow({ ...base, hopDongTrangThai: 'ChoNhanPhong' }), /Chờ nhận phòng/);
  assert.match(ctx.roomRow(base), /Cần kiểm tra hợp đồng/);
  assert.doesNotMatch(ctx.roomRow({ ...base, hopDongTrangThai: 'HieuLuc' }), /Cần kiểm tra hợp đồng|editRoom|onclick=/);
});

test('owner room shortcuts cannot open mutation forms', () => {
  let keydown, mutations = 0;
  const ctx = { document: { body: { dataset: { role: 'ChuTro' } },
    addEventListener: (_, handler) => { keydown = handler; },
    getElementById: () => ({ hidden: false }), querySelector: () => null } };
  runInNewContext(source, ctx);
  ctx.addRoom = ctx.editSelectedRoom = () => { mutations++; };
  for (const key of ['F1', 'F2']) keydown({ key, preventDefault() {} });
  assert.equal(mutations, 0);
  ctx.document.body.dataset.role = 'QuanLy';
  for (const key of ['F1', 'F2']) keydown({ key, preventDefault() {} });
  assert.equal(mutations, 2);
});

test('site groups load only when opened and keep independent room filters and pages', async () => {
  const groups = [];
  const handles = new Map();
  const host = { children: groups, append: group => groups.push(group) };
  const fields = { 'room-groups': host, 'room-groups-status': {}, 'room-search': { value: '101' }, 'room-trang_thai': { value: 'DaThue' } };
  const sites = [{ id: 7, tenKhuTro: 'Khu <A>', diaChi: 'A' }, { id: 8, tenKhuTro: 'Khu B', diaChi: 'B' }];
  const calls = [];
  const ctx = { document: { body: { dataset: { role: 'ChuTro' } }, addEventListener() {}, getElementById: id => fields[id],
    querySelector: () => null, createElement: () => {
      const body = {}, count = { setAttribute() {} };
      return { dataset: {}, open: false, addEventListener(type, fn) { this[type] = fn; },
        querySelector: selector => selector === 'tbody' ? body : count, remove() { groups.splice(groups.indexOf(this), 1); } };
    } },
    window: { bridge: { call: async action => { calls.push(action); return sites; } }, AppTables: {
      get: body => handles.get(body), bind() {}, rows: (body, options) => {
        const handle = { options, page: 0, refreshes: 0, reloads: 0, refresh() { this.refreshes++; }, reload() { this.page = 0; this.reloads++; }, destroy() { handles.delete(body); } };
        handles.set(body, handle); return handle;
      } } }, esc: value => String(value ?? '').replaceAll('<', '&lt;'), fmtMoney: String, toast() {} };
  runInNewContext(source, ctx);
  await ctx.loadRooms();
  assert.equal(groups.length, 2);
  assert.equal(handles.size, 0, 'closed groups do not fetch room pages');
  assert.deepEqual(calls, ['KHU_TRO_LAY_TAT_CA']);
  assert.match(groups[0].innerHTML, /Khu &lt;A>/);
  groups[0].open = true; groups[0].toggle();
  groups[1].open = true; groups[1].toggle();
  const [a, b] = [...handles.values()];
  assert.equal(a.options.filters().khuTroId, 7);
  assert.equal(b.options.filters().khuTroId, 8);
  assert.equal(a.options.filters().search, '101');
  assert.equal(a.options.filters().trangThai, 'DaThue');
  assert.equal(a.options.keys.length, 6);
  assert.doesNotMatch(a.options.row({ id: 1, tenKhuTro: 'NOT IN ROW', soPhong: '101', soNguoiToiDa: 2 }), /NOT IN ROW|editRoom|onclick=/);
  a.page = 2; b.page = 1;
  await ctx.loadRooms();
  assert.equal(groups.length, 2); assert.equal(a.page, 2); assert.equal(b.page, 1);
  fields['room-search'].value = '102'; ctx.renderRooms();
  assert.equal(a.page, 0); assert.equal(b.page, 0);
  assert.equal(a.options.filters().search, '102');
  assert.equal(a.reloads, 1); assert.equal(b.reloads, 1);
});

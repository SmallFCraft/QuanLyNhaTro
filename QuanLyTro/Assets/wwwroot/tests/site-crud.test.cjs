const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const source = readFileSync(join(root, 'chutro/js/tai_khoan.js'), 'utf8');

function screen(accounts = []) {
  const body = {};
  const calls = [], notices = [];
  let form, confirmed = true;
  const sites = [{ id: 4, tenKhuTro: 'Khu <A>', diaChi: 'Đà Nẵng', biNgungHoatDong: false }];
  const ctx = {
    document: { addEventListener() {}, getElementById: id => id === 'site-assignment-body' ? body : null },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data: structuredClone(data) });
      if (action === 'KHU_TRO_LAY_TAT_CA') return data?.table ? { data: sites, recordsTotal: sites.length, recordsFiltered: sites.length } : sites;
      if (action === 'TAI_KHOAN_LAY_TAT_CA') return accounts;
      if (action === 'KHU_TRO_XOA' && data.khuTroId === 4) throw new Error('Khu trọ còn phòng, không thể xóa.');
      return { ok: true };
    } } },
    escapeHtml: value => String(value ?? '').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    openModal: options => { form = options; },
    confirmDialog: async () => confirmed,
    toast: message => notices.push(message)
  };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  runInNewContext(source, ctx);
  const load = ctx.loadSiteAssignments;
  ctx.loadSiteAssignments = async () => { await load(); await ctx.window.AppTables.get(body)?.ready; };
  return { ctx, body, calls, notices, form: () => form, confirm: value => { confirmed = value; } };
}

test('Khu trọ có tạo/sửa/xóa, gửi đúng action và id, mở form không ghi dữ liệu', async () => {
  const s = screen();
  await s.ctx.loadSiteAssignments();
  assert.equal(s.calls.find(c => c.action === 'KHU_TRO_LAY_TAT_CA').data.table, true);
  assert.match(s.body.innerHTML, /editSite\(4\)/);
  assert.match(s.body.innerHTML, /deleteSite\(4,/);
  s.ctx.editSite();
  assert.equal(s.calls.filter(c => c.action === 'KHU_TRO_THEM').length, 0);
  await assert.rejects(s.form().onSubmit({ tenKhuTro: '  ', diaChi: 'Đà Nẵng' }), /tên khu|Tên khu/);
  await s.form().onSubmit({ tenKhuTro: ' Khu mới ', diaChi: ' Đà Nẵng ' });
  assert.deepEqual(s.calls.find(c => c.action === 'KHU_TRO_THEM').data, { tenKhuTro: 'Khu mới', diaChi: 'Đà Nẵng' });
  s.ctx.editSite(4);
  assert.equal(s.form().fields[0].value, 'Khu <A>');
  await s.form().onSubmit({ tenKhuTro: 'Khu A mới', diaChi: 'Địa chỉ mới' });
  assert.deepEqual(s.calls.find(c => c.action === 'KHU_TRO_CAP_NHAT').data, { khuTroId: 4, tenKhuTro: 'Khu A mới', diaChi: 'Địa chỉ mới' });
});

test('Quản lý ở khu ngoài trang hiện tại không bị ghi thành chưa phân công', async () => {
  const s = screen([{ id: 9, tenDangNhap: 'manager', hoTen: 'Manager', vaiTro: 'QuanLy', khuTroId: 99 }]);
  await s.ctx.loadSiteAssignments();
  s.ctx.assignSiteManager(4);
  assert.doesNotMatch(s.form().fields[0].options[1].label, /Chưa được gán khu/);
  assert.match(s.form().fields[0].options[1].label, /99/);
});

test('Xóa khu cần xác nhận và giữ danh sách khi máy chủ từ chối khu còn phòng', async () => {
  const s = screen();
  await s.ctx.loadSiteAssignments();
  const html = s.body.innerHTML;
  s.confirm(false);
  await s.ctx.deleteSite(4);
  assert.equal(s.calls.some(c => c.action === 'KHU_TRO_XOA'), false);
  s.confirm(true);
  await s.ctx.deleteSite(4);
  assert.deepEqual(s.calls.find(c => c.action === 'KHU_TRO_XOA').data, { khuTroId: 4 });
  assert.match(s.notices.join(' '), /còn phòng/);
  assert.equal(s.body.innerHTML, html);
});

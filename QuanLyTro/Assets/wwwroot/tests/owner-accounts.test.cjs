const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const source = readFileSync(join(root, 'chutro/js/tai_khoan.js'), 'utf8');

function screen() {
  const els = { 'account-body': { innerHTML: '' }, 'account-count': {}, 'account-search': { value: '' } };
  const ctx = { document: { addEventListener() {}, getElementById: id => els[id] ?? null },
    window: { bridge: { call: async action => action === 'TAI_KHOAN_LAY_TAT_CA' ? [
      { id: 1, vaiTro: 'ChuTro', hoTen: 'Chủ <A>', tenDangNhap: 'owner' },
      { id: 2, vaiTro: 'QuanLy', hoTen: 'Quản lý B', tenDangNhap: 'manager', khuTroId: 7 },
      { id: 3, vaiTro: 'NhanVien', hoTen: 'Nhân viên C', tenDangNhap: 'staff' },
      { id: 4, vaiTro: 'CongAn', hoTen: 'Công an D', tenDangNhap: 'police' },
      { id: 5, vaiTro: 'KhachThue', hoTen: 'Khách thuê không lặp', tenDangNhap: 'tenant' },
    ] : [{ id: 7, tenKhuTro: 'Khu A' }] } },
    escapeHtml: v => String(v ?? '').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    UIChrome: { openModal() {}, closeModal() {}, showToast() {} } };
  runInNewContext(source, ctx);
  return { ctx, els };
}

test('Bảng Staff không lặp tài khoản khách thuê và tìm được nhãn vai trò tiếng Việt', async () => {
  const { ctx, els } = screen();
  await ctx.loadAccounts();
  assert.doesNotMatch(els['account-body'].innerHTML, /Khách thuê không lặp/);
  assert.match(els['account-body'].innerHTML, /Chủ &lt;A&gt;/);
  assert.match(els['account-body'].innerHTML, /Công an D/);
  assert.equal(els['account-count'].textContent, 4);
  els['account-search'].value = 'quản lý'; ctx.renderAccounts();
  assert.match(els['account-body'].innerHTML, /Quản lý B/);
  assert.doesNotMatch(els['account-body'].innerHTML, /Nhân viên C/);
  assert.equal(els['account-count'].textContent, '1/4');
});

test('Màn hình tài khoản có đúng ba bảng riêng với tên section rõ ràng', () => {
  const html = readFileSync(join(root, 'chutro/index.html'), 'utf8');
  const pane = html.slice(html.indexOf('<div id="tab-tai_khoan"'), html.indexOf('<!-- PERMS'));
  assert.equal((pane.match(/<table\b/g) || []).length, 3);
  for (const id of ['staff-accounts-title', 'tenant-active-title', 'tenant-pending-title']) {
    assert.match(pane, new RegExp(`<section[^>]*aria-labelledby="${id}"`));
  }
  assert.match(pane, /Staff/);
  assert.match(pane, /id="tenant-room"/);
  assert.doesNotMatch(html, /src="js\/khach_thue.js\?v=/);
});

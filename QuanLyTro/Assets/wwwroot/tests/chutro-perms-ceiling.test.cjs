const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const js = readFileSync(join(root, 'chutro', 'js', 'perms.js'), 'utf8');
const actionNames = readFileSync(join(root, '..', '..', 'QuanLyTro.Shared', 'Protocol', 'ActionNames.cs'), 'utf8');
const codes = [...actionNames.matchAll(/public const string \w+ = "([A-Z0-9_]+)";/g)].map(m => m[1]);
const room = ['PHONG_LAY_TAT_CA', 'PHONG_LAY_CHI_TIET', 'PHONG_THEM', 'PHONG_CAP_NHAT'];
const ceiling = [...room, 'PHONG_XOA'];

// Chủ trọ có thể cấp PHONG_XOA cho Quản lý, nhưng quyền này không bật mặc định.
const matrix = {
  macDinh: [{ vaiTro: 'Administrator', hanhDong: codes }, { vaiTro: 'QuanLy', hanhDong: room }],
  hieuLuc: room.map(hanhDong => ({ vaiTro: 'QuanLy', hanhDong })),
  vaiTroTuyChinh: [],
  hoTro: [{ vaiTro: 'Administrator', hanhDong: codes }, { vaiTro: 'QuanLy', hanhDong: ceiling }],
};

async function openPerms(data = matrix) {
  const groups = {};
  const calls = [];
  const ctx = {
    esc: s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    document: { getElementById: id => id === 'permsGroups' ? groups : null },
    window: { bridge: { call: async (action, payload) => {
      if (action === 'PHAN_QUYEN_LAY_MA_TRAN') return structuredClone(data);
      assert.equal(action, 'PHAN_QUYEN_CAP_NHAT_VAI_TRO');
      calls.push(structuredClone(payload));
      return { ok: true };
    } } },
    toast(message, kind) { assert.notEqual(kind, 'err', message); },
  };
  runInNewContext(js, ctx);
  await ctx.loadPerms();
  return { groups, ctx, calls };
}

const roomSection = html => [...html.matchAll(/<details\b[^>]*>[\s\S]*?<\/details>/g)]
  .map(([section]) => section).find(section => section.includes('class="perm-group-title">Phòng<')) ?? '';

test('Quyền ngoài trần của vai trò bị khóa kèm lý do, quyền trong trần vẫn bật', async () => {
  const { groups: { innerHTML: html } } = await openPerms();
  const checkbox = code => html.match(new RegExp(`<input[^>]*data-code="${code}"[^>]*>`))?.[0] ?? '';
  assert.ok(checkbox('PHONG_XOA'), 'Phải thấy quyền Xóa phòng');
  assert.doesNotMatch(checkbox('PHONG_XOA'), /\b(?:disabled|checked)\b/, 'Quyền này cấp được, nhưng không mặc định');
  assert.match(checkbox('KHACH_THUE_XOA'), /\bdisabled\b/, 'Quản lý không được cấp quyền xóa hồ sơ');
  assert.match(html, /Không áp dụng cho vai trò này/);
});

test('Lưu không gửi cấp quyền ngoài trần và thu hồi quyền cũ ngoài trần', async () => {
  const legacy = structuredClone(matrix);
  legacy.hieuLuc = [...room, 'KHACH_THUE_XOA'].map(hanhDong => ({ vaiTro: 'QuanLy', hanhDong }));
  legacy.vaiTroTuyChinh = ['QuanLy'];
  const { ctx, calls } = await openPerms(legacy);
  await ctx.saveRolePermissions();
  assert.deepEqual(calls, [{ VaiTro: 'QuanLy', ThuHoi: ['KHACH_THUE_XOA'], CapQuyen: [] }]);

  const { ctx: ctx2, calls: calls2 } = await openPerms();
  runInNewContext('_permsDraft.add("PHONG_XOA")', ctx2);
  await ctx2.saveRolePermissions();
  assert.deepEqual(calls2, [{ VaiTro: 'QuanLy', ThuHoi: [], CapQuyen: ['PHONG_XOA'] }]);
});

test('Lưu lần đầu từ mặc định giữ đầy đủ quyền khi chọn lại và lưu lần hai', async () => {
  const { ctx, calls } = await openPerms({ ...matrix, hieuLuc: [] });
  runInNewContext('_permsDraft.add("PHONG_XOA")', ctx);
  await ctx.saveRolePermissions();
  ctx.selectPermsRole('QuanLy');
  assert.deepEqual(Array.from(runInNewContext('[..._permsDraft].sort()', ctx)), [...ceiling].sort());
  await ctx.saveRolePermissions();
  assert.deepEqual(calls[1], { VaiTro: 'QuanLy', ThuHoi: [], CapQuyen: [] });
});

test('Không có hoTro thì không khóa quyền nào (tương thích máy chủ cũ)', async () => {
  const { groups } = await openPerms({ ...matrix, hoTro: undefined });
  assert.doesNotMatch(roomSection(groups.innerHTML), /\bdisabled\b/);
});

test('Quyền nền Administrator không thể thu hồi khi bỏ chọn bằng bản nháp', async () => {
  const { ctx, calls, groups } = await openPerms();
  ctx.selectPermsRole('Administrator');
  for (const code of ['DANG_NHAP', 'PHAN_QUYEN_LAY_MA_TRAN', 'PHAN_QUYEN_CAP_NHAT_VAI_TRO']) {
    assert.match(groups.innerHTML.match(new RegExp(`<input[^>]*data-code="${code}"[^>]*>`))?.[0] || '', /\bdisabled\b/);
  }
  runInNewContext('_permsDraft.delete("DANG_NHAP"); _permsDraft.delete("PHAN_QUYEN_LAY_MA_TRAN"); _permsDraft.delete("PHAN_QUYEN_CAP_NHAT_VAI_TRO")', ctx);
  await ctx.saveRolePermissions();
  assert.deepEqual(calls, [{ VaiTro: 'Administrator', ThuHoi: [], CapQuyen: [] }]);
});

test('Lưu quyền từ mặc định vẫn giữ đủ quyền cho lần sửa tiếp theo', async () => {
  const { ctx, calls } = await openPerms({ ...matrix, hieuLuc: [] });
  runInNewContext('_permsDraft.add("PHONG_XOA")', ctx);
  await ctx.saveRolePermissions();
  ctx.selectPermsRole('QuanLy');
  assert.equal(runInNewContext('_permsDraft.has("PHONG_THEM")', ctx), true);
  runInNewContext('_permsDraft.delete("PHONG_THEM")', ctx);
  await ctx.saveRolePermissions();
  assert.deepEqual(calls[1], { VaiTro: 'QuanLy', ThuHoi: ['PHONG_THEM'], CapQuyen: [] });
});

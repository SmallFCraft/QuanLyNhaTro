const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const js = readFileSync(join(root, 'chutro', 'js', 'perms.js'), 'utf8');
const actionNames = readFileSync(join(root, '..', '..', 'QuanLyTro.Shared', 'Protocol', 'ActionNames.cs'), 'utf8');
const codes = [...actionNames.matchAll(/public const string \w+ = "([A-Z0-9_]+)";/g)].map(m => m[1]);
const roomCodes = ['PHONG_LAY_TAT_CA', 'PHONG_LAY_CHI_TIET', 'PHONG_THEM'];
const matrix = {
  macDinh: [{ vaiTro: 'ChuTro', hanhDong: codes }, { vaiTro: 'QuanLy', hanhDong: roomCodes }],
  hieuLuc: roomCodes.map(hanhDong => ({ vaiTro: 'QuanLy', hanhDong })),
  vaiTroTuyChinh: [],
};

async function openPerms(data = matrix) {
  const groups = {}, roles = {};
  const calls = [];
  const ctx = {
    esc: s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    document: { getElementById: id => id === 'permsGroups' ? groups : id === 'permsRoles' ? roles : null },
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
  return { groups, roles, ctx, calls };
}

test('Nhãn cập nhật liên hệ không giới hạn sai phạm vi ở tài khoản của mình', async () => {
  const { groups: { innerHTML: html } } = await openPerms();
  assert.match(html, /data-code="KHACH_THUE_CAP_NHAT_LIEN_HE"[\s\S]*?<span class="perm-desc">Cập nhật thông tin liên hệ khách thuê<\/span>/);
});

test('Đổi thứ tự ma trận trước và sau Lưu không mất bản nháp; thay đổi quyền thật vẫn tải lại', async () => {
  const data = structuredClone(matrix);
  const { groups, ctx, calls } = await openPerms(data);
  runInNewContext('_permsDraft.delete("PHONG_THEM"); _permsDraft.add("PHONG_XOA")', ctx);
  groups.innerHTML += '<!-- nhóm đang mở -->';
  const html = groups.innerHTML;
  data.macDinh.reverse();
  data.macDinh.forEach(role => role.hanhDong.reverse());
  data.hieuLuc.reverse();
  await ctx.loadPerms();
  assert.equal(groups.innerHTML, html);
  await ctx.saveRolePermissions();
  assert.deepEqual(calls, [{ VaiTro: 'QuanLy', ThuHoi: ['PHONG_THEM'], CapQuyen: ['PHONG_XOA'] }]);

  data.hieuLuc = roomCodes.filter(code => code !== 'PHONG_THEM')
    .concat('PHONG_XOA').map(hanhDong => ({ hanhDong, vaiTro: 'QuanLy' })).reverse();
  data.vaiTroTuyChinh = ['QuanLy'];
  runInNewContext('_permsDraft.delete("PHONG_XOA")', ctx);
  await ctx.loadPerms();
  assert.equal(groups.innerHTML, html);
  await ctx.saveRolePermissions();
  assert.deepEqual(calls[1], { VaiTro: 'QuanLy', ThuHoi: ['PHONG_XOA'], CapQuyen: [] });

  data.hieuLuc = data.hieuLuc.filter(item => item.hanhDong !== 'PHONG_XOA');
  data.hieuLuc.push({ vaiTro: 'QuanLy', hanhDong: 'PHONG_CAP_NHAT' });
  await ctx.loadPerms();
  assert.notEqual(groups.innerHTML, html);
  assert.match(roomSection(groups.innerHTML), /data-code="PHONG_CAP_NHAT"/);
  assert.equal(runInNewContext('_permsDraft.has("PHONG_CAP_NHAT")', ctx), true);
});

test('Mỗi nhóm có SVG trang trí và vẫn giữ tên nhóm bằng chữ', async () => {
  const { groups: { innerHTML: html } } = await openPerms();
  const summaries = [...html.matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>/g)];
  assert.equal(summaries.length, 14);
  for (const [, summary] of summaries) {
    assert.match(summary, /<svg class="perm-group-icon"[^>]*aria-hidden="true"/);
    assert.match(summary, /<path d="[^"]+"/);
    assert.match(summary, /class="perm-group-title">[^<]+</);
  }
  const { groups: fallback } = await openPerms({ ...matrix,
    macDinh: [{ vaiTro: 'QuanLy', hanhDong: ['QUYEN_MOI'] }], hieuLuc: [],
  });
  assert.match(fallback.innerHTML, /perm-group-icon[\s\S]*?class="perm-group-title">Khác</);
});

const roomSection = html => [...html.matchAll(/<details\b[^>]*>[\s\S]*?<\/details>/g)]
  .map(([section]) => section).find(section => section.includes('class="perm-group-title">Phòng<')) ?? '';

test('Nhóm nghiệp vụ mặc định thu gọn và hiển thị đủ quyền máy chủ, không trùng', async () => {
  const { groups: { innerHTML: html } } = await openPerms();
  const headings = [...html.matchAll(/class="perm-group-title">([^<]+)</g)].map(m => m[1].replaceAll('&amp;', '&'));
  assert.deepEqual(headings, ['Tài khoản & đăng nhập', 'Phân quyền & cấu hình', 'Khu trọ', 'Phòng', 'Khách thuê',
    'Hợp đồng & nhận phòng', 'Điện nước', 'Hóa đơn & đối soát', 'Đặt lịch & công việc',
    'Tạm trú & lịch sử cư trú', 'Đề xuất', 'Sự cố', 'Báo cáo doanh thu', 'Nhật ký']);
  assert.equal([...html.matchAll(/<details\b/g)].length, headings.length);
  assert.doesNotMatch(html, /<details\b[^>]*\b(?:open|name)\b/);
  assert.deepEqual([...html.matchAll(/data-code="([A-Z0-9_]+)"/g)].map(m => m[1]).sort(), [...codes].sort());
  for (const [, code, label] of html.matchAll(/data-code="([A-Z0-9_]+)"[\s\S]*?<span class="perm-desc">([^<]*)<\/span>/g)) {
    assert.notEqual(label, code, `Quyền ${code} chưa có nhãn tiếng Việt`);
    assert.notEqual(label, 'Quyền chưa có mô tả', code);
  }
  assert.match(roomSection(html), /3\/5 quyền đã chọn/);
  assert.match(roomSection(html), /Xem danh sách phòng/);
});

test('Danh mục hiển thị theo ma trận; mã mới chưa có nhãn nằm ở Khác', async () => {
  const { groups: { innerHTML: html } } = await openPerms({ ...matrix,
    macDinh: [{ vaiTro: 'QuanLy', hanhDong: ['PHONG_THEM', 'QUYEN_MOI'] }],
  });
  assert.doesNotMatch(html, /data-code="PHONG_XOA"/);
  assert.match(html, /class="perm-group-title">Khác<[\s\S]*?data-code="QUYEN_MOI"/);
});

test('Bộ đếm theo bản nháp và Lưu chỉ gửi thay đổi dù ma trận tải lại không đổi', async () => {
  const { groups, ctx, calls } = await openPerms();
  const count = { textContent: '' };
  const inputs = roomCodes.map(code => ({ dataset: { code }, checked: true, closest: () => card }));
  const card = { querySelectorAll: () => inputs, querySelector: () => count };
  const remove = inputs[2];
  const add = { dataset: { code: 'PHONG_XOA' }, checked: false, closest: () => card };
  inputs.push(add, { checked: false });
  remove.checked = false;
  ctx.togglePermAction(remove);
  assert.equal(count.textContent, '2/5 quyền đã chọn');
  add.checked = true;
  ctx.togglePermAction(add);
  assert.equal(count.textContent, '3/5 quyền đã chọn');
  await ctx.loadPerms();
  await ctx.saveRolePermissions();
  assert.deepEqual(calls, [{ VaiTro: 'QuanLy', ThuHoi: ['PHONG_THEM'], CapQuyen: ['PHONG_XOA'] }]);
  ctx.resetPermsDraft();
  assert.match(roomSection(groups.innerHTML), /3\/5 quyền đã chọn/);
});


test('Phân quyền giữ mã trong data-code nhưng không hiển thị mã kỹ thuật', async () => {
  const {groups:{innerHTML:html}} = await openPerms();
  assert.match(html, /data-code="PHONG_THEM"/);
  assert.doesNotMatch(html, /<code\b|class="perm-hanh_dong"/);
});

test('Mọi tác nhân có SVG riêng, không phụ thuộc glyph thiếu trong bundle', async () => {
  const { roles } = await openPerms();
  const buttons = [...roles.innerHTML.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)];
  assert.equal(buttons.length, 6);
  const icons = buttons.map(([, html]) => {
    assert.match(html, /<svg[^>]*aria-hidden="true"/);
    return html.match(/<path d="([^"]+)"/)[1];
  });
  assert.equal(new Set(icons).size, 6);
});

function roomResetButton() {
  const count = {};
  const inputs = ['PHONG_LAY_TAT_CA', 'PHONG_LAY_CHI_TIET', 'PHONG_THEM', 'PHONG_CAP_NHAT', 'PHONG_XOA']
    .map(code => ({ dataset: { code }, checked: code !== 'PHONG_THEM' && code !== 'PHONG_CAP_NHAT', disabled: false, closest: () => group }));
  const group = { querySelectorAll: () => inputs,
    querySelector: selector => selector === '.perm-group-count' ? count : { textContent: 'Phòng' } };
  return { closest: () => group, inputs, count };
}

test('Reset một nhóm có xác nhận, giữ nhóm khác và chỉ ghi khi bấm Lưu', async () => {
  const { ctx, calls, groups } = await openPerms();
  const button = roomResetButton();
  assert.match(roomSection(groups.innerHTML), /<summary class="perm-group-header">[\s\S]*?onclick="event\.preventDefault\(\);event\.stopPropagation\(\);resetPermsGroup\(this\)"[^>]*>Reset mặc định[\s\S]*?<\/summary>/);
  runInNewContext('_permsDraft.delete("PHONG_THEM"); _permsDraft.add("PHONG_XOA"); _permsDraft.add("SU_CO_TAO");', ctx);
  ctx.confirmDialog = async () => false;
  await ctx.resetPermsGroup(button);
  assert.equal(button.inputs[4].checked, true);
  ctx.confirmDialog = async () => true;
  await ctx.resetPermsGroup(button);
  assert.deepEqual(button.inputs.filter(input => input.checked).map(input => input.dataset.code), roomCodes);
  assert.equal(button.count.textContent, '3/5 quyền đã chọn');
  assert.equal(calls.length, 0);
  await ctx.saveRolePermissions();
  assert.deepEqual(calls, [{ VaiTro: 'QuanLy', ThuHoi: [], CapQuyen: ['SU_CO_TAO'] }]);
});

test('Reset nhóm không thay đổi checkbox bị khóa hoặc bản nháp của nó', async () => {
  const { ctx } = await openPerms();
  const button = roomResetButton();
  button.inputs[4].disabled = true;
  runInNewContext('_permsDraft.add("PHONG_XOA")', ctx);
  ctx.confirmDialog = async () => true;
  await ctx.resetPermsGroup(button);
  assert.equal(button.inputs[4].checked, true);
  assert.equal(runInNewContext('_permsDraft.has("PHONG_XOA")', ctx), true);
  assert.equal(button.inputs[2].checked, true);
  assert.equal(button.count.textContent, '4/5 quyền đã chọn');
});

test('Reset đang chờ không thay đổi vai trò khác vừa được chọn', async () => {
  const { ctx } = await openPerms();
  let confirm;
  ctx.confirmDialog = () => new Promise(resolve => { confirm = resolve; });
  const pending = ctx.resetPermsGroup(roomResetButton());
  ctx.selectPermsRole('KhachThue');
  runInNewContext('_permsDraft.add("PHONG_XOA")', ctx);
  confirm(true);
  await pending;
  assert.equal(runInNewContext('_permsDraft.has("PHONG_XOA")', ctx), true);
});

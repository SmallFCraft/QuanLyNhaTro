const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const read = file => readFileSync(join(root, file), 'utf8');

test('Chủ trọ không giữ cột thao tác rỗng trong phòng, sự cố và hai bảng người thuê', () => {
  const html = read('chutro/index.html');
  for (const [id, columns] of [['phong-body', 7], ['incident-body', 7], ['tenant-active-body', 4], ['tenant-pending-body', 4]]) {
    const table = html.slice(0, html.indexOf(`id="${id}"`)).split('<table').at(-1);
    assert.equal((table.match(/<th\b/g) || []).length, columns, id);
    assert.match(html.slice(html.indexOf(`id="${id}"`)), new RegExp(`^[^]*?<td colspan="${columns}"`));
  }
  const body = { innerHTML: '' };
  const ctx = { document: { body: { dataset: { role: 'ChuTro' } }, addEventListener() {},
    getElementById: id => id === 'incident-body' ? body : null, querySelector: () => null },
    window: {}, esc: String, fmtDateOnly: () => '', fmtDate: () => '', tenantStatusTag: () => '' };
  runInNewContext(read('chutro/js/tai_khoan.js'), ctx);
  const tenant = ctx.tenantRow({ id: 1, hoTen: 'Người thuê', biKhoa: false });
  assert.equal((tenant.match(/<td\b/g) || []).length, 4);
  assert.match(tenant, /openTenantDocs\(1\)/);
  runInNewContext(read('chutro/js/su_co.js'), ctx);
  runInNewContext('_incidents = [{ id: 1, trangThai: "Moi" }]; renderIncidents();', ctx);
  assert.equal((body.innerHTML.match(/<td\b/g) || []).length, 7);
  assert.doesNotMatch(body.innerHTML, /updateIncident\(/);
});

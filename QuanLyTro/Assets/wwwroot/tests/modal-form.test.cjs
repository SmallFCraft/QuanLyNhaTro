const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const uiJs = readFileSync(join(root, 'shared', 'js', 'ui.js'), 'utf8');
const taiKhoanJs = readFileSync(join(root, 'chutro', 'js', 'tai_khoan.js'), 'utf8');

// Stub tối thiểu cho openModal: chỉ cần DOM đủ để dựng innerHTML và gắn listener.
function openModalMarkup(fields, options = {}) {
  const created = [];
  const noop = { addEventListener() {}, remove() {}, focus() {} };
  const document = {
    getElementById: id => (id === 'modal-root' ? { appendChild() {} } : null),
    createElement: () => {
      const el = { className: '', innerHTML: '', appendChild() {}, addEventListener() {}, remove() {},
        querySelector: sel => (sel.includes('input:not') ? null : noop) };
      created.push(el);
      return el;
    },
    addEventListener() {},
  };
  const ctx = { document, window: {}, setTimeout, console };
  runInNewContext(uiJs, ctx);
  ctx.openModal({ title: 'Mô tả', fields, onSubmit: async () => {}, ...options });
  return created[0].innerHTML;
}

test('openModal dựng textarea thật cho trường nhiều dòng thay vì input type="textarea"', () => {
  const html = openModalMarkup([
    { name: 'mucDo', label: 'Mức độ', type: 'select', options: [{ value: 'Cao', label: 'Cao' }], value: 'Cao' },
    { name: 'moTa', label: 'Mô tả sự cố', type: 'textarea', required: true, placeholder: 'VD: hư đèn' },
  ]);
  assert.doesNotMatch(html, /type="textarea"/);
  assert.match(html, /<textarea class="textarea" id="mf_moTa" name="moTa" placeholder="VD: hư đèn" required><\/textarea>/);
  assert.match(html, /<select class="inp" id="mf_mucDo" name="mucDo">/);
  assert.match(html, /<option value="Cao" selected>Cao<\/option>/);
  assert.match(html, /<label for="mf_moTa">Mô tả sự cố<\/label>/);
});

async function accountMarkup() {
  let html;
  const document = { addEventListener() {}, getElementById: () => ({ addEventListener() {} }) };
  const ctx = { document, window: {}, UIChrome: { openModal: (_title, content) => { html = content; } },
    escapeHtml: s => String(s ?? '') };
  runInNewContext(taiKhoanJs, ctx);
  runInNewContext(`_accounts = [{ id: 7, tenDangNhap: 'chutro', hoTen: 'Nguyễn Văn A', vaiTro: 'QuanLy', khuTroId: 2, biKhoa: true, lyDoKhoa: 'Nghỉ việc' }];
    _sites = [{ id: 1, tenKhuTro: 'Khu Một' }, { id: 2, tenKhuTro: 'Khu Hai' }];`, ctx);
  await ctx.editAccount(7);
  return html;
}

// DOM giả cho editAccount: giữ giá trị ban đầu của tài khoản QuanLy đã gán khu 2.
// steps: mỗi phần tử [vai trò, khu chọn tay?] theo đúng thứ tự người dùng thao tác.
async function savePayloadAfterRoleChanges(steps) {
  const els = {};
  const get = id => (els[id] ??= { value: '', checked: false, disabled: false, handlers: {},
    addEventListener(t, f) { (this.handlers[t] ??= []).push(f); },
    async dispatch(t) { for (const f of this.handlers[t] || []) await f(); } });
  Object.assign(get('acc-name'), { value: 'Nguyễn Văn A' });
  Object.assign(get('acc-role'), { value: 'QuanLy' });
  Object.assign(get('acc-site'), { value: '2' });
  get('acc-locked').checked = true;
  Object.assign(get('acc-lock-reason'), { value: 'Nghỉ việc' });
  const calls = [];
  const ctx = {
    document: { addEventListener() {}, getElementById: get },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data }); return []; } } },
    UIChrome: { openModal() {}, closeModal() {}, showToast() {} },
    escapeHtml: s => String(s ?? ''),
  };
  runInNewContext(taiKhoanJs, ctx);
  runInNewContext(`_accounts = [{ id: 7, tenDangNhap: 'chutro', hoTen: 'Nguyễn Văn A', vaiTro: 'QuanLy', khuTroId: 2, biKhoa: true, lyDoKhoa: 'Nghỉ việc' }];
    _sites = [{ id: 1, tenKhuTro: 'Khu Một' }, { id: 2, tenKhuTro: 'Khu Hai' }];`, ctx);
  await ctx.editAccount(7);
  for (const [newRole, pickedSite] of steps) {
    get('acc-role').value = newRole;
    await get('acc-role').dispatch('change');
    if (pickedSite !== undefined) get('acc-site').value = pickedSite;
  }
  await get('acc-save').dispatch('click');
  return { site: get('acc-site'), payload: calls.find(c => c.action === 'TAI_KHOAN_CAP_NHAT').data };
}

test('Đổi vai trò khỏi QuanLy thì bỏ khu trọ cũ thay vì gửi kèm và bị máy chủ từ chối', async () => {
  const { site, payload } = await savePayloadAfterRoleChanges([['LeTan']]);
  assert.equal(payload.vaiTro, 'LeTan');
  assert.equal(site.value, '');
  assert.equal(payload.khuTroId, null);
  assert.equal(site.disabled, true);
});

test('Đổi vai trò đi rồi quay lại QuanLy vẫn giữ khu trọ đã gán khi bấm Lưu', async () => {
  const { site, payload } = await savePayloadAfterRoleChanges([['LeTan'], ['QuanLy']]);
  assert.equal(payload.vaiTro, 'QuanLy');
  assert.equal(site.value, '2');
  assert.equal(site.disabled, false);
  assert.equal(payload.khuTroId, 2);
});

test('Quay lại QuanLy nhưng chọn Không gán thì gửi khu null, không khôi phục khu cũ', async () => {
  const { payload } = await savePayloadAfterRoleChanges([['LeTan'], ['QuanLy', '']]);
  assert.equal(payload.vaiTro, 'QuanLy');
  assert.equal(payload.khuTroId, null);
});

test('Chọn Không gán ở QuanLy rồi đổi vai trò qua lại vẫn giữ Không gán', async () => {
  const { payload } = await savePayloadAfterRoleChanges([['LeTan'], ['QuanLy', ''], ['LeTan'], ['QuanLy']]);
  assert.equal(payload.vaiTro, 'QuanLy');
  assert.equal(payload.khuTroId, null);
});

test('Đổi qua nhiều vai trò không quản lý rồi quay lại vẫn giữ khu trong bản nháp', async () => {
  const { payload } = await savePayloadAfterRoleChanges([['LeTan'], ['NhanVien'], ['QuanLy']]);
  assert.equal(payload.khuTroId, 2);
});

test('Chọn khu khác ở QuanLy rồi đổi vai trò qua lại vẫn giữ khu vừa chọn', async () => {
  const { payload } = await savePayloadAfterRoleChanges([['LeTan'], ['QuanLy', '1'], ['NhanVien'], ['QuanLy']]);
  assert.equal(payload.vaiTro, 'QuanLy');
  assert.equal(payload.khuTroId, 1);
});

test('Modal Sửa tài khoản xếp mỗi nhãn trên ô nhập của nó và giữ nguyên id cho thao tác lưu', async () => {
  const html = await accountMarkup();
  // Lỗi cũ: label/ô nhập trần nằm cùng dòng, không có .field/.input/.select.
  for (const id of ['acc-name', 'acc-role', 'acc-site', 'acc-locked', 'acc-lock-reason']) {
    assert.match(html, new RegExp(`id="${id}"`), `thiếu ô ${id}`);
  }
  const labelled = [...html.matchAll(/<label for="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(labelled, ['acc-name', 'acc-role', 'acc-site', 'acc-lock-reason']);
  assert.match(html, /<input class="input" id="acc-name" value="Nguyễn Văn A">/);
  assert.match(html, /<select class="select" id="acc-role">/);
  assert.match(html, /<option value="QuanLy" selected>Quản lý<\/option>/);
  assert.match(html, /<option value="2" selected>Khu Hai<\/option>/);
  assert.match(html, /<label class="acc-lock-row"[^>]*>[\s\S]*id="acc-locked" type="checkbox" checked/);
  assert.match(html, /<input class="input" id="acc-lock-reason" value="Nghỉ việc">/);
  assert.equal((html.match(/class="field"/g) || []).length, 4);
  assert.doesNotMatch(html, /<label>[^<]*<(?:input|select)/);
});


test('Hộp chỉ xem chỉ có Đóng; form chỉnh sửa vẫn có Hủy và Lưu', () => {
  const fields = [{name:'total',label:'Tổng tiền',value:'100.000 đ',disabled:true}];
  const html = openModalMarkup(fields, {readOnly:true});
  assert.match(html, /data-cancel>Đóng<\/button>/);
  assert.doesNotMatch(html, /type="submit"|>Lưu<|>Hủy</);
  const editable = openModalMarkup(fields);
  assert.match(editable, /data-cancel>Hủy<\/button>/);
  assert.match(editable, /type="submit"[^>]*>Lưu<\/button>/);
});

test('Hướng dẫn riêng nằm dưới tiêu đề; nhãn nút theo thao tác và escape nội dung', () => {
  const html = openModalMarkup([], {description:'Khách cần <đồng ý> lại.',submitLabel:'Gửi điều khoản'});
  assert.match(html, /Khách cần &lt;đồng ý&gt; lại\./);
  assert.match(html, /type="submit"[^>]*>Gửi điều khoản<\/button>/);
});

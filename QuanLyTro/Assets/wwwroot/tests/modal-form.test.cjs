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
  assert.match(html, /<input class="input" id="acc-name" value="Nguyễn Văn A" maxlength="100">/);
  assert.match(html, /<select class="select" id="acc-role">/);
  assert.match(html, /<option value="QuanLy" selected>Quản lý<\/option>/);
  assert.match(html, /<option value="2" selected>Khu Hai<\/option>/);
  assert.match(html, /<label class="acc-lock-row"[^>]*>[\s\S]*id="acc-locked" type="checkbox" checked/);
  assert.match(html, /<input class="input" id="acc-lock-reason" value="Nghỉ việc" maxlength="200">/);
  assert.equal((html.match(/class="field"/g) || []).length, 4);
  assert.doesNotMatch(html, /<label>[^<]*<(?:input|select)/);
});


test('Chủ trọ phân công từ khu đã chọn, chỉ chấp nhận tài khoản quản lý đang hoạt động', async () => {
  const body = {};
  const sites = [{ id: 12, tenKhuTro: 'Khu <A>', quanLyTaiKhoanId: 7 }, { id: 13, tenKhuTro: 'Khu B' }];
  const accounts = [
    { id: 7, tenDangNhap: 'ql-cu', hoTen: 'Quản lý cũ', vaiTro: 'QuanLy', khuTroId: 12 },
    { id: 8, tenDangNhap: 'ql-moi', hoTen: 'Quản lý mới', vaiTro: 'QuanLy' },
    { id: 9, tenDangNhap: 'ql-khoa', vaiTro: 'QuanLy', biKhoa: true },
    { id: 10, tenDangNhap: 'letan', vaiTro: 'LeTan' },
  ];
  const writes = [];
  let form;
  const ctx = {
    document: { addEventListener() {}, getElementById: id => id === 'site-assignment-body' ? body : null },
    window: { bridge: { call: async (action, data) => {
      if (action === 'KHU_TRO_LAY_TAT_CA') return structuredClone(sites);
      if (action === 'TAI_KHOAN_LAY_TAT_CA') return structuredClone(accounts);
      assert.equal(action, 'KHU_TRO_PHAN_CONG_QUAN_LY');
      writes.push(structuredClone(data));
      sites[0].quanLyTaiKhoanId = 8;
      accounts[0].khuTroId = null;
      accounts[1].khuTroId = 12;
    } } },
  };
  runInNewContext(uiJs, ctx);
  Object.assign(ctx, { escapeHtml: ctx.esc, toast() {}, openModal: options => { form = options; } });
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  const call = ctx.window.bridge.call;
  ctx.window.bridge.call = async (action, data) => {
    const result = await call(action, data);
    return action === 'KHU_TRO_LAY_TAT_CA' && data?.table && Array.isArray(result) ? { data: result, recordsTotal: result.length, recordsFiltered: result.length } : result;
  };
  runInNewContext(taiKhoanJs, ctx);
  const load = ctx.loadSiteAssignments;
  ctx.loadSiteAssignments = async () => { await load(); await new Promise(resolve => setImmediate(resolve)); };
  assert.equal(typeof ctx.loadSiteAssignments, 'function', 'Thiếu luồng phân công từ khu trọ');
  await ctx.loadSiteAssignments();
  assert.match(body.innerHTML, /Khu &lt;A&gt;.*Quản lý cũ/s);
  assert.match(body.innerHTML, /Khu B.*Chưa phân công/s);
  ctx.assignSiteManager(12);
  assert.equal(writes.length, 0, 'mở form không đổi phân công');
  assert.deepEqual(Array.from(form.fields[0].options, o => o.value), ['', 'ql-cu', 'ql-moi']);
  await assert.rejects(form.onSubmit({ tenDangNhapQuanLy: 'letan' }), /chọn .*quản lý/i);
  assert.equal(writes.length, 0);
  await form.onSubmit({ tenDangNhapQuanLy: 'ql-moi' });
  assert.deepEqual(writes, [{ khuTroId: 12, tenDangNhapQuanLy: 'ql-moi' }]);
  assert.match(body.innerHTML, /Khu &lt;A&gt;.*Quản lý mới/s);
});

test('Lỗi tải phân công không xóa dữ liệu tài khoản đang dùng để sửa', async () => {
  let opened = false;
  const ctx = {
    document: { addEventListener() {}, getElementById: () => ({ addEventListener() {} }) },
    window: { bridge: { call: async () => { throw new Error('Mất kết nối'); } } },
    UIChrome: { openModal() { opened = true; } },
    escapeHtml: String,
  };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  const call = ctx.window.bridge.call;
  ctx.window.bridge.call = async (action, data) => {
    const result = await call(action, data);
    return action === 'KHU_TRO_LAY_TAT_CA' && data?.table && Array.isArray(result) ? { data: result, recordsTotal: result.length, recordsFiltered: result.length } : result;
  };
  runInNewContext(taiKhoanJs, ctx);
  const load = ctx.loadSiteAssignments;
  ctx.loadSiteAssignments = async () => { await load(); await new Promise(resolve => setImmediate(resolve)); };
  runInNewContext(`_accounts = [{ id: 7, hoTen: 'Quản lý', vaiTro: 'QuanLy' }]; _sites = [];`, ctx);
  await ctx.loadSiteAssignments();
  await ctx.editAccount(7);
  assert.equal(opened, true, 'lỗi ở Khu trọ không được làm Sửa tài khoản mất tác dụng');
});

test('Phản hồi tải phân công cũ không ghi đè lần tải mới', async () => {
  const body = {};
  let finishOld;
  let count = 0;
  const ctx = {
    document: { addEventListener() {}, getElementById: () => body },
    window: { bridge: { call: async action => {
      if (action === 'TAI_KHOAN_LAY_TAT_CA') return [];
      if (++count === 1) return new Promise(resolve => { finishOld = resolve; });
      return [{ id: 2, tenKhuTro: 'Khu mới' }];
    } } },
    escapeHtml: String,
  };
  ctx.window.AppTables = require('./account-table-harness.cjs')(ctx);
  const call = ctx.window.bridge.call;
  ctx.window.bridge.call = async (action, data) => {
    const result = await call(action, data);
    return action === 'KHU_TRO_LAY_TAT_CA' && data?.table && Array.isArray(result) ? { data: result, recordsTotal: result.length, recordsFiltered: result.length } : result;
  };
  runInNewContext(taiKhoanJs, ctx);
  const load = ctx.loadSiteAssignments;
  ctx.loadSiteAssignments = async () => { await load(); await new Promise(resolve => setImmediate(resolve)); };
  const oldLoad = ctx.loadSiteAssignments();
  await ctx.loadSiteAssignments();
  finishOld([{ id: 1, tenKhuTro: 'Khu cũ' }]);
  await oldLoad;
  assert.match(body.innerHTML, /Khu mới/);
  assert.doesNotMatch(body.innerHTML, /Khu cũ/);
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

test('Chọn nhanh tháng cập nhật ô ngày đang chọn, phát change và không tự lưu', () => {
  let back, clicks = [], changes = 0, submitted = false;
  const input = { value: '2028-01-31', dispatchEvent(event) { assert.equal(event.type, 'change'); changes++; } };
  const steps = [1, 3, 6, 12].map(months => ({ dataset: { months: String(months) },
    addEventListener(type, handler) { assert.equal(type, 'click'); clicks.push(handler); } }));
  const noop = { addEventListener() {}, focus() {} };
  const ctx = { document: { activeElement: null, addEventListener() {},
    getElementById: () => ({ appendChild() {} }),
    createElement: () => (back = { innerHTML: '', addEventListener() {},
      querySelector: selector => selector === '#mf_end' ? input : noop,
      querySelectorAll: () => steps }) },
    window: {}, Event
  };
  runInNewContext(uiJs, ctx);
  ctx.openModal({ title: 'Gia hạn', fields: [{ name: 'end', label: 'Ngày', type: 'date', monthSteps: [1, 3, 6, 12] }],
    onSubmit: () => { submitted = true; } });
  assert.match(back.innerHTML, /type="button"[^>]*data-months="1"/);
  assert.equal(clicks.length, 4);
  clicks[0]();
  assert.equal(input.value, '2028-02-29');
  input.value = '2028-03-15';
  clicks[1]();
  assert.equal(input.value, '2028-06-15');
  assert.equal(changes, 2);
  assert.equal(submitted, false);
});

test('Modal dùng giới hạn native cho số người và chuỗi liên hệ', () => {
  const html = openModalMarkup([{ name: 'soNguoi', label: 'Số người', type: 'number', min: 1, max: 3, required: true }, { name: 'hoTen', label: 'Họ tên', maxlength: 100 }]);
  assert.match(html, /id="mf_soNguoi"[^>]*min="1"[^>]*max="3"/);
  assert.match(html, /id="mf_hoTen"[^>]*maxlength="100"/);
});


test('Modal preserves date bounds and renders password and phone constraints', () => {
  const html = openModalMarkup([
    { name: 'dob', label: 'Ngày sinh', type: 'date', min: '1000-01-01', max: '2026-12-08' },
    { name: 'password', label: 'Mật khẩu', minlength: 6, maxlength: 200 },
    { name: 'phone', label: 'SĐT', pattern: '[0-9]{9,15}', required: true }
  ]);
  assert.match(html, /min="1000-01-01"/);
  assert.match(html, /max="2026-12-08"/);
  assert.match(html, /minlength="6"/);
  assert.match(html, /pattern="\[0-9\]\{9,15\}"/);
});

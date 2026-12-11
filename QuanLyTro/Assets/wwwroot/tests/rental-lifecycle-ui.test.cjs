const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');
const iso = days => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };

async function ownerForm() {
  let modal;
  const calls = [];
  const ctx = {
    document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null },
    window: { bridge: { call: async (action, data) => { calls.push({ action, data }); return action === 'HOP_DONG_LAY_TAT_CA' ? [{ id: 7, trangThai: 'HieuLuc', ngayKetThuc: '2099-12-31' }] : []; } } },
    openModal: v => { modal = v; }, toast() {},
  };
  runInNewContext(read('chutro/js/hop_dong.js'), ctx);
  runInNewContext('contractCache = [{ id: 7, trangThai: "HieuLuc", ngayKetThuc: "2099-12-31" }]', ctx);
  ctx.terminateContract(7);
  return { modal, calls };
}

test('Chấm dứt chấp nhận ngày mặc định đúng 30 ngày', async () => {
  const { modal, calls } = await ownerForm();
  const ngay = modal.fields.find(f => f.name === 'ngayBanGiao').value;
  assert.equal(ngay, iso(30));
  await modal.onSubmit({ ngayBanGiao: ngay, ghiChu: 'Thỏa thuận kết thúc' });
  assert.equal(calls.find(c => c.action === 'HOP_DONG_CHAM_DUT')?.data.ngayBanGiao, ngay);
});

test('Chấm dứt vẫn từ chối ngày 29 và lý do trống', async () => {
  const { modal, calls } = await ownerForm();
  await assert.rejects(modal.onSubmit({ ngayBanGiao: iso(29), ghiChu: 'Kết thúc' }), /30 ngày/);
  await assert.rejects(modal.onSubmit({ ngayBanGiao: iso(30), ghiChu: '  ' }), /Lý do/);
  assert.equal(calls.filter(c => c.action === 'HOP_DONG_CHAM_DUT').length, 0);
});

async function managerForm() {
  const els = {};
  const calls = [];
  let html = '';
  let ready;
  const element = id => els[id] ||= { value: '', hidden: false, disabled: false, listeners: {}, addEventListener(event, fn) { this.listeners[event] = fn; } };
  for (const id of ['dx-noiDung', 'dx-hopDongId', 'dx-ngayBanGiao']) element(id);
  const ctx = {
    URLSearchParams,
    document: { addEventListener: (event, fn) => { if (event === 'DOMContentLoaded') ready = fn; }, getElementById: element, querySelector: () => null, querySelectorAll: () => [] },
    window: { AppTables: { get: () => null, rows: () => ({}), bind() {} }, location: { search: '' }, bridge: { call: async (action, data) => {
      calls.push({ action, data: structuredClone(data) });
      if (action === 'HOP_DONG_LAY_TAT_CA') return [{ id: 7, soPhong: 'A7', tenNguoiDaiDien: '<Khách>', trangThai: 'HieuLuc' }, { id: 8, soPhong: 'A8', trangThai: 'ChamDut' }];
      return [];
    } } },
    UIChrome: { openModal: (_, markup) => { html = markup; }, closeModal() {}, showToast() {} },
    esc: s => String(s ?? '').replace(/</g, '&lt;').replace(/>/g, '&gt;'), startAutoRefresh() {},
  };
  runInNewContext(read('quanly/main.js'), ctx);
  await ready();
  await element('btnManagerNewProposal').listeners.click();
  element('dx-loai').value = 'ChamDutHopDong';
  await element('dx-loai').listeners.change?.();
  return { els, calls, get html() { return html; } };
}

test('Quản lý chọn hợp đồng và gửi ngày bàn giao trong đề xuất chấm dứt', async () => {
  const form = await managerForm();
  assert.match(form.html, /id="dx-hopDongId"/);
  assert.match(form.html, /id="dx-ngayBanGiao"/);
  assert.ok(form.calls.some(c => c.action === 'HOP_DONG_LAY_TAT_CA'));
  assert.match(form.els['dx-hopDongId'].innerHTML, /value="7"/);
  assert.doesNotMatch(form.els['dx-hopDongId'].innerHTML, /value="8"/);
  assert.match(form.els['dx-hopDongId'].innerHTML, /&lt;Khách&gt;/);
  form.els['dx-hopDongId'].value = '7';
  form.els['dx-ngayBanGiao'].value = iso(30);
  form.els['dx-noiDung'].value = 'Đề nghị kết thúc';
  await form.els['dx-submit-btn'].listeners.click();
  assert.deepEqual(form.calls.find(c => c.action === 'DE_XUAT_TAO')?.data, { loai: 'ChamDutHopDong', noiDung: 'Đề nghị kết thúc', hopDongId: 7, ngayBanGiao: iso(30) });
});

test('Đề xuất chấm dứt thiếu hợp đồng hoặc ngày quá sớm không được gửi', async () => {
  const { els, calls } = await managerForm();
  els['dx-noiDung'].value = 'Kết thúc';
  await els['dx-submit-btn'].listeners.click();
  els['dx-hopDongId'] ||= { value: '' };
  els['dx-ngayBanGiao'] ||= { value: '' };
  els['dx-hopDongId'].value = '7';
  els['dx-ngayBanGiao'].value = iso(29);
  await els['dx-submit-btn'].listeners.click();
  assert.equal(calls.filter(c => c.action === 'DE_XUAT_TAO').length, 0);
});

test('Menu Công an mở lịch sử và bộ lọc dùng đủ bốn mã máy chủ', () => {
  const html = read('congan/index.html');
  assert.match(html, /<button[^>]*data-police-tab="history"[^>]*>/);
  const select = html.match(/<select[^>]*id="p-hist-type"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...select.matchAll(/value="([^"]+)"/g)].map(m => m[1]), ['NhanPhong', 'ChuyenDen', 'ChuyenDi', 'TraPhong']);
});

test('Lịch sử lọc mã TraPhong nhưng hiển thị nhãn tiếng Việt', async () => {
  const els = { 'p-from': { value: '2026-12-01' }, 'p-to': { value: '2026-12-31' }, 'p-hist-type': { value: 'TraPhong' }, 'p-hist-room': { value: 'A7' } };
  const body = {};
  let payload;
  const ctx = {
    document: { getElementById: id => els[id], querySelector: sel => sel.endsWith('tbody') ? body : null },
    window: { AppTables: { get: () => null, bind() {}, rows: (_, options) => {
      payload = options.filters();
      body.innerHTML = options.row({ hoTen: 'Khách A', soPhong: 'A7', loaiBienDong: 'TraPhong', ngayBienDong: '2026-12-01' });
      return {};
    } } },
    esc: s => String(s ?? ''), fmtDateOnly: s => s,
  };
  runInNewContext(read('congan/js/history.js'), ctx);
  await ctx.loadHistory();
  assert.equal(payload.loaiBienDong, 'TraPhong');
  assert.equal(payload.soPhong, 'A7');
  assert.match(body.innerHTML, /tag warn/);
  assert.match(body.innerHTML, /Trả phòng/);
  assert.doesNotMatch(body.innerHTML, /Khách B/);
});

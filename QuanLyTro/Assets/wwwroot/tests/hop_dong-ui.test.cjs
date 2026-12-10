const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'chutro', 'js', 'hop_dong.js'), 'utf8');
const contract = { id: 9, soPhong: 'P101', representativeName: 'Khách A', trangThai: 'HieuLuc', ngayBatDau: '2026-01-01', ngayKetThuc: '2099-01-01', giaThue: 2500000, tienCoc: 5000000 };

function screen(contracts = []) {
  const elements = new Map();
  let selected = null;
  const get = id => {
    if (!elements.has(id)) {
      let content = '';
      elements.set(id, {
        hidden: false, value: '',
        get innerHTML() { return content; },
        set innerHTML(value) {
          content = value;
          if (id === 'hop_dong-body') {
            const restored = value.match(/<tr data-id="(\d+)" class="sel"/);
            selected = restored ? { dataset: { id: restored[1] } } : null;
          }
        },
        get textContent() { return content.replace(/<[^>]*>/g, ''); },
        set textContent(value) { content = String(value); },
        querySelectorAll: () => [], addEventListener() {}, scrollIntoView() {}
      });
    }
    return elements.get(id);
  };
  const selectors = {
    '#tab-hop_dong .toolbar select': 'contract-filter',
    '#tab-hop_dong .toolbar input.inp': 'contract-search',
    '#tab-hop_dong .tblfoot span': 'contract-foot'
  };
  const calls = [], notices = [], modals = [];
  const ctx = {
    document: {
      getElementById: get,
      querySelector: selector => selector === '#hop_dong-body tr.sel' ? selected : get(selectors[selector] || selector.slice(1)),
      querySelectorAll: selector => selector === '#tab-hop_dong .kpis .kpi .val' ? [get('active'), get('expiring'), get('deposit')] : [],
      addEventListener() {}
    },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data });
      if (action === 'HOP_DONG_LAY_TAT_CA') return contracts;
      if (action === 'PHU_LUC_LAY') return { soPhong: 'P101', nguoiOCung: [] };
      if (action === 'PHU_LUC_CAP_NHAT') return {};
      throw new Error(`Unexpected action: ${action}`);
    } } },
    esc: value => String(value ?? ''), fmtMoney: value => Number(value || 0).toLocaleString('vi-VN'), fmtDateOnly: value => String(value || ''),
    toast: message => notices.push(message),
    openModal: options => modals.push(options)
  };
  const { toast, openModal } = ctx;
  runInNewContext(readFileSync(join(__dirname, '..', 'shared', 'js', 'ui.js'), 'utf8'), ctx);
  Object.assign(ctx, { toast, openModal });
  runInNewContext(source, ctx);
  const select = id => { selected = { dataset: { id: String(id) } }; ctx.updateContractFoot(); };
  return { ctx, get, select, calls, notices, modals };
}

test('Danh sách trống hướng dẫn lập hợp đồng và ẩn thao tác chọn dòng', async () => {
  const { ctx, get } = screen();
  await ctx.loadContracts();
  assert.match(get('hop_dong-body').textContent, /Chưa có hợp đồng/);
  assert.match(get('hop_dong-body').textContent, /[Ll]ập hợp đồng/);
  assert.match(get('contract-foot').textContent, /Chưa chọn hợp đồng/);
  assert.equal(get('contract-actions').hidden, true);
});

test('Có dữ liệu nhưng chưa chọn vẫn ẩn thao tác hợp đồng', async () => {
  const { ctx, get } = screen([contract]);
  await ctx.loadContracts();
  assert.match(get('hop_dong-body').textContent, /P101/);
  assert.equal(get('contract-actions').hidden, true);
  assert.match(get('contract-foot').textContent, /1 hợp đồng/);
});

test('Chọn dòng hiện thao tác và tên phòng, người đại diện tương ứng', async () => {
  const { ctx, get, select } = screen([contract]);
  await ctx.loadContracts();
  select(9);
  assert.equal(get('contract-actions').hidden, false);
  assert.match(get('contract-foot').textContent, /P101.*Khách A/);
});

test('Lọc không khớp không bị nhầm với chưa có dữ liệu và xóa trạng thái chọn', async () => {
  const { ctx, get, select } = screen([contract]);
  await ctx.loadContracts();
  select(9);
  get('contract-search').value = 'không khớp';
  ctx.renderContracts();
  assert.match(get('hop_dong-body').textContent, /Không có hợp đồng phù hợp/);
  assert.equal(get('contract-actions').hidden, true);
  assert.match(get('contract-foot').textContent, /Chưa chọn hợp đồng/);
});

test('Refresh giữ hợp đồng đã chọn để modal phụ lục đang mở lưu an toàn', async () => {
  const { ctx, get, select, calls, modals } = screen([contract]);
  await ctx.loadContracts();
  select(9);
  await ctx.moPhuLuc();
  ctx.openModal = options => modals.push(options);
  ctx.themNguoiOChung();
  const form = modals.at(-1);
  let resolveRefresh;
  let loadCount = 0;
  const bridgeCall = ctx.window.bridge.call;
  ctx.window.bridge.call = (action, data) => {
    if (action === 'HOP_DONG_LAY_TAT_CA' && ++loadCount === 1) {
      return new Promise(resolve => { resolveRefresh = () => resolve([contract]); });
    }
    return bridgeCall(action, data);
  };
  const refresh = ctx.loadContracts();
  await Promise.resolve();
  resolveRefresh();
  await refresh;
  await form.onSubmit({ hoTen: 'Nguoi moi', cccd: '012345678901', ngaySinh: '2000-01-01', queQuan: 'Da Nang' });
  const saved = calls.find(call => call.action === 'PHU_LUC_CAP_NHAT');
  assert.equal(saved?.data.nguoiOCung.length, 1);
  assert.equal(get('contract-actions').hidden, false);
  assert.equal(get('phu_luc').hidden, false);
});

test('Form phụ lục cũ không lưu khi hợp đồng đã bị lọc khỏi danh sách', async () => {
  const { ctx, get, select, calls, modals } = screen([contract]);
  await ctx.loadContracts();
  select(9);
  await ctx.moPhuLuc();
  ctx.themNguoiOChung();
  const form = modals.at(-1);
  get('contract-search').value = 'không khớp';
  ctx.renderContracts();
  await assert.rejects(form.onSubmit({ hoTen: 'Nguoi moi' }), /Hợp đồng đã thay đổi/);
  assert.equal(calls.some(call => call.action === 'PHU_LUC_CAP_NHAT'), false);
});

test('Lập hợp đồng mở phần tiếp nhận trước khi tải yêu cầu', async () => {
  const { ctx, get } = screen();
  get('contract-intake').open = false;
  let loaded = false;
  ctx.window.RentalWorkflow = { load: async () => {
    assert.equal(get('contract-intake').open, true);
    loaded = true;
  } };
  await ctx.createContract();
  assert.equal(loaded, true);
});

test('Đổi hợp đồng đóng phụ lục cũ và không cho sửa nhầm người ở chung', async () => {
  const { ctx, get, select, modals, notices } = screen([contract, { ...contract, id: 10, soPhong: 'P102' }]);
  await ctx.loadContracts();
  select(9);
  await ctx.moPhuLuc();
  assert.equal(get('phu_luc').hidden, false);
  select(10);
  assert.equal(get('phu_luc').hidden, true);
  ctx.themNguoiOChung();
  assert.equal(modals.length, 0);
  assert.match(notices.join(' '), /chọn hợp đồng/i);
});

test('Gia hạn lấy ngày hợp đồng, kẹp cuối tháng và gửi đúng ngày đang chọn', async () => {
  const { ctx, modals, calls } = screen([{ ...contract, ngayKetThuc: '2028-01-31' }]);
  await ctx.loadContracts();
  ctx.renewContract(9);
  const form = modals.at(-1);
  assert.equal(form.fields[0].value, '2028-01-31');
  assert.deepEqual(Array.from(form.fields[0].monthSteps), [1, 3, 6, 12]);
  for (const [date, months, want] of [
    ['2028-01-31', 1, '2028-02-29'], ['2027-01-31', 1, '2027-02-28'],
    ['2028-01-31', 3, '2028-04-30'], ['2028-08-31', 6, '2029-02-28'],
    ['2028-02-29', 12, '2029-02-28']
  ]) assert.equal(ctx.addMonthsIso(date, months), want);
  ctx.window.bridge.call = async (action, data) => { calls.push({ action, data: structuredClone(data) }); return []; };
  await assert.rejects(form.onSubmit({ newEndDate: '2028-01-31' }), /sau ngày kết thúc/);
  await form.onSubmit({ newEndDate: '2028-04-30' });
  assert.deepEqual(calls.find(c => c.action === 'HOP_DONG_GIA_HAN').data, { hopDongId: 9, newEndDate: '2028-04-30' });
});

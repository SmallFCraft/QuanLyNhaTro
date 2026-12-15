const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'chutro', 'js', 'hop_dong.js'), 'utf8');
const contract = { id: 9, soPhong: 'P101', representativeName: 'Khách A', trangThai: 'HieuLuc', ngayBatDau: '2026-01-01', ngayKetThuc: '2099-01-01', giaThue: 2500000, tienCoc: 5000000 };

function screen(contracts = [], summary = null) {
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
  let table;
  ctx.window.AppTables = {
    get: () => table,
    bind() {},
    rows(body, options) {
      const reload = async () => {
        const old = selected?.dataset.id;
        const params = { table: true, draw: 1, start: 0, length: 25, ...options.filters() };
        let result = await ctx.window.bridge.call(options.action, params);
        if (Array.isArray(result)) {
          let data = result;
          if (params.trangThai) data = data.filter(c => c.trangThai === params.trangThai);
          if (params.search) data = data.filter(c => `${c.soPhong} ${c.representativeName} ${c.ghiChu || ''}`.toLowerCase().includes(params.search.toLowerCase()));
          result = { data: data.slice(0, 25), recordsTotal: result.length, recordsFiltered: data.length,
            summary: summary || { total: result.length, active: result.filter(c => c.trangThai === 'HieuLuc').length, pending: 0, closed: 0, expiring: 0, deposit: 5000000 } };
        }
        options.onData(result);
        body.innerHTML = result.data.map(options.row).join('') || (result.recordsTotal ? options.language.zeroRecords : options.language.emptyTable);
        selected = result.data.some(c => String(c.id) === old) ? { dataset: { id: old } } : null;
        options.onDraw();
      };
      table = { refresh: reload, reload };
      table.ready = reload();
      return table;
    }
  };
  runInNewContext(source, ctx);
  const load = ctx.loadContracts;
  ctx.loadContracts = async () => { await load(); await table?.ready; };
  const select = id => { selected = { dataset: { id: String(id) } }; ctx.updateContractFoot(); };
  return { ctx, get, select, calls, notices, modals };
}

test('Hợp đồng tải trang SQL và dùng KPI toàn bộ dữ liệu, giữ bộ lọc khi làm mới', async () => {
  const { ctx, get, calls } = screen([contract], { total: 81, active: 60, pending: 10, closed: 11, expiring: 7, deposit: 90000000 });
  await ctx.loadContracts();
  assert.equal(calls[0].data.table, true);
  assert.equal(calls[0].data.length, 25);
  assert.match(get('active').textContent, /60.*81 HĐ/);
  assert.match(get('deposit').textContent, /90.000.000/);
  assert.match(get('contract-filter').textContent, /Chờ nhận phòng \(10\)/);
  get('contract-filter').value = 'HieuLuc';
  get('contract-search').value = 'P101';
  await ctx.renderContracts();
  assert.equal(calls.at(-1).data.trangThai, 'HieuLuc');
  assert.equal(calls.at(-1).data.search, 'P101');
  await ctx.loadContracts();
  assert.equal(get('contract-filter').value, 'HieuLuc');
});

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
  assert.match(get('contract-foot').textContent, /Chưa chọn hợp đồng/);
  assert.doesNotMatch(get('contract-foot').textContent, /\d+ hợp đồng/);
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
  await ctx.renderContracts();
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
  await ctx.renderContracts();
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

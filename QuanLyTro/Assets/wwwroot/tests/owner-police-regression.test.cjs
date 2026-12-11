const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const wwwroot = join(__dirname, '..');
const ownerHtml = readFileSync(join(wwwroot, 'chutro', 'index.html'), 'utf8');
const staffHtml = readFileSync(join(wwwroot, 'nhanvien', 'index.html'), 'utf8');
const ownerJs = readFileSync(join(wwwroot, 'chutro', 'js', 'main.js'), 'utf8');
const staffJs = readFileSync(join(wwwroot, 'chutro', 'js', 'utils.js'), 'utf8') + '\n' + readFileSync(join(wwwroot, 'nhanvien', 'main.js'), 'utf8');
const policeMainJs = readFileSync(join(wwwroot, 'congan', 'js', 'main.js'), 'utf8');
const residenceJs = readFileSync(join(wwwroot, 'congan', 'js', 'residence.js'), 'utf8');
const policeHtml = readFileSync(join(wwwroot, 'congan', 'index.html'), 'utf8');
const tagOf = (html, id) => [...html.matchAll(/<(\w+)\b[^>]*>/g)].map(([t]) => t).find(t => t.includes(`id="${id}"`)) || '';

test('Chủ trọ quản lý nhân viên và người thuê chung một trang Tài khoản, không còn tab Người thuê', () => {
  assert.doesNotMatch(ownerHtml, /data-tab="khach_thue"/, 'Không giữ mục Người thuê riêng');
  assert.doesNotMatch(ownerHtml, /id="tab-khach_thue"/, 'Không giữ pane Người thuê riêng');
  assert.match(ownerHtml, /data-tab="tai_khoan"/);
  assert.match(ownerJs, /tai_khoan:\s*\(\)\s*=>\s*refreshAccountsPane\(\)/);
  assert.doesNotMatch(ownerJs, /khach_thue:/);
});

test('Kỳ cước dùng input tháng gốc và mặc định là tháng hiện tại của máy', () => {
  for (const id of ['inv-month']) {
    const tag = tagOf(staffHtml, id);
    assert.match(tag, /^<input\b/, `${id} phải là input tháng`);
    assert.match(tag, /type="month"/, `${id} phải dùng type="month"`);
    assert.doesNotMatch(tag, /<option>/);
  }

  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  for (const initialMonth of ['', '2025-01']) {
    const els = { 'inv-month': { value: initialMonth } };
    let initialize;
    const ctx = {
      document: {
        addEventListener(type, callback) { if (type === 'DOMContentLoaded') initialize = callback; },
        getElementById: id => els[id] ??= { addEventListener() {}, querySelector: () => null },
        querySelectorAll: () => [],
      },
      window: { location: { search: '' }, bridge: { call: async () => [] }, AppTables: { get: () => null, rows() {} } },
      URLSearchParams, startAutoRefresh() {},
    };
    runInNewContext(staffJs, ctx);
    initialize();
    assert.equal(els['inv-month'].value, initialMonth || thisMonth, 'Khởi tạo tháng hiện tại, giữ kỳ người dùng đã chọn');
  }
});

function loadResidence({ status = 'all', room = '', cache }) {
  const captured = {}, body = {}, foot = {};
  const els = {
    'p-res-status-filter': { value: status },
    'p-res-room-filter': { value: room },
  };
  const ctx = {
    cache,
    window: { bridge: { call: async () => cache }, AppTables: {
      get: () => null, bind() {}, rows: (_, options) => {
        const filters = options.filters();
        const list = cache.filter(t => (!filters.room || t.soPhong === filters.room) &&
          (filters.tamTru == null || t.daDangKyTamTru === filters.tamTru));
        body.innerHTML = list.map(options.row).join('') || 'Không có bản ghi';
        foot.textContent = `Tổng: ${list.length} bản ghi`;
        return {};
      }
    } },
    document: {
      addEventListener() {},
      getElementById: id => els[id] ?? null,
      querySelector: selector => selector.endsWith('tbody') ? body : foot,
      createElement: () => ({ set href(v) { captured.href = v; }, get href() { return captured.href; }, set download(v) { captured.filename = v; }, click() {} }),
      body: { appendChild() {}, removeChild() {} },
    },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    Blob: class { constructor(parts) { captured.csv = parts.join(''); captured.type = arguments[1]?.type; } },
    esc: value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])),
    fmtDateOnly: iso => String(iso).slice(8, 10) + '/' + String(iso).slice(5, 7) + '/' + String(iso).slice(0, 4),
    toast: (msg, kind) => { captured.toast = msg; captured.kind = kind; },
  };
  runInNewContext(policeMainJs + '\npoliceCache = cache;\n' + residenceJs, ctx);
  return { ctx, captured, els, body, foot };
}

const cache = [
  { hoTen: 'Trần Văn B', ngaySinh: '1995-05-05', cccd: '901', queQuan: 'Đà Nẵng, "QA"', soPhong: 'P101', daDangKyTamTru: true },
  { hoTen: 'Ngô Thị E', ngaySinh: '1996-06-06', cccd: '902', queQuan: 'Quảng Nam', soPhong: 'P102', daDangKyTamTru: false },
];

test('Tạm trú có một lối vào và mặc định xem mọi trạng thái đăng ký', () => {
  const links = [...policeHtml.matchAll(/<button\b[^>]*data-police-tab="residence"[^>]*>/g)];
  assert.equal(links.length, 1, 'Không tách Chưa nộp hồ sơ thành mục menu riêng');
  const filter = policeHtml.match(/<select\b[^>]*id="p-res-status-filter"[^>]*>([\s\S]*?)<\/select>/)?.[1] || '';
  const values = [...filter.matchAll(/<option\b[^>]*value="([^"]*)"/g)].map(([, value]) => value);
  assert.deepEqual(values, ['all', 'registered', 'unregistered']);
  const { ctx, body } = loadResidence({ status: values[0], cache });
  ctx.renderResidence(cache);
  assert.match(body.innerHTML, /Trần Văn B/);
  assert.match(body.innerHTML, /Ngô Thị E/);
});

test('Đổi trạng thái và phòng cập nhật cùng bảng tạm trú, không để lại dòng cũ', () => {
  const { ctx, els, body, foot } = loadResidence({ cache });
  for (const [status, room, names] of [
    ['all', '', ['Trần Văn B', 'Ngô Thị E']],
    ['registered', '', ['Trần Văn B']],
    ['unregistered', '', ['Ngô Thị E']],
    ['registered', 'P102', []],
    ['all', 'P102', ['Ngô Thị E']],
  ]) {
    els['p-res-status-filter'].value = status;
    els['p-res-room-filter'].value = room;
    ctx.renderResidence(cache);
    for (const person of cache) assert.equal(body.innerHTML.includes(person.hoTen), names.includes(person.hoTen));
    assert.equal(foot.textContent, `Tổng: ${names.length} bản ghi`);
    if (!names.length) assert.match(body.innerHTML, /Không có bản ghi/);
  }
});

test('Xuất Đã nộp hồ sơ khớp bộ lọc phòng và trạng thái trên bảng', async () => {
  const { ctx, captured, body } = loadResidence({ status: 'registered', room: 'P101', cache });
  ctx.renderResidence(cache);
  assert.match(body.innerHTML, /Trần Văn B/);
  assert.doesNotMatch(body.innerHTML, /Ngô Thị E/);
  await ctx.exportResidence();
  assert.match(captured.csv, /"Trần Văn B"[\s\S]*"Đã nộp hồ sơ"/);
  assert.doesNotMatch(captured.csv, /Ngô Thị E/);
  assert.match(captured.filename, /^DaNopHoSoTamTru_\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(captured.toast, /Đã xuất 1 công dân đã nộp hồ sơ ra file CSV$/);
});

test('Xuất "Tất cả" ghi đúng trạng thái từng dòng, tên file trung tính và escape CSV', async () => {
  const { ctx, captured } = loadResidence({ status: 'all', cache });
  await ctx.exportResidence();
  assert.match(captured.csv, /"Trần Văn B","05\/05\/1995","901","Đà Nẵng, ""QA""","P101","","Đã nộp hồ sơ","","Chưa có hợp đồng"/);
  assert.match(captured.csv, /"Ngô Thị E","06\/06\/1996","902","Quảng Nam","P102","","Chưa nộp hồ sơ","","Chưa có hợp đồng"/);
  assert.doesNotMatch(captured.href, /^https?:/);
  assert.match(captured.filename, /^TamTru_\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(captured.toast, /Đã xuất 2 công dân ra file CSV$/);
  assert.equal(captured.kind, 'ok');
});

test('Xuất "Chỉ chưa nộp hồ sơ" vẫn lọc, đặt tên riêng và báo đúng số dòng', async () => {
  const { ctx, captured } = loadResidence({ status: 'unregistered', cache });
  await ctx.exportResidence();
  assert.doesNotMatch(captured.csv, /Trần Văn B/);
  assert.match(captured.csv, /"Ngô Thị E"[\s\S]*"Chưa nộp hồ sơ"/);
  assert.match(captured.filename, /^ChuaNopHoSoTamTru_\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(captured.toast, /Đã xuất 1 công dân chưa nộp hồ sơ ra file CSV$/);
});

test('Không có bản ghi hợp lọc thì không tạo file và báo trung tính', async () => {
  const { ctx, captured } = loadResidence({ status: 'unregistered', cache: [cache[0]] });
  await ctx.exportResidence();
  assert.equal(captured.csv, undefined);
  assert.equal(captured.kind, 'info');
  assert.match(captured.toast, /Không có bản ghi.*để xuất/);
});

test('Màn hình Công an cân bằng thẻ div và không còn code chết tham chiếu DOM cũ', () => {
  const policeMainJs = readFileSync(join(wwwroot, 'congan', 'js', 'main.js'), 'utf8');
  const mainMatch = policeHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/);
  assert.ok(mainMatch, 'congan/index.html phải có thẻ <main>');
  const countDivs = html => [
    (html.match(/<div\b/g) || []).length,
    (html.match(/<\/div>/g) || []).length,
  ];
  const [mainOpen, mainClose] = countDivs(mainMatch[1]);
  assert.equal(mainOpen, mainClose, 'Thẻ <div> bên trong <main> của congan/index.html phải cân bằng');
  const [docOpen, docClose] = countDivs(policeHtml);
  assert.equal(docOpen, docClose, 'Toàn bộ thẻ <div> trong congan/index.html phải cân bằng');

  for (const dead of [
    'data-police-focus', 'polCccd', 'polName', 'policeTableBody',
    'policeCountText', 'policeSearchForm', 'btnPoliceExportExcel',
    'searchPolice', 'renderPoliceResults', 'exportPoliceResults',
  ]) {
    assert.ok(!policeHtml.includes(dead), `congan/index.html không được còn tham chiếu cũ: ${dead}`);
    assert.ok(!policeMainJs.includes(dead), `congan/js/main.js không được còn code chết: ${dead}`);
  }
});


test('Nhãn hợp đồng chấm dứt không khẳng định đã thanh lý', () => {
  const source = readFileSync(join(wwwroot, 'chutro/js/hop_dong.js'), 'utf8');
  const select = {};
  const ctx = { document: { getElementById: () => select, addEventListener() {} }, esc: String };
  runInNewContext(source, ctx);
  assert.equal(runInNewContext('CONTRACT_STATUS.ChamDut.label', ctx), 'Đã chấm dứt');
  ctx.buildContractFilter();
  assert.match(select.innerHTML, /Đã chấm dứt/);
  assert.doesNotMatch(select.innerHTML, /thanh lý/);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const wwwroot = join(__dirname, '..');
const ownerHtml = readFileSync(join(wwwroot, 'chutro', 'index.html'), 'utf8');
const ownerJs = readFileSync(join(wwwroot, 'chutro', 'js', 'main.js'), 'utf8');
const residenceJs = readFileSync(join(wwwroot, 'congan', 'js', 'residence.js'), 'utf8');
const tagOf = (html, id) => [...html.matchAll(/<(\w+)\b[^>]*>/g)].map(([t]) => t).find(t => t.includes(`id="${id}"`)) || '';

test('Sidebar chủ trọ có lối vào Người thuê dùng data-tab của bảng có thật', () => {
  const link = [...ownerHtml.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)].map(([t]) => t).find(t => t.includes('data-tab="khach_thue"'));
  assert.ok(link, 'Thiếu mục Người thuê trong sidebar chủ trọ');
  assert.match(link, /<span>Người thuê<\/span>/);
  assert.equal(tagOf(ownerHtml, 'tab-khach_thue'), '<div id="tab-khach_thue" hidden>');
  assert.match(ownerJs, /khach_thue:\s*\(\)\s*=>\s*loadTenants\(\)/);
});

test('Kỳ cước dùng input tháng gốc và mặc định là tháng hiện tại của máy', () => {
  for (const id of ['util-month', 'inv-month']) {
    const tag = tagOf(ownerHtml, id);
    assert.match(tag, /^<input\b/, `${id} phải là input tháng`);
    assert.match(tag, /type="month"/, `${id} phải dùng type="month"`);
    assert.doesNotMatch(tag, /<option>/);
  }

  const els = {
    'util-month': { value: '' },
    'inv-month': { value: '' },
  };
  const ctx = { document: { addEventListener() {}, getElementById: id => els[id] ?? null } };
  runInNewContext(ownerJs, ctx);
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  ctx.initBillingMonths();
  assert.equal(els['util-month'].value, thisMonth);
  assert.equal(els['inv-month'].value, thisMonth);

  els['util-month'].value = '2025-01';
  ctx.initBillingMonths();
  assert.equal(els['util-month'].value, '2025-01', 'Không được ghi đè kỳ người dùng đã chọn');
});

function loadResidence({ status = 'all', cache }) {
  const captured = {};
  const els = {
    'p-res-status-filter': { value: status },
    'p-res-room-filter': { value: '' },
  };
  const ctx = {
    policeCache: cache,
    document: {
      getElementById: id => els[id] ?? null,
      createElement: () => ({ set href(v) { captured.href = v; }, get href() { return captured.href; }, set download(v) { captured.filename = v; }, click() {} }),
      body: { appendChild() {}, removeChild() {} },
    },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    Blob: class { constructor(parts) { captured.csv = parts.join(''); captured.type = arguments[1]?.type; } },
    fmtDateOnly: iso => String(iso).slice(8, 10) + '/' + String(iso).slice(5, 7) + '/' + String(iso).slice(0, 4),
    toast: (msg, kind) => { captured.toast = msg; captured.kind = kind; },
  };
  runInNewContext(residenceJs, ctx);
  return { ctx, captured };
}

const cache = [
  { hoTen: 'Trần Văn B', ngaySinh: '1995-05-05', cccd: '901', queQuan: 'Đà Nẵng, "QA"', soPhong: 'P101', daDangKyTamTru: true },
  { hoTen: 'Ngô Thị E', ngaySinh: '1996-06-06', cccd: '902', queQuan: 'Quảng Nam', soPhong: 'P102', daDangKyTamTru: false },
];

test('Xuất "Tất cả" ghi đúng trạng thái từng dòng, tên file trung tính và escape CSV', async () => {
  const { ctx, captured } = loadResidence({ status: 'all', cache });
  await ctx.exportResidence();
  assert.match(captured.csv, /"Trần Văn B","05\/05\/1995","901","Đà Nẵng, ""QA""","P101","Đã đăng ký"/);
  assert.match(captured.csv, /"Ngô Thị E","06\/06\/1996","902","Quảng Nam","P102","Chưa đăng ký"/);
  assert.doesNotMatch(captured.href, /^https?:/);
  assert.match(captured.filename, /^TamTru_\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(captured.toast, /Đã xuất 2 công dân ra file CSV$/);
  assert.equal(captured.kind, 'ok');
});

test('Xuất "Chỉ chưa đăng ký" vẫn lọc, đặt tên riêng và báo đúng số dòng', async () => {
  const { ctx, captured } = loadResidence({ status: 'unregistered', cache });
  await ctx.exportResidence();
  assert.doesNotMatch(captured.csv, /Trần Văn B/);
  assert.match(captured.csv, /"Ngô Thị E"[\s\S]*"Chưa đăng ký"/);
  assert.match(captured.filename, /^ChuaDangKyTamTru_\d{4}-\d{2}-\d{2}\.csv$/);
  assert.match(captured.toast, /Đã xuất 1 công dân chưa đăng ký ra file CSV$/);
});

test('Không có bản ghi hợp lọc thì không tạo file và báo trung tính', async () => {
  const { ctx, captured } = loadResidence({ status: 'unregistered', cache: [cache[0]] });
  await ctx.exportResidence();
  assert.equal(captured.csv, undefined);
  assert.equal(captured.kind, 'info');
  assert.match(captured.toast, /Không có bản ghi.*để xuất/);
});

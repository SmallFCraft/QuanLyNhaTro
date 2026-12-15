const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

test('nút động giữ nội dung và handler, cập nhật icon khi đổi trạng thái', () => {
  let ready, mutate;
  const attrs = {}, classes = new Set();
  const button = { textContent: 'Duyệt', dataset: {}, onclick: () => 42,
    matches: () => false,
    classList: { add: x => classes.add(x), remove: x => classes.delete(x) },
    setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; },
    hasAttribute: k => k in attrs, getAttribute: k => attrs[k],
    style: { setProperty() {} }
  };
  const handler = button.onclick;
  const ctx = { window: { location: { search: '' } }, document: {
    addEventListener: (type, fn) => { if (fn.name === 'observeActionButtons') ready = fn; },
    querySelectorAll: () => [button], documentElement: {}
  }, MutationObserver: class { constructor(fn) { mutate = fn; } observe() {} } };
  runInNewContext(readFileSync(join(__dirname, '../shared/js/app-shell.js'), 'utf8'), ctx);
  assert.ok(ready, 'thiếu bộ đồng bộ icon');
  ready();
  assert.equal(classes.has('icon-btn'), true, 'phải tái sử dụng component icon-btn');
  assert.equal(button.dataset.actionIcon, 'approve');
  assert.equal(attrs['aria-label'], 'Duyệt');
  assert.equal(button.textContent, 'Duyệt');
  assert.equal(button.onclick, handler);
  button.textContent = 'Đang gửi…'; mutate();
  assert.equal(classes.has('action-icon'), false);
  button.textContent = 'Từ chối'; mutate();
  assert.equal(button.dataset.actionIcon, 'reject');
  assert.equal(attrs['aria-label'], 'Từ chối');
  button.textContent = 'Sửa'; mutate();
  assert.equal(button.dataset.actionIcon, 'edit');
  const actionIcons = [];
  for (const label of ['Phân công quản lý', 'Ủy quyền hợp đồng', 'Thu hồi ủy quyền', 'Xóa']) {
    button.textContent = label; mutate(); actionIcons.push(button.dataset.actionIcon);
  }
  assert.equal(new Set(actionIcons).size, 4, 'các thao tác khác nhau phải có icon riêng');
  for (const label of ['Đổi nhân viên', 'Gia hạn hợp đồng', 'Thu tiền mặt', 'Chỉ lưu chỉ số', 'Tải lại yêu cầu', 'Từ chối hợp đồng', 'Sao chép thông tin', 'Nộp tệp', 'Bật camera', 'Hoàn tác', 'Áp dụng bộ lọc', 'Bỏ lọc', 'Tạm dừng cập nhật', 'QR chuyển khoản']) {
    button.textContent = label; mutate();
    assert.equal(classes.has('icon-btn'), true, label);
    assert.equal(button.dataset.actionLabel, label);
  }
  for (const [label, icon] of [['Xác nhận từ chối', 'reject'], ['Áp dụng bộ lọc', 'filter'], ['Bỏ lọc', 'undo']]) {
    button.textContent = label; mutate();
    assert.equal(button.dataset.actionIcon, icon, label);
  }
  for (const [label, icon] of [
    ['Lưu', 'save'], ['Chỉ lưu chỉ số', 'save'], ['Gia hạn hợp đồng', 'renew'],
    ['Lưu & lập hóa đơn', 'invoice'], ['Ghi nhận tiền cọc', 'payment'],
    ['Đóng xem tệp', 'close'], ['Tiếp nhận', 'play'],
    ['Ghi nhận kết quả', 'result'], ['Ghi nhận cọc đã thu', 'payment'],
    ['In phiếu', 'print'], ['Xuất danh sách', 'export'], ['Đặt lại mật khẩu', 'key'],
    ['Khóa tài khoản', 'lock'], ['Mở khóa tài khoản', 'unlock'],
    ['Đóng', 'close'], ['Từ chối', 'reject'], ['Báo sự cố', 'warning'],
    ['Ghi điện nước', 'meter'], ['Thêm vào lịch của tôi', 'calendar'],
    ['Chấm dứt hợp đồng', 'terminate'], ['Hoàn tác', 'undo'],
    ['Đối chiếu CCCD / tài khoản', 'identity'], ['Tra cứu', 'search']
  ]) {
    button.textContent = label; mutate();
    assert.equal(button.dataset.actionIcon, icon, label);
  }
  for (const [action, icon] of Object.entries({ assign: 'assign', start: 'play', complete: 'result', forward: 'send', confirm: 'identity', create: 'contract', renew: 'renew', deposit: 'payment', code: 'qr' })) {
    button.dataset.rental = action; button.textContent = 'Thao tác'; mutate();
    assert.equal(button.dataset.actionIcon, icon, action);
  }
  button.dataset.rental = 'assign';
  button.textContent = 'Nhân viên khác'; mutate();
  assert.equal(button.dataset.actionIcon, 'assign', 'chọn theo action, không phụ thuộc nhãn');
  delete button.dataset.rental;
  button.textContent = '';
  attrs['aria-label'] = 'Trả phòng';
  button.querySelector = () => ({ tagName: 'svg' });
  mutate();
  assert.equal(button.dataset.actionIcon, 'native');
  assert.equal(button.dataset.actionLabel, 'Trả phòng');
  button.querySelector = () => null;
  button.textContent = 'Xóa'; attrs['aria-label'] = 'Xóa tệp hợp đồng.pdf';
  mutate();
  assert.equal(attrs['aria-label'], 'Xóa tệp hợp đồng.pdf');
  button.textContent = 'Lưu'; delete attrs['aria-label']; delete attrs.title;
  mutate();
  button.textContent = 'Đang lưu…'; mutate();
  assert.equal(attrs['aria-label'], 'Đang lưu…');
  assert.equal(attrs.title, 'Đang lưu…');
});

test('nút khách thuê giữ chữ và handler cả sau cập nhật DOM', () => {
  let ready, mutate;
  const classes = new Set();
  const button = { textContent: 'Đặt lịch xem phòng', dataset: {}, onclick: () => 42,
    matches: () => false, closest: selector => selector.includes('.tenant-page') ? {} : null,
    querySelector: () => ({ tagName: 'svg' }), getAttribute() {}, setAttribute() {},
    classList: { add: x => classes.add(x), remove: x => classes.delete(x) } };
  const handler = button.onclick;
  const ctx = { window: { location: { search: '' } }, document: {
    addEventListener: (type, fn) => { if (fn.name === 'observeActionButtons') ready = fn; },
    querySelectorAll: () => [button], documentElement: {}
  }, MutationObserver: class { constructor(fn) { mutate = fn; } observe() {} } };
  runInNewContext(readFileSync(join(__dirname, '../shared/js/app-shell.js'), 'utf8'), ctx);
  ready();
  for (const label of ['Đặt lịch xem phòng', 'Hồ sơ tạm trú', 'Xác nhận nhận phòng', 'Đồng ý điều khoản']) {
    button.textContent = label; mutate();
    assert.equal(classes.has('action-icon'), false, label);
    assert.equal(classes.has('icon-btn'), false, label);
    assert.equal(button.onclick, handler);
    assert.equal(button.textContent, label);
  }
});

for (const [form, labels] of [
  ['#formRegister', ['Gửi mã xác minh', 'Đang xử lý…', 'Gửi lại sau 30s', 'Gửi lại mã', 'Xác nhận mã và tạo tài khoản']],
  ['#login-form', ['Đăng nhập', 'Tạo tài khoản và đăng nhập', 'Đang kiểm tra phiên…', 'Đăng nhập']],
  ['.modal', ['Lưu & lập hóa đơn', 'Chỉ lưu chỉ số', 'Đang lưu…', 'Chỉ lưu chỉ số', 'Hủy']],
  ['[role="dialog"]', ['Gửi', 'Đang gửi…', 'Gửi', 'Đóng']],
  ['[role="alertdialog"]', ['Hủy', 'Đồng ý']],
  ['dialog', ['Áp dụng', 'Hủy']]
]) test(`nút trong ${form} giữ chữ khi đổi trạng thái`, () => {
  let ready, mutate;
  const classes = new Set();
  const button = { textContent: labels[0], dataset: {}, onclick: () => 42,
    matches: () => false, closest: selector => selector.split(/,\s*/).includes(form) ? {} : null,
    getAttribute() {}, setAttribute() {},
    classList: { add: x => classes.add(x), remove: x => classes.delete(x) } };
  const handler = button.onclick;
  const ctx = { window: { location: { search: '' } }, document: {
    addEventListener: (type, fn) => { if (fn.name === 'observeActionButtons') ready = fn; },
    querySelectorAll: () => [button], documentElement: {}
  }, MutationObserver: class { constructor(fn) { mutate = fn; } observe() {} } };
  runInNewContext(readFileSync(join(__dirname, '../shared/js/app-shell.js'), 'utf8'), ctx);
  ready();
  for (const label of labels) {
    button.textContent = label; mutate();
    assert.equal(classes.has('action-icon'), false, label);
    assert.equal(classes.has('icon-btn'), false, label);
    assert.equal(button.dataset.actionIcon, undefined, label);
    assert.equal(button.textContent, label);
    assert.equal(button.onclick, handler);
  }
});

test('các vai trò và trang xác thực đều nạp bản giữ nhãn nút trong hộp thoại', () => {
  for (const role of ['administrator', 'auth', 'chutro', 'congan', 'khachthue', 'letan', 'nhanvien', 'quanly']) {
    const html = readFileSync(join(__dirname, '..', role, 'index.html'), 'utf8');
    const version = Number(html.match(/shared\/js\/app-shell\.js\?v=(\d+)/)?.[1]);
    assert.ok(version >= 21, role);
  }
});

test('mọi loại icon sinh ra có glyph CSS, không ẩn nút điều hướng', () => {
  const js = readFileSync(join(__dirname, '../shared/js/app-shell.js'), 'utf8');
  const css = readFileSync(join(__dirname, '../shared/css/base.css'), 'utf8');
  const mapping = js.slice(js.indexOf('const icons = ['), js.indexOf('const rentalIcons'));
  for (const [, icon] of mapping.matchAll(/\['([^']+)',/g)) {
    assert.ok(css.includes(`[data-action-icon="${icon}"]`), `thiếu glyph: ${icon}`);
  }
  assert.ok(js.includes('[data-ok]'));
  assert.ok(js.includes('switchTenantTab('));
});

test('nút duyệt dùng cùng nền trắng với nút thao tác chung', () => {
  const css = readFileSync(join(__dirname, '../shared/css/base.css'), 'utf8');
  assert.match(css, /body[^{}]*\.btn\.action-icon\[data-action-icon="approve"\]\s*\{[^}]*background:\s*var\(--surface-card\)/);
});


test('nút từ chối dùng cùng nền trắng với nút thao tác chung', () => {
  const css = readFileSync(join(__dirname, '../shared/css/base.css'), 'utf8');
  assert.ok(/body[^{}]*\.btn\.action-icon\[data-action-icon="reject"\]\s*\{[^}]*background:\s*var\(--surface-card\)/.test(css));
});


test('Nút xác nhận và cập nhật lịch xem phòng luôn giữ nhãn chữ', () => {
  let ready;
  const buttons = ['Xác nhận lịch', 'Từ chối lịch', 'Ghi nhận nhu cầu', 'Cập nhật nhu cầu'].map(textContent => ({
    textContent, dataset: {}, matches: () => false, closest: selector => selector.includes('.lich-actions') ? {} : null,
    classList: { add() {}, remove() {} }, setAttribute() {}, getAttribute() {}
  }));
  const ctx = { window: {}, document: { documentElement: {}, querySelectorAll: () => buttons,
    addEventListener(type, fn) { if (fn.name === 'observeActionButtons') ready = fn; } }, MutationObserver: class { observe() {} } };
  runInNewContext(readFileSync(join(__dirname, '../shared/js/app-shell.js'), 'utf8'), ctx);
  ready();
  for (const b of buttons) assert.equal(b.dataset.actionIcon, undefined, b.textContent);
});

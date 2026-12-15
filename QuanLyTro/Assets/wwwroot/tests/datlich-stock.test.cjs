// Run with: node --test datlich-stock.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const html = readFileSync(join(root, 'datlich.html'), 'utf8');
const room = { phongId: 11, soPhong: '103', tenKhu: 'Khu A', giaThue: 2500000, soNguoiToiDa: 3 };
const other = { ...room, phongId: 12, soPhong: '106' };
const success = data => ({ success: true, data });
const settle = () => new Promise(resolve => setImmediate(resolve));

async function openPage(initial, reducedMotion = false) {
  const elements = {}, listeners = {}, timers = [], bookings = [], animations = [];
  const doc = {
    addEventListener: (type, handler) => { listeners[type] = handler; }, querySelector: () => null,
    getElementById(id) {
      if (elements[id]) return elements[id];
      const tag = html.match(new RegExp(`<\\w+\\b[^>]*\\bid="${id}"[^>]*>`))?.[0] || '';
      const attributes = Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
      return elements[id] = {
        id, value: '', textContent: '', dataset: {}, disabled: false, hidden: /\bhidden(?:\s|>)/.test(tag),
        tagName: id === 'bookPhong' ? 'SELECT' : 'DIV', children: [],
        get innerHTML() { return this._html || ''; },
        set innerHTML(value) {
          this._html = value;
          this.children = [...value.matchAll(/<article\b[^>]*>/g)].map(() => ({ hidden: false }));
        },
        contains(el) { return el === this; },
        getBoundingClientRect() { return { height: this.children.filter(card => !card.hidden).length * 100 }; },
        animate(keyframes, options) {
          const animation = { keyframes, options, cancelled: false, onfinish: null, cancel() { this.cancelled = true; } };
          animations.push(animation);
          return animation;
        },
        before() {}, closest() { return { append() {} }; },
        click() {},
        addEventListener(type, handler) { this[type] = handler; },
        setAttribute(name, value) { attributes[name] = String(value); },
        getAttribute(name) { return attributes[name] ?? null; },
        focus() { doc.activeElement = this; },
        scrollIntoView() { this.scrolled = true; },
        requestSubmit() { return this.submit({ preventDefault() {} }); },
        replaceChildren(...opts) { this.options = opts; this.value = ''; },
        add(opt) { this.options.push(opt); },
      };
    },
  };
  doc.getElementById('bookSdt');
  doc.getElementById('bookEmail').value = 'guest@example.com';
  doc.getElementById('bookSoNguoi').value = '2';
  const page = { read: () => success(initial), book: () => success({}), lookup: () => success({}), lookups: [], loads: 0, elements, doc, listeners, timers, bookings, animations };
  const ctx = { document: doc, requestAnimationFrame: setImmediate, setInterval: (tick, ms) => timers.push({ tick, ms }),
    Option: class { constructor(text, value) { this.text = text; this.value = String(value); } },
    window: { matchMedia: () => ({ matches: reducedMotion }), QuanLyTroBridge: { async invoke(action, payload) {
      if (action === 'PHONG_LAY_TRONG_PUBLIC') { page.loads++; return page.read(); }
      if (action === 'DAT_LICH_TRA_CUU') { page.lookups.push({ ...payload }); return page.lookup(payload); }
      assert.equal(action, 'KHACH_THUE_DAT_LICH'); bookings.push({ ...payload }); return page.book(payload);
    } } },
  };
  for (const [, src, inline] of html.matchAll(/<script\b(?:\s+src="([^"]+)")?[^>]*>([\s\S]*?)<\/script>/g)) {
    if (!src || src.startsWith('shared/js/ui.js')) runInNewContext(src ? readFileSync(join(root, src.split('?')[0]), 'utf8') : inline, ctx);
  }
  await settle();
  return page;
}

test('Khách giữ mã riêng và tra cứu đúng trạng thái kể cả từ chối hay đã có hợp đồng', async () => {
  const p = await openPage([room]), e = p.elements;
  const code = 'A'.repeat(48);
  p.doc.getElementById('bookingLookupCode');
  p.book = () => success({ maTraCuu: code });
  e.bookHoTen.value = 'Khách kiểm thử'; e.bookSdt.value = '0900000000'; e.bookPhong.value = '11';
  await e.publicBookingForm.submit({ preventDefault() {} });
  assert.equal(e.bookingReceipt.hidden, false);
  assert.ok(e.bookingReceipt.textContent.includes(code));
  assert.match(e.bookingReceipt.textContent, /không phải mã nhận phòng/);
  assert.deepEqual(Object.keys(p.bookings[0]).sort(), ['email', 'hoTen', 'phongId', 'soDienThoai', 'soNguoi', 'thoiGian']);
  e.bookingLookupCode.value = '  ' + code + '  ';
  for (const [data, expected] of [
    [{ trangThai: 'ChoDuyet' }, /Chờ xác nhận lịch/],
    [{ trangThai: 'HoanThanh', nhuCauThue: 'ChoPhanHoi' }, /Chờ phản hồi/],
    [{ trangThai: 'HoanThanh', nhuCauThue: 'KhongThue' }, /Không thuê/],
    [{ trangThai: 'TuChoi', daChuyenThue: true, daXacNhan: true }, /Lịch bị từ chối/],
    [{ trangThai: 'DaDuyet', daXacNhan: true, hopDongTrangThai: 'ChoNhanPhong' }, /Hợp đồng chờ nhận phòng/],
    [{ trangThai: 'HoanThanh', daXacNhan: true, hopDongTrangThai: 'ChamDut' }, /Hợp đồng đã chấm dứt/],
  ]) {
    p.lookup = () => success({ soPhong: '103', tenKhu: 'Khu A', thoiGian: '2026-12-05T09:30', ...data });
    await e.bookingLookupForm.submit({ preventDefault() {} });
    assert.match(e.bookingLookupResult.textContent, expected);
    assert.deepEqual(p.lookups.at(-1), { maTraCuu: code });
  }
});

test('Số điện thoại sai định dạng được báo tại ô nhập trước khi gửi', async () => {
  const p = await openPage([room]), e = p.elements;
  e.bookHoTen.value = 'Khách kiểm thử'; e.bookPhong.value = '11';
  for (const invalid of ['0900 123 456', '0900-123-456', '+84900123456', '12345678', '0123456789012345']) {
    e.bookSdt.value = invalid;
    await e.publicBookingForm.submit({ preventDefault() {} });
    assert.equal(p.bookings.length, 0);
    assert.match(e.bookingFeedback.textContent, /số điện thoại.*9 hoặc 10 chữ số/i);
    assert.equal(p.doc.activeElement, e.bookSdt);
  }
  e.bookSdt.value = '0900123456';
  await e.publicBookingForm.submit({ preventDefault() {} });
  assert.equal(p.bookings.length, 1);
  assert.equal(p.bookings[0].soDienThoai, '0900123456');
});

test('Hai tab chỉ hiện một form, giữ bản nhập và chuyển được bằng bàn phím', async () => {
  const p = await openPage([room]), e = p.elements;
  const tabs = ['bookingTab', 'bookingLookupTab'].map(id => p.doc.getElementById(id));
  const panels = ['bookingPanel', 'bookingLookupPanel'].map(id => p.doc.getElementById(id));
  assert.equal(panels[0].hidden, false);
  assert.equal(panels[1].hidden, true, 'Tra cứu phải nằm trong tab riêng, không hiện cùng form đặt lịch');
  e.bookHoTen.value = 'Tên đang nhập'; e.bookSdt.value = '0900000000'; e.bookPhong.value = '11';
  const time = e.bookThoiGian.value;
  p.doc.getElementById('bookingLookupCode').value = 'Mã đang nhập';
  tabs[1].click();
  assert.deepEqual(panels.map(panel => panel.hidden), [true, false]);
  assert.deepEqual(tabs.map(tab => tab.getAttribute('aria-selected')), ['false', 'true']);
  assert.deepEqual(tabs.map(tab => tab.tabIndex), [-1, 0]);
  tabs[0].click();
  assert.deepEqual(panels.map(panel => panel.hidden), [false, true]);
  assert.equal(e.bookHoTen.value, 'Tên đang nhập');
  assert.equal(e.bookSdt.value, '0900000000');
  assert.equal(e.bookPhong.value, '11');
  assert.equal(e.bookThoiGian.value, time);
  assert.equal(e.bookingLookupCode.value, 'Mã đang nhập');
  for (const [from, key, next] of [[0, 'ArrowRight', 1], [1, 'ArrowRight', 0], [0, 'ArrowLeft', 1], [1, 'Home', 0], [0, 'End', 1]]) {
    let prevented = false;
    tabs[from].keydown({ key, preventDefault() { prevented = true; } });
    assert.ok(prevented);
    assert.equal(p.doc.activeElement, tabs[next]);
    assert.equal(panels[next].hidden, false);
    assert.equal(panels[1 - next].hidden, true);
    assert.equal(tabs[next].tabIndex, 0);
  }
  tabs[1].keydown({ key: 'Tab', preventDefault() { assert.fail('Không chặn Tab của trình duyệt'); } });
});

test('Chọn phòng từ danh sách mở tab đặt lịch trước khi focus họ tên', async () => {
  const p = await openPage([room]), e = p.elements;
  p.doc.getElementById('bookingLookupTab').click?.();
  const panel = p.doc.getElementById('bookingPanel');
  const focus = e.bookHoTen.focus;
  e.bookHoTen.focus = function () {
    assert.equal(panel.hidden, false, 'Phải mở form trước khi focus ô nhập');
    focus.call(this);
  };
  e.publicVacantGrid.click({ target: { closest: () => ({ dataset: { pickRoom: '11' } }) } });
  assert.equal(e.bookPhong.value, '11');
  assert.equal(p.doc.activeElement, e.bookHoTen);
  assert.equal(p.doc.getElementById('bookingLookupPanel').hidden, true);
  assert.ok(e['dat-lich'].scrolled);
});

test('Đặt thành công giữ mã hiển thị và chỉ mở tra cứu khi chọn xem lịch vừa đặt', async () => {
  const p = await openPage([room]), e = p.elements;
  const code = 'B'.repeat(48);
  const latest = p.doc.getElementById('bookingViewLatest');
  assert.equal(latest.hidden, true, 'Chưa có lịch vừa đặt thì không hiện nút xem');
  p.book = () => success({ maTraCuu: code });
  p.lookup = () => success({ soPhong: '103', tenKhu: 'Khu A', thoiGian: '2026-12-05T09:30', trangThai: 'ChoDuyet' });
  e.bookHoTen.value = 'Khách kiểm thử'; e.bookSdt.value = '0900000000'; e.bookPhong.value = '11';
  await e.publicBookingForm.submit({ preventDefault() {} });
  assert.equal(p.doc.getElementById('bookingPanel').hidden, false);
  assert.ok(e.bookingReceipt.textContent.includes(code));
  assert.equal(latest.hidden, false);
  assert.deepEqual(p.lookups, [], 'Không tự chuyển tab hoặc gửi tra cứu ngay sau khi đặt lịch');
  await latest.click(); await settle();
  assert.equal(p.doc.getElementById('bookingLookupPanel').hidden, false);
  assert.equal(e.bookingLookupCode.value, code);
  assert.deepEqual(p.lookups, [{ maTraCuu: code }]);
  assert.match(e.bookingLookupResult.textContent, /Chờ xác nhận lịch/);
  e.bookingTab.click();
  assert.ok(e.bookingReceipt.textContent.includes(code), 'Quay lại vẫn xem được mã để lưu');
});

test('Tra cứu cũ về trễ không ghi đè lịch vừa đặt đang được tra cứu', async () => {
  const p = await openPage([room]), e = p.elements;
  const code = 'D'.repeat(48);
  const input = p.doc.getElementById('bookingLookupCode');
  const latest = p.doc.getElementById('bookingViewLatest');
  let resolveOld, resolveNew;
  const oldLookup = new Promise(resolve => { resolveOld = resolve; });
  const newLookup = new Promise(resolve => { resolveNew = resolve; });
  p.lookup = ({ maTraCuu }) => maTraCuu === 'C'.repeat(48) ? oldLookup : newLookup;
  input.value = 'C'.repeat(48);
  const oldRequest = e.bookingLookupForm.submit({ preventDefault() {} });
  assert.equal(p.lookups.length, 1);
  p.book = () => success({ maTraCuu: code });
  e.bookHoTen.value = 'Khách kiểm thử'; e.bookSdt.value = '0900000000'; e.bookPhong.value = '11';
  await e.publicBookingForm.submit({ preventDefault() {} });
  await latest.click();
  assert.deepEqual(p.lookups, [{ maTraCuu: 'C'.repeat(48) }, { maTraCuu: code }]);
  resolveNew(success({ soPhong: '103', tenKhu: 'Khu A', thoiGian: '2026-12-05T09:30', trangThai: 'ChoDuyet' }));
  await settle();
  resolveOld(success({ soPhong: '101', tenKhu: 'Khu B', thoiGian: '2026-12-04T09:30', trangThai: 'DaDuyet' }));
  await Promise.all([oldRequest, settle()]);
  assert.equal(input.value, code);
  assert.match(e.bookingLookupResult.textContent, /103 · Khu A.*Chờ xác nhận lịch/);
  assert.doesNotMatch(e.bookingLookupResult.textContent, /101 · Khu B|Lịch đã xác nhận/);
});

test('Tra cứu dùng được khi hết phòng, chặn mã trắng và gửi lặp, cho thử lại sau lỗi', async () => {
  const p = await openPage([]), e = p.elements;
  const input = p.doc.getElementById('bookingLookupCode');
  const submit = p.doc.getElementById('bookingLookupSubmit');
  p.doc.getElementById('bookingLookupTab').click?.();
  input.value = '   ';
  await e.bookingLookupForm.submit({ preventDefault() {} });
  assert.deepEqual(p.lookups, [], 'Mã chỉ có khoảng trắng không được gửi');
  assert.equal(p.doc.activeElement, input);
  let finish;
  p.lookup = () => new Promise(resolve => { finish = resolve; });
  input.value = '  ' + 'E'.repeat(48) + '  ';
  const pending = e.bookingLookupForm.submit({ preventDefault() {} });
  assert.equal(submit.disabled, true);
  await e.bookingLookupForm.submit({ preventDefault() {} });
  assert.deepEqual(p.lookups, [{ maTraCuu: 'E'.repeat(48) }]);
  finish({ success: false, message: 'Không tìm thấy lịch.' }); await pending;
  assert.equal(submit.disabled, false);
  assert.match(e.bookingLookupResult.textContent, /Không tìm thấy lịch/);
  p.lookup = () => success({ soPhong: '103', tenKhu: 'Khu A', thoiGian: '2026-12-05T09:30', trangThai: 'DaDuyet' });
  await e.bookingLookupForm.submit({ preventDefault() {} });
  assert.match(e.bookingLookupResult.textContent, /Lịch đã xác nhận/);
  assert.equal(e.bookingFields.disabled, true, 'Tra cứu không phụ thuộc phòng đang trống');
});

test('Thu gọn danh sách còn 8 phòng và mở lại được toàn bộ phòng', async () => {
  const rooms = Array.from({ length: 9 }, (_, index) => ({ ...room, phongId: index + 1, soPhong: String(100 + index) }));
  const p = await openPage(rooms), e = p.elements;
  const toggle = p.doc.getElementById('toggleVacantRooms');
  const label = p.doc.getElementById('vacantRoomsToggleLabel');
  const visibleCards = () => e.publicVacantGrid.children.filter(card => !card.hidden).length;
  const options = e.bookPhong.options;
  e.bookPhong.value = '9';
  e.bookHoTen.value = 'Tên đang nhập';

  assert.equal(visibleCards(), 8);
  assert.equal(e.bookPhong.options.length, 10, 'Form vẫn chọn được tất cả phòng trống');
  assert.equal(toggle.hidden, false);
  assert.equal(toggle.getAttribute('aria-controls'), 'publicVacantGrid');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(label.textContent, 'Xem tất cả');

  toggle.focus();
  toggle.click();
  assert.equal(visibleCards(), 9);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.match(label.textContent, /Thu gọn/);

  toggle.click();
  assert.equal(visibleCards(), 8);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(p.doc.activeElement, toggle);
  assert.equal(e.bookPhong.options, options, 'Bấm mở/thu gọn không dựng lại form');
  assert.equal(e.bookPhong.value, '9');
  assert.equal(e.bookHoTen.value, 'Tên đang nhập');
  assert.ok(toggle.scrolled, 'Thu gọn vẫn giữ nút trong vùng nhìn thấy');
});

test('Không hiện nút mở rộng khi có tối đa 8 phòng', async () => {
  for (const count of [0, 1, 8]) {
    const rooms = Array.from({ length: count }, (_, index) => ({ ...room, phongId: index + 1, soPhong: String(100 + index) }));
    const p = await openPage(rooms);
    assert.equal(p.doc.getElementById('toggleVacantRooms').hidden, true);
    assert.equal(p.elements.publicVacantGrid.children.filter(card => !card.hidden).length, count);
  }
});

test('Làm mới giữ trạng thái mở/thu gọn và không làm mất focus nút khi còn 8 phòng', async () => {
  const rooms = Array.from({ length: 22 }, (_, index) => ({ ...room, phongId: index + 1, soPhong: String(100 + index) }));
  const p = await openPage(rooms), e = p.elements;
  const toggle = p.doc.getElementById('toggleVacantRooms');
  const visibleCards = () => e.publicVacantGrid.children.filter(card => !card.hidden).length;
  assert.equal(visibleCards(), 8);

  toggle.click();
  p.read = () => success(rooms.slice(0, 9));
  await p.timers[0].tick();
  assert.equal(visibleCards(), 9);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');

  toggle.click();
  p.read = () => success(rooms);
  await p.timers[0].tick();
  assert.equal(visibleCards(), 8);
  assert.equal(e.vacantRoomsToggleLabel.textContent, 'Xem tất cả');

  toggle.click();
  toggle.focus();
  p.read = () => success(rooms.slice(0, 8));
  await p.timers[0].tick();
  assert.equal(toggle.hidden, false, 'Không ẩn nút đang có focus');
  p.doc.activeElement = null;
  p.listeners.focusout(); await settle();
  assert.equal(toggle.hidden, true);
  assert.equal(visibleCards(), 8);

  p.read = () => success(rooms);
  await p.timers[0].tick();
  assert.equal(toggle.hidden, false);
  assert.equal(visibleCards(), 22, 'Trạng thái mở được giữ khi số phòng thay đổi');
});

test('Mở danh sách đẩy nội dung xuống và hủy hiệu ứng cũ khi bấm liên tục', async () => {
  const rooms = Array.from({ length: 22 }, (_, index) => ({ ...room, phongId: index + 1, soPhong: String(100 + index) }));
  const p = await openPage(rooms);
  const toggle = p.doc.getElementById('toggleVacantRooms');
  assert.equal(p.animations.length, 0, 'Không chạy hiệu ứng khi cập nhật nền');
  toggle.click();
  assert.equal(p.animations.length, 1);
  const opening = p.animations[0];
  assert.equal(opening.keyframes[0].height, '800px');
  assert.equal(opening.keyframes[1].height, '2200px');
  assert.ok(opening.options.duration > 0);
  toggle.click();
  assert.equal(opening.cancelled, true);
  assert.equal(p.animations.length, 2);
  assert.equal(p.animations[1].keyframes[1].height, '800px');
  toggle.scrolled = false;
  assert.equal(typeof p.animations[1].onfinish, 'function');
  p.animations[1].onfinish();
  assert.ok(toggle.scrolled, 'Kết thúc thu gọn phải đưa nút về vùng nhìn thấy');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(p.elements.publicVacantGrid.children.filter(card => !card.hidden).length, 8);
});

test('Giảm chuyển động bỏ hiệu ứng nhưng vẫn mở/thu gọn được', async () => {
  const rooms = Array.from({ length: 9 }, (_, index) => ({ ...room, phongId: index + 1, soPhong: String(100 + index) }));
  const p = await openPage(rooms, true);
  const toggle = p.doc.getElementById('toggleVacantRooms');
  toggle.click();
  assert.equal(p.elements.publicVacantGrid.children.filter(card => !card.hidden).length, 9);
  toggle.click();
  assert.equal(p.elements.publicVacantGrid.children.filter(card => !card.hidden).length, 8);
  assert.equal(p.animations.length, 0);
});

test('Tra cứu chấp nhận mã ngắn phân biệt hoa thường và mã cũ, chặn mã sai', async () => {
  const p = await openPage([]), input = p.doc.getElementById('bookingLookupCode');
  const valid = ['aBcDeFgHiJkLmNoPqRsT_w', 'ab'.repeat(24)];
  const pattern = new RegExp('^(?:' + input.getAttribute('pattern') + ')$');
  p.lookup = () => success({ soPhong: '103', tenKhu: 'Khu A', thoiGian: '2026-12-05T09:30', trangThai: 'ChoDuyet' });
  for (const code of valid) {
    assert.ok(pattern.test(code), 'HTML validation phải chấp nhận mã hợp lệ');
    input.value = code; input.input();
    assert.equal(input.getAttribute('aria-invalid'), 'false');
    await p.elements.bookingLookupForm.submit({ preventDefault() {} });
    assert.equal(p.lookups.at(-1).maTraCuu, code);
  }
  const count = p.lookups.length;
  for (const code of ['', 'A'.repeat(21), 'A'.repeat(23), 'G'.repeat(48), 'aBcDeFgHiJkLmNoPqRsT/w']) {
    assert.ok(!pattern.test(code)); input.value = code; input.input();
    await p.elements.bookingLookupForm.submit({ preventDefault() {} });
    assert.equal(p.lookups.length, count);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
  }
});
const ids = e => e.bookPhong.options.map(o => o.value).filter(Boolean);

test('Chỉ cho đặt phòng do máy chủ trả về', async () => {
  const [, initialOptions] = html.match(/<select\b[^>]*\bid="bookPhong"[^>]*>([\s\S]*?)<\/select>/);
  assert.doesNotMatch(initialOptions, /<option\b[^>]*\bvalue="[^"]+"/);
  const p = await openPage([]), e = p.elements;
  assert.deepEqual(ids(e), []);
  assert.equal(e.bookingFields.disabled, true);
  const original = e.roomStateTitle.textContent;
  p.read = () => { throw new Error('Mất kết nối'); };
  await e.retryVacantRooms.click();
  assert.deepEqual(ids(e), []);
  assert.equal(e.bookingFields.disabled, true);
  assert.notEqual(e.roomStateTitle.textContent + (e.roomRefreshWarning?.textContent || ''), original);
  p.read = () => success([room]);
  await e.retryVacantRooms.click();
  assert.deepEqual(ids(e), ['11']);
  assert.equal(e.bookingFields.disabled, false);
});

test('Cập nhật 30 giây giữ bản nhập và phòng đã chọn; lỗi giữ danh sách tốt gần nhất', async () => {
  const p = await openPage([room]), e = p.elements;
  assert.deepEqual(p.timers.map(t => t.ms), [30000], 'Trang phải đăng ký đúng một vòng làm mới 30 giây');
  const { tick } = p.timers[0];
  const time = e.bookThoiGian.value;
  e.bookHoTen.value = 'Dữ liệu kiểm thử';
  e.bookSdt.value = 'SĐT kiểm thử';
  e.bookPhong.value = '11';
  const options = e.bookPhong.options;
  await tick();
  assert.equal(e.bookPhong.options, options, 'Không dựng lại danh sách khi không có thay đổi');
  p.read = () => success([room, other]);
  await tick();
  assert.deepEqual(ids(e), ['11', '12']);
  assert.equal(e.bookPhong.value, '11');
  assert.match(e.roomsUpdated.textContent, /Cập nhật lần cuối \d{2}:\d{2}/);
  const timestamp = e.roomsUpdated.textContent;
  p.read = () => success([{ ...room, giaThue: null }]);
  await tick();
  assert.equal(e.roomsUpdated.textContent, timestamp);
  assert.match(e.roomRefreshWarning.textContent, /chưa cập nhật|chưa thể cập nhật/i);
  assert.equal(e.bookingFields.disabled, false);
  assert.equal(e.bookPhong.value, '11');
  assert.deepEqual(ids(e), ['11', '12']);
  assert.equal(e.bookHoTen.value, 'Dữ liệu kiểm thử');
  assert.equal(e.bookSdt.value, 'SĐT kiểm thử');
  assert.equal(e.bookThoiGian.value, time);
  p.read = () => success([other]);
  await e.retryVacantRooms.click();
  assert.deepEqual(ids(e), ['12']);
  assert.equal(e.bookPhong.value, '');
  assert.match(e.bookingFormNote.textContent, /không còn trống/i);
  assert.equal(e.roomRefreshWarning.textContent, '');
});

test('Phòng cuối vừa hết trống không ngắt ô đang nhập khi phản hồi về', async () => {
  const p = await openPage([room]), e = p.elements;
  let finish;
  p.read = () => new Promise(resolve => { finish = resolve; });
  const request = p.timers[0].tick();
  e.bookHoTen.value = 'Tên đang nhập';
  p.doc.activeElement = e.bookHoTen;
  e.bookingFields.contains = el => el === e.bookHoTen;
  finish(success([])); await request;
  assert.equal(e.bookingFields.disabled, false, 'Khóa fieldset sẽ làm mất focus của ô đang nhập');
  p.doc.activeElement = null;
  p.listeners.focusout(); await settle();
  assert.equal(e.bookingFields.disabled, true);
  assert.deepEqual(ids(e), []);
  assert.equal(e.bookHoTen.value, 'Tên đang nhập');
});

test('Nút tải lại giữ focus trong lúc tải nền; mốc cập nhật chờ danh sách hiển thị', async () => {
  const p = await openPage([room]), e = p.elements;
  let finish;
  p.read = () => new Promise(resolve => { finish = resolve; });
  const request = p.timers[0].tick();
  assert.equal(e.retryVacantRooms.disabled, false, 'Không disable nút đang được focus khi polling');
  p.doc.activeElement = e.bookPhong;
  e.roomsUpdated.textContent = 'Mốc đang hiển thị';
  finish(success([other])); await request;
  assert.equal(e.roomsUpdated.textContent, 'Mốc đang hiển thị');
  p.doc.activeElement = null;
  p.listeners.focusout(); await settle();
  assert.match(e.roomsUpdated.textContent, /Cập nhật lần cuối/);
});

test('Chọn lại phòng hợp lệ xóa cảnh báo phòng cũ không còn trống', async () => {
  const p = await openPage([room]), e = p.elements;
  e.bookPhong.value = '11';
  p.read = () => success([other]);
  await p.timers[0].tick();
  assert.match(e.bookingFormNote.textContent, /không còn trống/);
  e.bookPhong.value = '12';
  e.bookPhong.change?.();
  assert.doesNotMatch(e.bookingFormNote.textContent, /không còn trống/);
});

test('Phản hồi đang bay không đổi select đang mở, không gửi phòng vừa hết trống', async () => {
  const p = await openPage([room]), e = p.elements;
  assert.equal(p.timers.length, 1, 'Thiếu polling trên trang đặt lịch');
  const { tick } = p.timers[0];
  let resolve;
  p.read = () => new Promise(done => { resolve = done; });
  const pending = tick();
  await tick(); await e.retryVacantRooms.click();
  assert.equal(p.loads, 2, 'Lượt đầu và đúng một request đang bay');
  p.doc.activeElement = e.bookPhong;
  e.bookPhong.value = '11';
  resolve(success([other])); await pending;
  assert.deepEqual(ids(e), ['11']);
  assert.equal(e.bookPhong.value, '11');
  e.bookHoTen.value = e.bookSdt.value = 'test';
  await e.publicBookingForm.submit({ preventDefault() {} });
  assert.deepEqual(p.bookings, []);
  p.doc.activeElement = null;
  p.listeners.focusout(); await settle();
  assert.deepEqual(ids(e), ['12']);
  assert.equal(e.bookPhong.value, '');
  p.doc.hidden = true; await tick(); assert.equal(p.loads, 2);
  p.doc.hidden = false; p.read = () => success([room]);
  p.listeners.visibilitychange(); await settle();
  assert.deepEqual(ids(e), ['11']);
});

test('Booking input and change validate each field and clear corrected errors without moving focus', async () => {
  const p = await openPage([room]), e = p.elements;
  for (const [id, invalid, valid] of [
    ['bookHoTen', ' ', 'Test'], ['bookSdt', '123', '0912345678'],
    ['bookEmail', 'bogaming01@gmail', 'guest@example.com'],
    ['bookPhong', '999', '11'], ['bookSoNguoi', '4', '2'],
    ['bookThoiGian', '2000-01-01T09:00', e.bookThoiGian.value],
  ]) {
    const field = e[id];
    for (const event of ['input', 'change']) {
      assert.equal(typeof field[event], 'function', `${id}: ${event}`);
      field.value = invalid; field[event]({ target: field });
      assert.equal(field.getAttribute('aria-invalid'), 'true', `${id}: ${event}`);
      field.value = valid; field[event]({ target: field });
      assert.equal(field.getAttribute('aria-invalid'), 'false', `${id}: ${event}`);
      assert.equal(e.bookingFeedback.textContent, '');
      assert.equal(p.doc.activeElement, undefined);
    }
  }
  assert.equal(p.bookings.length, 0);
  e.bookSoNguoi.value = '3'; e.bookSoNguoi.input();
  p.read = () => success([{ ...room, soNguoiToiDa: 2 }]);
  await e.retryVacantRooms.click();
  e.bookPhong.change();
  assert.equal(e.bookSoNguoi.getAttribute('aria-invalid'), 'true', 'Changing room rechecks occupancy');
});

test('Booking rejects long phones, malformed email and past times without calling server', async () => {
  const p = await openPage([room]), e = p.elements;
  e.bookHoTen.value = 'Khách'; e.bookPhong.value = '11'; e.bookSdt.value = '0912345678';
  for (const [id, value] of [['bookSdt', '12345678901'], ['bookEmail', 'a..b@example.com'], ['bookEmail', 'a@localhost'], ['bookThoiGian', '2000-01-01T09:00']]) {
    const field = p.doc.getElementById(id), previous = field.value;
    field.value = value;
    await e.publicBookingForm.submit({ preventDefault() {} });
    assert.equal(p.bookings.length, 0, value);
    assert.equal(p.doc.activeElement, field);
    assert.equal(field.getAttribute('aria-invalid'), 'true');
    field.value = previous;
  }
  e.bookSdt.value = '123456789';
  await e.publicBookingForm.submit({ preventDefault() {} });
  assert.equal(p.bookings.length, 1);
  assert.equal(e.bookSdt.getAttribute('aria-invalid'), 'false');
});


test('Receipt format validates while typing and prevents malformed lookup requests', async () => {
  const p = await openPage([]), e = p.elements;
  const field = p.doc.getElementById('bookingLookupCode');
  field.value = 'invalid-code';
  assert.equal(typeof field.input, 'function');
  field.input();
  assert.equal(field.getAttribute('aria-invalid'), 'true');
  assert.equal(p.doc.activeElement, undefined);
  await e.bookingLookupForm.submit({ preventDefault() {} });
  assert.equal(p.lookups.length, 0);
  field.value = 'a'.repeat(48); field.input();
  assert.equal(field.getAttribute('aria-invalid'), 'false');
});

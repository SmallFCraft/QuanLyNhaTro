const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..', 'khachthue');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const js = readFileSync(join(root, 'js', 'khach_thue.js'), 'utf8');
const tags = [...html.matchAll(/<(\w+)\b[^>]*>/g)].map(([tag]) => tag);
const byId = id => tags.find(tag => tag.includes(`id="${id}"`)) || '';

test('Mỗi cách nhận phòng có tab và điều khiển tương ứng, không điền sẵn PIN', () => {
  for (const method of ['anh', 'camera', 'pin']) {
    const button = tags.find(tag => tag.startsWith('<button ') && tag.includes(`data-tab="${method}"`));
    assert.ok(button?.includes(`aria-controls="checkin-${method}"`), `Thiếu tab nhận phòng ${method}`);
    assert.ok(byId(`checkin-${method}`));
  }
  assert.match(byId('qrFile'), /type="file"/);
  assert.match(byId('qrCanvas'), /^<canvas\b/);
  assert.match(byId('qrVideo'), /^<video\b/);
  assert.match(byId('qrPin'), /maxlength="8"/);
  assert.doesNotMatch(byId('qrPin'), /value="[^"]+"/);
});

test('Đã có phòng thì ẩn lối nhận phòng và không thể mở lại màn QR/PIN', () => {
  const classes = new Set();
  const checkin = { style: {}, classList: {
    toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
    contains: name => classes.has(name),
  }, querySelector: () => ({}) };
  const elements = { 'tab-nhan-phong': checkin, tenantTabs: { style: {} }, btnShowCheckin: {}, btnBackToOverview: {} };
  const ctx = { document: { addEventListener() {}, getElementById: id => elements[id] ?? null, querySelector: () => null } };
  runInNewContext(js, ctx);
  runInNewContext('tenantLoaded = true; tenantRoomId = 1;', ctx);
  ctx.showCheckinScreen(false);
  assert.equal(elements.btnShowCheckin.hidden, true, 'Khách đã cư trú không còn lối nhận phòng');
  ctx.showCheckinScreen(true);
  assert.equal(classes.has('active'), false, 'Không mở lại QR/PIN khi đã có phòng');
  assert.equal(checkin.style.display, 'none');
  assert.equal(elements.tenantTabs.style.display, '');
  runInNewContext('tenantRoomId = null;', ctx);
  ctx.showCheckinScreen(true);
  assert.equal(classes.has('active'), true, 'Khách chưa có phòng vẫn nhận bằng QR/PIN');
});

test('Footer khách thuê hiển thị nhận diện tĩnh, không còn trạng thái phòng hay ghi chú đồng bộ', () => {
  const footer = html.match(/<footer class="tenant-footer">[\s\S]*?<\/footer>/)?.[0] ?? '';
  assert.match(footer, /Nhà trọ Ngũ Hành Sơn/);
  assert.match(footer, /An cư để an tâm/);
  assert.doesNotMatch(footer, /tstatus-text|Dữ liệu được cập nhật|Chưa nhận phòng/);
  assert.doesNotMatch(readFileSync(join(root, 'khachthue.css'), 'utf8'), /\.tenant-footer\s*>\s*span:last-child\s*\{[^}]*display:\s*none/);
});

test('Thẻ nhận phòng giữ chỗ cho các pane và không chuyển tiếp visibility của điều khiển', () => {
  const css = readFileSync(join(root, 'khachthue.css'), 'utf8');
  assert.match(css, /\.checkin-methods\s*\{[^}]*display:\s*grid\s*;/);
  assert.match(css, /\.checkin-pane\s*\{[^}]*grid-area:\s*1\s*\/\s*1\s*;[^}]*visibility:\s*hidden\s*;/);
  assert.match(css, /\.checkin-pane\.active\s*\{[^}]*visibility:\s*visible\s*;/);
  assert.match(css, /\.checkin-pane,\s*\.checkin-pane\s+\*\s*\{\s*transition-property:\s*none\s*;/);
  // PIN ngắn hơn: nội dung dồn lên đầu, khoảng dư xuống đáy thẻ.
  assert.match(css, /#checkin-pin\s*\{[^}]*grid-template-rows:\s*auto auto auto\s*;[^}]*align-content:\s*start\s*;/);
  assert.doesNotMatch(css, /#checkin-pin\s+\.field\s*\{[^}]*align-self:\s*center/);
});

test('Chuyển động Soft Glass và khung quét chỉ chạy theo trạng thái', () => {
  const css = readFileSync(join(root, 'khachthue.css'), 'utf8');
  assert.match(css, /@keyframes tenant-orb-drift/);
  assert.match(css, /@keyframes tenant-rise/);
  assert.match(css, /@keyframes tenant-scan/);
  assert.match(css, /@keyframes tenant-hit/);
  assert.match(css, /\.checkin-preview\.is-scanning::after/);
  assert.match(css, /\.checkin-pane\.active\s*\{[^}]*animation:\s*tenant-pane-in/);
  assert.match(css, /#qrPin\.is-ready/);
});

test('Quét trúng nháy khung rồi tự gỡ', () => {
  const classes = new Set(), timers = [];
  const preview = { classList: { add: c => classes.add(c), remove: c => classes.delete(c) } };
  const ctx = {
    document: { addEventListener() {}, getElementById: () => null, querySelector: s => s.includes('checkin-anh') ? preview : null },
    setTimeout: fn => timers.push(fn),
  };
  runInNewContext(js, ctx);
  ctx.flashCheckinPreview('checkin-anh');
  assert.equal(classes.has('is-hit'), true);
  timers.forEach(fn => fn());
  assert.equal(classes.has('is-hit'), false);
});

test('Tổng quan có chuyển động riêng cho tab, thẻ cước, cảnh báo và toast', () => {
  const css = readFileSync(join(root, 'khachthue.css'), 'utf8');
  assert.match(css, /@keyframes tenant-bill-sweep/);
  assert.match(css, /@keyframes tenant-underline/);
  assert.match(css, /@keyframes tenant-shimmer/);
  assert.match(css, /@keyframes tenant-toast-in/);
  assert.match(css, /\.tenant-content\s*>\s*\.tab-pane\.active[^{]*\{[^}]*animation:\s*tenant-pane-in/);
  assert.match(css, /\.tenant-tab-btn\.on::after\s*\{[^}]*animation:\s*tenant-underline/);
  assert.match(css, /\.tenant-bill::after\s*\{[^}]*animation:\s*tenant-bill-sweep/);
  assert.match(css, /\.alert-due:has\(\.tag\.unpaid\)\s*\{[^}]*animation:/);
  assert.match(css, /body\.tenant-page\s+#modal-root\s*>\s*\.toast\s*\{[^}]*animation:\s*tenant-toast-in/);
});

test('PIN đủ 8 số bật trạng thái sẵn sàng', () => {
  const states = {};
  const input = { value: '', classList: { toggle: (c, on) => { states[c] = on; } } };
  const ctx = { document: { addEventListener() {}, getElementById: () => null } };
  runInNewContext(js, ctx);
  ctx.syncPinReady(input);
  assert.equal(states['is-ready'], false);
  input.value = '1234567';
  ctx.syncPinReady(input);
  assert.equal(states['is-ready'], false);
  input.value = '12345678';
  ctx.syncPinReady(input);
  assert.equal(states['is-ready'], true);
});

test('Chưa có hóa đơn không hiển thị tổng cước 0 đ', () => {
  const elements = {};
  const ctx = { document: { addEventListener() {}, getElementById(id) { return elements[id] ??= {}; } } };
  runInNewContext(js, ctx);
  ctx.renderTenantNoInvoice();
  assert.equal(elements['ov-total'].textContent, '—');
  assert.equal(elements['rc-total'].textContent, '—');
  assert.match(elements['rc-trang_thai-tag'].textContent, /Chưa có hóa đơn/);
});

test('Lỗi kết nối thay trạng thái đang tải ở tab Điện & Nước', () => {
  const loading = { innerHTML: '<p>Đang tải dữ liệu…</p>' };
  const ctx = { document: { addEventListener() {}, getElementById: id => id === 'util-kpis' ? loading : null } };
  runInNewContext(js, ctx);
  ctx.renderTenantEmpty();
  assert.match(loading.innerHTML, /Không tải được dữ liệu/);
  assert.doesNotMatch(loading.innerHTML, /Đang tải/);
});

test('Rời tab camera trong lúc chờ quyền thì không gắn luồng vào video', async () => {
  const video = { play: async () => {} };
  let allow;
  let stopped = false;
  const ctx = {
    document: { addEventListener() {}, getElementById: id => id === 'qrVideo' ? video : null, querySelector: () => null },
    navigator: { mediaDevices: { getUserMedia: () => new Promise(resolve => { allow = resolve; }) } },
    alertDialog() {},
  };
  runInNewContext(js, ctx);
  const starting = ctx.toggleCamera();
  ctx.stopCamera();
  allow({ getTracks: () => [{ stop() { stopped = true; } }] });
  await starting;
  assert.equal(stopped, true);
  assert.equal(video.srcObject ?? null, null);
});

test('Khung xem trước đủ lớn cho camera và ảnh QR', () => {
  const css = readFileSync(join(root, 'khachthue.css'), 'utf8');
  const preview = css.match(/\.checkin-preview\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(preview, /width:\s*100%/);
  assert.match(preview, /aspect-ratio:\s*4\s*\/\s*3/);
  assert.doesNotMatch(preview, /height:\s*(136px|300px)/);
});

function cameraScreen(state, storage = new Map(), navigationType = 'navigate') {
  const permission = Object.assign(new EventTarget(), { state });
  const video = { play: async () => {} };
  const preview = { classes: new Set() };
  preview.classList = {
    add: c => preview.classes.add(c),
    remove: c => preview.classes.delete(c),
    toggle: (c, on) => { if (on) preview.classes.add(c); else preview.classes.delete(c); },
  };
  const pane = { id: 'checkin-camera', classList: { toggle(name, on) { this[name] = on; } } };
  const elements = { qrVideo: video, 'btn-cam': {}, btnShowCheckin: {}, btnBackToOverview: {}, qrCameraStatus: {} };
  const request = {};
  let reloads = 0, requests = 0;
  const ctx = {
    document: {
      addEventListener() {}, getElementById: id => elements[id] ?? null,
      querySelectorAll: selector => selector === '.checkin-pane' ? [pane] : [],
      querySelector: selector => selector === '#checkin-camera .checkin-preview' ? preview : null,
      createElement: () => ({ getContext: () => ({}) }),
    },
    navigator: {
      mediaDevices: { getUserMedia: () => new Promise((resolve, reject) => { requests++; Object.assign(request, { resolve, reject }); }) },
      permissions: { query: async () => permission },
    },
    sessionStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
    performance: { getEntriesByType: () => [{ type: navigationType }] },
    location: { reload: () => { reloads++; } },
    setInterval: () => 1, clearInterval() {}, alertDialog() {},
  };
  runInNewContext(js, ctx);
  const track = { stopped: false, stop() { this.stopped = true; } };
  return {
    ctx, video, preview, pane, elements, request, track, stream: { getTracks: () => [track] },
    changePermission(state) { permission.state = state; permission.dispatchEvent(new Event('change')); },
    get reloads() { return reloads; }, get requests() { return requests; },
  };
}

test('Cấp quyền lần đầu tải lại đúng một lần và tiếp tục mở camera', async () => {
  const storage = new Map();
  const prompt = cameraScreen('prompt', storage);
  const starting = prompt.ctx.toggleCamera();
  await new Promise(setImmediate);
  assert.equal(prompt.requests, 1);
  prompt.changePermission('granted');
  prompt.changePermission('granted');
  assert.equal(prompt.reloads, 1);
  prompt.request.resolve(prompt.stream);
  await starting;
  assert.equal(prompt.track.stopped, true, 'Luồng trả về muộn không được gắn vào trang cũ');
  assert.equal(prompt.video.srcObject, null);

  const resumed = cameraScreen('granted', storage, 'reload');
  resumed.ctx.resumeCameraAfterReload();
  await new Promise(setImmediate);
  assert.equal(resumed.elements.btnShowCheckin.hidden, true);
  assert.equal(resumed.pane.classList.active, true);
  assert.equal(resumed.requests, 1);
  resumed.request.resolve(resumed.stream);
  await new Promise(setImmediate);
  assert.equal(resumed.video.srcObject, resumed.stream);
  assert.equal(resumed.elements['btn-cam'].textContent, 'Tắt camera');
  resumed.ctx.stopCamera();
  resumed.ctx.resumeCameraAfterReload();
  await new Promise(setImmediate);
  assert.equal(resumed.requests, 1, 'Chỉ dùng lại yêu cầu mở camera một lần');
  assert.equal(resumed.reloads, 0);
});

test('Đã có phòng thì cờ khôi phục camera không mở lại nhận phòng', async () => {
  const storage = new Map([['tenant-camera-resume', '1']]);
  const camera = cameraScreen('granted', storage, 'reload');
  runInNewContext('tenantRoomId = 1; tenantLoaded = true;', camera.ctx);
  camera.ctx.showCheckinScreen(false);
  camera.ctx.resumeCameraAfterReload();
  await new Promise(setImmediate);
  assert.equal(camera.requests, 0, 'Không xin camera khi khách đã cư trú');
  assert.equal(camera.elements.btnShowCheckin.hidden, true);
  assert.equal(storage.has('tenant-camera-resume'), false, 'Dọn cờ khôi phục đã cũ');
});

test('Camera bật thì khung quét chạy, tắt thì dọn', async () => {
  const camera = cameraScreen('granted');
  const starting = camera.ctx.toggleCamera();
  await new Promise(setImmediate);
  camera.request.resolve(camera.stream);
  await starting;
  assert.equal(camera.preview.classes.has('is-scanning'), true);
  camera.ctx.stopCamera();
  assert.equal(camera.preview.classes.has('is-scanning'), false);
});

test('Từ chối quyền hoặc rời tab không tải lại để mở camera', async () => {
  for (const leave of [false, true]) {
    const storage = new Map();
    const camera = cameraScreen('prompt', storage);
    const starting = camera.ctx.toggleCamera();
    await new Promise(setImmediate);
    if (leave) camera.ctx.stopCamera();
    camera.changePermission(leave ? 'granted' : 'denied');
    if (leave) camera.request.resolve(camera.stream);
    else camera.request.reject(Object.assign(new Error(), { name: 'NotAllowedError' }));
    await starting;
    assert.equal(camera.reloads, 0);
    assert.equal(storage.size, 0);
    assert.equal(camera.video.srcObject, null);
    assert.equal(camera.elements['btn-cam'].disabled, false);
  }
});

function paymentScreen(invoicesFor, check = () => ({ khaDung: false, thongBao: 'Chủ trọ chưa cấu hình API SePay. Chủ trọ hoặc quản lý cần xác nhận đã thu tiền.' })) {
  const ids = ['rc-total', 'rc-due-tag', 'rc-trang_thai-tag', 'pay-qr', 'btn-copy-transfer', 'pay-check-note', 'tenant-page-indicator', 'btnShowCheckin', 'btnBackToOverview'];
  const elements = Object.fromEntries(ids.map(id => [id, {}]));
  const clipboard = [], tones = [];
  const ctx = {
    document: { addEventListener() {}, getElementById: id => elements[id] ?? null, querySelector: () => null },
    navigator: { clipboard: { writeText: text => clipboard.push(text) } }, URLSearchParams, TextEncoder,
    window: { bridge: { call: async (action, { page, soLuongMoiTrang }) => {
      if (action === 'CAU_HINH_LAY') return { tenNganHang: 'MBBank', soTaiKhoan: '0000123456', mauQr: 'compact' };
      if (action === 'HOA_DON_KIEM_TRA') return check();
      assert.equal(action, 'HOA_DON_CUA_TOI');
      const rows = invoicesFor(page);
      return { danhSach: rows.slice((page - 1) * soLuongMoiTrang, page * soLuongMoiTrang), tongSo: rows.length, trang: page, soLuongMoiTrang, phongId: 1, soPhong: 'P01' };
    } } },
  };
  runInNewContext(readFileSync(join(root, '..', 'shared/js/ui.js'), 'utf8'), ctx);
  runInNewContext(js, ctx);
  ctx.toast = (_, tone) => tones.push(tone);
  return { ctx, elements, clipboard, tones };
}

test('Kiểm tra chuyển khoản gọi SePay trước khi nạp lại hóa đơn, không coi kết quả API là biên lai', async () => {
  let calls = 0;
  const { ctx, elements, tones } = paymentScreen(() => [latestBill], () => { calls++; return { khaDung: true, daThanhToan: true }; });
  await ctx.loadTenantInvoices();
  await ctx.kiemTraThanhToan();
  assert.equal(calls, 1);
  assert.match(elements['pay-check-note'].textContent, /Chưa có xác nhận/);
  assert.equal(tones.includes('ok'), false, 'Chỉ DB đã thu đúng hóa đơn mới được báo thành công');
});

test('Lỗi SePay không bị đổi thành thông báo chưa nhận tiền hoặc mất icon refresh', async () => {
  const { ctx, elements, tones } = paymentScreen(() => [latestBill], () => { throw new Error('SePay đang giới hạn tần suất'); });
  elements['btn-kiem-tra'] = { disabled: false, setAttribute() {}, removeAttribute() {}, innerHTML: '<svg>refresh</svg>' };
  await ctx.loadTenantInvoices();
  await ctx.kiemTraThanhToan();
  assert.match(elements['pay-check-note'].textContent, /SePay đang giới hạn/);
  assert.equal(elements['btn-kiem-tra'].disabled, false);
  assert.equal(elements['btn-kiem-tra'].innerHTML, '<svg>refresh</svg>');
  assert.equal(tones.includes('ok'), false);
});

test('Nút kiểm tra có icon refresh và hai nút được thu gọn cạnh nhau', () => {
  const check = html.match(/<button\b[^>]*id="btn-kiem-tra"[^>]*>[\s\S]*?<\/button>/)?.[0] || '';
  assert.match(check, /<svg[^>]*aria-hidden="true"[^>]*><use href="#ti-refresh"/);
  assert.match(html, /<symbol id="ti-refresh"/);
  const css = readFileSync(join(root, 'khachthue.css'), 'utf8');
  assert.match(css, /\.tenant-pay-actions\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.pay-qr-img\s*\{[^}]*width:\s*300px/);
});

const latestBill = { id: 17, kyCuoc: '2026-11', tongTien: 100000, trangThai: 'ChuaThu' };
const olderBill = { id: 16, kyCuoc: '2026-10', tongTien: 85000, trangThai: 'ChuaThu' };

test('QR chuyển khoản dùng ảnh VietQR theo đúng cấu hình công khai của máy chủ', async () => {
  const { ctx, elements } = paymentScreen(() => [latestBill]);
  await ctx.loadTenantInvoices();
  const qr = elements['pay-qr'].innerHTML;
  assert.match(qr, /class="pay-qr-img"/);
  assert.ok(qr.includes('src="https://img.vietqr.io/image/970422-0000123456-compact.svg?amount=100000&amp;addInfo=THANHTOANHOADONNHATRO17%202026%2011"'),
    'Ảnh VietQR phải dùng đúng BIN, tài khoản, số tiền, nội dung kỳ mới nhất và mẫu QR đã lưu');
});

test('Hóa đơn chưa thu giải thích cần chủ trọ hoặc quản lý xác nhận, không hứa tự kiểm tra ngân hàng', async () => {
  const { ctx, elements } = paymentScreen(() => [latestBill]);
  await ctx.loadTenantInvoices();
  await ctx.kiemTraThanhToan();
  const feedback = elements['pay-check-note'].textContent;
  assert.match(feedback, /(?:[Cc]hủ trọ|[Qq]uản lý).*xác nhận/);
  assert.doesNotMatch(feedback, /tự kiểm tra|tự động|mỗi phút/);
});

test('Chỉ xác nhận thanh toán khi dữ liệu mới ghi đã thu cho đúng kỳ', async () => {
  for (const [response, feedback] of [
    [() => { throw new Error('Mất kết nối'); }, /Không kiểm tra được/],
    [() => [], /Chưa có xác nhận/],
    [() => [{ ...latestBill, id: 42, trangThai: 'DaThu' }], /Chưa có xác nhận/],
    [() => [latestBill], /Chưa có xác nhận thanh toán/],
    [() => [{ ...latestBill, trangThai: 'DaThu' }], /Đã ghi nhận/],
  ]) {
    let read = () => [latestBill];
    const { ctx, elements, tones } = paymentScreen(() => read());
    await ctx.loadTenantInvoices();
    read = response;
    await ctx.kiemTraThanhToan();
    assert.match(elements['pay-check-note'].textContent, feedback);
    assert.equal(tones.includes('ok'), feedback.test('Đã ghi nhận thanh toán.'));
  }
});

test('Sang trang lịch sử khác không đổi QR, nội dung sao chép hay kỳ xác nhận', async () => {
  const rows = [{ ...latestBill }, olderBill];
  const { ctx, elements, clipboard } = paymentScreen(() => rows);
  await ctx.loadTenantHistoryPage(1, 1);
  await ctx.loadTenantInvoices();
  const paymentBefore = elements['pay-qr'].innerHTML;
  await ctx.changeTenantPage(1);
  assert.equal(elements['tenant-page-indicator'].textContent, 'Trang 2 / 2');
  assert.equal(elements['rc-total'].textContent, '100.000');
  assert.match(elements['pay-qr'].innerHTML, /src="https:\/\/img\.vietqr\.io\/image\/970422-0000123456-compact\.svg\?amount=100000&amp;addInfo=/);
  assert.match(elements['pay-qr'].innerHTML, /THANHTOANHOADONNHATRO17 2026-11/);
  assert.equal(elements['pay-qr'].innerHTML, paymentBefore, 'Đổi trang lịch sử không đổi QR của kỳ mới nhất');
  await ctx.copyTransfer();
  assert.match(clipboard[0], /THANHTOANHOADONNHATRO17 2026-11: 100\.000 đ/);

  rows[0] = { ...latestBill, trangThai: 'DaThu' };
  await ctx.kiemTraThanhToan();
  assert.match(elements['pay-check-note'].textContent, /Đã ghi nhận/);
  assert.equal(elements['rc-due-tag'].textContent, 'Đã thu');
  assert.doesNotMatch(elements['pay-qr'].innerHTML, /pay-qr-img/);
  assert.equal(elements['btn-copy-transfer'].disabled, true);
});

test('Không dùng hóa đơn lịch sử khi kỳ mới nhất trống hoặc lỗi tải', async () => {
  for (const [readLatest, status] of [
    [() => [], 'Chưa có hóa đơn'],
    [() => { throw new Error('Mất kết nối'); }, 'Chưa rõ'],
  ]) {
    let read = () => [latestBill, olderBill];
    const { ctx, elements, clipboard } = paymentScreen(page => read(page));
    await ctx.loadTenantHistoryPage(1, 1);
    await ctx.loadTenantInvoices();
    await ctx.changeTenantPage(1);
    read = page => page === 1 ? readLatest() : [latestBill, olderBill];
    await ctx.loadTenantInvoices();
    assert.equal(elements['rc-trang_thai-tag'].textContent, status);
    assert.doesNotMatch(elements['pay-qr'].innerHTML, /pay-qr-img/);
    assert.equal(elements['btn-copy-transfer'].disabled, true);
    await ctx.copyTransfer();
    assert.deepEqual(clipboard, []);
  }
});


test('SePay lỗi vẫn đọc lại hóa đơn đã được worker thu', async () => {
  let paid = false;
  const { ctx, elements, tones } = paymentScreen(() => [{ ...latestBill, trangThai: paid ? 'DaThu' : 'ChuaThu' }], () => {
    paid = true;
    throw new Error('SePay đang giới hạn tần suất');
  });
  await ctx.loadTenantInvoices();
  await ctx.kiemTraThanhToan();
  assert.match(elements['pay-check-note'].textContent, /Đã ghi nhận/);
  assert.equal(elements['rc-due-tag'].textContent, 'Đã thu');
  assert.equal(tones.includes('ok'), true);
});

test('Nội dung thanh toán giữ nguyên khi tên phòng đổi', async () => {
  const { ctx } = paymentScreen(() => [latestBill]);
  await ctx.loadTenantInvoices();
  assert.equal(ctx.noiDungChuyenKhoan({ ...latestBill, soPhong: 'A(1)' }), 'THANHTOANHOADONNHATRO17 2026-11');
});

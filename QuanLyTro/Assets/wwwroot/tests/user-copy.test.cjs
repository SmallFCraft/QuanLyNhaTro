const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const read = file => readFileSync(join(__dirname, '..', file), 'utf8');

test('Tiêu đề giao diện không dùng Shell hay Module; vẫn giữ nhãn Chỉ đọc', () => {
  for (const role of ['chutro', 'quanly', 'letan', 'nhanvien', 'congan']) {
    const html = read(`${role}/index.html`);
    const labels = [...html.matchAll(/<(?:title|span|div)\b[^>]*(?:class="(?:userbar-context|brand-text-sub)")?[^>]*>([^<>]*)<\//g)].map(m => m[1]);
    assert.doesNotMatch(labels.join(' '), /\bShell\b|\bModule\b/, role);
  }
  assert.match(read('congan/index.html'), /class="readonly-chip">Chỉ đọc/);
});

for (const role of ['letan', 'nhanvien']) {
  test(`${role}: sự cố dùng nhãn tiếng Việt, không đổi mã gửi đi`, async () => {
    const body = { querySelector() { return this; }, querySelectorAll: () => [] };
    const ctx = {
      document: { addEventListener() {}, getElementById: id => id === 'incident-body' ? body : null },
      window: { bridge: { call: async () => [{ soPhong: '101', mucDo: 'TrungBinh', trangThai: 'DangXuLy', moTa: '<script>' }] } },
      esc: value => String(value).replaceAll('<', '&lt;').replaceAll('>', '&gt;'), toast() {},
    };
    ctx.window.AppTables = require('./incident-table-harness.cjs')(ctx);
    runInNewContext(read(`${role}/main.js`), ctx);
    await ctx.napSuCo();
    assert.match(body.innerHTML, /Trung bình/);
    assert.match(body.innerHTML, /Đang xử lý/);
    assert.doesNotMatch(body.innerHTML, />TrungBinh<|>DangXuLy<|<script>/);
    assert.match(body.innerHTML, /&lt;script&gt;/);
  });
}

test('Thông báo lỗi phân biệt thiếu quyền và không hỗ trợ, không nhắc sprint', async () => {
  let message;
  const window = { QuanLyTroBridge: { invoke: async () => { throw Error(message); } } };
  const document = { addEventListener() {} };
  runInNewContext(read('shared/js/app-shell.js'), { window, document });
  for (const [error, expected] of [
    ['Không tìm thấy hành động', /chưa khả dụng/i],
    ['NotFoundOrDenied', /quyền|không khả dụng/i],
    ['Phiên đăng nhập đã hết hạn.', /Phiên đăng nhập đã hết hạn/],
  ]) {
    message = error;
    await assert.rejects(window.bridge.call('READ_ONLY_TEST'), e => {
      assert.match(e.message, expected);
      assert.doesNotMatch(e.message, /sprint|M3|server/);
      return true;
    });
  }
});

test('Hướng dẫn khách giữ điều kiện thanh toán và bảo mật nhưng bỏ thuật ngữ nội bộ', () => {
  const html = read('khachthue/index.html');
  assert.doesNotMatch(html, /trạng thái máy chủ|kích hoạt phòng thuê/);
  assert.match(html, /chủ trọ hoặc quản lý xác nhận/i);
  assert.match(html, /Mã chỉ dùng một lần\. Không chia sẻ mã nhận phòng/);
  assert.match(html, /ước tính|Ước tính/);
  assert.match(html, /thang riêng/);
  assert.match(html, /12 kỳ.*hóa đơn đã tải.*tổng hợp/);
  assert.match(html, /đồng bộ theo bảng lịch sử/);
});

test('Landing không giải thích việc tải dữ liệu hay dùng giọng cấm đoán', () => {
  const html = read('datlich.html');
  assert.doesNotMatch(html, /Danh sách phòng sẽ xuất hiện khi tải xong|Chọn được phòng trống thì mới|Yêu cầu đã gửi chưa phải/);
  assert.match(html, /Giá tham khảo/);
  assert.match(html, /phòng mẫu/);
  assert.match(html, /mã chỉ (?:hiện|hiển thị) một lần/);
  assert.match(html, /không phải mã nhận phòng/);
});

test('Nhãn trạng thái hợp đồng giải thích việc cần làm thay vì Treo HĐ', () => {
  const ctx = { window: {} };
  runInNewContext(read('shared/js/ui.js'), ctx);
  const html = ctx.tenantStatusTag('ChamDut', true);
  assert.match(html, /Cần kiểm tra hợp đồng/);
  assert.doesNotMatch(html, /Treo HĐ|Còn gán phòng/);
  assert.match(ctx.tenantStatusTag('HieuLuc', true), /Đang thuê/);
});

test('Tooltip phòng giữ quy tắc xóa mà không hiển thị mã đặc tả', () => {
  assert.doesNotMatch(read('chutro/js/phong.js').replace(/^\s*\/\/.*$/gm, ''), /BR-12/);
  assert.doesNotMatch(read('chutro/index.html'), /BR-12/);
  assert.match(read('chutro/js/phong.js'), /Chỉ (?:có thể )?xóa.*phòng trống/);
});

test('Lỗi phía ứng dụng không gửi chi tiết ngoại lệ ra giao diện', () => {
  const source = read('../../QuanLyTro.Client/Form1.cs');
  assert.doesNotMatch(source, /Message = "Lỗi bridge: " \+ ex.Message/);
  assert.match(source, /Không thể hoàn tất thao tác\. Vui lòng thử lại sau hoặc liên hệ người quản lý\./);
});

test('Quản lý chưa tải được phòng không phải nhập mã phòng nội bộ', async () => {
  let ready, modal, notice;
  const els = {};
  const get = id => els[id] ||= { value: '', addEventListener(t, f) { this[t] = f; } };
  const ctx = { URLSearchParams, document: { getElementById: get, querySelector: () => null, querySelectorAll: () => [], addEventListener(t, f) { if (t === 'DOMContentLoaded') ready = f; } },
    window: { AppTables: { get: () => null, rows: () => ({}), bind() {} }, location: { search: '' }, bridge: { call: async () => [] } },
    UIChrome: { openModal: (_, html) => { modal = html; }, showToast: text => { notice = text; } }, esc: String, startAutoRefresh() {} };
  runInNewContext(read('quanly/main.js'), ctx);
  await ready();
  await get('btnManagerReportIssue').click();
  assert.equal(modal, undefined);
  assert.match(notice, /chưa có danh sách phòng/i);
});

test('Hướng dẫn thuê phòng ngắn gọn; điều kiện nằm tại thao tác tương ứng', () => {
  const source = read('shared/js/rental-workflow.js');
  assert.doesNotMatch(source, /Lễ tân duyệt lịch, tiếp nhận đồng ý thuê và chuyển yêu cầu/);
  assert.match(source, /description:.*đăng ký tài khoản.*đối chiếu trực tiếp/i);
  assert.match(source, /submitLabel: deposit \? 'Ghi nhận tiền cọc' : 'Gửi điều khoản'/);
});

test('Phòng có người nhưng hết hợp đồng dùng nhãn nhất quán với người thuê', () => {
  const body = { innerHTML: '' };
  const ctx = { window: {}, document: { addEventListener() {}, getElementById: () => null, querySelector: s => s === '#tab-phong tbody' ? body : null }, esc: String, fmtMoney: String };
  runInNewContext(read('chutro/js/phong.js'), ctx);
  body.innerHTML = ctx.roomRow({id:1,soPhong:'101',soNguoiHienTai:1,soNguoiToiDa:2,trangThai:'DaThue',giaThue:2500000});
  assert.match(body.innerHTML, /Cần kiểm tra hợp đồng/);
  assert.doesNotMatch(body.innerHTML, /Treo HĐ/);
});

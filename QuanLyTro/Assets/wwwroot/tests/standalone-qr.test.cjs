const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const root = join(__dirname, '..');
const read = path => readFileSync(join(root, path), 'utf8');

function context() {
  const ctx = { window: {}, document: { addEventListener() {} } };
  runInNewContext(read('shared/js/ui.js'), ctx);
  return ctx;
}

test('Ảnh VietQR Quick Link giữ đúng BIN, số tài khoản, số tiền, nội dung và mẫu', () => {
  const ctx = context();
  const cfg = { nganHang: 'MBBank', soTaiKhoan: '0000123456', chuTaiKhoan: 'NGUYEN VAN A' };
  assert.equal(
    ctx.vietQrImageUrl({ ...cfg, templateQr: '' }, 2000000, 'T01 2026-11'),
    'https://img.vietqr.io/image/970422-0000123456-compact2.svg?amount=2000000&addInfo=T01%202026%2011&accountName=NGUYEN%20VAN%20A');
  assert.equal(
    ctx.vietQrImageUrl(cfg),
    'https://img.vietqr.io/image/970422-0000123456-compact2.svg?accountName=NGUYEN%20VAN%20A');
  assert.equal(
    ctx.vietQrImageUrl({ nganHang: 'MBBank', soTaiKhoan: '0000123456' }),
    'https://img.vietqr.io/image/970422-0000123456-compact2.svg');
  assert.equal(ctx.vietQrImageUrl({}, 2000000, ''), '');
  assert.equal(ctx.vietQrImageUrl({ nganHang: 'unsupported', soTaiKhoan: '0000123456' }), '');
  assert.equal(
    ctx.vietQrImageUrl({ bank: 'mb', acc: '0000123456' }, 2000000, 'T01 2026-11'),
    'https://img.vietqr.io/image/970422-0000123456-compact2.svg?amount=2000000&addInfo=T01%202026%2011');
  for (const [mau, tpl] of [['', 'compact2'], ['compact', 'compact'], ['qronly', 'qr_only'], ['standee', 'print'], ['la', 'compact2']]) {
    assert.equal(
      ctx.vietQrImageUrl({ nganHang: 'MBBank', soTaiKhoan: '1', templateQr: mau }),
      `https://img.vietqr.io/image/970422-1-${tpl}.svg`, mau);
  }
  for (const bank of ['Vietcombank', 'MBBank', 'Techcombank', 'ACB', 'BIDV', 'VPBank', 'TPBank',
    'Sacombank', 'VietinBank', 'Agribank', 'LPBank', 'SHB', 'HDBank', 'VIB', 'SeABank', 'MSB', 'OCB', 'Eximbank', 'KienLongBank', 'NCB']) {
    assert.match(ctx.vietQrImageUrl({ nganHang: bank, soTaiKhoan: '0000123456' }),
      /^https:\/\/img\.vietqr\.io\/image\/\d{6}-0000123456-compact2\.svg$/, bank);
  }
});

test('Các shell không tải font và thư viện từ CDN ngoài', () => {
  for (const name of ['auth', 'chutro', 'congan', 'khachthue', 'letan', 'nhanvien', 'quanly']) {
    const html = read(`${name}/index.html`);
    assert.doesNotMatch(html, /https:\/\/(?:fonts\.(?:googleapis|gstatic)\.com|cdn\.jsdelivr\.net)/, name);
    assert.ok(Number(html.match(/base\.css\?v=(\d+)/)?.[1]) >= 6, name);
  }
  assert.match(read('shared/css/base.css'), /@font-face[\s\S]*BeVietnamPro-Regular\.ttf/);
  assert.match(read('preview_all.html'), /src="shared\/js\/vendor\/chart\.umd\.min\.js/);
  assert.doesNotMatch(read('shared/js/ui.js'), /https:\/\/qr\.sepay\.vn\/img/);
});

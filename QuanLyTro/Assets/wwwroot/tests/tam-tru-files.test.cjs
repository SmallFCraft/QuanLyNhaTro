const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const path = join(__dirname, '..', 'shared', 'js', 'tam-tru-files.js');
function load() {
  const ctx = { window: { atob, Blob, URL }, Uint8Array, console };
  runInNewContext(existsSync(path) ? readFileSync(path, 'utf8') : '', ctx);
  assert.ok(ctx.window.TamTruFiles, 'Phải có module hồ sơ tạm trú dùng chung');
  return ctx.window.TamTruFiles;
}

test('chấp nhận đúng PDF/JPG/PNG, giới hạn chính xác 1.572.864 byte', () => {
  const api = load();
  for (const name of ['ho-so.pdf', 'cccd.JPG', 'mặt-sau.jpeg', 'tam-tru.png'])
    assert.equal(api.validateFile({ name, size: 1572864 }), '');
  assert.match(api.validateFile({ name: 'big.pdf', size: 1572865 }), /1,5 MB/);
  assert.match(api.validateFile({ name: 'empty.pdf', size: 0 }), /rỗng/);
  assert.match(api.validateFile({ name: 'fake.pdf.html', size: 50 }), /PDF, JPG hoặc PNG/);
  assert.match(api.validateFile(null), /chọn tệp/);
});

test('giải mã tệp chỉ cho kiểu nội dung được hỗ trợ, không tin HTML từ server', () => {
  const api = load();
  const result = api.fileBlob({ loaiFile: 'application/pdf', noiDungBase64: 'JVBERi0xLjQK', kichThuoc: 9 });
  assert.equal(result.type, 'application/pdf');
  assert.equal(result.size, 9);
  assert.throws(() => api.fileBlob({ loaiFile: 'text/html', noiDungBase64: 'PGgxPg==', kichThuoc: 4 }), /không được hỗ trợ/);
  assert.throws(() => api.fileBlob({ loaiFile: 'image/png', noiDungBase64: '%%%', kichThuoc: 3 }));
  assert.throws(() => api.fileBlob({ loaiFile: 'image/png', noiDungBase64: 'YQ==', kichThuoc: 200 }), /không đầy đủ/);
});


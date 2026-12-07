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

async function openModal({ canEdit = true, files = [], call } = {}) {
  const elements = Object.fromEntries([
    '.tam-tru-modal', '#tamTruList', '#tamTruEmpty', '#tamTruCount', '#tamTruStatus',
    '#tamTruSelected', '#tamTruSelection', '#tamTruUploadText', '#tamTruError',
    '[data-action="upload"]', '[data-cancel]',
  ].map(selector => [selector, { textContent: '', innerHTML: '', hidden: false,
    attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, focus() {} }]));
  const input = { files: [], attrs: {}, setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; }, addEventListener(type, fn) { this[type] = fn; } };
  const back = { innerHTML: '', addEventListener(type, fn) { this[type] = fn; },
    querySelector: selector => selector === '#tamTruInput' ? (canEdit ? input : null) : elements[selector],
    querySelectorAll: () => [elements['[data-cancel]']],
  };
  const ctx = {
    window: { getModalRoot: () => ({ appendChild() {} }), bridge: { call: call || (async () => files) } },
    document: { activeElement: null, createElement: () => back, addEventListener() {} },
    esc: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
  };
  runInNewContext(readFileSync(path, 'utf8'), ctx);
  await ctx.window.TamTruFiles.open({ canEdit });
  return { back, elements, input };
}

test('Hướng dẫn phân biệt gửi tài liệu với đăng ký tạm trú và đúng quyền của người xem', async () => {
  for (const canEdit of [true, false]) {
    const { back, elements } = await openModal({ canEdit });
    const status = elements['#tamTruStatus'].textContent;
    assert.match(back.innerHTML, /không thay thế thủ tục đăng ký tạm trú/);
    assert.doesNotMatch(back.innerHTML + status, /sổ hộ khẩu/);
    assert.match(status, canEdit ? /Chọn tệp bên dưới/ : /chỉ xem/);
    assert.match(status, canEdit ? /Nộp tệp/ : /tài khoản người thuê/);
    assert.equal(back.innerHTML.includes('id="tamTruInput"'), canEdit);
  }
});

test('lựa chọn hiển thị tên tệp an toàn và chặn nộp khi tệp lỗi hoặc vượt chỗ còn lại', async () => {
  const { input, elements } = await openModal({ files: Array.from({ length: 4 }, (_, id) =>
    ({ id, tenFile: 'hoso.pdf', kichThuoc: 100, loaiFile: 'application/pdf', ngayTao: '2026-12-08' })) });
  input.files = [{ name: '<mat-truoc>.png', size: 1024 }];
  input.change();
  assert.match(elements['#tamTruSelected'].innerHTML, /&lt;mat-truoc>\.png/);
  assert.equal(elements['[data-action="upload"]'].disabled, false);
  input.files = [{ name: 'a.pdf', size: 100 }, { name: 'b.png', size: 100 }];
  input.change();
  assert.equal(elements['[data-action="upload"]'].disabled, true);
  assert.match(elements['#tamTruError'].textContent, /tối đa 5 tệp/);
  input.files = [{ name: 'bad.html', size: 100 }];
  input.change();
  assert.equal(elements['[data-action="upload"]'].disabled, true);
  assert.equal(input.attrs['aria-invalid'], 'true');
  assert.match(elements['#tamTruError'].textContent, /PDF, JPG hoặc PNG/);
});

test('hồ sơ có tệp thay thế trạng thái rỗng, chủ trọ chỉ được xem', async () => {
  const { back, elements } = await openModal({ canEdit: false,
    files: [{ id: 8, tenFile: '<ho-so>.pdf', kichThuoc: 2048, loaiFile: 'application/pdf', ngayTao: '2026-12-08' }] });
  assert.equal(elements['#tamTruEmpty'].hidden, true);
  assert.match(elements['#tamTruList'].innerHTML, /&lt;ho-so>\.pdf/);
  assert.match(elements['#tamTruList'].innerHTML, /data-action="view"/);
  assert.doesNotMatch(elements['#tamTruList'].innerHTML + back.innerHTML, /data-action="delete"|data-action="upload"|id="tamTruInput"/);
});

test('lỗi tải hồ sơ không giả làm trạng thái trống hoặc cho nộp thêm', async () => {
  const { elements, input } = await openModal({ call: async () => { throw new Error('Mất kết nối, thử lại.'); } });
  assert.equal(elements['#tamTruEmpty'].hidden, true);
  assert.equal(input.disabled, true);
  assert.equal(elements['[data-action="upload"]'].disabled, true);
  assert.match(elements['#tamTruStatus'].textContent, /Không tải được/);
  assert.equal(elements['#tamTruError'].textContent, 'Mất kết nối, thử lại.');
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
function load() {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(root, 'shared/js/contract-documents.js'), 'utf8'), { window, document: { addEventListener() {} }, URLSearchParams, Blob, Uint8Array });
  return window.ContractDocuments;
}
test('lease rendering preserves Vietnamese and rejects unresolved fields', () => {
  const api = load();
  assert.equal(api.render('Bên thuê: {{khachHoTen}}', { khachHoTen: 'Nguyễn Ánh' }), 'Bên thuê: Nguyễn Ánh');
  assert.equal(api.render('Bên thuê: {{ khachHoTen }}', { khachHoTen: 'Nguyễn Ánh' }), 'Bên thuê: Nguyễn Ánh');
  assert.throws(() => api.render('{{khachHoTen}} / {{dienTich}}', { khachHoTen: 'An' }), /dienTich/);
  assert.throws(() => api.render('{{khachHoTen}}', { khachHoTen: '{{giaThue}}' }), /không hợp lệ/);
});
test('live draft preview fills known values and keeps missing placeholders without recursive substitution', () => {
  const api = load();
  assert.equal(api.previewText('Chủ trọ: {{ chuTroHoTen }}\nPhòng: {{soPhong}}', { chuTroHoTen: 'Nguyễn An' }), 'Chủ trọ: Nguyễn An\nPhòng: {{soPhong}}');
  assert.equal(api.previewText('{{khachHoTen}} / {{giaThue}}', { khachHoTen: '{{giaThue}}', giaThue: '2000000' }), '{{giaThue}} / 2000000');
  assert.equal(api.previewText('{{khachHoTen}}', { khachHoTen: '  ' }), '{{khachHoTen}}');
});
test('PDF upload checks extension, size and signature', () => {
  const api = load();
  assert.throws(() => api.validatePdf({ name: 'x.html', size: 20 }, '%PDF-1.7'), /PDF/);
  assert.throws(() => api.validatePdf({ name: 'x.pdf', size: 1572865 }, '%PDF-1.7'), /1,5 MB/);
  assert.throws(() => api.validatePdf({ name: 'x.pdf', size: 30 }, '<html>'), /PDF/);
  assert.doesNotThrow(() => api.validatePdf({ name: 'x.pdf', size: 30 }, '%PDF-1.7'));
});
test('all three roles load shared contract workspace', () => {
  for (const role of ['chutro', 'quanly', 'khachthue']) {
    const html = fs.readFileSync(path.join(root, role, 'index.html'), 'utf8');
    assert.match(html, /shared\/js\/contract-documents\.js/);
    assert.match(html, /data-contract-workspace/);
  }
});

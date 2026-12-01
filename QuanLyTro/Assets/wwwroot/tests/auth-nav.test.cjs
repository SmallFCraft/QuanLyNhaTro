const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { join, resolve } = require('node:path');

const root = join(__dirname, '..');

test('Đăng nhập và đăng ký có chung nút Trang chủ ngoài biểu mẫu', () => {
  const html = readFileSync(join(root, 'auth/index.html'), 'utf8');
  const link = html.match(/<a\b(?=[^>]*\bclass="[^"]*\bauth-home\b)[^>]*>[\s\S]*?<\/a>/);
  assert.ok(link, 'Thiếu nút Trang chủ dùng chung');
  assert.match(link[0], /href="\.\.\/datlich\.html"/);
  assert.match(link[0], /aria-label="Trang chủ"/);
  assert.match(link[0], /title="Trang chủ"/);
  assert.match(link[0], /<svg\b[^>]*aria-hidden="true"/);
  assert.equal((html.match(/class="auth-home"/g) || []).length, 1);
  assert.ok(link.index < html.indexOf('class="auth-tabs"'), 'Nút phải ở ngoài hai tab và biểu mẫu');
  assert.ok(existsSync(resolve(root, 'auth', '../datlich.html')));
});

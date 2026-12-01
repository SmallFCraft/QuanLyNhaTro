const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'chutro', 'js', 'cai_dat.js'), 'utf8');

test('Đối soát chưa tích hợp không báo đã kiểm tra hoặc tự thu hóa đơn', async () => {
  const note = { textContent: '' };
  const toasts = [];
  const ctx = {
    document: { addEventListener() {}, getElementById: () => note },
    window: { bridge: { call: async action => {
      assert.equal(action, 'DOI_SOAT_CHAY');
      return { khaDung: false, thongBao: 'Đối soát tự động chưa được tích hợp.', soGiaoDichMoi: 0, soKhop: 0, soBoQua: 0 };
    } } },
    toast: (...args) => toasts.push(args)
  };
  runInNewContext(source, ctx);
  await ctx.chayDoiSoat();
  assert.equal(note.textContent, 'Đối soát tự động chưa được tích hợp.');
  assert.equal(toasts.length, 0);
});

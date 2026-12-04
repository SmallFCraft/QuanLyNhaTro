const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const tenantJs = readFileSync(join(root, 'khachthue/js/khach_thue.js'), 'utf8');
const uiJs = readFileSync(join(root, 'shared/js/ui.js'), 'utf8');

function tenantScreen(reply) {
  const elements = {};
  const get = id => elements[id] ??= { innerHTML: '', value: '', disabled: false,
    focus() {}, addEventListener(event, handler) { this[event] = handler; } };
  const pane = { id: 'tab-incidents', classList: { toggle(name, on) { this[name] = on; } } };
  const calls = [], notices = [];
  const ctx = {
    document: { addEventListener() {}, getElementById: get,
      querySelectorAll: selector => selector === '.tenant-content > .tab-pane' ? [pane] : [] },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data: structuredClone(data) });
      return reply(action, data);
    } } },
    UIChrome: { openModal() {}, closeModal() {}, showToast: message => notices.push(message) },
  };
  runInNewContext(uiJs, ctx);
  runInNewContext(tenantJs, ctx);
  return { ctx, get, calls, notices, pane };
}

const incident = { id: 7, phongId: 11, soPhong: 'T101', mucDo: 'Cao', trangThai: 'DaXuLy',
  moTa: '<img src=x onerror=alert(1)>', ketQua: 'Đã thay <vòi nước>',
  taoLuc: '2026-12-04 08:30', xuLyXongLuc: '2026-12-04 09:30' };

test('Khách mở Sự cố đã gửi để xem trạng thái, kết quả và thời gian từ máy chủ', async () => {
  const { ctx, get, calls, pane } = tenantScreen(() => [incident]);
  await ctx.switchTenantTab('incidents');
  assert.equal(pane.classList.active, true);
  assert.deepEqual(calls, [{ action: 'SU_CO_LAY_THEO_KHU', data: {} }]);
  const rendered = get('tenant-incidents-body').innerHTML;
  for (const text of ['T101', 'Cao', 'Đã xử lý', '2026-12-04 08:30', '2026-12-04 09:30', 'Đã thay &lt;vòi nước&gt;'])
    assert.ok(rendered.includes(text), text);
  assert.match(rendered, /&lt;img/);
  assert.doesNotMatch(rendered, /<img/);
});

test('Lịch sử sự cố thay dữ liệu cũ bằng trạng thái rỗng hoặc lỗi có thể thử lại', async () => {
  for (const failure of [false, true]) {
    let loaded = false;
    const { ctx, get } = tenantScreen(() => {
      if (!loaded) return [incident];
      if (failure) throw new Error('Mất kết nối');
      return [];
    });
    await ctx.switchTenantTab('incidents');
    loaded = true;
    await ctx.loadTenantIncidents();
    assert.match(get('tenant-incidents-body').innerHTML, failure ? /Không tải được.*thử lại/is : /chưa gửi.*sự cố/i);
    assert.doesNotMatch(get('tenant-incidents-body').innerHTML, /Đã thay|<img/);
  }
});

test('Gửi sự cố thành công mở ngay danh sách; gửi lỗi giữ mô tả để thử lại', async () => {
  for (const failed of [false, true]) {
    const { ctx, get, calls, notices } = tenantScreen(action => {
      if (action === 'SU_CO_TAO') {
        if (failed) throw new Error('Mất kết nối');
        return { suCoId: 7 };
      }
      return [incident];
    });
    runInNewContext('tenantRoomId = 11;', ctx);
    ctx.openTenantReportIssueModal();
    get('kt-sc-mucDo').value = 'Cao';
    get('kt-sc-moTa').value = ' Rò rỉ nước ';
    await get('kt-sc-submit').click();
    assert.deepEqual(calls[0], { action: 'SU_CO_TAO', data: { mucDo: 'Cao', moTa: 'Rò rỉ nước' } });
    if (failed) {
      assert.equal(get('kt-sc-submit').disabled, false);
      assert.equal(get('kt-sc-moTa').value, ' Rò rỉ nước ');
      assert.ok(notices.some(text => text.includes('Mất kết nối')));
      assert.equal(calls.length, 1);
    } else {
      assert.ok(calls.some(call => call.action === 'SU_CO_LAY_THEO_KHU'));
      assert.match(get('tenant-incidents-body').innerHTML, /Đã xử lý/);
    }
  }
});

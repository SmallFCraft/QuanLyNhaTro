const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const root = join(__dirname, '..');
const tenantJs = readFileSync(join(root, 'khachthue/js/khach_thue.js'), 'utf8');
const uiJs = readFileSync(join(root, 'shared/js/ui.js'), 'utf8');

function makeElement(id) {
  return {
    id, innerHTML: '', textContent: '', value: '', disabled: false, hidden: false, focused: false,
    attrs: {}, handlers: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    focus() { this.focused = true; },
    addEventListener(event, handler) { (this.handlers[event] ??= []).push(handler); },
    fire(event, arg) {
      let result;
      for (const handler of this.handlers[event] || []) result = handler(arg ?? { preventDefault() {} });
      return result;
    },
    click() { return this.fire('click'); },
    remove() {},
    querySelectorAll: () => [],
  };
}

function tenantScreen(reply) {
  const elements = {};
  const get = id => elements[id] ??= makeElement(id);
  const pane = { id: 'tab-incidents', classList: { toggle(name, on) { this[name] = on; } } };
  const calls = [], notices = [];
  const ctx = {
    document: { addEventListener() {}, getElementById: get,
      querySelectorAll: selector => selector === '.tenant-content > .tab-pane' ? [pane] : [],
      body: { appendChild() {} },
      createElement() {
        // Mỗi lần mở là một hộp mới, như DOM thật: nội dung cũ không còn truy cập được.
        for (const id of Object.keys(elements)) if (id.startsWith('kt-sc-')) delete elements[id];
        const dialog = makeElement('__dialog');
        dialog.showModal = () => { dialog.open = true; };
        dialog.close = () => { dialog.open = false; dialog.fire('close'); };
        elements.__dialog = dialog;
        return dialog;
      } },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data: structuredClone(data) });
      return reply(action, data);
    } } },
    UIChrome: { openModal() {}, closeModal() {}, showToast: message => notices.push(message) },
  };
  ctx.window.AppTables = { get: () => null, rows: (body, options) => {
    const handle = { reload: async () => {
      try {
        const rows = await ctx.window.bridge.call(options.action, { table: true, start: 0, length: 25 });
        body.innerHTML = rows.map(options.row).join('') || 'Bạn chưa gửi báo cáo sự cố nào.';
      } catch (error) { body.innerHTML = `Không tải được ${error.message}, thử lại`; }
    } };
    handle.reload();
    return handle;
  } };
  runInNewContext(uiJs, ctx);
  runInNewContext(tenantJs, ctx);
  return { ctx, get, calls, notices, pane, elements };
}

const incident = { id: 7, phongId: 11, soPhong: 'T101', mucDo: 'Cao', trangThai: 'DaXuLy',
  moTa: '<img src=x onerror=alert(1)>', ketQua: 'Đã thay <vòi nước>',
  taoLuc: '2026-12-04 08:30', xuLyXongLuc: '2026-12-04 09:30' };

test('Khách mở Sự cố đã gửi để xem trạng thái, kết quả và thời gian từ máy chủ', async () => {
  const { ctx, get, calls, pane } = tenantScreen(() => [incident]);
  await ctx.switchTenantTab('incidents');
  assert.equal(pane.classList.active, true);
  assert.deepEqual(calls, [{ action: 'SU_CO_LAY_THEO_KHU', data: { table: true, start: 0, length: 25 } }]);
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
    const { ctx, get, calls } = tenantScreen(action => {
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
      assert.match(get('kt-sc-moTaError').textContent, /Mất kết nối/);
      assert.equal(get('kt-sc-moTaError').hidden, false);
      assert.equal(calls.length, 1);
    } else {
      assert.ok(calls.some(call => call.action === 'SU_CO_LAY_THEO_KHU'));
      assert.match(get('tenant-incidents-body').innerHTML, /Đã xử lý/);
    }
  }
});

test('Chọn mức Khẩn cấp mới hiện hướng dẫn khẩn cấp; mức khác thì ẩn', () => {
  const { ctx, get } = tenantScreen(() => ({ suCoId: 7 }));
  runInNewContext('tenantRoomId = 11;', ctx);
  ctx.openTenantReportIssueModal();
  const hint = get('kt-sc-khanCapHint');
  assert.equal(hint.hidden, true);
  get('kt-sc-mucDo').value = 'KhanCap';
  get('kt-sc-mucDo').fire('change');
  assert.equal(hint.hidden, false);
  get('kt-sc-mucDo').value = 'Cao';
  get('kt-sc-mucDo').fire('change');
  assert.equal(hint.hidden, true);
});

test('Mô tả trống báo lỗi ngay tại ô, đưa focus về ô và không gửi', async () => {
  const { ctx, get, calls } = tenantScreen(() => ({ suCoId: 7 }));
  runInNewContext('tenantRoomId = 11;', ctx);
  ctx.openTenantReportIssueModal();
  get('kt-sc-moTa').value = '   ';
  await get('kt-sc-submit').click();
  assert.equal(get('kt-sc-moTaError').hidden, false);
  assert.ok(get('kt-sc-moTaError').textContent.length > 0);
  assert.equal(get('kt-sc-moTa').attrs['aria-invalid'], 'true');
  assert.equal(get('kt-sc-moTa').focused, true);
  assert.equal(calls.length, 0);
});

test('Không đóng hoặc gửi lặp khi đang chờ; lỗi gửi giữ bản nháp để thử lại', async () => {
  let rejectSend;
  const { ctx, get, calls, elements } = tenantScreen(() => new Promise((_, reject) => { rejectSend = reject; }));
  runInNewContext('tenantRoomId = 11;', ctx);
  ctx.openTenantReportIssueModal();
  get('kt-sc-moTa').value = 'Nước tràn nhanh';
  const sending = get('kt-sc-submit').click();
  let cancelPrevented = false;
  elements.__dialog.fire('cancel', { preventDefault() { cancelPrevented = true; } });
  const repeated = get('kt-sc-submit').click();
  rejectSend(new Error('Mất kết nối'));
  await sending;
  assert.equal(cancelPrevented, true);
  assert.deepEqual(calls.map(call => call.action), ['SU_CO_TAO']);
  assert.equal(elements.__dialog.open, true);
  assert.equal(get('kt-sc-moTa').value, 'Nước tràn nhanh');
  assert.match(get('kt-sc-moTaError').textContent, /Mất kết nối/);
  await repeated;
});

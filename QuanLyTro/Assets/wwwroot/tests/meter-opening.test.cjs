const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

const read = path => readFileSync(join(__dirname, '..', path), 'utf8');
const js = read('chutro/js/utils.js') + '\n' + read('chutro/js/hoa_don.js');
const html = read('nhanvien/index.html');

function setup(previous = {}, handler) {
  const elements = {}, calls = [], doc = {};
  const element = id => elements[id] ??= {
    value: '', style: {}, hidden: false, disabled: false,
    focus() { this.focused = true; ctx.document.activeElement = this; },
    appendChild() {},
    addEventListener(type, fn) { (this.on ??= {})[type] = fn; },
    removeEventListener(type) { if (this.on) this.on[type] = undefined; },
  };
  element('inv-month').value = '2026-11';
  element('inv-room').value = '7';
  element('inv-create').hidden = true;
  const ctx = {
    document: {
      getElementById: element, querySelector: () => null, activeElement: null,
      addEventListener(type, fn) { doc[type] = fn; },
      removeEventListener(type) { delete doc[type]; },
    },
    window: { bridge: { call: async (action, data) => {
      calls.push({ action, data });
      if (handler) {
        const result = await handler(action, data);
        if (result !== undefined) return result;
      }
      if (action === 'PHONG_LAY_TAT_CA') return [{ id: 7, soPhong: 'T1' }];
      if (action === 'DIEN_NUOC_LAY_KY_TRUOC') return previous;
      return [];
    } } },
    getModalRoot: () => ({ appendChild() {} }),
    esc: value => String(value ?? ''), fmtMoney: value => `${value} đ`, toast() {},
  };
  ctx.window.AppTables = { get: () => null, bind() {}, rows: (_, options) => {
    options.load({ ...options.filters(), table: true, start: 0, length: 25 });
    return {};
  } };
  ctx.validateInput = runInNewContext(read('shared/js/ui.js') + '\nvalidateInput', { document: ctx.document, window: {} });
  runInNewContext(js, ctx);
  return { ctx, elements, calls, doc };
}
test('Invoice keyboard focus wraps and busy writes cannot be dismissed', async () => {
  let finish;
  const { ctx, elements, doc } = setup(lastPeriod, action => action === 'DIEN_NUOC_GHI_SO' ? new Promise(resolve => { finish = resolve; }) : undefined);
  await ctx.createInvoice();
  const first = elements['inv-cs-room'], last = elements['inv-cs-elec-new'];
  elements['inv-create'].querySelectorAll = () => [first, last];
  first.getClientRects = last.getClientRects = () => [1];
  let prevented = false;
  ctx.document.activeElement = last;
  doc.keydown({ key: 'Tab', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(first.focused, true);
  ctx.document.activeElement = first;
  doc.keydown({ key: 'Tab', shiftKey: true, preventDefault() {} });
  assert.equal(last.focused, true);
  const pending = ctx.saveInvoiceReadings(false);
  doc.keydown({ key: 'Escape', preventDefault() {} });
  elements['inv-create'].onclick({ target: elements['inv-create'] });
  assert.equal(elements['inv-create'].hidden, false);
  finish({});
  await pending;
  assert.equal(elements['inv-month'].disabled, true);
  ctx.closeInvoiceForm();
});

test('Invoice status is muted with a root token and the dialog renders no helper note', () => {
  const css = read('chutro/chutro.css');
  const status = css.match(/#inv-create-status\s*\{([^}]+)\}/)?.[1];
  assert.ok(status, 'Dòng trạng thái cần rule riêng sau khi bỏ ghi chú');
  assert.match(status, /color:\s*var\(--text-secondary\)/);
  const dialogRules = (css.match(/#inv-create[^{]*\{[^}]*\}/g) ?? []).join('\n');
  assert.doesNotMatch(dialogRules, /var\(--(?:muted|canvas)\)/, 'Token của .legacy-panes không có giá trị trong #modal-root');
  for (const role of ['letan', 'nhanvien', 'quanly']) {
    assert.doesNotMatch(read(`${role}/index.html`), /inv-note/, `${role}: hộp thoại không còn ghi chú tạm tính`);
  }
});

test('Locked opening readings have a muted style that overrides modal input defaults', () => {
  const css = read('chutro/chutro.css');
  const rule = css.match(/#modal-root #inv-create \.inp\[readonly\]\s*\{([^}]+)\}/)?.[1];
  assert.ok(rule, 'Readonly style must take precedence over shared modal inputs');
  assert.match(rule, /background:\s*var\(--surface-canvas\)/);
  assert.match(rule, /color:\s*var\(--text-secondary\)/);
});

const lastPeriod = { coKyTruoc: true, kyTruoc: '2026-09', dienMoi: 100, nuocMoi: 10, giaDien: 3500, giaNuoc: 12000, hinhThucNuoc: 'Khoi' };

for (const coKyTruoc of [false, true]) {
  test(coKyTruoc ? 'Previous zero readings remain locked' : 'First opening readings are editable', async () => {
    const { ctx, elements } = setup({ coKyTruoc, dienMoi: 0, nuocMoi: 0 });
    await ctx.createInvoice();
    assert.equal(elements['inv-cs-elec-old'].readOnly, coKyTruoc);
    assert.equal(elements['inv-cs-water-old'].readOnly, coKyTruoc);
    assert.equal(Number(elements['inv-cs-elec-old'].value), 0);
    assert.equal(Number(elements['inv-cs-water-old'].value), 0);
    assert.equal(elements['inv-create'].hidden, false);
  });
}

test('Invoice creation is a dialog that reuses the existing month picker', () => {
  assert.doesNotMatch(html, /data-tab="utils"|id="tab-utils"|id="util-month"/);
  assert.match(html, /<div class="modal-back" id="inv-create" hidden/);
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="inv-create-title" aria-describedby="inv-create-status"/);
  assert.match(html, /id="inv-create-title">Lập hóa đơn tháng <span id="inv-create-period"><\/span>/);
  assert.match(html, /<form class="calc"[^>]*onsubmit="event\.preventDefault\(\); saveInvoiceReadings\(true\)"/);
  assert.match(html, /id="inv-create-error"[^>]*role="alert"/);
  assert.match(html, /Lưu &amp; lập hóa đơn/);
  assert.match(html, /Chỉ lưu chỉ số/);
  assert.equal((html.match(/type="month"/g) || []).length, 1, 'Dùng lại kỳ hóa đơn, không thêm bộ chọn cho form');
  assert.match(html, /<label for="inv-month">Kỳ cước<\/label>/, 'Nhãn ngoài không lặp chữ "Tháng" của bộ chọn native');
  const monthTag = html.match(/<input[^>]*id="inv-month"[^>]*>/)?.[0] ?? '';
  assert.doesNotMatch(monthTag, /width/, 'Độ rộng ô tháng do CSS chung quy định, không ép cứng làm cắt chữ');
});

test('Invoice dialog freezes the period and closes on Escape or backdrop, restoring the opener', async () => {
  const { ctx, elements, calls, doc } = setup(lastPeriod);
  await ctx.createInvoice();
  assert.equal(elements['inv-create'].hidden, false);
  assert.equal(elements['inv-month'].disabled, true);
  assert.equal(elements['inv-create-period'].textContent, '11/2026');
  assert.equal(elements['inv-cs-room'].focused, true, 'Focus ở đầu hộp thoại để thấy tiêu đề');
  elements['inv-month'].value = '2026-12';
  await ctx.changeInvoicePeriod();
  assert.equal(elements['inv-create-period'].textContent, '11/2026', 'Kỳ cố định khi hộp thoại mở');
  assert.equal(calls.filter(c => c.action === 'DIEN_NUOC_LAY_KY_TRUOC').at(-1).data.kyCuoc, '2026-11');
  let prevented = false;
  doc.keydown({ key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(elements['inv-create'].hidden, true);
  assert.equal(elements['inv-month'].disabled, false);
  assert.equal(elements['inv-create-open'].focused, true);
  assert.equal(doc.keydown, undefined, 'Gỡ listener khi đóng');
  await ctx.createInvoice();
  elements['inv-create'].onclick({ target: elements['inv-create'] });
  assert.equal(elements['inv-create'].hidden, true);
});

test('Saved current-period readings take priority over previous-period defaults', async () => {
  const { ctx, elements } = setup({ ...lastPeriod, daChot: true, kyNay: { dienCu: 100, dienMoi: 150, nuocCu: 10, nuocMoi: 15, giaDien: 4000, giaNuoc: 15000, hinhThucNuoc: 'DauNguoi', soNguoiNuoc: 3 } });
  await ctx.createInvoice();
  assert.equal(Number(elements['inv-cs-elec-new'].value), 150);
  assert.equal(Number(elements['inv-cs-elec-rate'].value), 4000);
  assert.equal(elements['inv-cs-water-mode'].value, 'Nguoi');
  assert.equal(Number(elements['inv-cs-water-people'].value), 3);
  assert.match(elements['inv-create-status'].textContent, /09\/2026/);
  assert.equal(elements['inv-month'].disabled, true);
  ctx.closeInvoiceForm();
  assert.equal(elements['inv-month'].disabled, false);
});

test('Save and create sends one atomic request with readings and leaves totals to server', async () => {
  const { ctx, elements, calls } = setup(lastPeriod);
  await ctx.createInvoice();
  elements['inv-cs-elec-new'].value = '150';
  elements['inv-cs-water-new'].value = '15';
  elements['inv-cs-fee'].value = '50000';
  await ctx.saveInvoiceReadings(true);
  const writes = calls.filter(c => ['HOA_DON_TAO', 'DIEN_NUOC_GHI_SO'].includes(c.action));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].action, 'HOA_DON_TAO');
  assert.equal(writes[0].data.phongId, 7);
  assert.equal(writes[0].data.kyCuoc, '2026-11');
  assert.equal(writes[0].data.phiKhac, 50000);
  assert.equal(writes[0].data.chiSo.dienMoi, 150);
  assert.equal(writes[0].data.chiSo.nuocMoi, 15);
  assert.equal(writes[0].data.tongTien, undefined);
  assert.equal(elements['inv-create'].hidden, true);
});

test('Save readings only does not create an invoice and retains the form', async () => {
  const { ctx, elements, calls } = setup(lastPeriod);
  await ctx.createInvoice();
  elements['inv-cs-water-mode'].value = 'Nguoi';
  elements['inv-cs-water-people'].value = '3';
  await ctx.saveInvoiceReadings(false);
  const writes = calls.filter(c => ['HOA_DON_TAO', 'DIEN_NUOC_GHI_SO'].includes(c.action));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].action, 'DIEN_NUOC_GHI_SO');
  assert.equal(writes[0].data.soNguoiNuoc, 3);
  assert.equal(writes[0].data.nuocMoi, 10);
  assert.equal(elements['inv-create'].hidden, false);
});

for (const [id, value] of [['inv-cs-elec-new', '99'], ['inv-cs-water-new', '9'], ['inv-cs-elec-rate', '-1'], ['inv-cs-fee', '-1'], ['inv-cs-elec-new', '1.5'], ['inv-cs-elec-new', '']]) {
  test(`Invalid ${id}=${JSON.stringify(value)} is rejected without writing`, async () => {
    const { ctx, elements, calls } = setup(lastPeriod);
    await ctx.createInvoice();
    elements[id].value = value;
    await ctx.saveInvoiceReadings(true);
    assert.equal(calls.some(c => c.action === 'HOA_DON_TAO'), false);
    assert.ok(elements['inv-create-error'].textContent);
    assert.equal(elements['inv-create'].hidden, false);
  });
}

test('An already invoiced period locks both write paths', async () => {
  const { ctx, elements, calls } = setup({ ...lastPeriod, daCoHoaDon: true });
  await ctx.createInvoice();
  assert.equal(elements['inv-create-fields'].disabled, true);
  await ctx.saveInvoiceReadings(true);
  await ctx.saveInvoiceReadings(false);
  assert.equal(calls.some(c => ['HOA_DON_TAO', 'DIEN_NUOC_GHI_SO'].includes(c.action)), false);
});

test('Request errors preserve input and remain inline for retry', async () => {
  const { ctx, elements } = setup(lastPeriod, async action => {
    if (action === 'HOA_DON_TAO') throw Error('Không có quyền.');
  });
  await ctx.createInvoice();
  elements['inv-cs-elec-new'].value = '155';
  await ctx.saveInvoiceReadings(true);
  assert.equal(elements['inv-cs-elec-new'].value, '155');
  assert.equal(elements['inv-create-error'].textContent, 'Không có quyền.');
  assert.equal(elements['inv-create-fields'].disabled, false);
});

test('Failed reading lookup cannot submit stale fields', async () => {
  const { ctx, elements, calls } = setup(lastPeriod, async action => {
    if (action === 'DIEN_NUOC_LAY_KY_TRUOC') throw Error('Mất kết nối.');
  });
  await ctx.createInvoice();
  await ctx.saveInvoiceReadings(true);
  assert.equal(calls.some(c => c.action === 'HOA_DON_TAO'), false);
  assert.equal(elements['inv-create-fields'].disabled, true);
  assert.equal(elements['inv-create-error'].textContent, 'Mất kết nối.');
});

test('Rapid repeated submit cannot send two write requests', async () => {
  let finish;
  const { ctx, calls } = setup(lastPeriod, action => action === 'HOA_DON_TAO' ? new Promise(resolve => { finish = resolve; }) : undefined);
  await ctx.createInvoice();
  const first = ctx.saveInvoiceReadings(true);
  await ctx.saveInvoiceReadings(true);
  assert.equal(calls.filter(c => c.action === 'HOA_DON_TAO').length, 1);
  finish({});
  await first;
});

test('Room change reloads readings under the period frozen at open', async () => {
  const { ctx, elements, calls } = setup(lastPeriod);
  await ctx.createInvoice();
  elements['inv-month'].value = '2026-12';
  await ctx.changeInvoicePeriod();
  assert.equal(calls.filter(c => c.action === 'DIEN_NUOC_LAY_KY_TRUOC').at(-1).data.kyCuoc, '2026-11');
  assert.equal(elements['inv-create-period'].textContent, '11/2026');
  elements['inv-cs-room'].value = '8';
  await ctx.fillInvoiceReadings();
  assert.equal(calls.filter(c => c.action === 'DIEN_NUOC_LAY_KY_TRUOC').at(-1).data.phongId, 8);
  assert.equal(elements['inv-create'].hidden, false);
});

test('Room selector remains operable on an invoiced period', () => {
  assert.ok(html.indexOf('id="inv-cs-room"') < html.indexOf('<fieldset id="inv-create-fields"'));
});

for (const invoiced of [false, true]) {
  test(`Backfilled previous period ${invoiced ? 'does not alter invoiced' : 'sets draft'} opening readings`, async () => {
    const { ctx, elements } = setup({
      ...lastPeriod, kyTruoc: '2026-10', dienMoi: 140, nuocMoi: 13, daCoHoaDon: invoiced,
      kyNay: { dienCu: 100, dienMoi: 180, nuocCu: 10, nuocMoi: 15, giaDien: 3500, giaNuoc: 12000 },
    });
    await ctx.createInvoice();
    assert.equal(Number(elements['inv-cs-elec-old'].value), invoiced ? 100 : 140);
    assert.equal(Number(elements['inv-cs-water-old'].value), invoiced ? 10 : 13);
    assert.equal(Number(elements['inv-cs-elec-new'].value), 180);
    if (invoiced) assert.doesNotMatch(elements['inv-create-status'].textContent, /lấy từ kỳ/);
  });
}

test('An invoice fee is not carried into another room or the next opened period', async () => {
  const { ctx, elements, calls } = setup(lastPeriod);
  await ctx.createInvoice();
  elements['inv-cs-fee'].value = '50000';
  elements['inv-cs-room'].value = '8';
  await ctx.fillInvoiceReadings();
  assert.equal(Number(elements['inv-cs-fee'].value), 0);
  elements['inv-cs-fee'].value = '70000';
  ctx.closeInvoiceForm();
  elements['inv-month'].value = '2026-12';
  await ctx.createInvoice();
  assert.equal(elements['inv-create-period'].textContent, '12/2026');
  assert.equal(Number(elements['inv-cs-fee'].value), 0);
  await ctx.saveInvoiceReadings(true);
  const write = calls.find(c => c.action === 'HOA_DON_TAO');
  assert.equal(write.data.kyCuoc, '2026-12');
  assert.equal(write.data.phongId, 7);
  assert.equal(write.data.phiKhac, 0);
});

for (const create of [false, true]) {
  for (const old of ['', '-1', '1.5']) {
    test(`Per-person water ignores inactive opening ${JSON.stringify(old)} (${create ? 'create invoice' : 'save readings only'})`, async () => {
      const { ctx, elements, calls } = setup({ coKyTruoc: false, dienMoi: 100, nuocMoi: 0, giaDien: 3500, giaNuoc: 12000 });
      await ctx.createInvoice();
      elements['inv-cs-water-old'].value = old;
      elements['inv-cs-water-new'].value = 'invalid-hidden-value';
      elements['inv-cs-water-mode'].value = 'Nguoi';
      elements['inv-cs-water-people'].value = '3';
      ctx.recalcInvoiceReadings();
      await ctx.saveInvoiceReadings(create);
      const write = calls.find(c => c.action === (create ? 'HOA_DON_TAO' : 'DIEN_NUOC_GHI_SO'));
      assert.ok(write, elements['inv-create-error'].textContent);
      const reading = create ? write.data.chiSo : write.data;
      assert.equal(reading.hinhThucNuoc, 'Nguoi');
      assert.equal(reading.soNguoiNuoc, 3);
      assert.equal(reading.nuocCu, 0);
      assert.equal(reading.nuocMoi, 0);
      assert.equal(elements['inv-create'].hidden, create);
    });
  }
}

test('Per-person water preserves the loaded opening instead of an inactive edited meter', async () => {
  const { ctx, elements, calls } = setup(lastPeriod);
  await ctx.createInvoice();
  elements['inv-cs-water-old'].value = '999';
  elements['inv-cs-water-mode'].value = 'Nguoi';
  elements['inv-cs-water-people'].value = '3';
  ctx.recalcInvoiceReadings();
  await ctx.saveInvoiceReadings(false);
  const write = calls.find(c => c.action === 'DIEN_NUOC_GHI_SO');
  assert.ok(write, elements['inv-create-error'].textContent);
  assert.equal(write.data.nuocCu, 10);
  assert.equal(write.data.nuocMoi, 10);
});

test('Switching to per-person water preserves an opening saved on the same form', async () => {
  const { ctx, elements, calls } = setup({ coKyTruoc: false, dienMoi: 100, nuocMoi: 0, giaDien: 3500, giaNuoc: 12000 });
  await ctx.createInvoice();
  elements['inv-cs-water-old'].value = '50';
  elements['inv-cs-water-new'].value = '60';
  await ctx.saveInvoiceReadings(false);
  elements['inv-cs-water-mode'].value = 'Nguoi';
  elements['inv-cs-water-people'].value = '3';
  ctx.recalcInvoiceReadings();
  await ctx.saveInvoiceReadings(false);
  const writes = calls.filter(c => c.action === 'DIEN_NUOC_GHI_SO');
  assert.equal(writes.length, 2, elements['inv-create-error'].textContent);
  assert.equal(writes[0].data.nuocCu, 50);
  assert.equal(writes[0].data.nuocMoi, 60);
  assert.equal(writes[1].data.nuocCu, 50);
  assert.equal(writes[1].data.nuocMoi, 50);
});

test('Inactive water controls cannot block native validation', async () => {
  const { ctx, elements } = setup(lastPeriod);
  await ctx.createInvoice();
  elements['inv-cs-water-mode'].value = 'Nguoi';
  ctx.recalcInvoiceReadings();
  assert.equal(elements['inv-cs-water-old'].disabled, true);
  assert.equal(elements['inv-cs-water-new'].disabled, true);
  assert.equal(elements['inv-cs-water-people'].disabled, false);
  elements['inv-cs-water-people'].value = '0';
  elements['inv-cs-water-mode'].value = 'Khoi';
  ctx.recalcInvoiceReadings();
  assert.equal(elements['inv-cs-water-people'].disabled, true);
  assert.equal(elements['inv-cs-water-new'].disabled, false);
});

test('A finished list refresh cannot unlock a newer pending write', async () => {
  let finishList, finishSecondWrite;
  const { ctx, elements, calls } = setup(lastPeriod, (action, data) => {
    if (action === 'HOA_DON_TAO' && data.kyCuoc === '2026-12')
      return new Promise(resolve => { finishSecondWrite = resolve; });
    if (action === 'HOA_DON_LAY_TAT_CA' && data.kyCuoc === '2026-11')
      return new Promise(resolve => { finishList = resolve; });
  });
  await ctx.createInvoice();
  const first = ctx.saveInvoiceReadings(true);
  await new Promise(setImmediate);
  assert.equal(typeof finishList, 'function');
  elements['inv-month'].value = '2026-12';
  await ctx.createInvoice();
  const second = ctx.saveInvoiceReadings(true);
  assert.equal(typeof finishSecondWrite, 'function');
  finishList([]);
  await first;
  const remainsLocked = elements['inv-month'].disabled && elements['inv-create-cancel'].disabled;
  finishSecondWrite({});
  await second;
  assert.equal(remainsLocked, true);
  assert.equal(calls.filter(call => call.action === 'HOA_DON_TAO').length, 2);
});

for (const role of ['nhanvien', 'quanly', 'letan']) {
  test(`${role}: room and water mode precede the meters, with one footer outside the scrolling fields`, () => {
    const page = read(`${role}/index.html`);
    const form = page.match(/<form class="calc"[^>]*>[\s\S]*?<\/form>/)?.[0];
    const footer = form?.match(/<footer[^>]*>([\s\S]*?)<\/footer>/)?.[1] || '';
    assert.match(footer, /id="inv-create-cancel"/, 'Hủy must stay alongside the save actions');
    assert.ok(form.indexOf('id="inv-cs-water-mode"') < form.indexOf('id="inv-cs-elec-old"'));
    assert.match(form, /id="inv-create-close"[^>]*aria-label="Đóng"/);
    assert.match(form, /id="inv-cs-total"/);
    assert.equal((footer.match(/btn-primary/g) || []).length, 1);
    assert.equal(form.includes('saveInvoiceReadings(true)'), role === 'nhanvien');
    assert.match(footer, role === 'nhanvien' ? /Chỉ lưu chỉ số[\s\S]*Lưu &amp; lập hóa đơn/ : />Lưu chỉ số</);
    assert.match(form, /saveInvoiceReadings\(false\)/);
  });
}

test('Electricity and water subtotal follows the active water mode, never rent or other fees', async () => {
  const { ctx, elements } = setup(lastPeriod);
  ctx.fmtMoney = String;
  await ctx.createInvoice();
  elements['inv-cs-elec-new'].value = '110';
  elements['inv-cs-water-new'].value = '12';
  elements['inv-cs-fee'].value = '90000';
  ctx.recalcInvoiceReadings();
  assert.equal(elements['inv-cs-total']?.textContent, '59000 đ');
  elements['inv-cs-water-mode'].value = 'Nguoi';
  elements['inv-cs-water-people'].value = '3';
  ctx.recalcInvoiceReadings();
  assert.equal(elements['inv-cs-total'].textContent, '71000 đ');
  assert.equal(elements['inv-cs-water-usage'].textContent, '3 người');
  elements['inv-cs-water-people'].value = '0';
  ctx.recalcInvoiceReadings();
  assert.equal(elements['inv-cs-total'].textContent, '—');
});

test('An incomplete or decreasing reading never shows a misleading subtotal; invalid field receives focus', async () => {
  const { ctx, elements, calls } = setup(lastPeriod);
  await ctx.createInvoice();
  for (const raw of ['', '99', '100.5']) {
    elements['inv-cs-elec-new'].value = raw;
    ctx.recalcInvoiceReadings();
    assert.equal(elements['inv-cs-total']?.textContent, '—');
    await ctx.saveInvoiceReadings(false);
    assert.equal(ctx.document.activeElement, elements['inv-cs-elec-new']);
  }
  assert.ok(!calls.some(c => c.action === 'DIEN_NUOC_GHI_SO'));
});

test('A locked room only offers Close; switching rooms restores actions after the new readings load', async () => {
  const { ctx, elements } = setup(lastPeriod, (action, data) => {
    if (action === 'DIEN_NUOC_LAY_KY_TRUOC' && data.phongId === 7) return { ...lastPeriod, daCoHoaDon: true };
  });
  await ctx.createInvoice();
  assert.equal(elements['inv-create-submit']?.hidden, true);
  assert.equal(elements['inv-create-fee']?.hidden, true, 'Do not display an unknown invoice fee as zero');
  assert.equal(elements['inv-create-cancel'].textContent, 'Đóng');
  assert.equal(elements['inv-cs-water-mode'].disabled, true);
  assert.equal(elements['inv-cs-room'].disabled, false);
  elements['inv-cs-room'].value = '8';
  const pending = ctx.fillInvoiceReadings();
  assert.equal(elements['inv-create-submit'].disabled, true);
  assert.equal(elements['inv-cs-total'].textContent, '—');
  await pending;
  assert.equal(elements['inv-create-submit'].hidden, false);
  assert.equal(elements['inv-create-fee']?.hidden, false, 'Do not display an unknown invoice fee as zero');
  assert.equal(elements['inv-create-submit'].disabled, false);
  assert.equal(elements['inv-cs-water-mode'].disabled, false);
  assert.equal(elements['inv-create-cancel'].textContent, 'Hủy');
});

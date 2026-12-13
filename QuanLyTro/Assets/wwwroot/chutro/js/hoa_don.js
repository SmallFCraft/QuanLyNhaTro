// Nghiệp vụ điện nước + hóa đơn dùng chung cho giao diện nhân viên (BR-11).
// Dùng esc/fmtMoney/toast/confirmDialog (ui.js) và toBillingMonth (js/utils.js).
const invEl = id => document.getElementById(id);

let _invoiceRole = null;
let _invoiceCanPay = false;

async function initInvoiceRole() {
  _invoiceCanPay = false;
  try {
    const res = await window.bridge.call('PHAN_QUYEN_CUA_TOI');
    _invoiceRole = res?.vaiTro ?? null;
    _invoiceCanPay = _invoiceRole === 'LeTan' && res.quyen?.includes('HOA_DON_THANH_TOAN') === true;
  } catch { _invoiceRole = null; }
}

function canPayInvoice() {
  return _invoiceCanPay;
}

function paymentMethodLabel(method) {
  if (!method) return 'Chưa ghi nhận phương thức';
  return method === 'TienMat' ? 'Tiền mặt' : method === 'ChuyenKhoan' ? 'Chuyển khoản' : method;
}

async function refreshInvoiceRoomOptions() {
  const sel = invEl('inv-room');
  if (!sel) return;
  const keep = sel.value;
  try {
    const phong = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
    sel.innerHTML = `<option value="">Tất cả</option>` + phong.map(r =>
      `<option value="${esc(r.id)}">${esc(r.soPhong)}</option>`).join('');
    if (keep) sel.value = keep;
  } catch (err) {
    toast(err.message, 'err');
  }
}

function invoiceFilters() {
  const payload = { kyCuoc: toBillingMonth(invEl('inv-month')?.value) };
  if (invEl('inv-room')?.value) payload.phongId = Number(invEl('inv-room').value);
  return payload;
}

async function loadInvoices() {
  const body = invEl('hoa_don-body');
  if (!body) return;
  await initInvoiceRole();
  await refreshInvoiceRoomOptions();
  const existing = window.AppTables.get(body);
  const month = invEl('inv-month');
  if (!existing && month && !month.value) month.value = currentBillingMonth();
  if (existing) return existing.reload();
  const handle = window.AppTables.rows(body, {
    action: 'HOA_DON_LAY_TAT_CA', topics: ['invoices', 'permissions'],
    keys: ['soPhong', 'tienPhong', 'tienDien', 'tienNuoc', 'phiKhac', 'tongTien', 'trangThai', ''],
    filters: invoiceFilters, row: invoiceRow,
    load: async params => {
      await initInvoiceRole();
      return window.bridge.call('HOA_DON_LAY_TAT_CA', params);
    }
  });
  window.AppTables.bind(handle, ['#inv-month', '#inv-room']);
}

function invoiceRow(i) {
  const paid = (i.trangThai ?? i.trang_thai) === 'DaThu';
  const method = i.phuongThucThu ?? i.phuong_thuc_thu;
  return `<tr>
    <td><b>${esc(i.soPhong ?? `#${i.phongId}`)}</b><small class="helper-text" style="display:block">Kỳ: ${esc(i.kyCuoc ?? i.ky_cuoc ?? '—')}</small></td>
    <td class="num">${fmtMoney(i.tienPhong)}</td>
    <td class="num">${fmtMoney(i.tienDien)}</td>
    <td class="num">${fmtMoney(i.tienNuoc)}</td>
    <td class="num">${fmtMoney(i.phiKhac)}</td>
    <td class="num amount">${fmtMoney(i.tongTien)}</td>
    <td><span class="tag ${paid ? 'paid' : 'unpaid'}">${paid ? 'Đã thu' : 'Chưa thu'}</span></td>
    <td>${paid ? `<span class="tag paid">${esc(paymentMethodLabel(method))}</span>` : (canPayInvoice()
      ? `<button class="btn btn-primary btn-sm" onclick="payInvoice(${Number(i.id)})"><i class="fas fa-hand-holding-usd"></i> Thu tiền mặt</button><button class="btn btn-outline btn-sm" onclick="showInvoiceTransfer(${Number(i.id)}).catch(error => toast(error.message, 'err'))">QR chuyển khoản</button>`
      : '—')}</td>
  </tr>`;
}

async function showInvoiceTransfer(id) {
  await initInvoiceRole();
  if (!canPayInvoice()) return;
  const rows = await window.bridge.call('HOA_DON_LAY_TAT_CA', { kyCuoc: toBillingMonth(invEl('inv-month')?.value) });
  const invoice = rows.find(row => Number(row.id) === Number(id) && row.trangThai === 'ChuaThu');
  if (!invoice) throw new Error('Hóa đơn đã thu hoặc không còn trong danh sách. Hãy tải lại.');
  const cfg = await window.bridge.call('CAU_HINH_LAY', {});
  if (!cfg?.tenNganHang || !cfg.soTaiKhoan) throw new Error('Chưa cấu hình tài khoản nhận tiền. Liên hệ Administrator.');
  const memo = `THANHTOANHOADONNHATRO${invoice.id} ${invoice.kyCuoc}`;
  openModal({ title: 'Chuyển khoản hóa đơn', readOnly: true, fields: [],
    description: `${cfg.tenNganHang} · ${cfg.soTaiKhoan} · ${cfg.chuTaiKhoan || ''}. Số tiền: ${fmtMoney(invoice.tongTien)} đ. Nội dung: ${memo}. Chỉ đối soát ngân hàng mới xác nhận đã thu.` });
  const url = vietQrImageUrl({ ...cfg, nganHang: cfg.tenNganHang }, Number(invoice.tongTien), memo);
  const body = document.querySelector('#modal-root .modal-back:last-child .modal-body');
  if (url && body) {
    body.insertAdjacentHTML('afterbegin', `<img class="qr-img" src="${esc(url)}" alt="QR chuyển khoản hóa đơn" width="240" height="240">`);
    body.querySelector('img').addEventListener('error', event => { event.target.remove(); toast('Không tải được QR; hãy dùng thông tin chuyển khoản trong hộp thoại.', 'err'); });
  }
}

async function reconcileInvoices() {
  const button = invEl('invoice-reconcile');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await initInvoiceRole();
    if (!canPayInvoice()) return;
    const result = await window.bridge.call('DOI_SOAT_CHAY', {});
    toast(result?.thongBao || (result?.khaDung === false ? 'Đối soát chưa khả dụng.' : `Đã đối soát: ${result?.soKhop ?? 0} hóa đơn khớp.`), result?.khaDung === false ? 'err' : 'ok');
    await loadInvoices();
  } catch (error) { toast(error.message, 'err'); }
  finally { if (button) button.disabled = false; }
}

async function payInvoice(id) {
  await initInvoiceRole();
  if (!canPayInvoice()) return;
  if (!await confirmDialog(`Thu tiền mặt cho hóa đơn #${id}?`)) return;
  try {
    await window.bridge.call('HOA_DON_THANH_TOAN', { hoaDonId: Number(id), phuongThuc: 'TienMat' });
    toast('Đã thu tiền mặt.', 'ok');
    await loadInvoices();
  } catch (err) {
    toast(err.message, 'err');
  }
}

let invoiceContext = null;
let invoiceBusy = false;
let invoiceReadVersion = 0;

function onInvoiceDialogKey(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeInvoiceForm();
    return;
  }
  if (event.key !== 'Tab') return;
  const controls = Array.from(invEl('inv-create').querySelectorAll('input:not(:disabled), select:not(:disabled), button:not(:disabled)'))
    .filter(el => el.getClientRects().length);
  const first = controls[0], last = controls[controls.length - 1];
  if (!first) event.preventDefault();
  else if (!controls.includes(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
  else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

async function createInvoice() {
  if (!invEl('inv-create').hidden) return;
  const kyCuoc = toBillingMonth(invEl('inv-month')?.value);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(kyCuoc)) {
    toast('Vui lòng chọn tháng lập hóa đơn.', 'err');
    return;
  }
  const version = ++invoiceReadVersion;
  const back = invEl('inv-create');
  getModalRoot().appendChild(back);
  back.hidden = false;
  back.onclick = event => { if (event.target === back) closeInvoiceForm(); };
  document.addEventListener('keydown', onInvoiceDialogKey);
  const invoiceShell = invEl('s02') || invEl('s03');
  if (invoiceShell) invoiceShell.inert = true;
  document.querySelector('#inv-create .invoice-modal')?.focus();
  invEl('inv-create-fields').disabled = true;
  invEl('inv-create-error').textContent = '';
  invEl('inv-create-period').textContent = kyCuoc.split('-').reverse().join('/');
  invEl('inv-create-status').textContent = 'Đang tải phòng và chỉ số…';
  invEl('inv-month').disabled = true;
  invEl('inv-room').disabled = true;
  invEl('inv-cs-fee').value = 0;
  invEl('inv-cs-room').disabled = true;
  try {
    const phong = await window.bridge.call('PHONG_LAY_TAT_CA', {}) || [];
    if (version !== invoiceReadVersion) return;
    if (!phong.length) throw new Error('Không có phòng nào để lập hóa đơn.');
    const room = invEl('inv-cs-room');
    room.innerHTML = phong.map(r => `<option value="${esc(r.id)}">${esc(r.soPhong)}</option>`).join('');
    room.disabled = false;
    room.value = String(phong.find(r => String(r.id) === invEl('inv-room').value)?.id ?? phong[0].id);
    invoiceContext = { kyCuoc, ready: false };
    await fillInvoiceReadings();
  } catch (err) {
    if (version === invoiceReadVersion) invEl('inv-create-error').textContent = err.message;
  }
}

function closeInvoiceForm() {
  if (invoiceBusy) return;
  ++invoiceReadVersion;
  invoiceContext = null;
  invEl('inv-create').hidden = true;
  invEl('inv-create-holder').appendChild(invEl('inv-create'));
  document.removeEventListener('keydown', onInvoiceDialogKey);
  const invoiceShell = invEl('s02') || invEl('s03');
  if (invoiceShell) invoiceShell.inert = false;
  invEl('inv-month').disabled = false;
  invEl('inv-room').disabled = false;
  invEl('inv-create-open').focus();
}

async function changeInvoicePeriod() {
  if (invoiceBusy || !invEl('inv-create').hidden) return;
  await loadInvoices();
}

async function fillInvoiceReadings() {
  if (!invoiceContext || invoiceBusy) return;
  const version = ++invoiceReadVersion;
  const nextRoom = Number(invEl('inv-cs-room').value);
  if (invoiceContext.phongId !== nextRoom) invEl('inv-cs-fee').value = 0;
  invoiceContext.ready = false;
  invEl('inv-create-period').textContent = invoiceContext.kyCuoc.split('-').reverse().join('/');
  invoiceContext.phongId = Number(invEl('inv-cs-room').value);
  invEl('inv-create-fields').disabled = true;
  invEl('inv-create-error').textContent = '';
  invEl('inv-create-status').textContent = 'Đang tải chỉ số…';
  try {
    const prev = await window.bridge.call('DIEN_NUOC_LAY_KY_TRUOC', {
      phongId: invoiceContext.phongId, kyCuoc: invoiceContext.kyCuoc
    });
    if (version !== invoiceReadVersion) return;
    const current = prev?.kyNay;
    const usePrevious = prev?.coKyTruoc === true && !prev?.daCoHoaDon;
    const openingElec = prev?.dienMoi ?? 0;
    const openingWater = prev?.nuocMoi ?? 0;
    const values = {
      'elec-old': usePrevious ? openingElec : current?.dienCu ?? openingElec,
      'elec-new': current?.dienMoi ?? openingElec,
      'water-old': usePrevious ? openingWater : current?.nuocCu ?? openingWater,
      'water-new': current?.nuocMoi ?? openingWater,
      'elec-rate': current?.giaDien ?? prev?.giaDien ?? 0,
      'water-rate': current?.giaNuoc ?? prev?.giaNuoc ?? 0,
      'water-people': current?.soNguoiNuoc || prev?.soNguoiNuoc || 1,
      'water-mode': (current?.hinhThucNuoc ?? prev?.hinhThucNuoc ?? 'Khoi') === 'Khoi' ? 'Khoi' : 'Nguoi'
    };
    invoiceContext.waterOpening = values['water-old'];
    for (const [id, value] of Object.entries(values)) invEl('inv-cs-' + id).value = value;
    invEl('inv-cs-elec-old').readOnly = prev?.coKyTruoc === true;
    invEl('inv-cs-water-old').readOnly = prev?.coKyTruoc === true;
    invoiceContext.locked = prev?.daCoHoaDon === true;
    invoiceContext.ready = true;
    invEl('inv-create-fields').disabled = invoiceContext.locked;
    invEl('inv-create-status').textContent = [
      prev?.daCoHoaDon ? 'Kỳ này đã có hóa đơn — chỉ xem, không thể sửa chỉ số.' : current ? 'Đã có chỉ số kỳ này; có thể chỉnh trước khi lập hóa đơn.' : 'Chưa lưu chỉ số kỳ này.',
      prev?.daCoHoaDon ? 'Giữ nguyên chỉ số đã lập hóa đơn.' : prev?.coKyTruoc ? `Chỉ số cũ lấy từ kỳ ${prev.kyTruoc}; không thể sửa.` : 'Chưa có kỳ trước — nhập chỉ số ban đầu của đồng hồ.'
    ].join(' ');
    recalcInvoiceReadings();
    invEl('inv-cs-room').focus();
  } catch (err) {
    if (version === invoiceReadVersion) invEl('inv-create-error').textContent = err.message;
  }
}

function recalcInvoiceReadings() {
  const value = id => Number(invEl('inv-cs-' + id).value) || 0;
  const people = invEl('inv-cs-water-mode').value !== 'Khoi';
  invEl('inv-cs-water-block-khoi').hidden = people;
  invEl('inv-cs-water-block-nguoi').hidden = !people;
  invEl('inv-cs-water-old').disabled = people;
  invEl('inv-cs-water-new').disabled = people;
  invEl('inv-cs-water-people').disabled = !people;
  invEl('inv-cs-water-rate-lbl').textContent = people ? 'Đơn giá nước (đ/người)' : 'Đơn giá nước (đ/m³)';
  const elec = value('elec-new') - value('elec-old');
  const water = value('water-new') - value('water-old');
  invEl('inv-cs-elec-total').textContent = elec < 0 ? 'Chỉ số mới thấp hơn chỉ số cũ' : `${elec} kWh · ${fmtMoney(elec * value('elec-rate'))} đ`;
  invEl('inv-cs-water-total').textContent = !people && water < 0 ? 'Chỉ số mới thấp hơn chỉ số cũ' : people
    ? `${value('water-people')} người · ${fmtMoney(value('water-people') * value('water-rate'))} đ`
    : `${water} m³ · ${fmtMoney(water * value('water-rate'))} đ`;
}

async function saveInvoiceReadings(create) {
  if (!invoiceContext?.ready || invoiceContext.locked || invoiceBusy) return;
  const error = invEl('inv-create-error');
  error.textContent = '';
  let created = false;
  try {
    const number = (id, label, max = Number.MAX_SAFE_INTEGER) => {
      const raw = String(invEl('inv-cs-' + id).value).trim();
      const value = Number(raw);
      if (!raw || !Number.isSafeInteger(value) || value < 0 || value > max)
        throw new Error(`${label} phải là số nguyên không âm hợp lệ.`);
      return value;
    };
    const isPeople = invEl('inv-cs-water-mode').value === 'Nguoi';
    const nuocCu = isPeople ? invoiceContext.waterOpening : number('water-old', 'Chỉ số nước cũ', 2147483647);
    const chiSo = {
      dienCu: number('elec-old', 'Chỉ số điện cũ', 2147483647),
      dienMoi: number('elec-new', 'Chỉ số điện mới', 2147483647),
      giaDien: number('elec-rate', 'Đơn giá điện'),
      nuocCu, nuocMoi: isPeople ? nuocCu : number('water-new', 'Chỉ số nước mới', 2147483647),
      giaNuoc: number('water-rate', 'Đơn giá nước'),
      hinhThucNuoc: isPeople ? 'Nguoi' : 'Khoi',
      soNguoiNuoc: isPeople ? number('water-people', 'Số người', 2147483647) : 0
    };
    if (chiSo.dienMoi < chiSo.dienCu) throw new Error('Chỉ số điện mới phải lớn hơn hoặc bằng chỉ số cũ.');
    if (chiSo.nuocMoi < chiSo.nuocCu) throw new Error('Chỉ số nước mới phải lớn hơn hoặc bằng chỉ số cũ.');
    if (isPeople && !chiSo.soNguoiNuoc) throw new Error('Số người dùng nước phải lớn hơn 0.');
    const phiKhac = create ? number('fee', 'Phí khác') : 0;
    const { phongId, kyCuoc } = invoiceContext;
    invoiceBusy = true;
    invEl('inv-create-fields').disabled = true;
    invEl('inv-create-cancel').disabled = true;
    invEl('inv-month').disabled = true;
    invEl('inv-cs-room').disabled = true;
    invEl('inv-create-status').textContent = create ? 'Đang lưu chỉ số và lập hóa đơn…' : 'Đang lưu chỉ số…';
    await window.bridge.call(create ? 'HOA_DON_TAO' : 'DIEN_NUOC_GHI_SO', create
      ? { phongId, kyCuoc, phiKhac, chiSo }
      : { phongId, kyCuoc, ...chiSo });
    invoiceContext.waterOpening = nuocCu;
    invoiceBusy = false;
    if (create) {
      closeInvoiceForm();
      toast('Đã lưu chỉ số và lập hóa đơn.', 'ok');
      created = true;
    } else {
      invEl('inv-create-status').textContent = 'Đã lưu chỉ số. Chưa lập hóa đơn.';
      toast('Đã lưu chỉ số.', 'ok');
    }
  } catch (err) {
    error.textContent = err.message;
    error.focus();
  } finally {
    invoiceBusy = false;
    invEl('inv-create-fields').disabled = !invoiceContext?.ready || invoiceContext.locked;
    invEl('inv-create-cancel').disabled = false;
    invEl('inv-month').disabled = !invEl('inv-create').hidden;
    invEl('inv-cs-room').disabled = false;
  }
  if (created) await loadInvoices();
}
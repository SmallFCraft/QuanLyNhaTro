// ChuTro "Thống kê" tab — KPI + biểu đồ + xuất tạm trú (US-04/18/19, US-08).
// Dùng esc/fmtMoney/toast (ui.js) và toBillingMonth/currentBillingMonth/toMonthText (js/utils.js).
const repEl = id => document.getElementById(id);
const REPORT_LOAD_ERROR = 'Không tải được dữ liệu thống kê. Bấm Xem để tải lại.';
let reportRequest = 0;

// Bộ chọn kỳ: 12 tháng gần nhất tính tới tháng hiện tại, giữ kỳ đang chọn kể cả kỳ cũ.
function fillReportMonths() {
  const sel = repEl('rep-month');
  if (!sel) return currentBillingMonth();
  const anchor = currentBillingMonth();
  const selected = toBillingMonth(sel.value);
  const months = lastMonths(anchor, 12).reverse();
  if (selected && !months.includes(selected)) {
    months.push(selected);
    months.sort().reverse();
  }
  sel.innerHTML = months.map(m => `<option value="${toMonthText(m)}">${toMonthText(m)}</option>`).join('');
  const month = selected && months.includes(selected) ? selected : anchor;
  sel.value = toMonthText(month);
  return month;
}

async function loadReports() {
  const annual = repEl('rep-mode')?.value === 'year';
  for (const id of ['rep-month', 'rep-month-label']) if (repEl(id)) repEl(id).hidden = annual;
  for (const id of ['rep-year', 'rep-year-label']) if (repEl(id)) repEl(id).hidden = !annual;
  const yearInput = repEl('rep-year');
  if (yearInput && !yearInput.value) yearInput.value = currentBillingMonth().slice(0, 4);
  const month = annual ? `${yearInput.value}-12` : fillReportMonths();
  const request = ++reportRequest;
  try {
    if (annual && !/^[1-9]\d{3}$/.test(yearInput.value)) throw new Error('Năm phải gồm 4 chữ số, từ 1000 đến 9999.');
    const months = lastMonths(month, annual ? 12 : 4);
    const sums = await loadReportSums(month, months);
    if (request !== reportRequest) return;
    const summary = annual ? {
      ...sums.at(-1),
      soTienDaThu: sums.reduce((total, s) => total + Number(s.soTienDaThu ?? s.paidAmount), 0),
      soTienChuaThu: sums.reduce((total, s) => total + Number(s.soTienChuaThu ?? s.unpaidAmount), 0)
    } : sums.at(-1);
    fillReportKpis(summary, month, annual);
    renderChartbar(month, sums, months);
    const title = repEl('rep-chart-title');
    if (title) title.textContent = annual ? `Đã thu từng tháng — năm ${yearInput.value}` : 'Đã thu theo tháng';
  } catch (err) {
    if (request !== reportRequest) return;
    renderReportFailure();
    toast(err.message, 'err');
  }
}

// Phản hồi thiếu trường tiền không được coi là 0: số 0 giả sẽ bị cộng vào tổng.
async function loadReportSums(month, months = lastMonths(month, 4)) {
  const sums = await Promise.all(months.map(m =>
    window.bridge.call('BAO_CAO_TONG_QUAN', { kyCuoc: m })));
  const missing = months.filter((m, i) => !sums[i]
    || (sums[i].soTienDaThu ?? sums[i].paidAmount) == null
    || (sums[i].soTienChuaThu ?? sums[i].unpaidAmount) == null);
  if (missing.length) throw new Error(`Thiếu dữ liệu kỳ ${missing.map(toMonthText).join(', ')}`);
  return sums;
}

function fillReportKpis(s, month, annual = false) {
  const phong = Number(s.tongSoPhong ?? s.totalRooms) || 0;
  const daThue = Number(s.phongDaThue ?? s.rentedRooms) || 0;
  const fill = phong > 0 ? Math.round(daThue / phong * 100) : 0;
  const label = repEl('rep-paid-label');
  if (label) label.textContent = `Đã thu ${annual ? `năm ${month.slice(0, 4)}` : toMonthText(month)}`;
  const total = Number(s.soTienDaThu ?? s.paidAmount) + Number(s.soTienChuaThu ?? s.unpaidAmount);
  if (repEl('rep-total')) repEl('rep-total').textContent = `${fmtMoney(total)} đ`;
  if (repEl('rep-rate')) repEl('rep-rate').textContent = total > 0
    ? `${Math.round(Number(s.soTienDaThu ?? s.paidAmount) / total * 100)}% tổng phải thu trong kỳ` : 'Chưa có khoản phải thu';
  if (repEl('rep-scope')) repEl('rep-scope').textContent = annual ? `Năm ${month.slice(0, 4)}` : `Kỳ ${toMonthText(month)}`;
  const paid = repEl('rep-paid');
  const unpaid = repEl('rep-unpaid');
  const fillEl = repEl('rep-fill');
  if (paid) paid.textContent = `${fmtMoney(s.soTienDaThu ?? s.paidAmount)} đ`;
  if (unpaid) unpaid.textContent = `${fmtMoney(s.soTienChuaThu ?? s.unpaidAmount)} đ`;
  if (fillEl) fillEl.textContent = `${fill}%`;
  const meter = document.querySelector('#tab-reports .kpi .meter i');
  if (meter) meter.style.width = `${fill}%`;
}

// Dùng cùng số liệu cho biểu đồ và bảng để tổng không lệch nhau.
function renderChartbar(month, sums, months = lastMonths(month, 4)) {
  const bar = document.querySelector('#tab-reports .chartbar');
  const tbody = repEl('rep-table-body');
  const paids = sums.map(s => Number(s.soTienDaThu ?? s.paidAmount) || 0);
  const unpaids = sums.map(s => Number(s.soTienChuaThu ?? s.unpaidAmount) || 0);
  const max = Math.max(...paids, 1);
  if (repEl('rep-chart-range')) repEl('rep-chart-range').textContent = `${toMonthText(months[0])} – ${toMonthText(months.at(-1))} · ${months.length} tháng`;
  if (repEl('rep-axis-top')) repEl('rep-axis-top').textContent = fmtMoney(Math.max(...paids));
  if (bar) {
    const points = paids.map((paid, i) => `${(i + .5) * 1200 / months.length},${220 - paid / max * 220}`);
    bar.innerHTML = `<svg class="report-trend" viewBox="0 0 1200 220" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points.join(' ')}" fill="none" vector-effect="non-scaling-stroke"/>${points.map(point => { const [x, y] = point.split(','); return `<circle cx="${x}" cy="${y}" r="4" vector-effect="non-scaling-stroke"/>`; }).join('')}</svg>` + months.map((m, i) => `
      <div class="b ${m === month ? 'on' : ''}" style="height:${paids[i] / max * 100}%"
        tabindex="0" aria-label="${toMonthText(m)}: ${fmtMoney(paids[i])} đ" title="${toMonthText(m)}: ${fmtMoney(paids[i])} đ">
        <i role="tooltip">${toMonthText(m)} · ${fmtMoney(paids[i])} đ</i><b>${esc(m.slice(5))}</b>
      </div>`).join('');
  }
  if (!tbody) return;
  let totalPaid = 0;
  let totalUnpaid = 0;
  const rows = months.map((m, i) => ({ m, paid: paids[i], unpaid: unpaids[i] })).reverse();
  tbody.innerHTML = rows.map(r => {
    totalPaid += r.paid;
    totalUnpaid += r.unpaid;
    return `<tr><td class="mono">${toMonthText(r.m)}</td><td class="num">${fmtMoney(r.paid)}</td><td class="num ${r.unpaid ? 'due-red' : ''}">${fmtMoney(r.unpaid)}</td><td class="num">${fmtMoney(r.paid + r.unpaid)}</td></tr>`;
  }).join('') + `<tr style="font-weight:700"><td>Tổng</td><td class="num">${fmtMoney(totalPaid)}</td><td class="num ${totalUnpaid ? 'due-red' : ''}">${fmtMoney(totalUnpaid)}</td><td class="num">${fmtMoney(totalPaid + totalUnpaid)}</td></tr>`;
}

function renderReportFailure() {
  const message = REPORT_LOAD_ERROR;
  for (const id of ['rep-paid', 'rep-unpaid', 'rep-fill', 'rep-total', 'rep-rate', 'rep-axis-top', 'rep-chart-range', 'rep-scope']) {
    const el = repEl(id);
    if (el) el.textContent = '—';
  }
  const meter = document.querySelector('#tab-reports .kpi .meter i');
  if (meter) meter.style.width = '0%';
  const bar = document.querySelector('#tab-reports .chartbar');
  if (bar) bar.innerHTML = `<div class="report-error" role="status">${esc(message)}</div>`;
  const tbody = repEl('rep-table-body');
  if (tbody) tbody.innerHTML = `<tr><td colspan="4" class="report-error" role="status">${esc(message)}</td></tr>`;
}

// `yyyy-MM` lùi n tháng (mốc cuối là tháng đang chọn).
function lastMonths(month, count) {
  const m = /^(\d{4})-(\d{2})$/.exec(month || '');
  if (!m) return [month];
  let year = Number(m[1]);
  let mon = Number(m[2]);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.unshift(`${year}-${String(mon).padStart(2, '0')}`);
    if (--mon === 0) { mon = 12; year--; }
  }
  return out;
}

// US-08: server trả về List<XuatHoSoTamTruDto> (không phải filePath) → tự dựng CSV UTF-8 BOM
// và tải xuống. Cột khớp ReportsForm.ExportResidenceCsvAsync, RFC 4180 escape.
async function exportResidenceCsv() {
  try {
    const rows = await window.bridge.call('XUAT_HO_SO_TAM_TRU', {}) || [];
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = ['Họ tên,Ngày sinh,CCCD,Quê quán,Mã số phòng']
      .concat(rows.map(r => [r.hoTen, fmtDateOnly(r.ngaySinh), r.cccd, r.queQuan ?? r.que_quan, r.soPhong]
        .map(cell).join(',')))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `danh-sach-tam-tru-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Đã xuất ${rows.length} dòng tạm trú.`, 'ok');
  } catch (err) {
    toast(err.message, 'err');
  }
}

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
  const month = fillReportMonths();
  const request = ++reportRequest;
  try {
    const sums = await loadReportSums(month);
    if (request !== reportRequest) return;
    fillReportKpis(sums.at(-1), month);
    renderChartbar(month, sums);
  } catch (err) {
    if (request !== reportRequest) return;
    renderReportFailure();
    toast(err.message, 'err');
  }
}

// Phản hồi thiếu trường tiền không được coi là 0: số 0 giả sẽ bị cộng vào tổng.
async function loadReportSums(month) {
  const months = lastMonths(month, 4);
  const sums = await Promise.all(months.map(m =>
    window.bridge.call('BAO_CAO_TONG_QUAN', { kyCuoc: m })));
  const missing = months.filter((m, i) => !sums[i]
    || (sums[i].soTienDaThu ?? sums[i].paidAmount) == null
    || (sums[i].soTienChuaThu ?? sums[i].unpaidAmount) == null);
  if (missing.length) throw new Error(`Thiếu dữ liệu kỳ ${missing.map(toMonthText).join(', ')}`);
  return sums;
}

function fillReportKpis(s, month) {
  const phong = Number(s.tongSoPhong ?? s.totalRooms) || 0;
  const daThue = Number(s.phongDaThue ?? s.rentedRooms) || 0;
  const fill = phong > 0 ? Math.round(daThue / phong * 100) : 0;
  const label = repEl('rep-paid-label');
  if (label) label.textContent = `Đã thu ${toMonthText(month)}`;
  const paid = repEl('rep-paid');
  const unpaid = repEl('rep-unpaid');
  const fillEl = repEl('rep-fill');
  if (paid) paid.textContent = `${fmtMoney(s.soTienDaThu ?? s.paidAmount)} đ`;
  if (unpaid) unpaid.textContent = `${fmtMoney(s.soTienChuaThu ?? s.unpaidAmount)} đ`;
  if (fillEl) fillEl.textContent = `${fill}%`;
  const meter = document.querySelector('#tab-reports .kpi .meter i');
  if (meter) meter.style.width = `${fill}%`;
}

// US-19: server chỉ trả 1 kỳ → client hỏi 4 kỳ gần nhất, vẽ cột theo tỷ lệ đã thu lớn nhất.
function renderChartbar(month, sums) {
  const bar = document.querySelector('#tab-reports .chartbar');
  const tbody = repEl('rep-table-body');
  const months = lastMonths(month, 4);
  const paids = sums.map(s => Number(s.soTienDaThu ?? s.paidAmount) || 0);
  const unpaids = sums.map(s => Number(s.soTienChuaThu ?? s.unpaidAmount) || 0);
  const max = Math.max(...paids, 1);
  if (bar) {
    bar.innerHTML = months.map((m, i) => `
      <div class="b ${m === month ? 'on' : ''}" style="height:${Math.max(2, Math.round(paids[i] / max * 100))}%"
        title="${toMonthText(m)}: ${fmtMoney(paids[i])} đ">
        <i>${fmtMoney(paids[i])}</i><b>${esc(m.slice(5))}</b>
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
  for (const id of ['rep-paid', 'rep-unpaid', 'rep-fill']) {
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

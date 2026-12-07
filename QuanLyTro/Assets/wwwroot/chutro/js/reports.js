// ChuTro "Thống kê" tab — KPI + biểu đồ + xuất tạm trú (US-04/18/19, US-08).
// Dùng esc/fmtMoney/toast (ui.js) và toBillingMonth/currentBillingMonth (js/utils.js).
const repEl = id => document.getElementById(id);

// Bộ chọn kỳ: 12 tháng gần nhất tính tới kỳ đang chọn. Trước đây HTML cứng 09/2026, 08/2026.
function fillReportMonths() {
  const sel = repEl('rep-month');
  if (!sel) return '';
  const current = toBillingMonth(sel.value) || currentBillingMonth();
  sel.innerHTML = lastMonths(current, 12).reverse()
    .map(m => `<option value="${toMonthText(m)}">${toMonthText(m)}</option>`).join('');
  sel.value = toMonthText(current);
  return current;
}

async function loadReports() {
  const month = fillReportMonths() || currentBillingMonth();
  try {
    const summary = await window.bridge.call('BAO_CAO_TONG_QUAN', { kyCuoc: month }) || {};
    fillReportKpis(summary, month);
    await renderChartbar(month);
  } catch (err) {
    toast(err.message, 'err');
  }
}

function fillReportKpis(s, month) {
  const phong = Number(s.tongSoPhong ?? s.totalRooms) || 0;
  const daThue = Number(s.phongDaThue ?? s.rentedRooms) || 0;
  const fill = phong > 0 ? Math.round(daThue / phong * 100) : 0;
  const label = repEl('rep-paid-label');
  if (label) label.textContent = `Đã thu ${toMonthText(month)}`;
  const money = v => `${fmtMoney(v)} <span style="font-size:11px;font-weight:400;color:var(--muted)">đ</span>`;
  const paid = repEl('rep-paid');
  const unpaid = repEl('rep-unpaid');
  const fillEl = repEl('rep-fill');
  if (paid) paid.innerHTML = money(s.soTienDaThu ?? s.paidAmount);
  if (unpaid) unpaid.innerHTML = money(s.soTienChuaThu ?? s.unpaidAmount);
  if (fillEl) fillEl.textContent = `${fill}%`;
  const meter = document.querySelector('#tab-reports .kpi .meter i');
  if (meter) meter.style.width = `${fill}%`;
}

// US-19: server chỉ trả 1 kỳ → client hỏi 4 kỳ gần nhất, vẽ cột theo tỷ lệ đã thu lớn nhất.
// Bảng tổng hợp bên dưới dựng từ cùng dữ liệu; trước đây là các dòng HTML cứng 09/2026, 08/2026.
async function renderChartbar(month) {
  const bar = document.querySelector('#tab-reports .chartbar');
  const tbody = repEl('rep-table-body');
  const months = lastMonths(month, 4);
  const sums = await Promise.all(months.map(m =>
    window.bridge.call('BAO_CAO_TONG_QUAN', { kyCuoc: m }).catch(() => null)));
  const paids = sums.map(s => Number(s?.soTienDaThu ?? s?.paidAmount) || 0);
  const unpaids = sums.map(s => Number(s?.soTienChuaThu ?? s?.unpaidAmount) || 0);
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
    const csv = ['Họ tên,Ngày sinh,CCCD,Quê quán,Số phòng']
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

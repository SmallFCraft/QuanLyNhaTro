// Tab Biến động (PM-05): lịch sử theo khoảng ngày #p-from → #p-to + xuất file.
function historyRange() {
  return {
    from: document.getElementById('p-from')?.value || '',
    to: document.getElementById('p-to')?.value || ''
  };
}

function historyFilters() {
  const room = document.getElementById("p-hist-room")?.value || '';
  return { ...historyRange(), ...( /^\d+$/.test(room) ? { phongId: Number(room) } : { soPhong: room || null }),
    loaiBienDong: document.getElementById("p-hist-type")?.value || null };
}

async function loadHistory() {
  const body = document.querySelector("#ptab-history tbody");
  if (!body) return;
  const existing = window.AppTables.get(body);
  if (existing) return existing.reload();
  const today = new Date();
  const month = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const from = document.getElementById('p-from'), to = document.getElementById('p-to');
  if (from && !from.value) from.value = `${month}-01`;
  if (to && !to.value) to.value = `${month}-${String(today.getDate()).padStart(2, '0')}`;
  window.DatePicker?.refresh();
  const handle = window.AppTables.rows(body, {
    action: "LICH_SU_CU_TRU_LAY", topics: ["residence", "tenants", "contracts"],
    keys: ["hoTen", "soPhong", "loaiBienDong", "thoiDiem", "", "ghiChu"],
    filters: historyFilters, row: historyRow
  });
  window.AppTables.bind(handle, ["#p-from", "#p-to", "#p-hist-room", "#p-hist-type"]);
}

function historyRow(h) {
  const loai = h.loaiBienDong ?? h.LoaiBienDong ?? h.eventType ?? "Đang ở";
  const ngay = h.ngayBienDong ?? h.eventDate;
  const label = { NhanPhong: "Nhận phòng", ChuyenDen: "Chuyển đến", ChuyenDi: "Chuyển đi", TraPhong: "Trả phòng" }[loai] || loai;
  const tagClass = loai === "TraPhong" ? "warn" : (loai === "ChuyenDen" || loai === "ChuyenDi" ? "avail" : "rent");
  const departure = loai === 'ChuyenDi' || loai === 'TraPhong';
  return `<tr><td><b>${esc(h.hoTen)}</b></td><td><b>${esc(h.soPhong)}</b></td>
    <td><span class="tag ${tagClass}">${esc(label)}</span></td><td class="mono">${departure ? '—' : fmtDateOnly(ngay)}</td>
    <td class="mono">${departure ? fmtDateOnly(ngay) : '—'}</td><td>${esc(h.ghiChu ?? h.ghi_chu ?? "—")}</td></tr>`;
}

async function exportHistory() {
  const { from, to } = historyRange();
  try {
    const rows = await window.bridge.call('LICH_SU_CU_TRU_LAY', historyFilters()) || [];
    const cell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const lines = [['Ho ten', 'So phong', 'Loai bien dong', 'Ngay', 'Ghi chu'].map(cell).join(',')]
      .concat(rows.map(h => [h.hoTen, h.soPhong, h.loaiBienDong ?? h.eventType, h.ngayBienDong ?? h.eventDate, h.ghiChu].map(cell).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `lich-su-cu-tru_${from}_${to}.csv` });
    link.click();
    URL.revokeObjectURL(link.href);
    toast(`Đã xuất ${rows.length} bản ghi.`, 'ok');
  } catch (err) {
    alertDialog(err.message, 'Xuất thất bại');
  }
}

// Tab Tạm trú (PM-04): dùng chung bộ lọc trạng thái và phòng cho bảng và CSV.
function residenceRows(rows) {
  const room = document.getElementById('p-res-room-filter')?.value || '';
  const status = document.getElementById('p-res-status-filter')?.value || 'all';
  return (rows || []).filter(t =>
    (status === 'all' || (status === 'registered' ? t.daDangKyTamTru : !t.daDangKyTamTru)) &&
    (!room || String(t.soPhong ?? '') === room));
}

function renderResidence(rows) {
  const body = document.querySelector('#ptab-residence tbody');
  if (!body) return;
  const pending = residenceRows(rows);
  body.innerHTML = pending.map(t => `
    <tr>
      <td><b>${esc(t.hoTen)}</b><small style="display:block;color:var(--dim)">${t.laNguoiDaiDien ? 'Đại diện hợp đồng' : 'Người ở cùng'}</small></td>
      <td class="mono">${fmtDateOnly(t.ngaySinh)}</td>
      <td class="mono">${esc(t.cccd)}</td>
      <td>${esc(t.queQuan ?? t.que_quan)}</td>
      <td><b>${esc(t.soPhong)}</b></td>
      <td class="mono">${fmtDateOnly(t.ngayBatDauTamTru)}</td>
      <td><span class="tag ${t.daDangKyTamTru ? 'done' : 'warn'}">${t.daDangKyTamTru ? 'Đã nộp hồ sơ' : 'Chưa nộp hồ sơ'}</span></td>
      <td class="num">${t.soNguoiHopDong ?? '—'}</td>
      <td>${esc(policeContractLabel(t.trangThaiHopDong))}</td>
    </tr>`).join('') || `<tr class="empty"><td colspan="9">Không có bản ghi nào</td></tr>`;

  const foot = document.querySelector('#ptab-residence .tblfoot span');
  if (foot) foot.textContent = `Tổng: ${pending.length} bản ghi`;
}

async function exportResidence() {
  const pending = residenceRows(policeCache);
  const status = document.getElementById('p-res-status-filter')?.value || 'all';
  if (pending.length === 0) {
    toast('Không có bản ghi phù hợp bộ lọc để xuất.', 'info');
    return;
  }
  const header = ['Họ tên', 'Ngày sinh', 'CCCD', 'Quê quán', 'Mã số phòng', 'Ngày vào', 'Trạng thái nộp hồ sơ (nội bộ)', 'Số người hợp đồng', 'Tình trạng hợp đồng'];
  const rows = pending.map(t => [
    t.hoTen || '',
    fmtDateOnly(t.ngaySinh),
    t.cccd || '',
    t.queQuan ?? t.que_quan ?? '',
    t.soPhong || '',
    t.ngayBatDauTamTru || '',
    t.daDangKyTamTru ? 'Đã nộp hồ sơ' : 'Chưa nộp hồ sơ',
    t.soNguoiHopDong ?? '',
    policeContractLabel(t.trangThaiHopDong)
  ]);
  const csv = '﻿' + [header, ...rows]
    .map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${status === 'all' ? 'TamTru' : status === 'registered' ? 'DaNopHoSoTamTru' : 'ChuaNopHoSoTamTru'}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
  toast(`Đã xuất ${pending.length} công dân${status === 'all' ? '' : status === 'registered' ? ' đã nộp hồ sơ' : ' chưa nộp hồ sơ'} ra file CSV`, 'ok');
}

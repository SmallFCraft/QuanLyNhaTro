// Tab Tạm trú (PM-04): dùng chung bộ lọc trạng thái và phòng cho bảng và CSV.
function residenceRows(rows) {
  const room = document.getElementById('p-res-room-filter')?.value || '';
  const status = document.getElementById('p-res-status-filter')?.value || 'all';
  return (rows || []).filter(t =>
    (status === 'all' || (status === 'registered' ? t.daDangKyTamTru : !t.daDangKyTamTru)) &&
    (!room || String(/^\d+$/.test(room) ? t.phongId ?? '' : t.soPhong ?? '') === room));
}

function residenceFilters() {
  const status = document.getElementById('p-res-status-filter')?.value || '';
  const room = document.getElementById('p-res-room-filter')?.value || '';
  return { ...(/^\d+$/.test(room) ? { phongId: Number(room) } : { room }),
    tamTru: status === 'registered' ? true : status === 'unregistered' ? false : null };
}

function renderResidence() {
  const body = document.querySelector('#ptab-residence tbody');
  if (!body) return;
  const existing = window.AppTables.get(body);
  if (existing) return existing.reload();
  const handle = window.AppTables.rows(body, {
    action: 'XUAT_HO_SO_TAM_TRU', topics: ['residence', 'tenants', 'contracts'],
    keys: ['hoTen', 'ngaySinh', 'cccd', 'queQuan', 'soPhong', 'ngayBatDauTamTru', 'daDangKyTamTru', 'soNguoiHopDong', 'trangThaiHopDong'], filters: residenceFilters, row: residenceRow,
    onData: result => renderPoliceKpis(result.summary)
  });
  const tools = document.getElementById('residence-tools');
  if (tools) document.querySelector('#ptab-residence .dt-search')?.after(tools);
  window.AppTables.bind(handle, ['#p-res-room-filter', '#p-res-status-filter']);
}

function residenceRow(t) {
  return `    <tr>
      <td><b>${esc(t.hoTen)}</b><small style="display:block;color:var(--dim)">${t.laNguoiDaiDien ? 'Đại diện hợp đồng' : 'Người ở cùng'}</small></td>
      <td class="mono">${fmtDateOnly(t.ngaySinh)}</td>
      <td class="mono">${esc(t.cccd)}</td>
      <td>${esc(t.queQuan ?? t.que_quan)}</td>
      <td><b>${esc(t.soPhong)}</b></td>
      <td class="mono">${fmtDateOnly(t.ngayBatDauTamTru)}</td>
      <td><span class="tag ${t.daDangKyTamTru ? 'done' : 'warn'}">${t.daDangKyTamTru ? 'Đã nộp hồ sơ' : 'Chưa nộp hồ sơ'}</span></td>
      <td class="num">${t.soNguoiHopDong ?? '—'}</td>
      <td>${esc(policeContractLabel(t.trangThaiHopDong))}</td>
    </tr>`;
}

async function exportResidence() {
  try {
    const pending = residenceRows(await window.bridge.call('XUAT_HO_SO_TAM_TRU', {}) || []);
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
  } catch (err) {
    alertDialog(err.message, 'Xuất thất bại');
  }
}

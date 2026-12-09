// Nhật ký sự kiện server (NHAT_KY_LAY): tệp trong thư mục logs, mới nhất trước.
let _nhatKyOffset = 0;
let _nhatKyLevel = '';
const NHAT_KY_PAGE_SIZE = 50;
const NHAT_KY_LEVEL = {
  INFO: ['INFO', 'pill-green'],
  WARN: ['CẢNH BÁO', 'pill-amber'],
  ERROR: ['LỖI', 'pill-red']
};

function nhatKyCell(e) {
  const [label, cls] = NHAT_KY_LEVEL[e.mucDo] || [e.mucDo || '—', 'pill-gray'];
  return `<td class="mono">${esc(fmtDate(e.taoLuc))}</td>
    <td><span class="pill ${cls} pill-nodot">${esc(label)}</span></td>
    <td class="nhat-ky-content">${esc(e.noiDung)}</td>`;
}

function applyNhatKyFilter(level) {
  _nhatKyLevel = level;
  document.querySelectorAll('#nhatKyFilter .nk-chip').forEach(btn => {
    const on = btn.dataset.level === level;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
}

async function loadNhatKy(reset = true) {
  const body = document.getElementById('nhatKyBody');
  if (!body) return;
  if (reset) _nhatKyOffset = 0;
  try {
    const data = await window.bridge.call('NHAT_KY_LAY', {
      mucDo: _nhatKyLevel || undefined,
      pageSize: NHAT_KY_PAGE_SIZE,
      offset: _nhatKyOffset
    });
    renderNhatKy(Array.isArray(data.rows) ? data.rows : [], data, reset);
  } catch (err) {
    body.innerHTML = `<tr><td colspan="3" class="nhat-ky-empty">Không tải được nhật ký: ${esc(err.message)}</td></tr>`;
    document.getElementById('nhatKyFoot').textContent = '—';
    document.getElementById('nhatKyLoadMore').hidden = true;
  }
}

function renderNhatKy(rows, data, reset) {
  const body = document.getElementById('nhatKyBody');
  if (reset) _nhatKyOffset = 0;

  const total = _nhatKyLevel ? Number(data?.soMuc ?? 0) : Number(data?.total ?? 0);
  const shown = (reset ? 0 : _nhatKyOffset) + rows.length;
  _nhatKyOffset = shown;

  const soInfo = Number(data?.soInfo ?? 0);
  const soWarn = Number(data?.soWarn ?? 0);
  const soError = Number(data?.soError ?? 0);
  document.getElementById('nhatKyCountAll').textContent = soInfo + soWarn + soError;
  document.getElementById('nhatKyCountInfo').textContent = soInfo;
  document.getElementById('nhatKyCountWarn').textContent = soWarn;
  document.getElementById('nhatKyCountError').textContent = soError;

  // Đang lọc thì không xóa hàng cũ khi tải thêm; đổi mức thì thay cả bảng.
  const append = !reset && rows.length > 0;
  body.innerHTML = append ? body.innerHTML : '';
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="3" class="nhat-ky-empty">${_nhatKyLevel ? 'Không có sự kiện nào ở mức này.' : 'Chưa có sự kiện nào.'}</td></tr>`;
    document.getElementById('nhatKyFoot').textContent = `0 / ${total} sự kiện`;
    document.getElementById('nhatKyLoadMore').hidden = true;
    return;
  }

  const html = rows.map(e => `<tr>${nhatKyCell(e)}</tr>`).join('');
  body.insertAdjacentHTML(append ? 'beforeend' : 'afterbegin', html);

  document.getElementById('nhatKyFoot').textContent = `${shown} / ${total} sự kiện`;
  document.getElementById('nhatKyLoadMore').hidden = shown >= total;
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('nhatKyFilter')?.addEventListener('click', ev => {
    const btn = ev.target.closest('.nk-chip');
    if (!btn || btn.dataset.level === _nhatKyLevel) return;
    applyNhatKyFilter(btn.dataset.level);
    loadNhatKy(true);
  });
  document.getElementById('nhatKyLoadMore')?.addEventListener('click', () => loadNhatKy(false));
});

window.loadNhatKy = loadNhatKy;

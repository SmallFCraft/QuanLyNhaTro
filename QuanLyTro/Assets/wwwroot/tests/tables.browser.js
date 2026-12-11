(async () => {
  const result = document.querySelector('#test-result');
  const assert = (ok, text) => { if (!ok) throw Error(text); };
  const wait = async predicate => {
    const end = performance.now() + 4000;
    while (!predicate()) { if (performance.now() > end) throw Error('Hết thời gian đợi bảng'); await new Promise(resolve => setTimeout(resolve, 20)); }
  };
  let calls = 0, fail = false, cancel = false;
  const records = Array.from({ length: 57 }, (_, index) => ({ id: index + 1, name: `Fixture ${String(index + 1).padStart(2, '0')}`, amount: index + 1 }));
  try {
    const table = AppTables.rows('#checks', { poll: false, language: { zeroRecords: 'Không có kết quả thử nghiệm.' }, topics: ['tenants'], keys: ['name', 'amount', ''],
      row: row => `<tr data-id="${row.id}"><td>${row.name}</td><td class="num">${row.amount}</td><td><button type="button" data-id="${row.id}">Chọn</button></td></tr>`,
      load: async query => {
        calls++;
        await new Promise(resolve => setTimeout(resolve, 30));
        if (fail) throw Error('Lỗi kiểm tra có chủ đích');
        if (cancel) return;
        const filtered = records.filter(row => row.name.includes(query.search));
        if (query.sortKey) filtered.sort((a, b) => (a[query.sortKey] > b[query.sortKey] ? 1 : -1) * (query.sortDir === 'desc' ? -1 : 1));
        return { draw: query.draw, recordsTotal: 57, recordsFiltered: filtered.length, data: filtered.slice(query.start, query.start + query.length) };
      }
    });
    await wait(() => document.querySelectorAll('#checks tbody tr[data-id]').length === 25);
    assert(table.api.page.info().recordsTotal === 57, 'Sai tổng số bản ghi');
    const searchInput = document.querySelector('.dt-search input');
    assert(getComputedStyle(searchInput).borderRadius === getComputedStyle(document.querySelector('#control-reference')).borderRadius, 'Ô tìm kiếm không dùng bo góc của ứng dụng');
    assert(getComputedStyle(document.querySelector('.dt-layout-row')).flexWrap === 'wrap', 'Thanh điều khiển bảng không tự ngắt dòng');
    assert(document.querySelector('.dt-layout-row').contains(document.querySelector('.table-update-status')), 'Nút đặt lại tạo một thanh công cụ rỗng riêng');
    const header = document.querySelector('.userbar');
    const bounds = header.getBoundingClientRect();
    assert([...header.querySelectorAll('button, span')].filter(el => el.getClientRects().length).every(el => {
      const r = el.getBoundingClientRect(); return r.right <= bounds.right + 1 && r.bottom <= bounds.bottom + 1;
    }), 'Header hẹp cắt nội dung hoặc nút đăng xuất');
    table.api.page(1).draw('page');
    await wait(() => document.querySelector('#checks tbody tr')?.dataset.id === '26' && !table.api.settings()[0].doingDraw);
    document.querySelector('#checks tbody tr').classList.add('sel');
    table.refresh();
    await wait(() => calls >= 3 && document.querySelector('#checks tbody tr')?.classList.contains('sel'));
    assert(table.api.page() === 1, 'Làm mới mất trang');
    table.api.order([[1, 'desc']]).page(0).draw();
    await wait(() => document.querySelector('#checks tbody tr')?.dataset.id === '57');
    table.api.search('Fixture 03').draw();
    await wait(() => document.querySelector('#checks tbody tr')?.dataset.id === '3');
    assert(document.querySelectorAll('#checks tbody tr').length === 1, 'Tìm kiếm không lọc đúng');
    table.api.search('missing').draw();
    await wait(() => table.api.page.info().recordsDisplay === 0);
    assert(document.querySelector('#checks tbody').textContent.includes('Không có kết quả thử nghiệm.'), 'Mất hướng dẫn riêng khi bảng trống');
    table.api.search('Fixture 03').draw();
    await wait(() => document.querySelector('#checks tbody tr')?.dataset.id === '3');
    const modal = document.querySelector('#appModal'); modal.classList.add('open');
    const before = calls;
    window.dispatchEvent(new CustomEvent('quanlytro:data-changed', { detail: { topics: ['tenants'] } }));
    await new Promise(resolve => setTimeout(resolve, 350));
    assert(calls === before, 'Cập nhật chen vào modal đang sửa');
    modal.classList.remove('open'); document.dispatchEvent(new Event('click'));
    await wait(() => calls > before);
    await wait(() => document.querySelector('.table-update-status span').textContent === '' && !table.api.settings()[0].doingDraw);
    const idle = () => !table.api.settings()[0].doingDraw && getComputedStyle(document.querySelector('.dt-processing')).display === 'none';
    const oldRow = document.querySelector('#checks tbody tr');
    cancel = true; table.refresh(true);
    await wait(() => calls > before + 1);
    await new Promise(resolve => setTimeout(resolve, 80));
    assert(idle(), 'Hủy tải vẫn còn trạng thái Đang tải');
    assert(document.querySelector('#checks tbody tr') === oldRow, 'Hủy tải thay thế dòng đang đọc');
    cancel = false;
    fail = true; table.refresh(true);
    await wait(() => !document.querySelector('.table-update-status button').hidden);
    assert(idle(), 'Lỗi tải vẫn còn trạng thái Đang tải');
    assert(document.querySelector('#checks tbody tr') === oldRow, 'Lỗi thay thế dữ liệu cũ');
    fail = false; document.querySelector('.table-update-status button').click();
    await wait(() => document.querySelector('.table-update-status button').hidden);
    table.destroy();
    assert(!document.querySelector('.dt-container'), 'Destroy còn bộ điều khiển cũ');
    const fixtures = document.createElement('div');
    fixtures.innerHTML = '<section id="manager-proposals" style="max-width:327px"><div class="table-wrap"><table class="data-table"><thead><tr><th>Loại</th><th>Nội dung</th><th>Trạng thái</th><th>Phản hồi</th></tr></thead><tbody></tbody></table></div></section><section id="tab-tai_khoan" style="max-width:327px"><div class="account-sub"><div class="tblwrap" style="overflow-x:auto"><table class="tbl"><thead><tr><th>Phòng</th><th>Hồ sơ</th><th>Tài khoản</th><th>Tạm trú</th></tr></thead><tbody></tbody></table></div></div></section>';
    document.body.append(fixtures);
    for (const [selector, row] of [
      ['#manager-proposals table', '<tr><td>Sửa chữa lớn</td><td>Sơn lại hành lang, dự toán 2.400.000 đồng; kiểm tra đường điện và thay cụm ổ cắm.</td><td>Chờ duyệt</td><td>—</td></tr>'],
      ['#tab-tai_khoan table', '<tr><td>D203</td><td class="tenant-profile"><b>Người thuê thử nghiệm</b><div class="tenant-meta">900000000005<br>15/06/1995 · Bình Định</div></td><td>Hoạt động</td><td>Chưa nộp</td></tr>']
    ]) {
      const handle = AppTables.rows(selector, { poll: false, keys: ['a', 'b', 'c', 'd'], row: () => row,
        load: async query => ({ draw: query.draw, recordsTotal: 1, recordsFiltered: 1, data: [{}] }) });
      await wait(() => document.querySelector(selector + ' tbody tr')?.cells.length === 4);
      const cell = document.querySelector(selector + ' tbody tr').cells[1];
      const minimum = selector.includes('manager') ? 240 : 200;
      assert(cell.getBoundingClientRect().width >= minimum, 'Cột nội dung/hồ sơ bị ép hẹp: ' + selector);
      const wrap = document.querySelector(selector).closest('.table-wrap, .tblwrap');
      assert(wrap.scrollWidth > wrap.clientWidth && getComputedStyle(wrap).overflowX === 'auto', 'Bảng rộng không cuộn trong khung');
      assert(wrap.querySelector('.dt-layout-row').getBoundingClientRect().width <= wrap.clientWidth + 1, 'Thanh điều khiển bị kéo rộng theo bảng');
      handle.destroy();
    }
    fixtures.remove();
    result.textContent = 'PASS — 25 dòng, phân trang, sort số, tìm kiếm, giữ chọn/trang, hoãn modal, lỗi/thử lại, hủy bảng, cột mobile dễ đọc.';
    result.dataset.passed = 'true';
  } catch (error) { result.textContent = 'FAIL — ' + error.message; result.dataset.passed = 'false'; console.error(error); }
})();

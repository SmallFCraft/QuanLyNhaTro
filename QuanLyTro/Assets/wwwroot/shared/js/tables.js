(function (global) {
  const instances = new Map();
  const language = {
    search: 'Tìm kiếm:', searchPlaceholder: 'Nhập từ khóa…',
    emptyTable: 'Chưa có dữ liệu.', zeroRecords: 'Không có bản ghi phù hợp.',
    info: 'Hiển thị _START_–_END_ / _TOTAL_ bản ghi', infoEmpty: '0 bản ghi',
    infoFiltered: '(lọc từ _MAX_ bản ghi)', processing: 'Đang tải…',
    paginate: { first: 'Đầu', last: 'Cuối', next: 'Sau', previous: 'Trước' },
    aria: { orderable: 'Sắp xếp cột này', orderableReverse: 'Đảo thứ tự', orderableRemove: 'Bỏ sắp xếp' }
  };
  function query(request = {}, keys = []) {
    const order = request.order?.[0];
    return { table: true, draw: Math.max(0, Number(request.draw) || 0),
      start: Math.max(0, Number(request.start) || 0), length: 25,
      search: String(request.search?.value || '').trim().slice(0, 100),
      sortKey: order && ['asc', 'desc'].includes(order.dir) ? keys[order.column] || '' : '',
      sortDir: order?.dir === 'desc' ? 'desc' : 'asc' };
  }
  function validate(result) {
    if (!result || !Array.isArray(result.data) || result.data.length > 25 ||
        !Number.isSafeInteger(result.recordsTotal) || !Number.isSafeInteger(result.recordsFiltered) ||
        result.recordsFiltered < result.data.length || result.recordsTotal < result.recordsFiltered ||
        (result.draw !== undefined && (!Number.isSafeInteger(result.draw) || result.draw < 0)))
      throw new Error('Phản hồi dữ liệu bảng không hợp lệ. Vui lòng tải lại.');
    return result;
  }
  function serial(load) {
    let running = false, queued;
    async function run(job) {
      running = true;
      try { job.resolve(await load(job.value)); } catch (error) { job.reject(error); }
      finally {
        running = false;
        if (queued) { const next = queued; queued = null; run(next); }
      }
    }
    return value => new Promise((resolve, reject) => {
      const job = { value, resolve, reject };
      if (!running) run(job);
      else { queued?.resolve(undefined); queued = job; }
    });
  }
  const tableNode = target => {
    const node = typeof target === 'string' ? document.querySelector(target) : target;
    return node?.tagName === 'TABLE' ? node : node?.closest('table');
  };
  function mount(target, options) {
    const table = tableNode(target);
    if (!table) return null;
    if (instances.has(table)) return instances.get(table);
    if (!global.DataTable) throw new Error('Không tải được bộ bảng dữ liệu.');
    table.tBodies[0]?.replaceChildren();
    let generation = 0, dirty = false, disposed = false, timer, api, loading = false;
    let restoreSelection = [], restoreScroll;
    const status = document.createElement('div');
    status.className = 'table-update-status'; status.setAttribute('role', 'status');
    const message = document.createElement('span');
    const retry = document.createElement('button');
    retry.type = 'button'; retry.className = 'btn btn-secondary btn-sm'; retry.textContent = 'Thử lại'; retry.hidden = true;
    const reset = document.createElement('button');
    reset.type = 'button'; reset.className = 'btn btn-secondary btn-sm'; reset.textContent = 'Thứ tự mặc định';
    reset.addEventListener('click', () => api.order([]).page(0).draw());
    status.append(message, retry, reset);
    const visible = () => !document.hidden && table.isConnected && !table.closest('[hidden]') && table.getClientRects().length > 0;
    const interacting = () => document.querySelector('#appModal.open, #modal-root .modal, details.lich-more[open]') ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    const refresh = (force = false) => {
      if (disposed) return;
      dirty = true;
      if (!visible() || loading || (!force && interacting())) {
        if (visible() && !loading) message.textContent = 'Có dữ liệu mới; sẽ cập nhật khi bạn hoàn tất thao tác.';
        return;
      }
      dirty = false;
      restoreSelection = Array.from(table.querySelectorAll('tbody tr.sel[data-id]'), row => row.dataset.id);
      const scroll = table.closest('.table-wrap, .tblwrap');
      restoreScroll = scroll ? { node: scroll, top: scroll.scrollTop, left: scroll.scrollLeft } : null;
      api?.ajax.reload(null, false);
    };
    const load = serial(async params => { if (!disposed) return options.load(params); });
    const columns = options.columns.map(column => ({ ...column, defaultContent: '',
      render: column.render || ((value, type) => type === 'display' ? global.DataTable.render.text().display(value ?? '') : value ?? '') }));
    api = new global.DataTable(table, {
      serverSide: options.client !== true, processing: true, pageLength: 25, lengthChange: false,
      searchDelay: 300, order: [], orderMulti: false, autoWidth: false, language: { ...language, ...options.language },
      layout: { topStart: status, topEnd: options.search === false ? null : 'search', bottomStart: 'info', bottomEnd: 'paging' },
      columns,
      ajax: async (request, callback, settings) => {
        const current = ++generation;
        loading = true;
        try {
          const params = { ...query(request, options.columns.map(c => c.name || '')), ...(options.filters?.() || {}) };
          const result = await load(params);
          if (disposed || current !== generation || !result) return;
          if (!options.client) validate(result);
          message.textContent = ''; retry.hidden = true;
          options.onData?.(result);
          callback({ ...result, draw: request.draw });
          if (!options.client && request.start > 0 && request.start >= result.recordsFiltered)
            api.page(Math.max(0, Math.ceil(result.recordsFiltered / 25) - 1)).draw('page');
        } catch (error) {
          if (disposed || current !== generation) return;
          message.textContent = (error.message || 'Không tải được dữ liệu.') + (api?.rows().count() ? ' Đang hiển thị dữ liệu lần tải trước.' : '');
          retry.hidden = false;
          options.onError?.(error);
        } finally {
          if (!disposed && current === generation) {
            // ponytail: DataTables 3.1.8 custom Ajax needs the native error-path reset; recheck on vendor upgrades.
            settings.doingDraw = false;
            (api || new global.DataTable.Api(settings)).processing(false);
            loading = false;
            if (dirty) resume();
          }
        }
      },
      createdRow: options.createdRow,
      drawCallback: function () {
        table.querySelectorAll('tbody tr[data-id]').forEach(row => {
          if (restoreSelection.includes(row.dataset.id)) row.classList.add('sel');
          row.querySelector('.manager-row-choice')?.setAttribute('aria-pressed', String(row.classList.contains('sel')));
        });
        if (restoreScroll?.node.isConnected) { restoreScroll.node.scrollTop = restoreScroll.top; restoreScroll.node.scrollLeft = restoreScroll.left; }
        options.onDraw?.(this.api());
      }
    });
    retry.addEventListener('click', () => refresh(true));
    const change = event => {
      if (!event.detail?.topics || !options.topics || options.topics.some(t => event.detail.topics.includes(t))) {
        clearTimeout(timer); timer = setTimeout(() => refresh(), 250);
      }
    };
    const resume = () => { if (dirty && !loading) refresh(); };
    const delayedResume = () => { clearTimeout(timer); timer = setTimeout(resume, 250); };
    global.addEventListener('quanlytro:data-changed', change);
    document.addEventListener('visibilitychange', resume);
    document.addEventListener('focusout', delayedResume);
    document.addEventListener('click', delayedResume);
    document.addEventListener('toggle', delayedResume, true);
    const poll = options.poll === false ? null : setInterval(() => { if (visible()) refresh(); else dirty = true; }, 30000);
    const handle = { api, refresh, reload: () => { api.page(0); refresh(true); },
      destroy: () => {
        disposed = true; generation++; clearTimeout(timer); clearInterval(poll);
        global.removeEventListener('quanlytro:data-changed', change);
        document.removeEventListener('visibilitychange', resume); document.removeEventListener('focusout', delayedResume);
        document.removeEventListener('click', delayedResume); document.removeEventListener('toggle', delayedResume, true);
        api.destroy(); status.remove(); instances.delete(table);
      } };
    instances.set(table, handle);
    return handle;
  }
  // Keep existing row templates and actions; only the current page becomes DOM nodes.
  function rows(target, options) {
    const templates = new WeakMap();
    function template(record) {
      if (!templates.has(record)) {
        const body = document.createElement('tbody'); body.innerHTML = options.row(record);
        templates.set(record, body.firstElementChild);
      }
      return templates.get(record);
    }
    return mount(target, { ...options,
      load: options.load || (params => global.bridge.call(options.action, params)),
      columns: options.keys.map((key, index) => ({ data: null, name: key || '', orderable: !!key,
        render: (_, type, record) => type === 'display' ? template(record).cells[index]?.innerHTML || '' : record[key] ?? '' })),
      createdRow: (row, record) => {
        const source = template(record);
        for (const attr of source.attributes) row.setAttribute(attr.name, attr.value);
        Array.from(source.cells).forEach((cell, index) => {
          for (const attr of cell.attributes) row.cells[index]?.setAttribute(attr.name, attr.value);
        });
        options.createdRow?.(row, record);
      }
    });
  }
  function bind(handle, selectors) {
    let timer;
    for (const selector of selectors) {
      const input = document.querySelector(selector);
      if (!input) continue;
      input.removeAttribute('oninput'); input.removeAttribute('onchange');
      input.addEventListener(input.matches('input:not([type=date]):not([type=month])') ? 'input' : 'change', () => {
        clearTimeout(timer); timer = setTimeout(handle.reload, 300);
      });
    }
  }
  global.AppTables = { query, validate, serial, mount, rows, bind,
    get: target => instances.get(tableNode(target)),
    refreshVisible: () => instances.forEach(handle => handle.refresh()) };
})(window);

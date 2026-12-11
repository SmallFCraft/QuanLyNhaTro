module.exports = function scheduleTables(ctx) {
  const incidents = require('./incident-table-harness.cjs')(ctx);
  const handles = new Map();
  return { get: target => handles.get(target), rows(body, options) {
    if (options.action !== 'LICH_KIEM_TRA_LAY') return incidents.rows(body, options);
    const reload = async () => {
      try {
        const filters = options.filters();
        const result = await ctx.window.bridge.call(options.action, { table: true, draw: 1, start: 0, length: 25, ...filters });
        let page = result;
        if (Array.isArray(result)) {
          const actionable = row => row.trangThai === 'ChoDuyet' || (row.trangThai === 'HoanThanh' && !row.daChuyenThue);
          const filtered = result.filter(row => (!filters.actionable || actionable(row)) && (!filters.trangThai || row.trangThai === filters.trangThai));
          page = { data: filtered.slice(0, 25), recordsTotal: result.length, recordsFiltered: filtered.length,
            summary: { actionable: result.filter(actionable).length, pending: result.filter(row => row.trangThai === 'ChoDuyet').length,
              assigned: result.filter(row => ['DaDuyet', 'DangLam'].includes(row.trangThai)).length } };
        }
        options.onData?.(page);
        body.innerHTML = page.data.map(options.row).join('');
      } catch (error) {
        options.onError?.(error);
        body.innerHTML = `<p role="alert">Không tải được lịch: ${ctx.esc(error.message)}.</p>`;
      }
    };
    const handle = { reload, refresh: reload };
    handles.set(body, handle);
    reload(); return handle;
  } };
};

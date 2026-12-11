// Role tests exercise templates/actions; tables.browser.js covers the real adapter lifecycle.
module.exports = function incidentTables(ctx) {
  return {
    get: () => null,
    rows(body, options) {
      const handle = { refresh: async () => {
        try {
          const result = await ctx.window.bridge.call(options.action, { table: true, start: 0, length: 25 });
          const data = Array.isArray(result) ? result : result.data;
          options.onData?.(Array.isArray(result) ? { data, recordsTotal: data.length, summary: { open: data.filter(row => row.trangThai === 'Moi' || row.trangThai === 'DangXuLy').length } } : result);
          body.innerHTML = data.map(options.row).join('');
        } catch (error) {
          options.onError?.(error);
          body.innerHTML = `Không tải được sự cố: ${ctx.esc(error.message)}. Thử lại`;
        }
      } };
      handle.refresh();
      return handle;
    }
  };
};

module.exports = function accountTables(ctx) {
  const handles = new Map();
  return {
    get: body => handles.get(body), bind() {},
    rows(body, options) {
      let start = 0, generation = 0, last;
      const refresh = async () => {
        const current = ++generation;
        try {
          const params = { table: true, draw: 1, start, length: 25, ...options.filters?.() };
          let result = await (options.load ? options.load(params) : ctx.window.bridge.call(options.action, params));
          if (current !== generation || !result) return;
          if (result.rows) result = { ...result, data: result.rows, recordsTotal: result.unfilteredTotal ?? result.total, recordsFiltered: result.total };
          if (Array.isArray(result)) result = { data: result.slice(0, 25), recordsTotal: result.length, recordsFiltered: result.length };
          last = result;
          options.onData?.(result);
          body.tableError = '';
          body.innerHTML = result.data.map(options.row).join('') || options.language?.zeroRecords || options.language?.emptyTable || '';
          options.onDraw?.(handle.api);
        } catch (error) { body.tableError = error.message; options.onError?.(error); }
      };
      const page = value => { start = value * 25; return { draw: refresh }; };
      page.info = () => ({ page: Math.floor(start / 25), recordsDisplay: last?.recordsFiltered || 0 });
      const handle = { refresh, destroy: () => { generation++; handles.delete(body); }, reload: () => { start = 0; return refresh(); }, api: { page } };
      handles.set(body, handle);
      handle.ready = refresh();
      return handle;
    }
  };
};

const accountTables = require('./account-table-harness.cjs');
module.exports = function rentalTables(ctx, host) {
  const body = {};
  Object.defineProperty(body, 'innerHTML', {
    get: () => host.innerHTML.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] || '',
    set: html => { host.innerHTML = host.innerHTML.replace(/<tbody>[\s\S]*?<\/tbody>/, `<tbody>${html}</tbody>`); }
  });
  host.querySelector = () => body;
  ctx.window.AppTables = accountTables(ctx);
  return body;
};

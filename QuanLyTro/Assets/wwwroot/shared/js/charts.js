/* SVG/CSS dùng chung; dữ liệu và truy vấn vẫn thuộc từng màn hình. */
(function (global) {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const number = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  const format = value => value.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  const colors = ['#1D4ED8', '#A16207', '#15803D'];
  const color = value => /^(#[\da-f]{3,8}|var\(--[\w-]+\))$/i.test(value || '') ? value : colors[0];
  const empty = text => `<p class="chart-empty" role="status">${escape(text || 'Chưa có dữ liệu để vẽ biểu đồ.')}</p>`;
  function attributes(options = {}, extraStyle = '') {
    return `class="${options.animation === false ? '' : 'chart-enter '}qlt-chart" style="--chart-bar-duration:${number(options.duration ?? 650)}ms;--chart-ring-duration:${number(options.ringDuration ?? 850)}ms;--chart-line-duration:${number(options.lineDuration ?? 900)}ms;--chart-delay:${number(options.delay ?? 50)}ms;${escape(extraStyle)}"`;
  }
  function donut(items, options = {}) {
    const data = items.map(item => ({ ...item, value: number(item.value) }));
    const total = data.reduce((sum, item) => sum + item.value, 0);
    if (!total) return empty(options.emptyText);
    const C = 2 * Math.PI * 52;
    let offset = 0;
    const slices = data.filter(item => item.value > 0).map((item, index) => {
      const dash = item.value / total * C;
      const label = `${item.label}: ${item.display ?? (options.formatter || format)(item.value)} (${Math.round(item.value / total * 100)}%)`;
      const markup = `<circle class="room-slice ${escape(item.key || '')}" cx="70" cy="70" r="52" fill="none" stroke="${color(item.color || colors[index % colors.length])}" stroke-width="18" stroke-dasharray="${dash.toFixed(2)} ${(C - dash).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 70 70)" tabindex="0" aria-label="${escape(label)}"><title>${escape(label)}</title></circle>`;
      offset += dash;
      return markup;
    }).join('');
    const label = options.label || data.map(item => `${item.label}: ${format(item.value)}`).join(', ');
    return `<svg ${attributes(options)} viewBox="0 0 140 140" width="160" height="160" role="img" aria-label="${escape(label)}"><title>${escape(label)}</title><circle cx="70" cy="70" r="52" fill="none" stroke="var(--border)" stroke-width="18"/>${slices}<text x="70" y="66" text-anchor="middle" font-size="22" font-weight="700">${format(total)}</text><text x="70" y="84" text-anchor="middle" font-size="11">${escape(options.totalLabel || 'tổng')}</text></svg>`;
  }
  function legend(series) {
    return `<div class="chart-legend">${series.map((s, i) => `<span><i style="background:${color(s.color || colors[i % colors.length])}"></i>${escape(s.label)}${s.unit ? ` (${escape(s.unit)})` : ''}${s.display != null ? `: ${escape(s.display)}` : ''}</span>`).join('')}</div>`;
  }
  function columns(rows, options = {}) {
    if (!rows.length) return empty(options.emptyText);
    const series = options.series || [{ label: options.label || 'Giá trị' }];
    const values = rows.map(row => series.map((_, i) => number(row.values[i])));
    const maxima = series.map((_, i) => Math.max(1, ...values.map(row => row[i])));
    const max = Math.max(...maxima);
    const W = 640, H = 230, L = 52, R = 16, T = 28, B = 34;
    const plotH = H - T - B, slot = (W - L - R) / rows.length;
    const width = Math.min(24, (slot - 6) / series.length - 2);
    const formatter = options.formatter || format;
    const y = (value, i) => T + plotH * (1 - value / (options.independent ? maxima[i] : max));
    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const v = max * i / 4, yy = T + plotH * (1 - i / 4);
      const tick = options.axisFormatter ? options.axisFormatter(v) : format(v);
      grid += `<line class="rev-grid" x1="${L}" y1="${yy}" x2="${W - R}" y2="${yy}"/>${options.independent ? '' : `<text class="rev-tick" x="${L - 8}" y="${yy + 4}" text-anchor="end">${escape(tick)}</text>`}`;
    }
    const bars = rows.map((row, i) => {
      const center = L + slot * (i + .5);
      const marks = series.map((s, j) => {
        if (row.values[j] == null) return '';
        const value = values[i][j], x = center + (j - (series.length - 1) / 2) * (width + 2) - width / 2;
        const label = `${row.label} — ${s.label}: ${formatter(value)}${s.unit ? ` ${s.unit}` : ''}`;
        return `<rect class="rev-bar${i === rows.length - 1 ? ' is-last' : ''}" x="${x}" y="${y(value, j)}" width="${Math.max(1, width)}" height="${Math.max(1, plotH + T - y(value, j))}" rx="4" style="--series-color:${color(s.color || colors[j % colors.length])};--bar-delay:${Math.min(i, 5) * number(options.delay ?? 50)}ms" tabindex="0" aria-label="${escape(label)}"><title>${escape(label)}</title></rect>`;
      }).join('');
      const tick = rows.length <= 6 || i === 0 || i === Math.floor((rows.length - 1) / 2) || i === rows.length - 1;
      return marks + (tick ? `<text class="rev-tick" x="${center}" y="${H - 10}" text-anchor="middle">${escape(row.label)}</text>` : '');
    }).join('');
    const lineValues = options.line === 'total'
      ? rows.map(row => row.values.some(value => value != null) ? row.values.reduce((sum, value) => sum + (value == null ? 0 : number(value)), 0) : null)
      : null;
    const lineSeries = options.line === 'total' ? [{ values: lineValues, index: 0, center: true }] : options.line === false ? [] : series.map((s, i) => ({ values: rows.map(row => row.values[i]), color: s.color, index: i }));
    const lines = lineSeries.flatMap(line => {
      const segments = [];
      let points = [];
      line.values.forEach((value, i) => {
        if (value == null) { if (points.length > 1) segments.push(points.join(' ')); points = []; return; }
        const index = line.index ?? rows[i].values.findIndex(value => value != null);
        const center = L + slot * (i + .5) + (line.center ? 0 : (index - (series.length - 1) / 2) * (width + 2));
        points.push(`${center},${y(number(value), Math.max(0, index))}`);
      });
      if (points.length > 1) segments.push(points.join(' '));
      return segments.map(points => `<polyline class="rev-line"${line.color ? ` style="--series-color:${color(line.color)}"` : ''} points="${points}"/>`);
    }).join('');
    const label = options.label || series.map(s => `${s.label}${s.unit ? ` (${s.unit})` : ''}`).join(', ');
    return `<svg ${attributes(options)} viewBox="0 0 ${W} ${H}" role="img" aria-label="${escape(label)}"><title>${escape(label)}</title>${grid}${bars}${lines}</svg>${series.length > 1 && options.legend !== false ? legend(series) : ''}`;
  }
  // Giữ trục thu gọn của Tổng quan; báo cáo và hóa đơn dùng đường cơ sở 0.
  function revenue(items, options = {}) {
    if (!items.length) return empty(options.emptyText);
    const vals = items.map(item => number(item.tongThu) / 1000000);
    const min = Math.min(...vals), max = Math.max(...vals);
    const range = Math.max(max - min, max * .05, 1);
    const low = Math.max(0, min - range * .5), high = max + range * .2;
    const power = 10 ** Math.floor(Math.log10((high - low) / 5));
    const fraction = (high - low) / 5 / power;
    const step = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10) * power;
    const lo = Math.floor(low / step) * step, hi = Math.ceil(high / step) * step;
    const W = 640, H = 230, L = 48, R = 16, T = 26, B = 30;
    const plotH = H - T - B, slot = (W - L - R) / items.length, width = Math.min(38, slot * .55);
    const y = v => T + plotH * (hi - v) / (hi - lo);
    let grid = '';
    for (let i = 0; i <= Math.round((hi - lo) / step); i++) {
      const v = lo + i * step;
      grid += `<line class="rev-grid" x1="${L}" y1="${y(v)}" x2="${W - R}" y2="${y(v)}"/><text class="rev-tick" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${format(v)}tr</text>`;
    }
    const bars = items.map((item, i) => {
      const x = L + slot * (i + .5), last = i === items.length - 1 ? ' is-last' : '';
      const label = `Kỳ ${item.kyCuoc}: ${(options.formatter || format)(number(item.tongThu))} đ`;
      const period = /^\d{4}-\d{2}$/.test(item.kyCuoc) ? `${item.kyCuoc.slice(5)}/${item.kyCuoc.slice(2, 4)}` : item.kyCuoc;
      return `<rect class="rev-bar${last}" x="${x - width / 2}" y="${y(vals[i])}" width="${width}" height="${T + plotH - y(vals[i])}" rx="4" style="--bar-delay:${i * number(options.delay ?? 50)}ms" tabindex="0" aria-label="${escape(label)}"><title>${escape(label)}</title></rect><text class="rev-value${last}" x="${x}" y="${y(vals[i]) - 8}" text-anchor="middle">${format(vals[i])}</text><text class="rev-tick" x="${x}" y="${H - 9}" text-anchor="middle">${escape(period)}</text>`;
    }).join('');
    const points = vals.map((v, i) => `${L + slot * (i + .5)},${y(v)}`).join(' ');
    return `<svg ${attributes(options)} viewBox="0 0 ${W} ${H}" width="100%" height="100%" role="img" aria-label="Doanh thu theo kỳ, đơn vị triệu đồng; trục thu gọn từ ${format(lo)} đến ${format(hi)} triệu"><title>Doanh thu thực thu 6 tháng</title>${grid}${bars}${items.length > 1 ? `<polyline class="rev-line" points="${points}"/>` : ''}</svg>`;
  }
  function reportBars(months, paids, options = {}) {
    if (!months.length) return empty(options.emptyText);
    const values = paids.map(number), max = Math.max(...values, 1);
    const money = options.formatter || format, label = options.labelFormatter || String;
    const points = values.map((v, i) => `${(i + .5) * 1200 / months.length},${220 - v / max * 220}`);
    return `<svg class="report-trend" viewBox="0 0 1200 220" preserveAspectRatio="none" aria-hidden="true"><polyline class="rev-line" points="${points.join(' ')}" fill="none" vector-effect="non-scaling-stroke"/>${points.map(p => { const [x, y] = p.split(','); return `<circle cx="${x}" cy="${y}" r="4" vector-effect="non-scaling-stroke"/>`; }).join('')}</svg>` + months.map((m, i) => `<div class="b ${m === options.selected ? 'on' : ''} rev-bar" style="height:${values[i] / max * 100}%;--bar-delay:${Math.min(i, 5) * number(options.delay ?? 50)}ms" tabindex="0" aria-label="${escape(label(m))}: ${escape(money(values[i]))} đ" title="${escape(label(m))}: ${escape(money(values[i]))} đ"><i role="tooltip">${escape(label(m))} · ${escape(money(values[i]))} đ</i><b>${escape(m.slice(5))}</b></div>`).join('');
  }
  function meters(items, total, options = {}) {
    return items.map(([label, count, fill]) => `<div><span>${escape(label)}: <b>${number(count)}</b></span><meter ${attributes(options, `accent-color:${color(fill)}`)} min="0" max="${Math.max(1, number(total))}" value="${number(count)}" aria-label="${escape(label)}: ${number(count)} / ${number(total)}">${number(count)}</meter></div>`).join('');
  }
  function replay(root) {
    root?.querySelectorAll('.chart-enter').forEach(chart => {
      chart.classList.remove('chart-visible');
      chart.getBoundingClientRect();
      chart.dataset.chartReplay = '1';
    });
  }
  global.AppCharts = { columns, donut, revenue, reportBars, meters, legend, empty, replay, attributes };
  if (typeof document !== 'undefined') {
    if (typeof document.addEventListener !== 'function') return;
    let tooltip;
    const hide = () => { if (tooltip) tooltip.hidden = true; };
    const show = event => {
      const mark = event.target.closest?.('svg.qlt-chart [tabindex="0"]');
      if (!mark) return;
      const title = mark.querySelector('title')?.textContent;
      if (!title) return;
      if (!tooltip) { tooltip = document.createElement('div'); tooltip.className = 'chart-tooltip'; tooltip.setAttribute('role', 'tooltip'); document.body.appendChild(tooltip); }
      tooltip.textContent = title;
      tooltip.hidden = false;
      const box = mark.getBoundingClientRect();
      tooltip.style.left = `${Math.max(8, Math.min(box.left, global.innerWidth - tooltip.offsetWidth - 8))}px`;
      tooltip.style.top = `${Math.max(8, box.top - tooltip.offsetHeight - 8)}px`;
    };
    document.addEventListener('pointerover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('pointerout', hide);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
    document.addEventListener('scroll', hide, true);
  }
})(window);

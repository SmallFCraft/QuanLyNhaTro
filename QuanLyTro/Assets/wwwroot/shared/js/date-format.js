(function () {
  const labels = { date: 'Định dạng dd/MM/yyyy', 'datetime-local': 'dd/MM/yyyy, giờ và phút', month: 'Chọn tháng và năm', time: 'Chọn giờ và phút' };
  const selector = Object.keys(labels).map(type => `input[type="${type}"]`).join(',');
  const pad = n => String(n).padStart(2, '0');
  const iso = d => `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function preset(key, now = new Date()) {
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const start = new Date(end);
    if (key === '7days') start.setDate(start.getDate() - 6);
    if (key === '30days') start.setDate(start.getDate() - 29);
    if (key === 'week') start.setDate(start.getDate() - (start.getDay() + 6) % 7);
    if (key === 'month') start.setDate(1);
    return [iso(start), iso(end)];
  }
  const displayDate = value => value.split('-').reverse().join('/');
  function readDate(field, isMonth) {
    const text = field.value.trim();
    if (!text) return '';
    const pattern = isMonth ? /^\d{2}\/\d{4}$/ : /^\d{2}\/\d{2}\/\d{4}$/;
    if (!pattern.test(text)) return null;
    const value = text.split('/').reverse().join('-');
    const day = isMonth ? `${value}-01` : value;
    return !day.startsWith('0000') && iso(new Date(`${day}T12:00:00`)) === day ? value : null;
  }

  function calendar(form, drafts, isMonth, button) {
    const today = iso(new Date()).slice(0, isMonth ? 7 : 10);
    const root = document.createElement('div');
    root.className = 'date-calendar';
    root.innerHTML = `<div class="date-nav"><strong aria-live="polite"></strong></div>
      <div class="date-grid" role="group"></div>`;
    const nav = root.firstElementChild;
    const heading = nav.firstElementChild;
    const grid = root.lastElementChild;
    const step = isMonth ? 12 : 1;
    let active = 0, cursor;
    const selected = i => readDate(drafts[i].date, isMonth);
    function limits() {
      const { min, max } = drafts[active].date;
      return [min || '0001-01-01'.slice(0, today.length), max || '9999-12-31'.slice(0, today.length)];
    }
    function shift(months, days = 0) {
      const d = new Date((isMonth ? cursor + '-01' : cursor) + 'T12:00:00');
      const day = d.getDate();
      d.setMonth(d.getMonth() + months + 1, 0);
      d.setDate(Math.min(day, d.getDate()) + days);
      if (d.getFullYear() < 1) return limits()[0];
      if (d.getFullYear() > 9999) return limits()[1];
      return iso(d).slice(0, today.length);
    }
    function arrow(direction) {
      const item = button('', () => draw(shift(direction * step)), 'date-arrow');
      item.setAttribute('aria-label', (isMonth ? 'Năm ' : 'Tháng ') + (direction < 0 ? 'trước' : 'sau'));
      item.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${direction < 0 ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'}"/></svg>`;
      return item;
    }
    const prev = arrow(-1), next = arrow(1);
    nav.prepend(prev); nav.append(next);
    if (!isMonth) {
      const week = document.createElement('div');
      week.className = 'date-weekdays';
      for (const name of ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']) {
        const label = document.createElement('span');
        label.textContent = name; week.append(label);
      }
      grid.before(week);
    } else grid.classList.add('date-months');
    const jump = button(isMonth ? 'Tháng này' : 'Hôm nay', () => choose(today), 'date-today');
    if (drafts.length === 1) root.append(jump);
    form.append(root);

    function draw(value, focus = false) {
      const [min, max] = limits();
      cursor = value < min ? min : value > max ? max : value;
      const year = cursor.slice(0, 4), month = cursor.slice(0, 7);
      const prefix = isMonth ? year : month;
      heading.textContent = isMonth ? `Năm ${year}` : `Tháng ${Number(month.slice(5))} năm ${year}`;
      grid.setAttribute('aria-label', `${drafts[active].name}, ${heading.textContent}`);
      prev.disabled = prefix <= min.slice(0, prefix.length);
      next.disabled = prefix >= max.slice(0, prefix.length);
      jump.disabled = today < min || today > max;
      const first = new Date(`${month}-01T12:00:00`);
      const offset = (first.getDay() + 6) % 7;
      first.setMonth(first.getMonth() + 1, 0);
      const [start, end] = drafts.map((_, i) => selected(i));
      grid.replaceChildren();
      for (let n = 1; n <= (isMonth ? 12 : first.getDate()); n++) {
        const key = `${prefix}-${pad(n)}`;
        const cell = button(isMonth ? `Tháng ${n}` : n, () => choose(key), 'date-cell');
        if (!isMonth && n === 1) cell.style.gridColumnStart = offset + 1;
        cell.dataset.value = key;
        cell.disabled = key < min || key > max;
        cell.tabIndex = key === cursor ? 0 : -1;
        cell.setAttribute('aria-label', isMonth ? `Tháng ${n} năm ${year}` : `Ngày ${displayDate(key)}`);
        cell.setAttribute('aria-pressed', String(key === start || key === end));
        if (key === today) cell.setAttribute('aria-current', 'date');
        if (start && end && key > start && key < end) cell.classList.add('in-range');
        grid.append(cell);
      }
      if (focus) grid.querySelector('[tabindex="0"]')?.focus();
    }
    function activate(index, fallback = today, focus = false) {
      active = index;
      drafts.forEach(({ date }, i) => date.parentElement.classList.toggle('is-active', i === index));
      draw(selected(index) || fallback, focus);
    }
    function clearError({ date, time, error }) {
      error.textContent = '';
      date.removeAttribute('aria-invalid'); time?.removeAttribute('aria-invalid');
    }
    function unpress() {
      form.querySelectorAll('.date-picker-presets button').forEach(item => item.setAttribute('aria-pressed', 'false'));
    }
    function choose(key) {
      drafts[active].date.value = displayDate(key);
      clearError(drafts[active]); unpress();
      activate(drafts.length - 1, key, true);
    }
    drafts.forEach(({ date, time }, i) => {
      date.addEventListener('focus', () => activate(i, cursor));
      date.addEventListener('input', () => { clearError(drafts[i]); unpress(); activate(i, cursor); });
      time?.addEventListener('input', () => clearError(drafts[i]));
    });
    grid.addEventListener('keydown', event => {
      const width = isMonth ? 3 : 7;
      const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: width, ArrowUp: -width }[event.key];
      const page = { PageUp: -1, PageDown: 1 }[event.key];
      if (!delta && !page) return;
      event.preventDefault();
      draw(page ? shift(page * (event.shiftKey ? 12 : step)) : isMonth ? shift(delta) : shift(0, delta), true);
    });
    activate(0);
    return values => {
      unpress();
      drafts.forEach((draft, i) => {
        draft.date.value = displayDate(values[i] || '');
        if (draft.time) draft.time.value = '';
        clearError(draft);
      });
      activate(0);
    };
  }

  let activeDialog;
  function open(inputs, trigger) {
    if (inputs.some(input => input.disabled || input.readOnly) || activeDialog?.open) return;
    const previous = document.activeElement;
    const dialog = document.createElement('dialog');
    activeDialog = dialog;
    dialog.className = 'date-picker';
    dialog.setAttribute('aria-labelledby', 'date-picker-title');
    const form = document.createElement('form');
    form.noValidate = true;
    const title = document.createElement('h2');
    title.id = 'date-picker-title';
    const isMonth = inputs.length === 1 && inputs[0].type === 'month';
    title.textContent = inputs.length === 2 ? 'Chọn khoảng ngày' : isMonth ? 'Chọn kỳ cước' : 'Chọn ngày' + (inputs[0].type === 'datetime-local' ? ' và giờ' : '');
    form.append(title);
    const fields = document.createElement('div');
    fields.className = 'date-picker-fields';
    const drafts = inputs.map((input, index) => {
      const field = document.createElement('div');
      const label = document.createElement('label');
      const name = inputs.length === 2 ? (index === 0 ? 'Bắt đầu' : 'Kết thúc') : isMonth ? 'Kỳ cước' : 'Ngày';
      label.textContent = name;
      const date = document.createElement('input');
      date.type = 'text'; date.dataset.pickerDraft = 'true';
      date.placeholder = isMonth ? 'MM/yyyy' : 'dd/MM/yyyy';
      date.maxLength = date.placeholder.length; date.autocomplete = 'off';
      date.id = 'date-picker-day-' + index;
      date.value = displayDate(input.value.slice(0, 10));
      date.min = isMonth ? input.min : input.min.slice(0, 10); date.max = isMonth ? input.max : input.max.slice(0, 10);
      date.required = input.required;
      label.htmlFor = date.id;
      const error = document.createElement('p');
      error.id = 'date-picker-error-' + index;
      error.className = 'date-picker-error'; error.setAttribute('role', 'status');
      date.setAttribute('aria-describedby', error.id);
      field.append(label, date);
      let time;
      if (input.type === 'datetime-local') {
        const timeLabel = document.createElement('label');
        timeLabel.textContent = 'Giờ (24 giờ)';
        time = document.createElement('input');
        time.id = 'date-picker-time-' + index; time.type = 'text';
        time.placeholder = 'HH:mm'; time.maxLength = 5;
        time.value = input.value.split('T')[1]?.slice(0, 5) || '';
        time.pattern = '(?:[01][0-9]|2[0-3]):[0-5][0-9]';
        time.setAttribute('aria-describedby', error.id);
        timeLabel.htmlFor = time.id;
        field.append(timeLabel, time);
      }
      field.append(error); fields.append(field);
      return { name, date, time, error };
    });
    form.append(fields);
    function button(text, handler, className = '') {
      const item = document.createElement('button');
      item.type = 'button'; item.className = 'date-picker-button ' + className;
      item.textContent = text; item.addEventListener('click', handler);
      return item;
    }
    if (inputs.length === 2) {
      const shortcuts = document.createElement('div');
      shortcuts.className = 'date-picker-presets';
      for (const [key, label] of [['today', 'Hôm nay'], ['7days', '7 ngày'], ['week', 'Tuần này'], ['30days', '30 ngày'], ['month', 'Tháng này']]) {
        shortcuts.append(button(label, () => {
          setDates(preset(key));
          shortcuts.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item.textContent === label)));
        }));
      }
      form.append(shortcuts);
    }
    const setDates = calendar(form, drafts, isMonth, button);
    const footer = document.createElement('div');
    footer.className = 'date-picker-footer';
    footer.append(button('Xóa lựa chọn', () => setDates([])), button('Hủy', () => dialog.close()));
    const confirm = button('Xác nhận', () => {} , 'date-picker-confirm');
    confirm.type = 'submit'; footer.append(confirm); form.append(footer);
    form.addEventListener('submit', event => {
      event.preventDefault();
      let invalid;
      const values = drafts.map(({ date, time, error }, index) => {
        const day = readDate(date, isMonth);
        const value = day && time ? `${day}T${time.value}` : day || '';
        const probe = inputs[index].cloneNode();
        probe.value = value;
        const limit = raw => raw.split('T').map((part, i) => i ? part : displayDate(part)).join(' ');
        let message = '';
        if (day === null) message = `Nhập ${isMonth ? 'tháng' : 'ngày'} hợp lệ theo dạng ${date.placeholder}.`;
        else if (time && (day || time.value) && (!day || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time.value))) message = 'Nhập đủ ngày và giờ dạng HH:mm (00:00–23:59).';
        else if (!probe.checkValidity()) {
          if (probe.validity.valueMissing) message = isMonth ? 'Vui lòng chọn kỳ cước.' : 'Vui lòng chọn ngày.';
          else if (probe.validity.rangeUnderflow) message = `Chọn từ ${limit(probe.min)} trở đi.`;
          else if (probe.validity.rangeOverflow) message = `Chọn không quá ${limit(probe.max)}.`;
          else message = 'Giá trị không hợp lệ. Vui lòng chọn lại.';
        }
        error.textContent = message;
        const target = time && day ? time : date;
        date.setAttribute('aria-invalid', String(!!message && target === date));
        time?.setAttribute('aria-invalid', String(!!message && target === time));
        if (message && !invalid) invalid = target;
        return value;
      });
      if (!invalid && values.length === 2 && values[0] && values[1] && values[0] > values[1]) {
        drafts[1].error.textContent = 'Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.';
        drafts[1].date.setAttribute('aria-invalid', 'true'); invalid = drafts[1].date;
      }
      if (invalid) { invalid.focus(); return; }
      // Ghi cả hai đầu trước khi phát event để bộ lọc không đọc khoảng ngày dở dang.
      const changed = inputs.filter((input, index) => input.value !== values[index]);
      inputs.forEach((input, index) => { input.value = values[index]; });
      dialog.close();
      changed.forEach(input => {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); dialog.close(); }
    });
    dialog.addEventListener('close', () => { dialog.remove(); if (activeDialog === dialog) (trigger || previous)?.focus(); }, { once: true });
    dialog.append(form); document.body.append(dialog); dialog.showModal();
  }
  function syncRange(range) {
    const trigger = range.querySelector('.date-picker-trigger');
    if (!trigger) return;
    const inputs = Array.from(range.querySelectorAll('input[type="date"]'));
    const display = value => value ? value.split('-').reverse().join('/') : 'Chưa chọn';
    trigger.querySelector('span').textContent = inputs.every(input => !input.value) ? 'Chọn khoảng ngày' : inputs.map(input => display(input.value)).join(' ~ ');
    trigger.disabled = inputs.some(input => input.disabled || input.readOnly);
  }
  function enhance(input) {
    if (input.dataset.pickerDraft) return;
    if (input.type === 'time') { input.classList.add('date-picker-native'); return; }
    if (!['date', 'datetime-local', 'month'].includes(input.type)) return;
    const range = input.closest('[data-date-range]');
    const inputs = () => range ? Array.from(range.querySelectorAll('input[type="date"]')) : [input];
    const existing = range?.querySelector('.date-picker-trigger') || (input.dataset.pickerReady ? input.parentElement.querySelector('.date-picker-trigger') : null);
    if (existing) { if (range) syncRange(range); else existing.disabled = inputs().some(item => item.disabled || item.readOnly); return; }
    input.dataset.pickerReady = 'true';
    const trigger = document.createElement('button');
    trigger.type = 'button'; trigger.className = 'date-picker-trigger';
    trigger.setAttribute('aria-haspopup', 'dialog');
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>';
    trigger.append(icon);
    if (range) {
      const summary = document.createElement('span');
      trigger.append(summary); trigger.setAttribute('aria-label', 'Chọn khoảng ngày');
    } else {
      const label = input.labels?.[0]?.textContent.trim() || input.getAttribute('aria-label') || 'ngày';
      trigger.setAttribute('aria-label', 'Chọn ' + label);
      trigger.title = 'Mở bộ chọn ngày';
    }
    trigger.addEventListener('click', () => open(inputs(), trigger));
    if (range) {
      range.append(trigger); range.classList.add('date-range-ready');
      range.addEventListener('input', () => syncRange(range));
      range.addEventListener('change', () => syncRange(range));
      syncRange(range);
    } else {
      const control = document.createElement('span');
      control.className = 'date-picker-control';
      const display = document.createElement('span');
      display.className = 'date-display';
      display.setAttribute('aria-hidden', 'true');
      input.before(control); control.append(input, trigger, display);
      const placeholder = input.type === 'month' ? 'MM/yyyy' : input.type === 'date' ? 'dd/MM/yyyy' : 'dd/MM/yyyy HH:mm';
      const sync = () => {
        const [day, time] = input.value.split('T');
        display.textContent = day ? displayDate(day) + (time ? ' ' + time.slice(0, 5) : '') : placeholder;
        display.classList.toggle('is-empty', !day);
      };
      // Các bộ lọc tự gán kỳ cước bằng .value mà không phát sự kiện input.
      const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      Object.defineProperty(input, 'value', {
        configurable: true, get: native.get,
        set(value) { native.set.call(this, value); sync(); }
      });
      input.addEventListener('input', sync);
      input.addEventListener('change', sync);
      input.form?.addEventListener('reset', () => queueMicrotask(sync));
      sync();
      input.setAttribute('aria-haspopup', 'dialog');
      const pick = event => {
        if (event.type === 'keydown' && !['Enter', ' ', 'F4'].includes(event.key) && !(event.altKey && event.key === 'ArrowDown')) return;
        event.preventDefault();
        open([input], input);
      };
      input.addEventListener('click', pick);
      input.addEventListener('keydown', pick);
      trigger.disabled = input.disabled || input.readOnly;
    }
  }
  function stamp(input) {
    input.lang = 'vi-VN';
    if (!input.title) input.title = labels[input.type];
    if (input.dataset && document.createElement) enhance(input);
  }
  function stampAll(scope) {
    if (scope.matches?.(selector)) stamp(scope);
    scope.querySelectorAll(selector).forEach(stamp);
  }
  globalThis.DatePicker = { preset, open, refresh: () => document.querySelectorAll('[data-date-range]').forEach(syncRange) };
  if (document.currentScript) {
    const style = document.createElement('link');
    style.rel = 'stylesheet'; style.href = new URL('../css/date-picker.css?v=9', document.currentScript.src).href;
    document.head.append(style);
  }
  const apply = () => stampAll(document);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
  new MutationObserver(records => records.forEach(record => {
    if (record.type === 'attributes') { if (record.target.matches(selector)) stamp(record.target); }
    else record.addedNodes.forEach(node => { if (node.nodeType === 1) stampAll(node); });
  })).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'readonly'] });
})();

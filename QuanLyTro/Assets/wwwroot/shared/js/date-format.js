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
      date.type = isMonth ? 'month' : 'date'; date.lang = 'vi-VN'; date.dataset.pickerDraft = 'true';
      date.id = 'date-picker-day-' + index;
      date.value = isMonth ? input.value : input.value.slice(0, 10);
      date.min = isMonth ? input.min : input.min.slice(0, 10); date.max = isMonth ? input.max : input.max.slice(0, 10);
      date.required = input.required;
      date.addEventListener('click', () => { try { date.showPicker?.(); } catch { /* Nhập bàn phím vẫn khả dụng nếu runtime chặn popup. */ } });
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
      return { date, time, error };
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
          preset(key).forEach((value, index) => { drafts[index].date.value = value; drafts[index].error.textContent = ''; });
          shortcuts.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item.textContent === label)));
        }));
      }
      form.append(shortcuts);
    }
    const footer = document.createElement('div');
    footer.className = 'date-picker-footer';
    footer.append(button('Xóa lựa chọn', () => drafts.forEach(({ date, time, error }) => { date.value = ''; if (time) time.value = ''; error.textContent = ''; })), button('Hủy', () => dialog.close()));
    const confirm = button('Xác nhận', () => {} , 'date-picker-confirm');
    confirm.type = 'submit'; footer.append(confirm); form.append(footer);
    form.addEventListener('submit', event => {
      event.preventDefault();
      let invalid;
      const values = drafts.map(({ date, time, error }, index) => {
        const value = date.value && (time ? date.value + 'T' + time.value : date.value);
        const probe = inputs[index].cloneNode();
        probe.value = value;
        let message = '';
        if (date.validity.badInput || (time && (date.value || time.value) && (!date.value || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time.value)))) message = 'Nhập đủ ngày và giờ dạng HH:mm (00:00–23:59).';
        else if (!probe.checkValidity()) message = probe.validationMessage;
        error.textContent = message;
        date.setAttribute('aria-invalid', String(!!message));
        if (message && !invalid) invalid = time && date.value ? time : date;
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
      input.before(control); control.append(input, trigger);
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
    style.rel = 'stylesheet'; style.href = new URL('../css/date-picker.css?v=8', document.currentScript.src).href;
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

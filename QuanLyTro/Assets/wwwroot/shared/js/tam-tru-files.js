/**
 * shared/js/tam-tru-files.js — hộp thoại hồ sơ tạm trú cho khách thuê, chủ trọ và quản lý.
 * Mọi dữ liệu đi qua bridge TCP hiện có; tệp chỉ hiển thị qua blob nội bộ, không mở URL ngoài.
 */
(function (global) {
  const MAX_BYTES = 1572864;
  const MAX_FILES = 5;
  const ALLOWED = new Set(['application/pdf', 'image/jpeg', 'image/png']);
  const EXTENSIONS = /\.(pdf|jpe?g|png)$/i;

  function validateFile(file) {
    if (!file || !file.name) return 'Vui lòng chọn tệp.';
    if (file.size === 0) return 'Tệp rỗng, vui lòng chọn tệp khác.';
    if (file.size > MAX_BYTES) return 'Mỗi tệp không được vượt quá 1,5 MB.';
    if (!EXTENSIONS.test(file.name)) return 'Chỉ nhận tệp PDF, JPG hoặc PNG.';
    return '';
  }

  function fileBlob(file) {
    if (!file || !ALLOWED.has(file.loaiFile)) throw new Error('Định dạng tệp không được hỗ trợ.');
    const raw = global.atob(file.noiDungBase64 || '');
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    if (bytes.length !== Number(file.kichThuoc)) throw new Error('Tệp nhận về không đầy đủ, vui lòng thử lại.');
    return new global.Blob([bytes], { type: file.loaiFile });
  }

  function sizeText(bytes) {
    return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new global.FileReader();
      reader.onerror = () => reject(new Error('Không đọc được tệp đã chọn.'));
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.readAsDataURL(file);
    });
  }

  async function open({ taiKhoanId = null, canEdit = false } = {}) {
    const root = global.getModalRoot();
    const back = document.createElement('div');
    back.className = 'modal-back';
    const urls = [];
    let files = [];
    let busy = false;
    let loaded = false;
    let loadFailed = false;
    let viewerOpen = false;
    let viewingId = null;
    const previousFocus = document.activeElement;

    back.innerHTML = `
      <div class="modal tam-tru-modal" role="dialog" aria-modal="true" aria-labelledby="tamTruTitle" aria-describedby="tamTruHint tamTruNote">
        <header class="tam-tru-header">
          <div class="tam-tru-heading">
            <svg class="tam-tru-icon tam-tru-heading-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6M8 13h8M8 17h5"/></svg>
            <div><h2 id="tamTruTitle">Hồ sơ tạm trú</h2><p>Gửi tài liệu để chủ trọ đối chiếu.</p></div>
          </div>
          <button type="button" class="icon-btn" data-cancel aria-label="Đóng hồ sơ tạm trú"><svg class="tam-tru-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg></button>
        </header>
        <div class="tam-tru-body">
          <section class="tam-tru-documents" aria-labelledby="tamTruListTitle">
            <div class="tam-tru-section-title"><h3 id="tamTruListTitle">Tệp đã nộp</h3><span id="tamTruCount" class="tam-tru-count">0/${MAX_FILES} tệp</span></div>
            <div id="tamTruEmpty" class="tam-tru-empty" hidden>
              <svg class="tam-tru-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h6l2 2h10v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 7V5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v2"/></svg>
              <strong>Hồ sơ chưa có tệp</strong>
            </div>
            <p id="tamTruStatus" class="tam-tru-status" role="status" aria-live="polite">Đang tải hồ sơ…</p>
            <ul id="tamTruList" class="tam-tru-list"></ul>
          </section>
          ${canEdit ? `<section class="tam-tru-upload" aria-labelledby="tamTruUploadTitle">
            <h3 id="tamTruUploadTitle">Nộp tài liệu</h3>
            <p class="helper-text" id="tamTruHint">Tối đa ${MAX_FILES} tệp · mỗi tệp không quá 1,5 MB · PDF, JPG hoặc PNG.</p>
            <div class="tam-tru-picker">
              <svg class="tam-tru-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>
              <label for="tamTruInput">Chọn tệp để nộp</label>
              <input type="file" id="tamTruInput" multiple disabled aria-describedby="tamTruHint tamTruSelection tamTruError" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" />
            </div>
            <div class="tam-tru-selection-row"><p id="tamTruSelection">Chưa chọn tệp.</p><button type="button" class="btn btn-primary" data-action="upload" disabled><svg class="tam-tru-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg><span id="tamTruUploadText">Nộp tệp</span></button></div>
            <ul id="tamTruSelected" class="tam-tru-selected" aria-label="Tệp đã chọn"></ul>
          </section>` : `<p class="helper-text" id="tamTruHint">Tối đa ${MAX_FILES} tệp · mỗi tệp không quá 1,5 MB · PDF, JPG hoặc PNG.</p>`}
          <p id="tamTruError" class="tam-tru-error" role="alert" hidden></p>
          <div class="tam-tru-viewer" id="tamTruViewer" hidden>
            <button type="button" class="btn btn-outline btn-sm" data-action="close-view">Đóng xem tệp</button>
            <div id="tamTruFrame"></div>
          </div>
          <aside class="tam-tru-note"><svg class="tam-tru-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v.1"/></svg><p id="tamTruNote">Tệp gửi tại đây chỉ để chủ trọ đối chiếu; không thay thế thủ tục đăng ký tạm trú trên VNeID hoặc tại Công an cấp xã.</p></aside>
        </div>
        <footer class="tam-tru-footer"><button type="button" class="btn btn-outline" data-cancel>Đóng</button></footer>
      </div>`;
    root.appendChild(back);

    const $ = selector => back.querySelector(selector);
    const setError = message => {
      const box = $('#tamTruError');
      box.textContent = message || '';
      box.hidden = !message;
    };
    const setStatus = text => { $('#tamTruStatus').textContent = text; };

    function render() {
      const remaining = MAX_FILES - files.length;
      const selected = Array.from($('#tamTruInput')?.files || []);
      const invalid = selected.map(validateFile).find(Boolean) || (selected.length > remaining ? `Chỉ được nộp tối đa ${MAX_FILES} tệp.` : '');
      const uploadButton = $('[data-action="upload"]');
      if (uploadButton) uploadButton.disabled = busy || loadFailed || !loaded || remaining <= 0 || !selected.length || !!invalid;
      $('#tamTruCount').textContent = `${files.length}/${MAX_FILES} tệp`;
      $('#tamTruEmpty').hidden = files.length > 0 || !loaded || loadFailed;
      const selectedList = $('#tamTruSelected');
      if (selectedList) selectedList.innerHTML = selected.map(file => `<li>${esc(file.name)} <span>${esc(sizeText(file.size))}</span></li>`).join('');
      const selection = $('#tamTruSelection');
      if (selection) selection.textContent = selected.length ? `Đã chọn ${selected.length} tệp.` : 'Chưa chọn tệp.';
      const input = $('#tamTruInput');
      if (input) {
        input.disabled = busy || loadFailed || !loaded || remaining <= 0;
        input.setAttribute('aria-invalid', invalid ? 'true' : 'false');
      }
      const uploadText = $('#tamTruUploadText');
      if (uploadText) uploadText.textContent = busy ? 'Đang nộp…' : 'Nộp tệp';
      $('#tamTruStatus').textContent = loadFailed ? 'Không tải được hồ sơ tạm trú.' : !loaded ? 'Đang tải hồ sơ…' : files.length ? `Đã nộp ${files.length}/${MAX_FILES} tệp.` : canEdit ? 'Chưa có tệp nào. Chọn tệp bên dưới rồi bấm Nộp tệp để gửi chủ trọ.' : 'Chưa có tệp nào. Bạn chỉ xem được hồ sơ; người thuê tự nộp tệp bằng tài khoản người thuê.';
      const hint = $('#tamTruHint');
      if (hint) hint.textContent = `Tối đa ${MAX_FILES} tệp · còn nhận ${remaining} tệp · mỗi tệp không quá 1,5 MB · PDF, JPG hoặc PNG.`;
      $('#tamTruList').innerHTML = files.map(file => `
        <li class="tam-tru-item">
          <svg class="tam-tru-icon tam-tru-file-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8ZM14 2v6h6"/></svg>
          <div class="tam-tru-meta"><strong>${esc(file.tenFile)}</strong><span>${esc(sizeText(file.kichThuoc))} · ${esc(String(file.ngayTao || '').slice(0, 10))}</span></div>
          <div class="tam-tru-actions">
            <button type="button" class="btn btn-outline btn-sm" data-action="view" data-id="${Number(file.id)}"${busy ? ' disabled' : ''}>Xem</button>
            ${canEdit ? `<button type="button" class="btn btn-outline btn-sm" data-action="delete" data-id="${Number(file.id)}" aria-label="Xóa tệp ${esc(file.tenFile)}"${busy ? ' disabled' : ''}>Xóa</button>` : ''}
          </div>
        </li>`).join('');
    }

    async function load() {
      loadFailed = false;
      try {
        const result = await global.bridge.call('TAM_TRU_FILE_DANH_SACH', taiKhoanId ? { taiKhoanId } : {});
        files = Array.isArray(result) ? result : [];
        loaded = true;
        render();
      } catch (err) {
        files = [];
        loaded = true;
        loadFailed = true;
        render();
        setError(err.message);
      }
    }

    function closeViewer() {
      viewerOpen = false;
      viewingId = null;
      for (const url of urls.splice(0)) global.URL.revokeObjectURL(url);
      $('#tamTruFrame').replaceChildren();
      $('#tamTruViewer').hidden = true;
    }

    function showViewer(file) {
      closeViewer();
      const url = global.URL.createObjectURL(fileBlob(file));
      urls.push(url);
      viewerOpen = true;
      viewingId = Number(file.id);
      const viewer = $('#tamTruViewer');
      viewer.hidden = false;
      if (file.loaiFile === 'application/pdf') {
        const frame = document.createElement('iframe');
        frame.title = file.tenFile;
        frame.src = url;
        $('#tamTruFrame').append(frame);
      } else {
        const image = document.createElement('img');
        image.alt = file.tenFile;
        image.src = url;
        $('#tamTruFrame').append(image);
      }
      $('[data-action="close-view"]').focus();
    }

    async function upload() {
      const input = $('#tamTruInput');
      const picked = Array.from(input.files || []);
      setError('');
      if (!picked.length) { setError('Vui lòng chọn tệp cần nộp.'); return; }
      if (files.length + picked.length > MAX_FILES) { setError(`Chỉ được nộp tối đa ${MAX_FILES} tệp.`); return; }
      for (const file of picked) {
        const invalid = validateFile(file);
        if (invalid) { setError(invalid); return; }
      }
      busy = true;
      render();
      try {
        for (const file of picked) {
          setStatus(`Đang nộp ${file.name}…`);
          await global.bridge.call('TAM_TRU_FILE_NOP', { tenFile: file.name, noiDungBase64: await readBase64(file) });
        }
        input.value = '';
        await load();
        global.toast(`Đã nộp ${picked.length} tệp hồ sơ tạm trú.`, 'ok');
      } catch (err) {
        setError(err.message);
        await load();
      } finally {
        busy = false;
        render();
      }
    }

    async function remove(id) {
      const file = files.find(item => Number(item.id) === Number(id));
      if (!file) return;
      // busy trong lúc mở hộp xác nhận: chặn Escape/click của hộp thoại cha đóng cả hai.
      busy = true;
      render();
      try {
        const ok = await global.confirmDialog(`Xóa tệp “${file.tenFile}” khỏi hồ sơ tạm trú?`, 'Xóa tệp hồ sơ', 'warn');
        if (!ok) return;
        await global.bridge.call('TAM_TRU_FILE_XOA', { fileId: Number(id) });
        if (viewingId === Number(id)) closeViewer();
        await load();
        global.toast('Đã xóa tệp hồ sơ tạm trú.', 'ok');
      } catch (err) {
        setError(err.message);
      } finally {
        busy = false;
        render();
      }
    }

    function close() {
      document.removeEventListener('keydown', onKey);
      closeViewer();
      back.remove();
      if (previousFocus && previousFocus.isConnected) previousFocus.focus();
    }

    function onKey(event) {
      if (event.key === 'Escape') {
        if (busy) return;
        event.preventDefault();
        if (viewerOpen) closeViewer(); else close();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(back.querySelectorAll('button:not([disabled]), input:not([disabled])')).filter(el => el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }

    back.addEventListener('click', async event => {
      if (busy) return;
      if (event.target === back || event.target.closest('[data-cancel]')) { close(); return; }
      const button = event.target.closest('[data-action]');
      if (!button) return;
      if (button.dataset.action === 'upload') await upload();
      else if (button.dataset.action === 'delete') await remove(button.dataset.id);
      else if (button.dataset.action === 'close-view') { closeViewer(); $('[data-action="view"]')?.focus(); }
      else if (button.dataset.action === 'view') {
        busy = true;
        render();
        try {
          showViewer(await global.bridge.call('TAM_TRU_FILE_LAY', { fileId: Number(button.dataset.id) }));
        } catch (err) { setError(err.message); }
        finally { busy = false; render(); }
      }
    });
    $('#tamTruInput')?.addEventListener('change', () => {
      setError('');
      const selected = Array.from($('#tamTruInput').files || []);
      const invalid = selected.map(validateFile).find(Boolean) || (files.length + selected.length > MAX_FILES ? `Chỉ được nộp tối đa ${MAX_FILES} tệp.` : '');
      if (invalid) setError(invalid);
      render();
    });

    document.addEventListener('keydown', onKey);
    $('[data-cancel]').focus();
    await load();
    return close;
  }

  global.TamTruFiles = { validateFile, fileBlob, open, MAX_BYTES, MAX_FILES };
})(window);

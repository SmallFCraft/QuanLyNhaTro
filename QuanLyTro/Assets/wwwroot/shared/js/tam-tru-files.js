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
    let viewerOpen = false;
    let viewingId = null;
    const previousFocus = document.activeElement;

    back.innerHTML = `
      <div class="modal tam-tru-modal" role="dialog" aria-modal="true" aria-labelledby="tamTruTitle" aria-describedby="tamTruHint tamTruNote">
        <div class="modal-hdr" id="tamTruTitle">Hồ sơ tạm trú</div>
        <div class="modal-body">
          <p class="helper-text" id="tamTruHint">Tối đa ${MAX_FILES} tệp · mỗi tệp không quá 1,5 MB · PDF, JPG hoặc PNG.</p>
          <p id="tamTruStatus" role="status" aria-live="polite">Đang tải hồ sơ…</p>
          <p class="helper-text" id="tamTruNote">Tệp gửi tại đây chỉ để chủ trọ đối chiếu; không thay thế thủ tục đăng ký tạm trú trên VNeID hoặc tại Công an cấp xã.</p>
          <ul id="tamTruList" class="tam-tru-list"></ul>
          ${canEdit ? `<div class="tam-tru-upload">
            <label for="tamTruInput">Chọn tệp để nộp</label>
            <input type="file" id="tamTruInput" multiple aria-describedby="tamTruHint tamTruNote tamTruError" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" />
            <button type="button" class="btn btn-primary btn-sm" data-action="upload" disabled>Nộp tệp</button>
          </div>` : ''}
          <p id="tamTruError" class="tam-tru-error" role="alert" hidden></p>
          <div class="tam-tru-viewer" id="tamTruViewer" hidden>
            <button type="button" class="btn btn-outline btn-sm" data-action="close-view">Đóng xem tệp</button>
            <div id="tamTruFrame"></div>
          </div>
          <div class="modal-ft"><button type="button" class="btn btn-outline btn-sm" data-cancel>Đóng</button></div>
        </div>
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
      $('#tamTruList').innerHTML = files.length ? files.map(file => `
        <li class="tam-tru-item">
          <div class="tam-tru-meta"><strong>${esc(file.tenFile)}</strong>
            <span>${esc(sizeText(file.kichThuoc))} · ${esc(String(file.ngayTao || '').slice(0, 10))}</span></div>
          <div class="tam-tru-actions">
            <button type="button" class="btn btn-outline btn-sm" data-action="view" data-id="${Number(file.id)}"${busy ? ' disabled' : ''}>Xem</button>
            ${canEdit ? `<button type="button" class="btn btn-outline btn-sm" data-action="delete" data-id="${Number(file.id)}" aria-label="Xóa tệp ${esc(file.tenFile)}"${busy ? ' disabled' : ''}>Xóa</button>` : ''}
          </div>
        </li>`).join('') : '';
      const remaining = MAX_FILES - files.length;
      setStatus(files.length
        ? `Đã nộp ${files.length}/${MAX_FILES} tệp.`
        : canEdit
          ? 'Chưa có tệp nào. Chọn tệp bên dưới rồi bấm Nộp tệp để gửi chủ trọ.'
          : 'Chưa có tệp nào. Bạn chỉ xem được hồ sơ; người thuê tự nộp tệp bằng tài khoản người thuê.');
      const input = $('#tamTruInput');
      if (input) {
        const full = remaining <= 0;
        input.disabled = busy || full;
        $('[data-action="upload"]').disabled = busy || full || !input.files.length;
      }
    }

    async function load() {
      try {
        const result = await global.bridge.call('TAM_TRU_FILE_DANH_SACH', taiKhoanId ? { taiKhoanId } : {});
        files = Array.isArray(result) ? result : [];
        render();
      } catch (err) {
        files = [];
        render();
        setStatus('Không tải được hồ sơ tạm trú.');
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
      const invalid = Array.from($('#tamTruInput').files || []).map(validateFile).find(Boolean);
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

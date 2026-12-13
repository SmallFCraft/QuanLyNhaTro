(function (global) {
  'use strict';
  const MAX_BYTES = 1572864;
  const call = async (action, data = {}) => {
    if (action === 'HOP_DONG_XUAT_PDF' && global.QuanLyTroBridge?.isWebView2) {
      const response = await global.QuanLyTroBridge.invoke(action, data, 60000);
      if (!response.success) throw new Error(response.message || 'Không xuất được PDF.');
      return response.data;
    }
    return global.bridge.call(action, data);
  };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function render(template, values) {
    const missing = new Set();
    const text = String(template).replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g, (_, key) => {
      const value = String(values[key] ?? '').trim();
      if (!value) missing.add(key);
      if (/\{\{|\}\}/.test(value)) throw new Error('Thông tin thay thế không hợp lệ.');
      return value;
    });
    if (missing.size) throw new Error('Cần bổ sung: ' + [...missing].join(', '));
    return text;
  }
  function previewText(template, values) {
    return String(template).replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g, (token, key) => String(values[key] ?? '').trim() || token);
  }
  function validatePdf(file, signature) {
    if (!file || !/\.pdf$/i.test(file.name) || !file.size) throw new Error('Chọn tệp PDF có dữ liệu.');
    if (file.size > MAX_BYTES) throw new Error('Tệp không được vượt quá 1,5 MB.');
    if (!String(signature).startsWith('%PDF-')) throw new Error('Nội dung tệp không phải PDF.');
  }
  async function readPdf(file) {
    validatePdf(file, await file.slice(0, 8).text());
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được tệp.'));
      reader.onload = () => resolve({ tenFile: file.name, noiDungBase64: String(reader.result).split(',')[1] });
      reader.readAsDataURL(file);
    });
  }
  function download(file) {
    const bytes = Uint8Array.from(global.atob(file.noiDungBase64), c => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url; link.download = file.tenFile || 'hop-dong.pdf'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  const DEFAULT_TEMPLATE = `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
Độc lập - Tự do - Hạnh phúc

HỢP ĐỒNG THUÊ PHÒNG Ở
Số: {{soHopDong}}
Ngày lập: {{ngayLap}}

I. BÊN CHO THUÊ
Họ tên/tổ chức: {{chuTroHoTen}}
CCCD/giấy tờ pháp lý: {{chuTroCccd}}
Địa chỉ: {{chuTroDiaChi}}
Điện thoại: {{chuTroDienThoai}}
Đại diện ký và căn cứ ủy quyền (nếu có): {{soUyQuyen}}

II. BÊN THUÊ
Họ tên: {{khachHoTen}}
CCCD/hộ chiếu: {{khachCccd}}
Nơi đăng ký cư trú: {{khachDiaChi}}
Điện thoại: {{khachDienThoai}}

Điều 1. Phòng ở cho thuê
Phòng {{soPhong}}, địa chỉ {{diaChiPhong}}. Diện tích sử dụng: {{dienTich}} m².
Hiện trạng và trang thiết bị kèm theo: {{thietBi}}.
Mục đích sử dụng: để ở; số người theo hợp đồng: {{soNguoi}}.

Điều 2. Giá thuê, tiền cọc và dịch vụ
Giá thuê: {{giaThue}} đồng/tháng. Tiền cọc thỏa thuận: {{tienCoc}} đồng.
Điện, nước, dịch vụ và các khoản đã bao gồm trong giá thuê: {{phiDichVu}}.
Điều kiện khấu trừ, hoàn trả tiền cọc: {{hoanCoc}}.

Điều 3. Phương thức và hạn thanh toán
Phương thức: {{phuongThucThanhToan}}. Hạn thanh toán: {{hanThanhToan}}.
Hai bên xác nhận khoản tiền đã thanh toán bằng chứng từ riêng; bản hợp đồng này không tự chứng minh đã nhận tiền.

Điều 4. Thời hạn và bàn giao
Thời hạn từ {{ngayBatDau}} đến {{ngayKetThuc}}. Ngày bàn giao: {{ngayBanGiao}}.
Hiện trạng, chỉ số điện nước, chìa khóa và tài sản bàn giao được ghi trong biên bản kèm theo.

Điều 5. Sử dụng phòng ở
Bên thuê sử dụng đúng mục đích, bảo đảm vệ sinh, an toàn và phòng cháy chữa cháy; tuân thủ nội quy đã được hai bên thống nhất. Không tự ý cải tạo hoặc cho thuê lại nếu chưa được bên cho thuê đồng ý bằng văn bản.

Điều 6. Quyền và nghĩa vụ bên cho thuê
Giao phòng đúng thỏa thuận, bảo đảm quyền sử dụng ổn định; bảo trì, sửa chữa theo thỏa thuận và pháp luật. Cung cấp thông tin trung thực; thực hiện nghĩa vụ tài chính theo quy định. Có quyền yêu cầu thanh toán, bảo quản và trả phòng đúng thỏa thuận; bồi thường thiệt hại do lỗi của mình.

Điều 7. Quyền và nghĩa vụ bên thuê
Nhận và sử dụng phòng theo thỏa thuận; yêu cầu sửa chữa hư hỏng không do lỗi của mình. Thanh toán đúng hạn, bảo quản tài sản, bồi thường thiệt hại do lỗi của mình và trả phòng theo biên bản bàn giao. Phối hợp thực hiện thủ tục cư trú theo quy định.

Điều 8. Trách nhiệm do vi phạm
Bên vi phạm chịu trách nhiệm theo thỏa thuận hợp pháp và quy định pháp luật; thiệt hại, chứng cứ và nghĩa vụ khắc phục phải được xác định cụ thể. Sự kiện bất khả kháng được xử lý theo pháp luật và thông báo kịp thời cho bên còn lại.

Điều 9. Phạt vi phạm
Thỏa thuận cụ thể về vi phạm, mức phạt và bồi thường: {{phatViPham}}.

Điều 10. Chấm dứt và xử lý
Điều kiện chấm dứt, thời hạn báo trước, bàn giao và quyết toán: {{chamDut}}.
Việc đơn phương chấm dứt phải tuân thủ căn cứ và thời hạn theo pháp luật áp dụng. Hai bên lập văn bản bàn giao, xác nhận công nợ và hoàn trả tiền cọc theo thỏa thuận hợp pháp.

Điều 11. Giải quyết tranh chấp
Ưu tiên thương lượng; nếu không giải quyết được thì yêu cầu cơ quan có thẩm quyền giải quyết theo pháp luật.

Điều 12. Hiệu lực và bản lưu
Thời điểm hiệu lực: {{hieuLuc}}. Số bản và cách lưu: {{soBan}}.
Mọi thay đổi phải được hai bên thống nhất bằng văn bản. Phụ lục được ký hợp lệ là bộ phận kèm theo hợp đồng.

BÊN THUÊ                              BÊN CHO THUÊ/ĐẠI DIỆN HỢP PHÁP
(Ký, ghi rõ họ tên)                    (Ký, ghi rõ họ tên, căn cứ đại diện)

Mẫu tham khảo cho thuê phòng ở, đối chiếu Phụ lục II trong bộ văn bản hợp nhất 124/2026/VBHN-NĐ-BXD ngày 30/9/2026; không phải bản sao nguyên mẫu bắt buộc cho doanh nghiệp. Hai bên kiểm tra thông tin, thỏa thuận và phạm vi pháp luật áp dụng trước khi ký.`;
  const labels = {
    soHopDong: 'Số hợp đồng', ngayLap: 'Ngày lập', chuTroHoTen: 'Họ tên/tên bên cho thuê', chuTroCccd: 'CCCD/giấy tờ bên cho thuê', chuTroDiaChi: 'Địa chỉ bên cho thuê', chuTroDienThoai: 'Điện thoại bên cho thuê', soUyQuyen: 'Người ký/căn cứ ủy quyền (ghi Không áp dụng nếu chủ trọ ký)',
    khachHoTen: 'Họ tên bên thuê', khachCccd: 'CCCD/hộ chiếu bên thuê', khachDiaChi: 'Nơi đăng ký cư trú bên thuê', khachDienThoai: 'Điện thoại bên thuê', soPhong: 'Phòng', diaChiPhong: 'Địa chỉ phòng', dienTich: 'Diện tích sử dụng (m²)', thietBi: 'Hiện trạng và thiết bị', soNguoi: 'Số người', giaThue: 'Giá thuê (đồng/tháng)', tienCoc: 'Tiền cọc (đồng)', ngayBatDau: 'Ngày bắt đầu', ngayKetThuc: 'Ngày kết thúc', ngayBanGiao: 'Ngày bàn giao', phiDichVu: 'Điện, nước, dịch vụ, thuế/phí đã bao gồm', hoanCoc: 'Điều kiện hoàn và khấu trừ tiền cọc', phuongThucThanhToan: 'Phương thức thanh toán', hanThanhToan: 'Hạn thanh toán', phatViPham: 'Thỏa thuận phạt vi phạm', chamDut: 'Điều kiện chấm dứt và báo trước', hieuLuc: 'Thời điểm hiệu lực', soBan: 'Số bản và bên lưu'
  };
  function field(key, value = '', locked = false) {
    const type = ['ngayLap', 'ngayBatDau', 'ngayKetThuc', 'ngayBanGiao'].includes(key) ? 'date' : 'text';
    return `<label>${escape(labels[key] || key)}${locked ? ' (từ hồ sơ)' : ''}<input class="inp" type="${type}" name="${escape(key)}" value="${escape(value)}" maxlength="2000" ${key === 'hanThanhToan' ? 'placeholder="Ví dụ: Ngày 05 hằng tháng"' : ''} ${locked ? 'readonly' : ''} required></label>`;
  }
  let opening = false;
  async function open() {
    if (opening || document.querySelector('.contract-doc-modal')) return;
    const previous = document.activeElement;
    opening = true;
    let permissions;
    try { permissions = await call('PHAN_QUYEN_CUA_TOI'); }
    finally { opening = false; }
    if (document.querySelector('.contract-doc-modal')) return;
    const role = permissions.vaiTro;
    const owner = role === 'ChuTro'; const tenant = role === 'KhachThue';
    if (!['ChuTro', 'QuanLy', 'KhachThue'].includes(role)) throw new Error('Không có quyền xem tài liệu hợp đồng.');
    if (!permissions.quyen?.includes('HOP_DONG_TAI_LIEU_LAY')) throw new Error('Tài khoản chưa được cấp quyền xem tài liệu hợp đồng. Liên hệ Administrator để kiểm tra phân quyền.');
    const host = document.createElement('div'); host.className = 'modal-back contract-doc-back';
    host.innerHTML = `<section class="modal contract-doc-modal" role="dialog" aria-modal="true" aria-labelledby="cd-title"><header class="card-header"><div><h2 id="cd-title">${owner ? 'Mẫu & kho hợp đồng' : 'Tài liệu hợp đồng'}</h2><p class="helper-text">Lưu riêng từng phiên bản. Bản xuất PDF chưa phải hợp đồng đã ký.</p></div><button class="icon-btn" type="button" data-close aria-label="Đóng tài liệu hợp đồng">✕</button></header><p role="alert" data-error hidden></p><div data-content>Đang tải…</div></section>`;
    global.getModalRoot().append(host);
    const content = host.querySelector('[data-content]');
    let dirty = false, busy = false;
    function confirmDiscardDraft() {
      if (!dirty) return true;
      if (!global.confirm('Bỏ thay đổi chưa lưu?')) return false;
      dirty = false;
      return true;
    }
    function close() { if (busy || !confirmDiscardDraft()) return; host.remove(); previous?.focus(); }
    host.querySelector('[data-close]').onclick = close;
    host.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
      if (event.key === 'Tab') {
        const nodes = [...host.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]')].filter(n => !n.closest('[hidden]') && n.getClientRects().length);
        if (event.shiftKey && document.activeElement === nodes[0]) { nodes.at(-1)?.focus(); event.preventDefault(); }
        else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { nodes[0]?.focus(); event.preventDefault(); }
      }
    });
    host.querySelector('[data-close]').focus();
    async function run(fn) {
      if (busy) return; busy = true;
      host.querySelector('[data-error]').hidden = true;
      host.setAttribute('aria-busy', 'true');
      const buttons = [...content.querySelectorAll('button')].map(button => [button, button.disabled]); buttons.forEach(([button]) => button.disabled = true);
      try { await fn(); } catch (error) { const el = host.querySelector('[data-error]'); el.textContent = error.message; el.hidden = false; }
      finally { busy = false; host.removeAttribute('aria-busy'); buttons.forEach(([button, disabled]) => button.disabled = disabled); }
    }
    function onSelectionChange(select, change) {
      let value = select.value;
      select.onchange = () => {
        if (busy || !confirmDiscardDraft()) { select.value = value; return; }
        value = select.value;
        run(() => change(value));
      };
    }
    let contracts = [], sites = [], templates = [], selectedContract, selectedTemplate, documents = [], documentOffset = 0, templateOffset = 0;
    async function home() {
      content.innerHTML = `<div class="cd-toolbar cd-navigation" role="group" aria-label="Mục tài liệu hợp đồng">${owner ? '<button class="btn btn-secondary" data-mode="templates">Mẫu hợp đồng theo khu</button>' : ''}<button class="btn btn-secondary" data-mode="documents">Kho tài liệu hợp đồng</button></div><div data-panel></div>`;
      content.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
        if (busy || !confirmDiscardDraft()) return;
        run(() => b.dataset.mode === 'templates' ? templatePage() : documentPage());
      });
      if (owner) await templatePage(); else await documentPage();
    }
    const panel = () => content.querySelector('[data-panel]');
    function selectMode(mode) {
      content.querySelectorAll('[data-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
    }
    async function templatePage() {
      selectMode('templates');
      sites = await call('KHU_TRO_LAY_TAT_CA');
      panel().innerHTML = `<h3>Mẫu hợp đồng</h3><p class="helper-text">Nội dung văn bản có các biến {{tenTruong}}. Nhập tệp TXT UTF-8 để chỉnh mẫu; PDF chỉ lưu làm bản tham khảo, không tự nhận diện các ô để điền.</p><label>Khu trọ<select class="inp" data-site><option value="">Chọn khu trọ</option>${sites.map(s => `<option value="${Number(s.id)}">${escape(s.tenKhuTro || s.ten_khu_tro || s.tenKhu || s.ten_khu)}</option>`).join('')}</select></label><div data-editor></div>`;
      onSelectionChange(panel().querySelector('[data-site]'), async () => { templateOffset = 0; await editTemplate(); });
    }
    async function editTemplate() {
      const khuTroId = Number(panel().querySelector('[data-site]').value);
      const editor = panel().querySelector('[data-editor]');
      if (!khuTroId) { editor.innerHTML = ''; return; }
      templates = await call('HOP_DONG_MAU_LAY', { khuTroId, offset: templateOffset, limit: 5 });
      selectedTemplate = templates[0] || null;
      const values = selectedTemplate?.thongTinChuTro || {};
      editor.innerHTML = `<div class="cd-editor-layout"><form data-template-form><label>Tên mẫu<input class="inp" name="ten" value="${escape(selectedTemplate?.ten || 'Hợp đồng thuê phòng ở')}" maxlength="100" required></label><p class="helper-text">${selectedTemplate ? 'Đang xem phiên bản ' + Number(selectedTemplate.phienBan) + '. Lưu sẽ tạo phiên bản mới.' : 'Chưa có mẫu. Mẫu tham khảo được điền sẵn để chủ trọ rà soát.'}</p><fieldset><legend>Bên cho thuê</legend><div class="cd-fields">${['chuTroHoTen','chuTroCccd','chuTroDiaChi','chuTroDienThoai','soUyQuyen'].map(k => field(k, values[k])).join('')}</div></fieldset><label>Nhập nội dung từ TXT<input type="file" accept=".txt,text/plain" data-text-file></label><label>Nội dung mẫu<textarea class="inp cd-template" name="noiDung" maxlength="60000" required>${escape(selectedTemplate?.noiDung || DEFAULT_TEMPLATE)}</textarea></label><details><summary>Các biến hỗ trợ</summary><p class="cd-tokens">${Object.keys(labels).map(k => '{{' + k + '}}').join(' · ')}</p></details><label>PDF mẫu tham khảo (không quá 1,5 MB)<input type="file" accept=".pdf,application/pdf" data-original></label><p class="helper-text">Nguồn tham khảo: <a href="https://vanban.chinhphu.vn/?docid=219753&pageid=27160" target="_blank" rel="noopener noreferrer" title="Mở nguồn tham khảo trong trình duyệt">124/2026/VBHN-NĐ-BXD, Phụ lục II</a>. Chủ trọ kiểm tra tính phù hợp trước khi sử dụng.</p><div class="cd-form-actions"><button type="submit" class="btn btn-primary">Lưu phiên bản mẫu mới</button></div></form><aside class="cd-live-preview" aria-label="Xem trước mẫu hợp đồng"><h4>Xem trước mẫu đang sửa</h4><p class="helper-text">Cập nhật khi nhập. Biến chưa có dữ liệu được giữ nguyên; đây chưa phải bản PDF đã lưu.</p><pre class="cd-preview" data-template-preview></pre></aside></div>`;
      editor.insertAdjacentHTML('afterbegin', `<div class="cd-toolbar"><button type="button" class="btn btn-secondary" data-previous-template ${templateOffset === 0 ? 'disabled' : ''}>Mẫu mới hơn</button><button type="button" class="btn btn-secondary" data-next-template ${templates.length < 5 ? 'disabled' : ''}>Mẫu cũ hơn</button><button type="button" class="btn btn-secondary" data-template-pdf ${selectedTemplate?.coTepGoc ? '' : 'hidden'}>Tải PDF mẫu gốc</button><label>Phiên bản đang xem<select class="inp" data-history-template>${templates.map(t => `<option value="${Number(t.id)}">${escape(t.ten)} · v${Number(t.phienBan)}</option>`).join('')}</select></label></div>`);
      editor.querySelector('[data-previous-template]').onclick = () => run(async () => { if (!confirmDiscardDraft()) return; templateOffset = Math.max(0, templateOffset - 5); await editTemplate(); });
      editor.querySelector('[data-next-template]').onclick = () => run(async () => { if (!confirmDiscardDraft()) return; templateOffset += 5; await editTemplate(); });
      editor.querySelector('[data-template-pdf]')?.addEventListener('click', () => run(async () => download(await call('HOP_DONG_TAI_LIEU_TEP_TAI', { khuTroId, mauId: selectedTemplate.id }))));
      const form = editor.querySelector('form');
      const updatePreview = () => { editor.querySelector('[data-template-preview]').textContent = previewText(form.elements.noiDung.value, Object.fromEntries([...form.querySelectorAll('input[name]')].map(i => [i.name, i.value]))); };
      updatePreview();
      onSelectionChange(editor.querySelector('[data-history-template]'), value => {
        selectedTemplate = templates.find(t => Number(t.id) === Number(value));
        if (!selectedTemplate) return;
        editor.querySelector('[data-template-pdf]').hidden = !selectedTemplate.coTepGoc;
        form.elements.ten.value = selectedTemplate.ten; form.elements.noiDung.value = selectedTemplate.noiDung;
        for (const key of ['chuTroHoTen','chuTroCccd','chuTroDiaChi','chuTroDienThoai','soUyQuyen']) form.elements[key].value = selectedTemplate.thongTinChuTro?.[key] || '';
        updatePreview();
      });
      form.oninput = () => { dirty = true; updatePreview(); };
      form.querySelector('[data-text-file]').onchange = () => run(async () => {
        const file = form.querySelector('[data-text-file]').files[0]; if (!file) return;
        if (!/\.txt$/i.test(file.name) || file.size > 240000) throw new Error('Chỉ nhập TXT UTF-8 không quá 240 KB.');
        const text = await file.text(); if (text.length > 60000 || !text.trim()) throw new Error('Nội dung phải từ 1 đến 60.000 ký tự.');
        form.elements.noiDung.value = text; dirty = true; updatePreview();
      });
      form.onsubmit = event => { event.preventDefault(); if (!form.reportValidity()) return; run(async () => {
        const info = Object.fromEntries(['chuTroHoTen','chuTroCccd','chuTroDiaChi','chuTroDienThoai','soUyQuyen'].map(k => [k, form.elements[k].value.trim()]));
        const file = form.querySelector('[data-original]').files[0];
        await call('HOP_DONG_MAU_LUU', { khuTroId, ...(selectedTemplate ? { mauNguonId: selectedTemplate.id } : {}), ten: form.elements.ten.value.trim(), noiDung: form.elements.noiDung.value, thongTinChuTro: info, ...(file ? await readPdf(file) : {}) });
        dirty = false; templateOffset = 0; await editTemplate(); global.toast('Đã lưu phiên bản mẫu mới.', 'ok');
      }); };
    }
    async function documentPage() {
      selectMode('documents');
      const mine = tenant ? await call('HOP_DONG_CUA_TOI') : null;
      contracts = tenant ? (mine ? [mine] : []) : await call('HOP_DONG_LAY_TAT_CA');
      panel().innerHTML = `<h3>Kho tài liệu hợp đồng</h3><label>Hợp đồng<select class="inp" data-contract><option value="">Chọn hợp đồng</option>${contracts.map(c => `<option value="${Number(c.id)}">#${Number(c.id)} · ${escape(c.soPhong || c.phongId)} · ${escape(c.tenNguoiDaiDien || c.representativeName || '')}</option>`).join('')}</select></label><div data-compose></div><div data-documents></div>`;
      if (contracts.length === 1) panel().querySelector('[data-contract]').value = contracts[0].id;
      onSelectionChange(panel().querySelector('[data-contract]'), async () => { documentOffset = 0; await loadDocuments(); });
      if (contracts.length === 1) await loadDocuments();
    }
    async function loadDocuments() {
      const hopDongId = Number(panel().querySelector('[data-contract]').value);
      selectedContract = hopDongId;
      const list = panel().querySelector('[data-documents]'); panel().querySelector('[data-compose]').innerHTML = '';
      if (!hopDongId) { list.innerHTML = ''; return; }
      documents = await call('HOP_DONG_TAI_LIEU_LAY', { hopDongId, offset: documentOffset, limit: 5 });
      list.innerHTML = `<p class="helper-text">Bản đã lưu không đổi khi sửa mẫu hoặc hồ sơ. Tệp bản ký được tải lên để đối chiếu; hệ thống chưa xác thực chữ ký.</p>${!tenant ? '<button type="button" class="btn btn-primary" data-compose-new>Lập tài liệu từ mẫu</button>' : ''}<div class="cd-archive">${documents.map(d => `<article class="card" data-document="${Number(d.id)}"><h4>Phiên bản ${Number(d.phienBan)} · ${escape(d.ngayTao)}</h4><details><summary>Xem nội dung đã lưu</summary><pre class="cd-preview">${escape(d.noiDung)}</pre></details><div class="cd-toolbar"><button type="button" class="btn btn-secondary" data-export="${Number(d.id)}">${tenant ? 'Tải PDF' : 'Xuất PDF & lưu kho'}</button><button type="button" class="btn btn-secondary" data-print="${Number(d.id)}">In nội dung</button>${!tenant ? `<label class="cd-upload">Tải bản đã ký<input type="file" accept=".pdf,application/pdf" data-signed="${Number(d.id)}"></label>` : ''}</div><ul>${(d.tep || []).map(f => `<li><button type="button" class="btn btn-outline" data-file="${Number(f.id)}">${escape(f.loai === 'BanDaKyTaiLen' ? 'Bản ký tải lên · ' : 'PDF · ')}${escape(f.tenFile)}</button></li>`).join('')}</ul></article>`).join('') || '<p>Chưa có tài liệu được lưu cho hợp đồng này.</p>'}</div>`;
      list.insertAdjacentHTML('beforeend', `<div class="cd-toolbar"><button type="button" class="btn btn-secondary" data-newer ${documentOffset === 0 ? 'disabled' : ''}>Tài liệu mới hơn</button><button type="button" class="btn btn-secondary" data-older ${documents.length < 5 ? 'disabled' : ''}>Tài liệu cũ hơn</button></div>`);
      list.querySelector('[data-newer]').onclick = () => run(async () => { if (!confirmDiscardDraft()) return; documentOffset = Math.max(0, documentOffset - 5); await loadDocuments(); });
      list.querySelector('[data-older]').onclick = () => run(async () => { if (!confirmDiscardDraft()) return; documentOffset += 5; await loadDocuments(); });
      list.querySelector('[data-compose-new]')?.addEventListener('click', () => { if (!busy && confirmDiscardDraft()) run(compose); });
      list.querySelectorAll('[data-file]').forEach(b => b.onclick = () => run(async () => download(await call('HOP_DONG_TAI_LIEU_TEP_TAI', { hopDongId, tepId: Number(b.dataset.file) }))));
      list.querySelectorAll('[data-export]').forEach(b => b.onclick = () => run(async () => {
        const doc = documents.find(d => Number(d.id) === Number(b.dataset.export));
        const file = await call('HOP_DONG_XUAT_PDF', { noiDung: doc.noiDung, tenFile: `HopDong-${hopDongId}-v${doc.phienBan}.pdf` });
        if (!tenant) await call('HOP_DONG_TAI_LIEU_TEP_LUU', { hopDongId, taiLieuId: doc.id, loai: 'BanPdf', ...file });
        download(file); await loadDocuments();
      }));
      list.querySelectorAll('[data-print]').forEach(b => b.onclick = () => {
        const doc = documents.find(d => Number(d.id) === Number(b.dataset.print));
        const frame = document.createElement('iframe'); frame.className = 'cd-print-frame'; frame.title = 'Bản in hợp đồng';
        frame.srcdoc = '<!doctype html><meta charset="utf-8"><style>@page{size:A4;margin:20mm}body{font:12pt "Times New Roman",serif;white-space:pre-wrap;line-height:1.5;overflow-wrap:anywhere}</style><body>' + escape(doc.noiDung) + '</body>';
        frame.onload = () => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 60000); }; host.append(frame);
      });
      list.querySelectorAll('[data-signed]').forEach(input => input.onchange = () => run(async () => {
        const file = input.files[0]; if (!file) return;
        if (!global.confirm('Lưu tệp này làm bản ký tải lên? Hệ thống không xác thực chữ ký trong tệp.')) return;
        await call('HOP_DONG_TAI_LIEU_TEP_LUU', { hopDongId, taiLieuId: Number(input.dataset.signed), loai: 'BanDaKyTaiLen', ...await readPdf(file) });
        await loadDocuments();
      }));
    }
    async function compose() {
      const data = await call('HOP_DONG_TAI_LIEU_DU_LIEU', { hopDongId: selectedContract });
      templates = [];
      for (let offset = 0; ; offset += 5) { const page = await call('HOP_DONG_MAU_LAY', { khuTroId: data.khuTroId, offset, limit: 5 }); templates.push(...page); if (page.length < 5) break; }
      const box = panel().querySelector('[data-compose]');
      if (!templates.length) { box.innerHTML = '<p role="status">Chủ trọ cần lưu mẫu hợp đồng cho khu này trước.</p>'; return; }
      box.innerHTML = `<h3>Lập tài liệu</h3><label>Phiên bản mẫu<select class="inp" data-template>${templates.map(t => `<option value="${Number(t.id)}">${escape(t.ten)} · v${Number(t.phienBan)}</option>`).join('')}</select></label>
        <form class="cd-editor-layout" data-document-form>
          <div><div data-fields class="cd-fields"></div><button class="btn btn-primary" type="submit">Lưu phiên bản tài liệu</button></div><aside class="cd-live-preview" aria-label="Xem trước tài liệu hợp đồng"><h4>Xem trước tài liệu đang lập</h4><p class="helper-text">Cập nhật khi nhập. Hoàn tất các biến còn trống trước khi lưu.</p><pre class="cd-preview" data-live-document></pre></aside>
        </form>`;
      const form = box.querySelector('form');
      const values = () => Object.fromEntries([...form.querySelectorAll('input[name]')].map(i => [i.name, i.value.trim()]));
      const updatePreview = () => { form.querySelector('[data-live-document]').textContent = previewText(selectedTemplate.noiDung, values()); };
      function fill() {
        selectedTemplate = templates.find(t => Number(t.id) === Number(box.querySelector('[data-template]').value));
        const values = { ...selectedTemplate.thongTinChuTro };
        for (const [key, value] of Object.entries(data.duLieu)) if (!key.startsWith('chuTro') && key !== 'soUyQuyen' && String(value ?? '').trim()) values[key] = value;
        if (data.soUyQuyenHienTai) values.soUyQuyen = data.soUyQuyenHienTai;
        const keys = [...new Set([...selectedTemplate.noiDung.matchAll(/\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g)].map(m => m[1]))];
        form.querySelector('[data-fields]').innerHTML = keys.map(k => field(k, values[k], (!k.startsWith('chuTro') && k !== 'soUyQuyen' && Object.hasOwn(data.duLieu, k) && String(data.duLieu[k] ?? '').trim() !== '') || ((k.startsWith('chuTro') || k === 'soUyQuyen') && String(values[k] ?? '').trim() !== ''))).join('');
      }
      onSelectionChange(box.querySelector('[data-template]'), () => { fill(); updatePreview(); }); fill(); updatePreview(); form.oninput = () => { dirty = true; updatePreview(); };
      form.onsubmit = event => { event.preventDefault(); if (!form.reportValidity()) return; run(async () => {
        render(selectedTemplate.noiDung, values());
        await call('HOP_DONG_TAI_LIEU_TAO', { hopDongId: selectedContract, mauId: selectedTemplate.id, boSung: values() });
        dirty = false; documentOffset = 0; await loadDocuments(); global.toast('Đã lưu phiên bản tài liệu.', 'ok');
      }); };
    }
    await run(home);
  }
  global.ContractDocuments = { open: () => open().catch(e => global.toast(e.message, 'err')), render, previewText, validatePdf, defaultTemplate: DEFAULT_TEMPLATE };
  document.addEventListener('click', event => { if (event.target.closest('[data-contract-workspace]')) global.ContractDocuments.open(); });
})(window);

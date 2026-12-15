(() => {
  const invoke = async (action, data = {}) => {
    const result = await window.QuanLyTroBridge.invoke(action, data);
    if (!result?.success) throw new Error(result?.message || 'Không thể thực hiện.');
    return result.data;
  };
  const call = (action, data) => window.bridge ? window.bridge.call(action, data || {}) : invoke(action, data);
  const labels = { ChoDuyet: 'Chờ xác nhận lịch', DaDuyet: 'Lịch đã xác nhận', DangLam: 'Đang xem phòng', HoanThanh: 'Đã xem phòng', TuChoi: 'Lịch bị từ chối' };
  const stage = row => row.hopDongTrangThai === 'HieuLuc' ? 'Đã nhận phòng'
    : row.hopDongTrangThai === 'ChoNhanPhong' ? 'Hợp đồng chờ nhận phòng'
    : row.hopDongTrangThai === 'ChamDut' ? 'Hợp đồng đã chấm dứt'
    : row.trangThai === 'TuChoi' ? 'Lịch bị từ chối'
    : row.daXacNhan ? 'Đã xác nhận tài khoản'
    : row.daChuyenThue ? 'Chờ quản lý xác nhận CCCD'
    : row.nhuCauThue === 'KhongThue' ? 'Khách không thuê'
    : row.nhuCauThue === 'ChoPhanHoi' ? 'Chờ phản hồi'
    : labels[row.trangThai] || row.trangThai;
  let bookings = [];

  async function load() {
    const host = document.getElementById('rental-workflow');
    if (!host) return;
    const existing = window.AppTables.get(host.querySelector('tbody'));
    if (existing) return existing.refresh(true);
    const role = host.dataset.role;
    const manager = role === 'QuanLy';
    const owner = role === 'ChuTro';
    const coordinator = manager || owner;
    let delegated = false, contractActor = owner;
    host.innerHTML = '<div class="card-header"><div><h2 class="card-title">Tiếp nhận thuê phòng</h2><p class="page-subtitle">' + (owner
      ? 'Xác nhận người thuê, lập hợp đồng và theo dõi thủ tục nhận phòng.'
      : manager ? 'Phân công nhân viên dẫn xem, xác nhận người thuê và theo dõi hợp đồng.'
      : 'Chuyển yêu cầu cho quản lý khi khách đồng ý thuê phòng.') + '</p></div>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-rental="refresh">Tải lại yêu cầu</button></div>' +
      '<div class="table-wrap"><table class="data-table"><thead><tr><th>Khách / phòng</th><th>Lịch hẹn</th><th>Tiến trình</th><th>Thao tác</th></tr></thead><tbody></tbody></table></div>';
    window.AppTables.rows(host.querySelector('tbody'), {
      keys: ['hoTen', 'thoiGian', 'trangThai', ''],
      topics: ['bookings', 'schedules', 'contracts', 'permissions'],
      load: async params => {
        try {
          const result = await call('DAT_LICH_LAY', params);
          delegated = manager && (await call('KHU_TRO_UY_QUYEN_CUA_TOI').catch(() => null))?.duocUyQuyen === true;
          contractActor = owner || delegated;
          return result;
        } catch (error) {
          if (!manager) throw error;
          const sites = error.message === 'Khong tim thay du lieu hoac khong co quyen truy cap.'
            ? await call('KHU_TRO_LAY_TAT_CA').catch(() => null) : null;
          throw new Error(Array.isArray(sites) && sites.length === 0
            ? 'Tài khoản chưa được phân công khu trọ. Hãy liên hệ Chủ trọ và đăng nhập lại sau khi được phân công.'
            : 'Không tải được yêu cầu thuê phòng. Hãy thử lại; nếu vẫn lỗi, liên hệ Chủ trọ.');
        }
      },
      onData: result => { bookings = result.data; },
      language: { emptyTable: 'Chưa có yêu cầu thuê.' },
      row: row => {
    const id = Number(row.datLichId);
    let actions = '';
    const lichId = Number(row.lichId);
    if (coordinator && row.lichId && row.trangThai === 'DaDuyet') actions += `<button type="button" class="btn btn-primary" data-rental="assign" data-id="${lichId}">${row.nhanVienId ? 'Đổi nhân viên' : 'Phân công nhân viên'}</button>`;
    if (owner && row.lichId && row.trangThai === 'DaDuyet') actions += `<button type="button" class="btn btn-secondary" data-rental="start" data-id="${lichId}">Dẫn khách xem phòng</button>`;
    if (owner && row.lichId && row.trangThai === 'DangLam') actions += `<button type="button" class="btn btn-primary" data-rental="complete" data-id="${lichId}">Ghi nhận kết quả</button>`;
    if (!row.daChuyenThue && row.nhuCauThue !== 'KhongThue' && row.trangThai === 'HoanThanh' && row.datLichId && !row.hopDongId && !row.daXacNhan) actions += `<button type="button" class="btn btn-secondary" data-rental="forward" data-id="${id}">${coordinator ? 'Ghi nhận khách đồng ý thuê' : 'Khách đồng ý thuê — chuyển quản lý'}</button>`;
    if (coordinator && row.daChuyenThue && !row.daXacNhan && row.trangThai !== 'TuChoi') actions += `<button type="button" class="btn btn-primary" data-rental="confirm" data-id="${id}">Đối chiếu CCCD / tài khoản</button>`;
    if (contractActor && row.daXacNhan && !row.hopDongId && row.trangThai !== 'TuChoi') actions += `<button type="button" class="btn btn-primary" data-rental="create" data-id="${id}">Lập hợp đồng</button>`;
    const contract = contractActor && row.hopDongId ? { ...row, id: row.hopDongId, trangThai: row.hopDongTrangThai } : null;
    if (delegated && contract?.trangThai === 'HieuLuc') actions += `<button type="button" class="btn btn-secondary" data-rental="renew" data-id="${Number(contract.id)}">Gia hạn hợp đồng</button>`;
    const consent = { ChoKhachDongY: 'Chờ khách đồng ý', ChoXacNhanCoc: 'Chờ xác nhận tiền cọc', SanSangCapMa: 'Đủ điều kiện cấp mã' }[contract?.tinhTrangDongThuan];
    if (contractActor && row.hopDongTrangThai === 'ChoNhanPhong') {
      const cid = Number(row.hopDongId);
      actions += `<button type="button" class="btn btn-secondary" data-rental="terms" data-id="${cid}">Gửi lại điều khoản</button>`;
      if (Number(contract?.tienCoc) > 0 && !contract.cocDaThu) actions += `<button type="button" class="btn btn-secondary" data-rental="deposit" data-id="${cid}">Ghi nhận cọc đã thu</button>`;
      actions += `<button type="button" class="btn btn-secondary" data-rental="code" data-id="${cid}"${contract?.tinhTrangDongThuan === 'SanSangCapMa' ? '' : ' disabled'}>Cấp QR / PIN</button>`;
    }
    return `<tr><td>${esc(row.hoTen)}<br>${esc(row.soDienThoai)}${row.email ? `<br><span style="overflow-wrap:anywhere">${esc(row.email)}</span>` : ''} · ${esc(row.tenKhu)} / ${esc(row.soPhong)}<br>${esc(row.soNguoi ?? 1)} người dự kiến</td><td>${esc(fmtDate(row.thoiGian))}</td><td>${esc(consent || stage(row))}${row.nhanVienTen ? `<br>Phụ trách: ${esc(row.nhanVienTen)}` : ''}${contract?.phienBanDieuKhoan ? `<br>Điều khoản v${esc(contract.phienBanDieuKhoan)}` : ''}</td><td>${actions || '—'}</td></tr>`;
      }
    });
  }

  async function assignViewing(lichId) {
    const booking = bookings.find(row => Number(row.lichId) === lichId && row.trangThai === 'DaDuyet');
    if (!booking) throw new Error('Chỉ phân công lịch đã được lễ tân xác nhận.');
    const employees = await call('LICH_KIEM_TRA_NHAN_VIEN');
    if (!employees.length) throw new Error('Không có nhân viên khả dụng.');
    openModal({ title: 'Phân công nhân viên dẫn xem', submitLabel: 'Lưu phân công',
      description: `${booking.tenKhu || ''} / ${booking.soPhong || ''} — ${booking.hoTen || ''}`,
      fields: [{ name: 'nhanVienId', label: 'Nhân viên', type: 'select', value: booking.nhanVienId,
        options: [{ value: '', label: 'Chọn nhân viên' }, ...employees.map(employee => ({ value: String(employee.id), label: employee.hoTen }))] }],
      onSubmit: async values => {
        const nhanVienId = Number(values.nhanVienId);
        if (!Number.isSafeInteger(nhanVienId) || nhanVienId <= 0 || !employees.some(employee => Number(employee.id) === nhanVienId))
          throw new Error('Vui lòng chọn nhân viên trong danh sách.');
        await call('LICH_KIEM_TRA_GAN_NV', { lichId, nhanVienId });
        toast('Đã phân công nhân viên dẫn xem.', 'ok');
        await load();
      }
    });
  }

  function completeViewing(lichId) {
    openModal({ title: 'Ghi nhận kết quả buổi xem phòng', submitLabel: 'Lưu kết quả', fields: [
      { name: 'tuChoi', label: 'Kết quả', type: 'select', options: [
        { value: 'false', label: 'Đã xem phòng' }, { value: 'true', label: 'Từ chối khách' }
      ] },
      { name: 'ketQua', label: 'Kết quả / lý do từ chối (bắt buộc)', type: 'textarea', required: true, maxlength: 1000 }
    ], onSubmit: async values => {
      const ketQua = values.ketQua?.trim();
      const rejected = values.tuChoi === 'true';
      if (!ketQua) throw new Error('Vui lòng nhập kết quả hoặc lý do từ chối.');
      if (ketQua.length > (rejected ? 500 : 1000)) throw new Error(`Nội dung tối đa ${rejected ? 500 : 1000} ký tự.`);
      await call(rejected ? 'LICH_KIEM_TRA_TU_CHOI' : 'LICH_KIEM_TRA_HOAN_THANH',
        rejected ? { lichId, lyDo: ketQua } : { lichId, ketQua });
      await load();
    } });
  }

  async function confirm(id) {
    openModal({ title: 'Xác nhận danh tính người thuê', submitLabel: 'Xác nhận danh tính',
      description: 'Khách cần đăng ký tài khoản trước. Chỉ xác nhận sau khi đối chiếu trực tiếp CCCD với người thuê và thông tin tài khoản.',
      fields: [{ name: 'cccd', label: 'Số CCCD (12 chữ số)', required: true, minlength: 12, maxlength: 12, pattern: '[0-9]{12}', title: 'CCCD phải gồm đúng 12 chữ số.' }],
      onSubmit: async values => { await call('DAT_LICH_XAC_NHAN', { datLichId: Number(id), cccd: values.cccd }); await load(); } });
  }

  async function create(id) {
    const host = document.getElementById('rental-workflow');
    const role = host?.dataset.role;
    if (role !== 'ChuTro') {
      if (role !== 'QuanLy') throw new Error('Chỉ Chủ trọ hoặc Quản lý được ủy quyền được lập hợp đồng.');
      const delegation = await call('KHU_TRO_UY_QUYEN_CUA_TOI').catch(() => ({ duocUyQuyen: false }));
      if (!delegation.duocUyQuyen) throw new Error('Quản lý cần ủy quyền hợp đồng còn hiệu lực từ Chủ trọ.');
    }
    const rows = await call('DAT_LICH_LAY');
    const booking = rows.find(row => row.datLichId === Number(id) && row.daXacNhan && !row.hopDongId);
    if (!booking) throw new Error('Chọn yêu cầu đã được quản lý xác nhận, chưa có hợp đồng.');
    const rooms = await call('PHONG_LAY_TAT_CA');
    const room = rooms.find(row => row.id === booking.phongId);
    if (!room) throw new Error('Phòng không còn trong phạm vi quản lý.');
    const today = new Date(), end = new Date(); end.setFullYear(end.getFullYear() + 1);
    const iso = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    openModal({ title: `Lập hợp đồng — ${booking.soPhong} / ${booking.hoTen || ''}`, submitLabel: 'Gửi hợp đồng',
      description: 'Số người được lấy từ yêu cầu đặt lịch đã xác nhận để bảo đảm hợp đồng khớp với thông tin khách đã đăng ký.',
      fields: [
      { name: 'ngayBatDau', label: 'Ngày bắt đầu', type: 'date', value: iso(today), required: true, min: '1000-01-01' },
      { name: 'ngayKetThuc', label: 'Ngày kết thúc', type: 'date', value: iso(end), required: true, min: '1000-01-01' },
      { name: 'giaThue', label: 'Giá thuê (đ/tháng)', type: 'number', value: String(room.giaThue), required: true, min: 0.01, max: 9999999999.99, step: 0.01 },
      { name: 'tienCoc', label: 'Tiền cọc (đ)', type: 'number', value: '0', min: 0, max: 9999999999.99, step: 0.01 },
      { name: 'soNguoi', label: `Số người theo đặt lịch (tối đa ${room.soNguoiToiDa})`, type: 'number', value: String(booking.soNguoi ?? 1), min: 1, max: room.soNguoiToiDa, step: 1, readonly: true, required: true }
    ], onSubmit: async values => {
      if (values.ngayKetThuc <= values.ngayBatDau) throw new Error('Ngày kết thúc phải sau ngày bắt đầu.');
      const soNguoi = Number(values.soNguoi);
      if (!Number.isInteger(soNguoi) || soNguoi < 1 || soNguoi > Number(room.soNguoiToiDa)) throw new Error('Số người phải từ 1 đến sức chứa phòng.');
      const terms = 'Số người ở: ' + soNguoi + '. Giá thuê: ' + Number(values.giaThue).toLocaleString('vi-VN') + ' đồng/tháng. Tiền cọc: ' + Number(values.tienCoc || 0).toLocaleString('vi-VN') + ' đồng. Thời hạn: ' + values.ngayBatDau + ' đến ' + values.ngayKetThuc + '.';
      const contract = await call('HOP_DONG_TAO', { soNguoi, datLichId: booking.datLichId, phongId: booking.phongId, nguoiDaiDienId: booking.taiKhoanId,
        ngayBatDau: values.ngayBatDau, ngayKetThuc: values.ngayKetThuc, giaThue: Number(values.giaThue), tienCoc: Number(values.tienCoc || 0), trangThai: 'ChoNhanPhong', dieuKhoan: terms });
      await load();
      toast('Đã gửi điều khoản cho khách xác nhận. Chưa phát mã nhận phòng.', 'ok');
      if (typeof window.loadContracts === 'function') window.loadContracts();
    } });
  }

  async function renew(id) {
    if (document.getElementById('rental-workflow')?.dataset.role !== 'QuanLy' ||
        !(await call('KHU_TRO_UY_QUYEN_CUA_TOI')).duocUyQuyen) throw new Error('Cần ủy quyền hợp đồng còn hiệu lực từ Chủ trọ.');
    const contract = (await call('HOP_DONG_LAY_TAT_CA')).find(row => Number(row.id) === Number(id) && row.trangThai === 'HieuLuc');
    if (!contract) throw new Error('Hợp đồng không còn hiệu lực. Hãy tải lại.');
    const current = String(contract.ngayKetThuc).slice(0, 10);
    openModal({ title: 'Gia hạn hợp đồng', fields: [{ name: 'newEndDate', label: 'Ngày kết thúc mới', type: 'date', value: current, required: true, monthSteps: [1, 3, 6, 12] }],
      onSubmit: async values => {
        if (!values.newEndDate || values.newEndDate <= current) throw new Error('Ngày mới phải sau ngày kết thúc hiện tại.');
        await call('HOP_DONG_GIA_HAN', { hopDongId: Number(id), newEndDate: values.newEndDate });
        toast('Đã gia hạn hợp đồng.', 'ok');
        await load();
      }
    });
  }

  async function updateContract(id, deposit) {
    const contracts = await call('HOP_DONG_LAY_TAT_CA');
    const contract = contracts.find(c => Number(c.id) === id && c.trangThai === 'ChoNhanPhong');
    if (!contract) throw new Error('Hợp đồng không còn chờ nhận phòng. Vui lòng tải lại.');
    openModal({
      title: deposit ? 'Ghi nhận tiền cọc đã thu' : 'Gửi điều khoản mới',
      submitLabel: deposit ? 'Ghi nhận tiền cọc' : 'Gửi điều khoản',
      description: deposit
        ? `Tiền cọc theo hợp đồng: ${fmtMoney(contract.tienCoc)} đ. Chỉ ghi nhận khi đã thực nhận đủ tiền cọc.`
        : 'Nhập đầy đủ điều khoản mới, tối đa 10.000 ký tự. Khách cần đọc và đồng ý lại trước khi được cấp mã nhận phòng.',
      fields: deposit
        ? [{ name: 'soTien', label: 'Số tiền thực tế đã thu (đ)', type: 'number', required: true, value: String(contract.tienCoc), min: Number(contract.tienCoc), max: 9999999999.99, step: 0.01 }]
        : [{ name: 'dieuKhoan', label: 'Điều khoản mới', type: 'textarea', required: true, minlength: 1, maxlength: 10000 }],
      onSubmit: async values => {
        if (deposit) {
          const amount = Number(values.soTien);
          if (!Number.isFinite(amount) || amount < Number(contract.tienCoc)) throw new Error('Cần nhập đủ số tiền cọc thực tế đã thu.');
          await call('HOP_DONG_GHI_NHAN_COC', { hopDongId: id, soTien: amount });
        } else {
          const terms = values.dieuKhoan.trim();
          if (!terms || terms.length > 10000) throw new Error('Điều khoản phải có nội dung, tối đa 10.000 ký tự.');
          await call('HOP_DONG_CAP_NHAT_DIEU_KHOAN', { hopDongId: id, dieuKhoan: terms });
        }
        await load();
        toast(deposit ? 'Đã ghi nhận tiền cọc. Kiểm tra tiến trình trước khi cấp mã.' : 'Đã gửi điều khoản mới; khách cần đồng ý lại.', 'ok');
      }
    });
  }

  function showCode(pin, qr) {
    const root = getModalRoot();
    if (!root || typeof root.appendChild !== 'function') return alertDialog(`PIN nhận phòng: ${pin}. QR: ${qr || ''}. Giao riêng cho đúng khách đã xác nhận.`, 'Mã bàn giao riêng', 'ok');
    let image = '';
    if (qr && typeof qrcode === 'function') {
      const code = qrcode(0, 'M');
      code.addData(qr); code.make();
      image = `<img src="${esc(code.createDataURL(6, 8))}" width="220" height="220" alt="Mã QR nhận phòng">`;
    }
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="Mã bàn giao riêng">
      <div class="modal-hdr">Mã bàn giao riêng</div><div class="modal-body">
      ${image || `<p>Không tải được ảnh QR. Nhập PIN hoặc nội dung QR: ${esc(qr || '')}</p>`}
      <p>PIN nhận phòng: <strong>${esc(pin)}</strong></p>
      <p>Giao riêng cho đúng khách đã xác nhận. Mã dùng một lần, không phải mã tra cứu lịch.</p>
      <div class="modal-ft"><button type="button" class="btn btn-primary" data-close>Đóng</button></div></div></div>`;
    const previous = document.activeElement;
    const close = () => { back.remove(); document.removeEventListener('keydown', onKey); previous?.focus(); };
    const onKey = event => {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') { event.preventDefault(); back.querySelector('[data-close]').focus(); }
    };
    back.querySelector('[data-close]').addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    root.appendChild(back);
    back.querySelector('[data-close]').focus();
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-rental]');
    if (!button || button.disabled) return;
    const action = button.dataset.rental;
    const role = document.getElementById('rental-workflow')?.dataset.role;
    if (!['ChuTro', 'QuanLy'].includes(role) && action === 'assign') return;
    if (role !== 'ChuTro' && ['start', 'complete'].includes(action)) return;
    if (!['ChuTro', 'QuanLy'].includes(role) && ['create', 'deposit', 'terms', 'code'].includes(action)) return;
    button.disabled = true;
    try {
      if (role === 'QuanLy' && ['create', 'deposit', 'terms', 'code'].includes(action) &&
          !(await call('KHU_TRO_UY_QUYEN_CUA_TOI')).duocUyQuyen) throw new Error('Ủy quyền hợp đồng đã hết hiệu lực.');
      const id = Number(button.dataset.id);
      if (action === 'assign') await assignViewing(id);
      else if (action === 'forward') {
        const [message, title] = role === 'QuanLy' || role === 'ChuTro'
          ? ['Khách đã đồng ý thuê phòng này?', 'Ghi nhận khách đồng ý thuê']
          : ['Khách đã đồng ý thuê phòng này và muốn chuyển yêu cầu cho quản lý?', 'Chuyển yêu cầu thuê'];
        if (!await confirmDialog(message, title)) return;
        await call('DAT_LICH_CHUYEN_THUE', { datLichId: id }); await load();
      } else if (action === 'start') {
        await call('LICH_KIEM_TRA_NHAN_VIEC', { lichId: id }); await load();
      } else if (action === 'complete') completeViewing(id);
      else if (action === 'confirm') await confirm(id);
      else if (action === 'create') await create(id);
      else if (action === 'renew') await renew(id);
      else if (action === 'deposit' || action === 'terms') await updateContract(id, action === 'deposit');
      else if (action === 'code') { const qr = await call('HOP_DONG_SINH_QR', { hopDongId: id }); showCode(qr.maPin, qr.qrDataString); }
      else await load();
    } catch (error) { toast(error.message, 'err'); }
    finally { button.disabled = false; }
  });
  document.addEventListener('DOMContentLoaded', load);
  window.RentalWorkflow = { load, create, renew, stage };
})();

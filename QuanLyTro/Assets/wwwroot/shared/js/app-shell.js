/* Runtime chrome dùng chung (từ template glassmorphism): sidebar drawer, modal, toast,
   điều hướng data-goto / data-toast / data-scroll, nút đăng xuất. */
(function (global) {
  function showToast(msg) {
    const stack = document.getElementById('toastStack');
    if (!stack) return alert(msg);
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  function openModal(title, html) {
    document.getElementById('modalTitle').textContent = title || '';
    const modalBody = document.getElementById('modalBody');
    modalBody.innerHTML = html || '';
    if (!modalBody.dataset?.validationBound) modalBody.addEventListener?.('click', e => {
      const button = e.target.closest?.('button');
      if (!button || !button.hasAttribute('data-validate-submit') || typeof global.validateForm !== 'function') return;
      if (!global.validateForm(modalBody)) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);
    if (modalBody.dataset) modalBody.dataset.validationBound = 'true';
    document.getElementById('appModal').classList.add('open');
  }

  function closeModal() { document.getElementById('appModal').classList.remove('open'); }

  function closeAllDrawers() {
    document.querySelectorAll('.sidebar.open').forEach(s => s.classList.remove('open'));
    document.getElementById('drawerBackdrop')?.classList.remove('open');
  }

  function showScreen(id, scrollId) {
    document.querySelectorAll('.screen-view').forEach(s => s.classList.toggle('active', s.id === id));
    document.querySelectorAll('.nav-btn[data-goto], .nav-btn[data-scroll]').forEach(b =>
      b.classList.toggle('active', scrollId ? b.dataset.scroll === scrollId : b.dataset.goto === id));
  }

  document.addEventListener('click', (e) => {
    const openDrawer = e.target.closest('[data-open-drawer]');
    if (openDrawer) {
      const sb = document.getElementById(openDrawer.dataset.openDrawer);
      if (sb) { sb.classList.add('open'); document.getElementById('drawerBackdrop').classList.add('open'); }
      return;
    }
    if (e.target.closest('[data-close-drawer]')) return closeAllDrawers();
    if (e.target.id === 'drawerBackdrop') return closeAllDrawers();
    const gotoBtn = e.target.closest('[data-goto]');
    if (gotoBtn) {
      const id = gotoBtn.dataset.goto;
      if (id === 's01') {
        // Đăng xuất phải rời shell ngay, không chờ mạng: postMessage đã được xếp hàng cho host.
        global.QuanLyTroBridge.invoke('DANG_XUAT').catch(() => {});
        global.location.href = '../auth/index.html';
        return;
      }
      if (id === 's02' && typeof global.loadLandlordTab === 'function') {
        global.loadLandlordTab('dash');
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b === gotoBtn));
      } else {
        showScreen(id);
      }
      closeAllDrawers();
      return;
    }
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn && typeof global.loadLandlordTab === 'function') {
      // Tab navigation is a UI event only; do not emit a log/audit action from this handler.
      // Any server log is written only when a real TCP request is received and processed.
      global.loadLandlordTab(tabBtn.dataset.tab);
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b === tabBtn || b.dataset.tab === tabBtn.dataset.tab));
      closeAllDrawers();
      return;
    }
    const toastBtn = e.target.closest('[data-toast]');
    if (toastBtn) showToast(toastBtn.dataset.toast);
    const scrollBtn = e.target.closest('[data-scroll]');
    const target = scrollBtn && document.getElementById(scrollBtn.dataset.scroll);
    if (target) {
      const screen = target.closest('.screen-view');
      if (screen) showScreen(screen.id, target.id);
      closeAllDrawers();
      target.scrollIntoView();
      target.focus({ preventScroll: true });
    }
    if (e.target.id === 'appModal' || e.target.closest('#closeModalBtn')) closeModal();
  });

  // Viết tắt từ chữ đầu của họ và tên; chuẩn hoá NFC để chữ có dấu không bị tách tổ hợp.
  const initials = name => {
    const words = String(name ?? '').normalize('NFC').trim().split(/\s+/).filter(Boolean);
    return words.length ? Array.from(words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).join('').toUpperCase() : '?';
  };

  const periodLabel = date => `Kỳ ${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;

  // Avatar + chip kỳ ở header; gọi lại không nhân đôi. Tên lấy từ ?u= (auth.js), thiếu thì dùng tên đang hiển thị.
  function decorateUserbar() {
    const bar = document.querySelector('.userbar-right');
    const nameEl = bar?.querySelector('.user-name');
    if (!bar || !nameEl || bar.querySelector('.user-avatar')) return;
    const name = new URLSearchParams(global.location.search).get('u') || nameEl.textContent;
    if (!bar.querySelector('.period-chip')) {
      const chip = document.createElement('span');
      chip.className = 'period-chip';
      chip.textContent = periodLabel(new Date());
      bar.prepend(chip);
    }
    const avatar = document.createElement('span');
    avatar.className = 'user-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = initials(name);
    bar.insertBefore(avatar, nameEl);
  }
  function observeCharts() {
    if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
    const seen = new WeakSet();
    const observer = new IntersectionObserver(entries => {
      entries.forEach(({ target, isIntersecting }) => {
        if (!isIntersecting || target.isConnected === false) return;
        const host = target.closest('[id]');
        if (host) host.dataset.chartSeen = '1';
        target.classList.add('chart-visible');
        observer.unobserve(target);
      });
    }, { threshold: 0.35 });
    const scan = () => document.querySelectorAll('.chart-enter').forEach(chart => {
      if (seen.has(chart) && chart.dataset?.chartReplay !== '1') return;
      if (chart.dataset) delete chart.dataset.chartReplay;
      seen.add(chart);
      observer.observe(chart);
    });
    new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-chart-replay'] });
    scan();
  }
  function observeActionButtons() {
    if (typeof MutationObserver === 'undefined') return;
    const icons = [
      ['reject', /^(Xác nhận từ chối|Từ chối)/],
      ['close', /^(Hủy|Huỷ|Đóng|Đã hiểu)(\s|$)/],
      ['terminate', /^Chấm dứt/],
      ['revoke', /^Thu hồi/],
      ['delegate', /^Ủy quyền/],
      ['unlock', /^Mở khóa/],
      ['lock', /^Khóa/],
      ['key', /^Đặt lại mật khẩu/],
      ['delete', /^(Xóa|Xoá)/],
      ['invoice', /^Lưu.*lập hóa đơn/],
      ['save', /^(Lưu|Chỉ lưu)/],
      ['renew', /^Gia hạn/],
      ['payment', /^(Thu tiền|Ghi nhận (tiền )?cọc)/],
      ['result', /^Ghi nhận kết quả/],
      ['send', /^(Ghi nhận khách đồng ý thuê|Khách đồng ý thuê|Chuyển quản lý|Gửi)/],
      ['meter', /^Ghi điện nước/],
      ['edit', /^(Sửa|Cập nhật)/],
      ['warning', /^Báo sự cố/],
      ['contract', /^(Lập|Tạo) hợp đồng/],
      ['calendar', /^(Thêm vào lịch|Đặt lịch)/],
      ['add', /^(Thêm|Tạo|Lập)/],
      ['identity', /^Đối chiếu/],
      ['search', /^Tra cứu/],
      ['view', /^Xem/],
      ['undo', /^(Bỏ lọc|Hoàn tác|Reset)/],
      ['refresh', /^(Tải lại|Làm mới|Thử lại|Kiểm tra thanh toán|Đối soát)/],
      ['print', /^In /],
      ['export', /^Xuất/],
      ['download', /^Tải ảnh/],
      ['qr', /^(Cấp QR|QR chuyển khoản)/],
      ['assign', /^(Phân công|Đổi nhân viên)/],
      ['play', /^(Nhận việc|Dẫn khách|Tiếp tục theo dõi|Tiếp nhận)/],
      ['approve', /^(Duyệt|Đồng ý|Xác nhận|Hoàn tất|Tiếp nhận)/],
      ['copy', /^Sao chép/],
      ['upload', /^Nộp tệp/],
      ['camera', /^(Bật|Tắt) camera/],
      ['filter', /^Áp dụng bộ lọc/],
      ['pause', /^Tạm dừng/],
      ['folder', /^Hồ sơ tạm trú/]
    ];
    const rentalIcons = { refresh: 'refresh', assign: 'assign', start: 'play', complete: 'result', forward: 'send', confirm: 'identity', create: 'contract', renew: 'renew', terms: 'send', deposit: 'payment', code: 'qr' };
    const states = new WeakMap();
    const scan = () => document.querySelectorAll('button.btn').forEach(button => {
      if (button.closest?.('.tenant-page, .lich-actions, #formRegister, #login-form, .modal, dialog, [role="dialog"], [role="alertdialog"]') ||
          button.matches('.nav-btn, .tab, [data-tab], [data-manager-pane], [data-goto], [data-lich], [aria-selected], [role="tab"], [data-ok], [onclick*="switchTenantTab("]')) return;
      const text = button.textContent.replace(/^[+\s]+/, '').trim();
      const state = states.get(button) || { hadIcon: button.classList.contains?.('icon-btn') };
      const aria = button.getAttribute?.('aria-label');
      const label = (aria && aria !== state.aria ? aria : text) || aria || button.getAttribute?.('title') || '';
      if (label) {
        if (!aria || aria === state.aria) { button.setAttribute('aria-label', label); state.aria = label; }
        const title = button.getAttribute?.('title');
        if (!title || title === state.title) { button.setAttribute('title', label); state.title = label; }
      }
      states.set(button, state);
      const nativeIcon = button.querySelector?.('svg, i.fas, i.fa, .ms-icon');
      const icon = /Đang|…|\.\.\./.test(text) ? null : nativeIcon ? 'native' : rentalIcons[button.dataset.rental] || icons.find(([, pattern]) => pattern.test(label))?.[0];
      if (!icon || !label) {
        button.classList.remove('action-icon');
        if (!state.hadIcon) button.classList.remove('icon-btn');
        delete button.dataset.actionIcon;
        delete button.dataset.actionLabel;
        return;
      }
      button.classList.add('action-icon');
      button.classList.add('icon-btn');
      button.dataset.actionIcon = icon;
      if (button.dataset.actionLabel !== label) button.dataset.actionLabel = label;
    });
    new MutationObserver(scan).observe(document.documentElement, { childList: true, characterData: true, subtree: true });
    scan();
  }
  document.addEventListener('DOMContentLoaded', observeActionButtons);
  document.addEventListener('DOMContentLoaded', observeCharts);
  document.addEventListener('DOMContentLoaded', decorateUserbar);

  global.UIChrome = { showToast, openModal, closeModal, initials, periodLabel, decorateUserbar };
})(window);

/* Shim tương thích: JS nghiệp vụ repo cũ gọi window.bridge.call('ACTION', {...PascalCase}).
   Server mới đọc camelCase case-sensitive → dịch key đệ quy một tầng bằng bảng ánh xạ;
   action chưa có ở server (M3-M5) trả lỗi thân thiện thay vì treo. */
(function (global) {
  const KEY_MAP = {
    TenDangNhap: 'tenDangNhap', MatKhau: 'matKhau', HoTen: 'hoTen', NgaySinh: 'ngaySinh',
    Cccd: 'cccd', SoDienThoai: 'soDienThoai', QueQuan: 'queQuan', NoiLamViec: 'noiLamViec',
    KhuTroId: 'khuTroId', SoPhong: 'soPhong', GiaThue: 'giaThue', SoNguoiToiDa: 'soNguoiToiDa',
    TrangThai: 'trangThai', GhiChu: 'ghiChu', TuKhoa: 'tuKhoa', PhongId: 'phongId',
    LyDo: 'lyDo', TaiKhoanId: 'taiKhoanId', VaiTro: 'vaiTro', BienNhan: 'bienNhan',
    ThuHoi: 'thuHoi', CapQuyen: 'capQuyen'
  };
  function mapKeys(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[KEY_MAP[k] ?? k] = mapKeys(v);
    return out;
  }
  global.bridge = {
    call(action, data) {
      return global.QuanLyTroBridge.invoke(action, mapKeys(data || {})).then(res => {
        if (res.success === false) throw new Error(res.message || 'Thao tác thất bại');
        return res.data;
      }).catch(err => {
        if (String(err.message).includes('Không tìm thấy hành động'))
          throw new Error('Chức năng này hiện chưa khả dụng. Vui lòng liên hệ chủ trọ nếu cần hỗ trợ.');
        if (String(err.message).includes('NotFoundOrDenied'))
          throw new Error('Bạn không có quyền thực hiện thao tác này hoặc chức năng hiện không khả dụng. Vui lòng liên hệ chủ trọ.');
        throw err;
      });
    },
    onMessage() { /* bridge.js template đã tự lắng nghe */ }
  };
})(window);

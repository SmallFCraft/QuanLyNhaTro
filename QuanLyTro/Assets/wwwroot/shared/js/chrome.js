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
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b === tabBtn));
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

  global.UIChrome = { showToast, openModal, closeModal };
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

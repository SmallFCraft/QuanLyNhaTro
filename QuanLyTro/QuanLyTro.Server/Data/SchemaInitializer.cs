using MySqlConnector;

namespace QuanLyTro.Server.Data;

/// <summary>
/// Khởi tạo lược đồ idempotent: CREATE TABLE IF NOT EXISTS, chạy lại không mất dữ liệu.
/// 8 bảng M1+M2 theo kế hoạch 22 mục (mục IX Thiết kế dữ liệu).
/// </summary>
public sealed class SchemaInitializer
{
    private readonly Database _db;

    public SchemaInitializer(Database db) => _db = db;

    public async Task InitializeAsync()
    {
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS tai_khoan (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ten_dang_nhap VARCHAR(50) NOT NULL UNIQUE,
    mat_khau_hash VARCHAR(200) NOT NULL,
    ho_ten VARCHAR(100) NOT NULL,
    vai_tro VARCHAR(20) NOT NULL,
    khu_tro_id INT NULL,
    chuyen_mon VARCHAR(20) NULL,
    bi_khoa TINYINT NOT NULL DEFAULT 0,
    ly_do_khoa VARCHAR(200) NULL,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ngay_cap_nhat DATETIME NULL,
    CONSTRAINT CK_tk_vaitro CHECK (vai_tro IN ('Administrator','ChuTro','QuanLy','LeTan','NhanVien','KhachThue','CongAn')),
    CONSTRAINT CK_tk_khu CHECK (khu_tro_id IS NULL OR vai_tro = 'QuanLy'),
    CONSTRAINT CK_tk_mon CHECK (chuyen_mon IS NULL OR vai_tro = 'NhanVien')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        var roleCheck = await _db.ScalarT<string>(@"SELECT CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS
            WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='CK_tk_vaitro'");
        if (roleCheck is not null && !roleCheck.Contains("Administrator", StringComparison.Ordinal))
            await _db.ExecuteAsync(@"ALTER TABLE tai_khoan DROP CHECK CK_tk_vaitro,
                ADD CONSTRAINT CK_tk_vaitro CHECK (vai_tro IN ('Administrator','ChuTro','QuanLy','LeTan','NhanVien','KhachThue','CongAn'))");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS quyen_vai_tro (
    vai_tro VARCHAR(20) NOT NULL,
    hanh_dong VARCHAR(64) NOT NULL,
    PRIMARY KEY (vai_tro, hanh_dong)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS quyen_mac_dinh_da_ap_dung (
    vai_tro VARCHAR(20) NOT NULL,
    hanh_dong VARCHAR(64) NOT NULL,
    phien_ban VARCHAR(20) NOT NULL,
    da_ap_dung_luc DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (vai_tro, hanh_dong)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS quyen_vai_tro_tuy_chinh (
    vai_tro VARCHAR(20) NOT NULL PRIMARY KEY,
    ngay_cap_nhat DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS khu_tro (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ten_khu_tro VARCHAR(100) NOT NULL,
    dia_chi VARCHAR(200) NOT NULL,
    quan_ly_tai_khoan_id INT NULL,
    bi_ngung_hoat_dong TINYINT NOT NULL DEFAULT 0,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ngay_cap_nhat DATETIME NULL,
    CONSTRAINT FK_khu_ql FOREIGN KEY (quan_ly_tai_khoan_id) REFERENCES tai_khoan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS khu_tro_uy_quyen (
    id INT AUTO_INCREMENT PRIMARY KEY,
    khu_tro_id INT NOT NULL,
    quan_ly_tai_khoan_id INT NOT NULL,
    nguoi_cap_tai_khoan_id INT NOT NULL,
    so_van_ban VARCHAR(100) NOT NULL,
    ngay_bat_dau DATE NOT NULL,
    ngay_ket_thuc DATE NOT NULL,
    trang_thai VARCHAR(20) NOT NULL DEFAULT 'HieuLuc',
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ngay_cap_nhat DATETIME NULL,
    CONSTRAINT FK_uq_khu FOREIGN KEY (khu_tro_id) REFERENCES khu_tro(id),
    CONSTRAINT FK_uq_ql FOREIGN KEY (quan_ly_tai_khoan_id) REFERENCES tai_khoan(id),
    CONSTRAINT FK_uq_cap FOREIGN KEY (nguoi_cap_tai_khoan_id) REFERENCES tai_khoan(id),
    CONSTRAINT CK_uq_trangthai CHECK (trang_thai IN ('HieuLuc','ThuHoi')),
    CONSTRAINT CK_uq_date CHECK (ngay_ket_thuc >= ngay_bat_dau),
    INDEX idx_uq_khu_ql (khu_tro_id, quan_ly_tai_khoan_id, trang_thai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS phong (
    id INT AUTO_INCREMENT PRIMARY KEY,
    khu_tro_id INT NOT NULL,
    so_phong VARCHAR(20) NOT NULL,
    gia_thue DECIMAL(12,2) NOT NULL,
    so_nguoi_toi_da INT NOT NULL,
    trang_thai VARCHAR(10) NOT NULL DEFAULT 'Trong',
    mo_ta VARCHAR(500) NULL,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ngay_cap_nhat DATETIME NULL,
    UNIQUE KEY UK_phong_khu_so (khu_tro_id, so_phong),
    CONSTRAINT FK_phong_khu FOREIGN KEY (khu_tro_id) REFERENCES khu_tro(id),
    CONSTRAINT CK_phong_trangthai CHECK (trang_thai IN ('Trong','DaThue','BaoTri')),
    CONSTRAINT CK_phong_gia CHECK (gia_thue > 0),
    CONSTRAINT CK_phong_succhua CHECK (so_nguoi_toi_da > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS ho_so_khach_thue (
    tai_khoan_id INT NOT NULL PRIMARY KEY,
    cccd CHAR(12) NOT NULL UNIQUE,
    ngay_sinh DATE NOT NULL,
    so_dien_thoai VARCHAR(15) NOT NULL,
    que_quan VARCHAR(200) NOT NULL,
    noi_lam_viec VARCHAR(200) NULL,
    phong_id INT NULL,
    da_dang_ky_tam_tru TINYINT NOT NULL DEFAULT 0,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ngay_cap_nhat DATETIME NULL,
    CONSTRAINT FK_hs_tk FOREIGN KEY (tai_khoan_id) REFERENCES tai_khoan(id) ON DELETE CASCADE,
    CONSTRAINT FK_hs_phong FOREIGN KEY (phong_id) REFERENCES phong(id),
    CONSTRAINT CK_hs_cccd CHECK (CHAR_LENGTH(cccd) = 12 AND cccd REGEXP '^[0-9]+$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS ho_so_tam_tru_file (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tai_khoan_id INT NOT NULL,
    ten_file VARCHAR(160) NOT NULL,
    loai_file VARCHAR(40) NOT NULL,
    kich_thuoc INT NOT NULL,
    noi_dung LONGBLOB NOT NULL,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT FK_hsttf_tk FOREIGN KEY (tai_khoan_id) REFERENCES tai_khoan(id) ON DELETE CASCADE,
    INDEX idx_hsttf_tk (tai_khoan_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS lich_su_cu_tru (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    tai_khoan_khach_id INT NOT NULL,
    phong_id INT NOT NULL,
    khu_tro_id INT NOT NULL,
    loai_bien_dong VARCHAR(12) NOT NULL,
    ghi_chu VARCHAR(300) NULL,
    nguoi_thuc_hien_id INT NULL,
    thoi_diem DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT FK_lsct_kh FOREIGN KEY (tai_khoan_khach_id) REFERENCES tai_khoan(id),
    CONSTRAINT FK_lsct_phong FOREIGN KEY (phong_id) REFERENCES phong(id),
    CONSTRAINT FK_lsct_khu FOREIGN KEY (khu_tro_id) REFERENCES khu_tro(id),
    CONSTRAINT CK_lsct_loai CHECK (loai_bien_dong IN ('NhanPhong','ChuyenDen','ChuyenDi','TraPhong'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS cau_hinh_he_thong (
    id INT NOT NULL PRIMARY KEY,
    so_tai_khoan VARCHAR(30) NULL,
    ten_ngan_hang VARCHAR(100) NULL,
    chu_tai_khoan VARCHAR(100) NULL,
    mau_qr VARCHAR(500) NULL,
    api_token VARCHAR(200) NULL,
    ngay_cap_nhat DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // Cấu hình SMTP lưu từ trang "SMTP" của Quản trị server: có dòng id=1 là ghi đè .env.
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS cau_hinh_email (
    id INT NOT NULL PRIMARY KEY,
    host VARCHAR(255) NOT NULL,
    port INT NOT NULL,
    nguoi_dung VARCHAR(254) NOT NULL,
    mat_khau VARCHAR(500) NOT NULL,
    dia_chi_gui VARCHAR(254) NOT NULL,
    ten_gui VARCHAR(100) NOT NULL,
    ngay_cap_nhat DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // M3: hợp đồng thuê phòng
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS hop_dong (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phong_id INT NOT NULL,
    nguoi_dai_dien_id INT NOT NULL,
    ngay_bat_dau DATE NOT NULL,
    ngay_ket_thuc DATE NOT NULL,
    gia_thue DECIMAL(12,2) NOT NULL,
    tien_coc DECIMAL(12,2) NOT NULL DEFAULT 0,
    trang_thai VARCHAR(20) NOT NULL DEFAULT 'ChoNhanPhong',
    ghi_chu VARCHAR(500) NULL,
    ly_do_cham_dut VARCHAR(255) NULL,
    ngay_ban_giao_du_kien DATE NULL,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX IX_hop_dong_phong (phong_id),
    INDEX IX_hop_dong_trangthai (trang_thai),
    CONSTRAINT FK_hd_phong FOREIGN KEY (phong_id) REFERENCES phong(id),
    CONSTRAINT FK_hd_tk FOREIGN KEY (nguoi_dai_dien_id) REFERENCES tai_khoan(id),
    CONSTRAINT CK_hd_trangthai CHECK (trang_thai IN ('ChoNhanPhong','HieuLuc','HetHan','ChamDut')),
    CONSTRAINT CK_hd_ngay CHECK (ngay_ket_thuc > ngay_bat_dau)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // Điều khoản immutable theo phiên bản; consent/refusal ghi nhận nguyên trạng phiên bản khách phản hồi.
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS hop_dong_dieu_khoan (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    hop_dong_id INT NOT NULL,
    phien_ban INT NOT NULL,
    noi_dung TEXT NOT NULL,
    nguoi_gui_id INT NOT NULL,
    gui_luc DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    han_phan_hoi DATETIME NOT NULL,
    phan_hoi VARCHAR(20) NULL,
    phan_hoi_boi INT NULL,
    phan_hoi_luc DATETIME NULL,
    UNIQUE KEY UK_hd_dk_version (hop_dong_id, phien_ban),
    CONSTRAINT FK_hd_dk_hd FOREIGN KEY (hop_dong_id) REFERENCES hop_dong(id) ON DELETE CASCADE,
    CONSTRAINT FK_hd_dk_gui FOREIGN KEY (nguoi_gui_id) REFERENCES tai_khoan(id),
    CONSTRAINT FK_hd_dk_phanhoi FOREIGN KEY (phan_hoi_boi) REFERENCES tai_khoan(id),
    CONSTRAINT CK_hd_dk_phanhoi CHECK (phan_hoi IS NULL OR phan_hoi IN ('DongY','TuChoi','YeuCauSua'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS hop_dong_tien_coc (
    hop_dong_id INT NOT NULL PRIMARY KEY,
    so_tien DECIMAL(12,2) NOT NULL,
    ghi_nhan_boi INT NOT NULL,
    ghi_nhan_luc DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT FK_hd_coc_hd FOREIGN KEY (hop_dong_id) REFERENCES hop_dong(id) ON DELETE CASCADE,
    CONSTRAINT FK_hd_coc_tk FOREIGN KEY (ghi_nhan_boi) REFERENCES tai_khoan(id),
    CONSTRAINT CK_hd_coc_so_tien CHECK (so_tien >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS ma_nhan_phong (
    id INT AUTO_INCREMENT PRIMARY KEY,
    hop_dong_id INT NOT NULL,
    ma_pin_hash CHAR(64) NULL,
    ma_qr_token_hash CHAR(64) NULL,
    het_han DATE NULL,
    da_su_dung TINYINT(1) NOT NULL DEFAULT 0,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY UK_mnp_pin_hash (ma_pin_hash),
    UNIQUE KEY UK_mnp_qr_hash (ma_qr_token_hash),
    INDEX IX_mnp_hopdong (hop_dong_id),
    CONSTRAINT FK_mnp_hd FOREIGN KEY (hop_dong_id) REFERENCES hop_dong(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"SET @col_exists = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ma_nhan_phong' AND column_name='ma_pin_hash');
SET @sql = IF(@col_exists=0,
 'ALTER TABLE ma_nhan_phong ADD COLUMN ma_pin_hash CHAR(64) NULL, ADD COLUMN ma_qr_token_hash CHAR(64) NULL',
 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @col_exists = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ma_nhan_phong' AND column_name='pin');
SET @sql = IF(@col_exists>0,
 'UPDATE ma_nhan_phong SET ma_pin_hash=SHA2(pin,256), ma_qr_token_hash=SHA2(qr_data,256) WHERE ma_pin_hash IS NULL AND da_su_dung=0',
 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @col_exists = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='ma_nhan_phong' AND column_name='pin');
SET @sql = IF(@col_exists>0,
 'ALTER TABLE ma_nhan_phong DROP INDEX UK_mnp_qrdata, DROP COLUMN pin, DROP COLUMN qr_data',
 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;" );

        var legacyExpiry = await _db.ScalarT<int>(@"SELECT COUNT(*) FROM information_schema.columns
            WHERE table_schema=DATABASE() AND table_name='ma_nhan_phong' AND column_name='het_han' AND is_nullable='NO'");
        if (legacyExpiry > 0)
            await _db.ExecuteAsync("ALTER TABLE ma_nhan_phong MODIFY COLUMN het_han DATE NULL");

        // M3: phụ lục hợp đồng (gia hạn / sửa giá / thêm người / trả phòng sớm)
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS phu_luc_hop_dong (
    id INT AUTO_INCREMENT PRIMARY KEY,
    hop_dong_id INT NOT NULL,
    loai VARCHAR(20) NOT NULL,
    noi_dung VARCHAR(1000) NOT NULL,
    ngay_ap_dung DATE NULL,
    trang_thai VARCHAR(10) NOT NULL DEFAULT 'Nhap',
    CONSTRAINT FK_plhd_hd FOREIGN KEY (hop_dong_id) REFERENCES hop_dong(id),
    CONSTRAINT CK_plhd_loai CHECK (loai IN ('GiaHan','SuaGia','ThemNguoi','TraPhongSom')),
    CONSTRAINT CK_plhd_trangthai CHECK (trang_thai IN ('Nhap','HieuLuc'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS hop_dong_mau (
    id INT AUTO_INCREMENT PRIMARY KEY,
    khu_tro_id INT NOT NULL,
    ten VARCHAR(100) NOT NULL,
    phien_ban INT NOT NULL,
    noi_dung MEDIUMTEXT NOT NULL,
    thong_tin_chu_tro JSON NOT NULL,
    ten_file VARCHAR(160) NULL,
    tep_goc MEDIUMBLOB NULL,
    nguoi_tao_id INT NOT NULL,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY UK_hdm_version (khu_tro_id, phien_ban),
    FOREIGN KEY (khu_tro_id) REFERENCES khu_tro(id),
    FOREIGN KEY (nguoi_tao_id) REFERENCES tai_khoan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS hop_dong_tai_lieu (
    id INT AUTO_INCREMENT PRIMARY KEY,
    hop_dong_id INT NOT NULL,
    mau_id INT NOT NULL,
    phien_ban INT NOT NULL,
    du_lieu JSON NOT NULL,
    noi_dung MEDIUMTEXT NOT NULL,
    nguoi_tao_id INT NOT NULL,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY UK_hdtl_version (hop_dong_id, phien_ban),
    FOREIGN KEY (hop_dong_id) REFERENCES hop_dong(id),
    FOREIGN KEY (mau_id) REFERENCES hop_dong_mau(id),
    FOREIGN KEY (nguoi_tao_id) REFERENCES tai_khoan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS hop_dong_tai_lieu_tep (
    id INT AUTO_INCREMENT PRIMARY KEY,
    tai_lieu_id INT NOT NULL,
    loai VARCHAR(30) NOT NULL,
    phien_ban INT NOT NULL,
    ten_file VARCHAR(160) NOT NULL,
    noi_dung MEDIUMBLOB NOT NULL,
    nguoi_tao_id INT NOT NULL,
    ngay_tao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY UK_hdtlt_version (tai_lieu_id, loai, phien_ban),
    FOREIGN KEY (tai_lieu_id) REFERENCES hop_dong_tai_lieu(id),
    FOREIGN KEY (nguoi_tao_id) REFERENCES tai_khoan(id),
    CHECK (loai IN ('BanPdf','BanDaKyTaiLen'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // M4a: chỉ số điện nước theo (phòng, kỳ cước yyyy-MM), UPSERT trên UNIQUE KEY
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS chi_so_dien_nuoc (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phong_id INT NOT NULL,
    ky_cuoc CHAR(7) NOT NULL,
    dien_cu INT NOT NULL,
    dien_moi INT NOT NULL,
    nuoc_cu INT NOT NULL,
    nuoc_moi INT NOT NULL,
    gia_dien BIGINT NOT NULL,
    gia_nuoc BIGINT NOT NULL,
    hinh_thuc_nuoc ENUM('Khoi','Nguoi','DauNguoi') NOT NULL DEFAULT 'Khoi',
    so_nguoi_nuoc INT NULL,
    ghi_chu VARCHAR(300) NULL,
    ngay_ghi DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY UK_csdn_phong_ky (phong_id, ky_cuoc),
    CONSTRAINT FK_csdn_phong FOREIGN KEY (phong_id) REFERENCES phong(id),
    CONSTRAINT CK_csdn_dien CHECK (dien_moi >= dien_cu),
    CONSTRAINT CK_csdn_nuoc CHECK (nuoc_moi >= nuoc_cu)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // M4a: hóa đơn theo (phòng, kỳ), tiền VND nguyên (BIGINT đồng)
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS hoa_don (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phong_id INT NOT NULL,
    ky_cuoc CHAR(7) NOT NULL,
    tien_phong BIGINT NOT NULL,
    tien_dien BIGINT NOT NULL,
    tien_nuoc BIGINT NOT NULL,
    phi_khac BIGINT NOT NULL DEFAULT 0,
    tong_tien BIGINT NOT NULL,
    trang_thai ENUM('ChuaThu','DaThu') NOT NULL DEFAULT 'ChuaThu',
    ngay_dong DATETIME NULL,
    nguoi_thu_id INT NULL,
    ghi_chu VARCHAR(300) NULL,
    ma_giao_dich VARCHAR(64) NULL,
    UNIQUE KEY UK_hd_phong_ky (phong_id, ky_cuoc),
    -- Chống thu trùng khi đối soát SePay chạy lại: mỗi mã giao dịch chỉ gắn một hóa đơn (NULL nhiều dòng vẫn hợp lệ).
    UNIQUE KEY UK_hd_giao_dich (ma_giao_dich),
    CONSTRAINT FK_hoadon_phong FOREIGN KEY (phong_id) REFERENCES phong(id),
    CONSTRAINT FK_hoadon_thu FOREIGN KEY (nguoi_thu_id) REFERENCES tai_khoan(id),
    CONSTRAINT CK_hd_tong CHECK (tong_tien >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS dat_lich_xem_phong (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phong_id INT NOT NULL,
    ho_ten VARCHAR(100) NOT NULL,
    so_dien_thoai VARCHAR(15) NOT NULL,
    thoi_gian DATETIME NOT NULL,
    trang_thai ENUM('ChoDuyet','DaDuyet','TuChoi','DangLam','HoanThanh') NOT NULL DEFAULT 'ChoDuyet',
    tao_luc DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_dl_dt (thoi_gian),
    UNIQUE KEY uk_dl (phong_id, thoi_gian, so_dien_thoai),
    CONSTRAINT FK_dl_phong FOREIGN KEY (phong_id) REFERENCES phong(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS lich_kiem_tra (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phong_id INT NOT NULL,
    dat_lich_id INT NULL,
    ho_ten VARCHAR(100) NULL,
    so_dien_thoai VARCHAR(15) NULL,
    thoi_gian DATETIME NOT NULL,
    trang_thai ENUM('ChoDuyet','DaDuyet','TuChoi','DangLam','HoanThanh') NOT NULL DEFAULT 'ChoDuyet',
    nhan_vien_id INT NULL,
    ket_qua VARCHAR(1000) NULL,
    ly_do_tu_choi VARCHAR(500) NULL,
    INDEX idx_lkt_tt (trang_thai),
    INDEX idx_lkt_nv (nhan_vien_id),
    CONSTRAINT FK_lkt_phong FOREIGN KEY (phong_id) REFERENCES phong(id) ON DELETE CASCADE,
    CONSTRAINT FK_lkt_dl FOREIGN KEY (dat_lich_id) REFERENCES dat_lich_xem_phong(id) ON DELETE SET NULL,
    CONSTRAINT FK_lkt_nv FOREIGN KEY (nhan_vien_id) REFERENCES tai_khoan(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // Existing databases keep the original ENUM definition after CREATE TABLE IF NOT EXISTS.
        await _db.ExecuteAsync("ALTER TABLE dat_lich_xem_phong MODIFY trang_thai ENUM('ChoDuyet','DaDuyet','TuChoi','DangLam','HoanThanh') NOT NULL DEFAULT 'ChoDuyet'");

        foreach (var (table, column, definition) in new[]
        {
            ("dat_lich_xem_phong", "email", "VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NULL"),
            ("ho_so_khach_thue", "email", "VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NULL"),
            ("cau_hinh_he_thong", "xac_thuc_email", "TINYINT(1) NOT NULL DEFAULT 1"),
            ("dat_lich_xem_phong", "tai_khoan_id", "INT NULL"),
            ("dat_lich_xem_phong", "ma_tra_cuu_hash", "CHAR(64) NULL"),
            ("dat_lich_xem_phong", "chuyen_thue_luc", "DATETIME NULL"),
            ("dat_lich_xem_phong", "nhu_cau_thue", "ENUM('ChoPhanHoi','KhongThue') NULL"),
            ("dat_lich_xem_phong", "xac_nhan_boi", "INT NULL"),
            ("hop_dong", "dat_lich_id", "INT NULL UNIQUE"),
            ("dat_lich_xem_phong", "so_nguoi", "INT NOT NULL DEFAULT 1"),
            ("hop_dong", "so_nguoi", "INT NOT NULL DEFAULT 1"),
            ("hoa_don", "ma_giao_dich", "VARCHAR(64) NULL"),
            ("hoa_don", "phuong_thuc_thu", "ENUM('TienMat','ChuyenKhoan') NULL")
        })
        {
            var exists = await _db.ScalarT<int>(@"SELECT COUNT(*) FROM information_schema.columns
                WHERE table_schema=DATABASE() AND table_name=@table AND column_name=@column", new { table, column });
            if (exists == 0)
                await _db.ExecuteAsync($"ALTER TABLE {table} ADD COLUMN {column} {definition}");
        }

        foreach (var (table, index, definition) in new[]
        {
            ("ho_so_khach_thue", "uk_hs_email", "UNIQUE INDEX uk_hs_email (email)"),
            ("dat_lich_xem_phong", "idx_dl_email_ngay", "INDEX idx_dl_email_ngay (email, tao_luc)"),
            ("hoa_don", "uk_hd_giao_dich", "UNIQUE INDEX uk_hd_giao_dich (ma_giao_dich)")
        })
        {
            var exists = await _db.ScalarT<int>(@"SELECT COUNT(*) FROM information_schema.statistics
                WHERE table_schema=DATABASE() AND table_name=@table AND index_name=@index", new { table, index });
            if (exists == 0)
                await _db.ExecuteAsync($"ALTER TABLE {table} ADD {definition}");
        }

        foreach (var (table, column, target, constraint) in new[]
        {
            ("dat_lich_xem_phong", "tai_khoan_id", "tai_khoan", "FK_dl_tai_khoan"),
            ("dat_lich_xem_phong", "xac_nhan_boi", "tai_khoan", "FK_dl_xac_nhan"),
            ("hop_dong", "dat_lich_id", "dat_lich_xem_phong", "FK_hd_dat_lich")
        })
        {
            var exists = await _db.ScalarT<int>(@"SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
                WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=@table AND COLUMN_NAME=@column
                  AND REFERENCED_TABLE_NAME=@target", new { table, column, target });
            if (exists == 0)
                await _db.ExecuteAsync($"ALTER TABLE {table} ADD CONSTRAINT {constraint} FOREIGN KEY ({column}) REFERENCES {target}(id)");
        }

        var managerIndexes = new[]
        {
            (Table: "tai_khoan", Column: "khu_tro_id", Index: "UK_tk_khu"),
            (Table: "khu_tro", Column: "quan_ly_tai_khoan_id", Index: "UK_khu_quan_ly")
        };
        foreach (var (table, column, _) in managerIndexes)
        {
            var duplicates = await _db.ScalarT<int>($@"SELECT EXISTS(SELECT 1 FROM {table}
                WHERE {column} IS NOT NULL GROUP BY {column} HAVING COUNT(*) > 1)");
            if (duplicates != 0)
                throw new InvalidOperationException($"Phân công quản lý bị trùng tại {table}.{column}; cần Chủ trọ xử lý trước khi cập nhật ràng buộc. Không tự thay đổi phân công.");
        }
        foreach (var (table, column, index) in managerIndexes)
        {
            var exists = await _db.ScalarT<int>(@"SELECT COUNT(*) FROM information_schema.statistics
                WHERE table_schema=DATABASE() AND table_name=@table AND index_name=@index AND non_unique=0",
                new { table, index });
            if (exists == 0)
                await _db.ExecuteAsync($"ALTER TABLE {table} ADD UNIQUE INDEX {index} ({column})");
        }

        // FK tai_khoan.khu_tro_id -> khu_tro tạo sau khu_tro để thứ tự CREATE ổn định
        await _db.ExecuteAsync(@"SET @fk_exists = (SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
    WHERE table_schema = DATABASE() AND table_name = 'tai_khoan' AND column_name = 'khu_tro_id'
        AND referenced_table_name = 'khu_tro' AND referenced_column_name = 'id');
SET @sql = IF(@fk_exists = 0,
    'ALTER TABLE tai_khoan ADD CONSTRAINT FK_tk_khu FOREIGN KEY (khu_tro_id) REFERENCES khu_tro(id)',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;");

        // M4b: đề xuất chờ duyệt từ QuanLy/NhanVien/KhachThue gửi ChuTro
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS de_xuat (
    id INT AUTO_INCREMENT PRIMARY KEY,
    loai ENUM('ChamDutHopDong','SuaGia','MuaSam','SuaChuaLon','Khac') NOT NULL,
    noi_dung VARCHAR(1000) NOT NULL,
    nguoi_gui_id INT NOT NULL,
    khu_tro_id INT NULL,
    doi_tuong_id INT NULL,
    du_lieu JSON NULL,
    trang_thai ENUM('ChoDuyet','DaDuyet','TuChoi') NOT NULL DEFAULT 'ChoDuyet',
    nguoi_duyet_id INT NULL,
    phan_hoi VARCHAR(500) NULL,
    tao_luc DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT FK_dx_nguoi_gui FOREIGN KEY (nguoi_gui_id) REFERENCES tai_khoan(id),
    CONSTRAINT FK_dx_khu FOREIGN KEY (khu_tro_id) REFERENCES khu_tro(id),
    CONSTRAINT FK_dx_nguoi_duyet FOREIGN KEY (nguoi_duyet_id) REFERENCES tai_khoan(id),
    INDEX idx_dx_tt (trang_thai),
    INDEX idx_dx_khu (khu_tro_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // M4b: sự cố phòng (4 mức độ, 3 trạng thái)
        await _db.ExecuteAsync(@"CREATE TABLE IF NOT EXISTS su_co (
    id INT AUTO_INCREMENT PRIMARY KEY,
    phong_id INT NOT NULL,
    nguoi_bao_cao_id INT NOT NULL,
    muc_do ENUM('Thap','TrungBinh','Cao','KhanCap') NOT NULL DEFAULT 'TrungBinh',
    trang_thai ENUM('Moi','DangXuLy','DaXuLy') NOT NULL DEFAULT 'Moi',
    mo_ta VARCHAR(1000) NOT NULL,
    ket_qua VARCHAR(1000) NULL,
    tao_luc DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    xu_ly_xong_luc DATETIME NULL,
    CONSTRAINT FK_sc_phong FOREIGN KEY (phong_id) REFERENCES phong(id),
    CONSTRAINT FK_sc_nguoi_bao FOREIGN KEY (nguoi_bao_cao_id) REFERENCES tai_khoan(id),
    INDEX idx_sc_mucdo (muc_do),
    INDEX idx_sc_tt (trang_thai),
    INDEX idx_sc_phong (phong_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;");

        // Migration cho DB cũ: thêm cột đặc tả chấm dứt + đối tượng đề xuất nếu chưa có
        await _db.ExecuteAsync(@"SET @col_exists = (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'hop_dong' AND column_name = 'ly_do_cham_dut');
SET @sql = IF(@col_exists = 0,
    'ALTER TABLE hop_dong ADD COLUMN ly_do_cham_dut VARCHAR(255) NULL, ADD COLUMN ngay_ban_giao_du_kien DATE NULL',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;");

        await _db.ExecuteAsync(@"SET @col_exists = (SELECT COUNT(*) FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'de_xuat' AND column_name = 'doi_tuong_id');
SET @sql = IF(@col_exists = 0,
    'ALTER TABLE de_xuat ADD COLUMN doi_tuong_id INT NULL, ADD COLUMN du_lieu JSON NULL',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;");
    }
}

using QuanLyTro.Server.Data;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
[DoNotParallelize]
public class DemoSeedTests
{
    private IsolatedTestDb _isolated = null!;
    private Database _db = null!;

    [TestInitialize]
    public async Task Setup()
    {
        _isolated = new IsolatedTestDb();
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        await _db.ExecuteAsync(@"INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES
            ('chutro','not-a-login-hash','Owner','ChuTro'),
            ('quanly','not-a-login-hash','Manager','QuanLy'),
            ('letan','not-a-login-hash','Reception','LeTan'),
            ('nhanvien','not-a-login-hash','Staff','NhanVien'),
            ('100000000001','not-a-login-hash','Tenant','KhachThue');
            INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan)
            SELECT id,ten_dang_nhap,'2000-01-01','0900000000','Sample' FROM tai_khoan WHERE vai_tro='KhachThue';");
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    private async Task Seed()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "Database", "seed_demo.sql")))
            dir = dir.Parent;
        Assert.IsNotNull(dir);
        var script = await File.ReadAllTextAsync(Path.Combine(dir.FullName, "Database", "seed_demo.sql"));
        // Execute the unchanged SQL body only inside this test's fresh disposable database.
        script = script.Replace("USE quanly_nhatro;", "")
            .Replace("DELIMITER $$", "").Replace("DELIMITER ;", "").Replace("END$$", "END;");
        await _db.ExecuteAsync(script);
    }

    private Task<int> Count(string sql) => _db.ScalarT<int>(sql);

    [TestMethod]
    public async Task Seed_UsesCleanNames()
    {
        await Seed();
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM (
            SELECT ten_khu_tro AS text_value FROM khu_tro UNION ALL SELECT dia_chi FROM khu_tro
            UNION ALL SELECT so_phong FROM phong UNION ALL SELECT mo_ta FROM phong
            UNION ALL SELECT ho_ten FROM tai_khoan UNION ALL SELECT ghi_chu FROM hop_dong
            UNION ALL SELECT noi_dung FROM hop_dong_dieu_khoan UNION ALL SELECT ghi_chu FROM hoa_don
            UNION ALL SELECT mo_ta FROM su_co UNION ALL SELECT noi_dung FROM de_xuat) names
            WHERE text_value LIKE '%[Mẫu%' OR text_value LIKE '%giả lập%' OR text_value REGEXP 'mẫu[[:space:]]+v[0-9]'"));
    }

    [TestMethod]
    public async Task Seed_RecordsCashOnlyForPaidInvoices()
    {
        await Seed();
        Assert.AreEqual(26, await Count(@"SELECT COUNT(*) FROM hoa_don h
            JOIN tai_khoan t ON t.id=h.nguoi_thu_id
            WHERE h.trang_thai='DaThu' AND h.phuong_thuc_thu='TienMat' AND t.vai_tro='LeTan'
              AND h.ngay_dong IS NOT NULL AND h.ma_giao_dich IS NULL"));
        Assert.AreEqual(6, await Count(@"SELECT COUNT(*) FROM hoa_don
            WHERE trang_thai='ChuaThu' AND phuong_thuc_thu IS NULL
              AND nguoi_thu_id IS NULL AND ngay_dong IS NULL AND ma_giao_dich IS NULL"));
    }

    [TestMethod]
    public async Task Seed_StoresCompleteContactsAndMatchingBookingStates()
    {
        await Seed();
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM ho_so_khach_thue
            WHERE email IS NULL OR email NOT LIKE '%@example.test'"));
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM dat_lich_xem_phong b
            JOIN lich_kiem_tra l ON l.dat_lich_id=b.id
            WHERE b.trang_thai<>l.trang_thai OR b.email IS NULL
               OR b.so_dien_thoai NOT REGEXP '^[0-9]{9,10}$'"));
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM dat_lich_xem_phong
            WHERE trang_thai='HoanThanh' AND thoi_gian>NOW()"));
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM dat_lich_xem_phong b
            JOIN ho_so_khach_thue h ON h.tai_khoan_id=b.tai_khoan_id
            WHERE b.email<>h.email OR b.so_dien_thoai<>h.so_dien_thoai"));
    }

    [TestMethod]
    public async Task Seed_MissingConfiguredTenant_RollsBackAllRows()
    {
        await _db.ExecuteAsync("DELETE FROM ho_so_khach_thue WHERE tai_khoan_id=(SELECT id FROM tai_khoan WHERE vai_tro='KhachThue')");
        await Assert.ThrowsExceptionAsync<MySqlConnector.MySqlException>(Seed);
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM phong"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM khu_tro"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM development_seed_state"));
    }

    [TestMethod]
    public async Task Seed_RejectsLegacyDatasetWithoutDuplicatingRows()
    {
        await _db.ExecuteAsync(@"CREATE TABLE demo_seed_version (phien_ban VARCHAR(40) PRIMARY KEY);
            INSERT INTO demo_seed_version VALUES ('realistic-v1')");
        await Assert.ThrowsExceptionAsync<MySqlConnector.MySqlException>(Seed);
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM phong"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM khu_tro"));
    }

    [TestMethod]
    public async Task Seed_CreatesCoherentRental_AndRerunDoesNotRestoreUserEdits()
    {
        await Seed();
        Assert.AreEqual(11, await Count("SELECT COUNT(*) FROM tai_khoan"), "Only demo tenants cloned from the configured demo hash");
        Assert.AreEqual(2, await Count("SELECT COUNT(*) FROM khu_tro"));
        Assert.AreEqual(30, await Count("SELECT COUNT(*) FROM phong"));
        Assert.AreEqual(6, await Count(@"SELECT COUNT(*) FROM hop_dong h
            JOIN phong p ON p.id=h.phong_id
            JOIN ho_so_khach_thue t ON t.tai_khoan_id=h.nguoi_dai_dien_id AND t.phong_id=p.id
            JOIN hop_dong_dieu_khoan d ON d.hop_dong_id=h.id AND d.phan_hoi='DongY' AND d.phan_hoi_boi=t.tai_khoan_id
            JOIN hop_dong_tien_coc c ON c.hop_dong_id=h.id AND c.so_tien=h.tien_coc
            JOIN dat_lich_xem_phong b ON b.id=h.dat_lich_id AND b.tai_khoan_id=t.tai_khoan_id
            JOIN lich_kiem_tra l ON l.dat_lich_id=b.id AND l.trang_thai='HoanThanh'
            WHERE h.trang_thai='HieuLuc' AND p.trang_thai='DaThue'
            AND d.gui_luc<=d.phan_hoi_luc AND d.phan_hoi_luc<=c.ghi_nhan_luc
            AND c.ghi_nhan_luc<=h.ngay_bat_dau AND b.chuyen_thue_luc IS NOT NULL"));
        Assert.AreEqual(6, await Count("SELECT COUNT(*) FROM lich_su_cu_tru WHERE loai_bien_dong='NhanPhong'"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM ma_nhan_phong WHERE da_su_dung=0"));
        Assert.AreEqual(32, await Count(@"SELECT COUNT(*) FROM hoa_don h
            JOIN chi_so_dien_nuoc c ON c.phong_id=h.phong_id AND c.ky_cuoc=h.ky_cuoc
            JOIN hop_dong d ON d.phong_id=h.phong_id
            WHERE h.tien_phong=d.gia_thue AND h.tien_dien=(c.dien_moi-c.dien_cu)*c.gia_dien
            AND h.tien_nuoc=(c.nuoc_moi-c.nuoc_cu)*c.gia_nuoc
            AND h.tong_tien=h.tien_phong+h.tien_dien+h.tien_nuoc+h.phi_khac
            AND ((h.trang_thai='DaThu' AND h.ngay_dong IS NOT NULL AND h.nguoi_thu_id IS NOT NULL)
            OR (h.trang_thai='ChuaThu' AND h.ngay_dong IS NULL AND h.nguoi_thu_id IS NULL))"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM hoa_don WHERE tong_tien=2912000 AND trang_thai='DaThu'"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM hoa_don WHERE tong_tien=2962000 AND trang_thai='ChuaThu'"));
        Assert.AreEqual(3, await Count("SELECT COUNT(DISTINCT trang_thai) FROM de_xuat"));
        Assert.AreEqual(6, await Count("SELECT COUNT(*) FROM de_xuat"));
        Assert.AreEqual(3, await Count("SELECT COUNT(DISTINCT trang_thai) FROM su_co"));
        Assert.AreEqual(8, await Count("SELECT COUNT(*) FROM su_co"));
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM de_xuat d JOIN tai_khoan t ON t.id=d.nguoi_gui_id
            WHERE t.vai_tro<>'QuanLy' OR t.khu_tro_id<>d.khu_tro_id"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM cau_hinh_he_thong"), "Never invent a payment destination");
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM cau_hinh_email"), "Never invent SMTP settings");
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM dat_lich_xem_phong d JOIN phong p ON p.id=d.phong_id
            WHERE d.so_nguoi < 1 OR d.so_nguoi > p.so_nguoi_toi_da"));
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM hop_dong h JOIN phong p ON p.id=h.phong_id
            WHERE h.so_nguoi < 1 OR h.so_nguoi > p.so_nguoi_toi_da"));
        Assert.AreEqual(5, await Count(@"SELECT COUNT(*) FROM hop_dong h
            WHERE h.trang_thai='HieuLuc' AND
              (SELECT COUNT(*) FROM hoa_don i WHERE i.phong_id=h.phong_id AND i.trang_thai='DaThu')=5
              AND (SELECT COUNT(*) FROM hoa_don i WHERE i.phong_id=h.phong_id AND i.trang_thai='ChuaThu')=1"));
        Assert.AreEqual(1, await Count(@"SELECT COUNT(*) FROM hop_dong h JOIN phong p ON p.id=h.phong_id
            JOIN ho_so_khach_thue t ON t.tai_khoan_id=h.nguoi_dai_dien_id
            JOIN hop_dong_dieu_khoan d ON d.hop_dong_id=h.id
            WHERE h.trang_thai='ChoNhanPhong' AND h.so_nguoi=2 AND p.trang_thai='Trong' AND t.phong_id IS NULL
              AND d.phan_hoi IS NULL AND d.han_phan_hoi>NOW() AND h.ngay_bat_dau>CURDATE()
              AND NOT EXISTS (SELECT 1 FROM hoa_don i WHERE i.phong_id=p.id)"));
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM hoa_don WHERE ngay_dong>NOW() OR
              STR_TO_DATE(CONCAT(ky_cuoc,'-01'),'%Y-%m-%d') >= CURDATE() - INTERVAL (DAYOFMONTH(CURDATE())-1) DAY"));
        Assert.AreEqual(5, await Count("SELECT COUNT(*) FROM ho_so_khach_thue h JOIN hop_dong d ON d.nguoi_dai_dien_id=h.tai_khoan_id AND d.phong_id=h.phong_id WHERE h.cccd LIKE '9%'"));
        Assert.AreEqual(0, await Count(@"SELECT COUNT(*) FROM chi_so_dien_nuoc c JOIN chi_so_dien_nuoc n
              ON n.phong_id=c.phong_id AND n.ky_cuoc=DATE_FORMAT(STR_TO_DATE(CONCAT(c.ky_cuoc,'-01'),'%Y-%m-%d') + INTERVAL 1 MONTH,'%Y-%m')
            WHERE n.dien_cu<>c.dien_moi OR n.nuoc_cu<>c.nuoc_moi"));
        await _db.ExecuteAsync(@"UPDATE su_co SET trang_thai='DaXuLy',ket_qua='User resolved',xu_ly_xong_luc=NOW() WHERE trang_thai='Moi' AND phong_id IN (SELECT id FROM phong WHERE so_phong='201');
            UPDATE phong p JOIN tai_khoan t ON t.khu_tro_id=p.khu_tro_id
            SET p.gia_thue=3100000 WHERE p.so_phong='102' AND t.vai_tro='QuanLy';");
        await Seed();
        Assert.AreEqual(30, await Count("SELECT COUNT(*) FROM phong"));
        Assert.AreEqual(7, await Count("SELECT COUNT(*) FROM hop_dong"));
        Assert.AreEqual(32, await Count("SELECT COUNT(*) FROM hoa_don"));
        Assert.AreEqual(12, await Count("SELECT COUNT(*) FROM dat_lich_xem_phong"));
        Assert.AreEqual(12, await Count("SELECT COUNT(*) FROM lich_kiem_tra"));
        Assert.AreEqual(8, await Count("SELECT COUNT(*) FROM su_co"));
        Assert.AreEqual(6, await Count("SELECT COUNT(*) FROM de_xuat"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM su_co WHERE ket_qua='User resolved'"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM phong WHERE so_phong='102' AND gia_thue=3100000"));
    }

    [TestMethod]
    public async Task Seed_PreservesManagerSiteAndOccupiedTenant_RepairsOnlyMissingReverseLink()
    {
        await _db.ExecuteAsync(@"INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Existing site','Existing address');
            UPDATE tai_khoan SET khu_tro_id=LAST_INSERT_ID() WHERE vai_tro='QuanLy';
            INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da,trang_thai) VALUES (1,'001',1900000,2,'DaThue');
            UPDATE ho_so_khach_thue SET phong_id=LAST_INSERT_ID();
            INSERT INTO hop_dong (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,trang_thai,ghi_chu)
            SELECT phong_id,tai_khoan_id,'2026-01-01','2028-01-01',1900000,'HieuLuc','Existing contract' FROM ho_so_khach_thue;");
        await Seed();
        Assert.AreEqual(1, await Count(@"SELECT COUNT(*) FROM khu_tro k JOIN tai_khoan t ON t.id=k.quan_ly_tai_khoan_id
            WHERE k.id=1 AND t.khu_tro_id=1 AND k.ten_khu_tro='Existing site' AND k.dia_chi='Existing address'"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM hop_dong WHERE ghi_chu='Existing contract'"));
        Assert.AreEqual(7, await Count("SELECT COUNT(*) FROM hop_dong"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM ho_so_khach_thue WHERE phong_id=1"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM hoa_don WHERE phong_id=1"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM phong WHERE id=1 AND gia_thue=1900000 AND trang_thai='DaThue'"));
        Assert.AreEqual(6, await Count("SELECT COUNT(*) FROM de_xuat WHERE khu_tro_id=1"));
        await Seed();
        Assert.AreEqual(31, await Count("SELECT COUNT(*) FROM phong"));
    }

    [TestMethod]
    public async Task Seed_ExistingRoomNumber_RollsBackWithoutOverwriting()
    {
        await _db.ExecuteAsync(@"INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Existing','Existing');
            UPDATE tai_khoan SET khu_tro_id=LAST_INSERT_ID() WHERE vai_tro='QuanLy';
            INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da,trang_thai)
            VALUES (1,'101',1900000,2,'DaThue')");
        await Assert.ThrowsExceptionAsync<MySqlConnector.MySqlException>(Seed);
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM phong WHERE gia_thue=1900000 AND trang_thai='DaThue'"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM khu_tro"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM development_seed_state"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM tai_khoan WHERE vai_tro='QuanLy' AND khu_tro_id IS NULL"));
    }

    [TestMethod]
    public async Task Seed_ConflictingManagerAssignment_RollsBackWithoutReplacingAnyone()
    {
        await _db.ExecuteAsync("ALTER TABLE tai_khoan ADD INDEX qa_seed_site_fk (khu_tro_id), DROP INDEX UK_tk_khu");
        await _db.ExecuteAsync(@"INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Existing','Existing');
            INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id)
            VALUES ('existing-manager','not-a-login-hash','Other manager','QuanLy',1);
            UPDATE khu_tro SET quan_ly_tai_khoan_id=LAST_INSERT_ID() WHERE id=1;
            UPDATE tai_khoan SET khu_tro_id=1 WHERE ten_dang_nhap='quanly';");
        await Assert.ThrowsExceptionAsync<MySqlConnector.MySqlException>(Seed);
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM khu_tro"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM phong"));
        Assert.AreEqual(1, await Count(@"SELECT COUNT(*) FROM khu_tro k JOIN tai_khoan t ON t.id=k.quan_ly_tai_khoan_id
            WHERE t.ten_dang_nhap='existing-manager' AND t.khu_tro_id=k.id"));
    }

    [TestMethod]
    public async Task Seed_LateInsertFailure_RollsBackAllBusinessRows()
    {
        await _db.ExecuteAsync(@"CREATE TRIGGER reject_demo_proposal BEFORE INSERT ON de_xuat FOR EACH ROW
            BEGIN
                IF NEW.noi_dung LIKE 'Sơn lại hành lang%' THEN
                    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Simulated write failure';
                END IF;
            END");
        await Assert.ThrowsExceptionAsync<MySqlConnector.MySqlException>(Seed);
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM khu_tro"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM phong"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM hop_dong"));
        Assert.AreEqual(0, await Count("SELECT COUNT(*) FROM hoa_don"));
        Assert.AreEqual(1, await Count("SELECT COUNT(*) FROM ho_so_khach_thue WHERE phong_id IS NULL"));
        await _db.ExecuteAsync("DROP TRIGGER reject_demo_proposal");
        await Seed();
        Assert.AreEqual(7, await Count("SELECT COUNT(*) FROM hop_dong"));
    }
}

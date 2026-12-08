using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
public class OccupancyValidationTests
{
    private readonly IsolatedTestDb _isolated = new();
    private Database _db = null!;
    private DatLichService _bookings = null!;
    private HopDongService _contracts = null!;
    private int _room, _tenant;
    private readonly SessionInfo _owner = new(1, "fixture", VaiTroNguoiDung.ChuTro, null, null, "fixture");
    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value);

    [TestInitialize]
    public async Task Setup()
    {
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Fixture','Fixture')");
        _room = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (1,'T1',2000000,3)");
        _tenant = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('fixture','not-a-login-hash','Fixture','KhachThue')");
        await _db.ExecuteAsync("INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan) VALUES (@t,'000000000001','2000-01-01','0000000001','Fixture')", new { t = _tenant });
        var rooms = new RoomRepository(_db);
        _bookings = new DatLichService(new DatLichRepository(_db), rooms);
        _contracts = new HopDongService(new HopDongRepository(_db), rooms, new TenantRepository(_db));
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    [TestMethod]
    public async Task Booking_PersistsOccupancy_AndExposesRoomCapacity()
    {
        var result = Json(await _bookings.BookPublicAsync(Json(new { phongId = _room, soNguoi = 2, hoTen = "Fixture", soDienThoai = "0000000001", email = "fixture@example.test", thoiGian = DateTime.Now.AddDays(1) })));
        Assert.AreEqual(2, await _db.ScalarT<int>("SELECT so_nguoi FROM dat_lich_xem_phong WHERE id=@id", new { id = result.GetProperty("datLichId").GetInt32() }));
        Assert.AreEqual(3, Json(await _bookings.GetVacantRoomsPublicAsync())[0].GetProperty("soNguoiToiDa").GetInt32());
        Assert.AreEqual(2, Json(await _bookings.ListAsync(_owner))[0].GetProperty("soNguoi").GetInt32());
    }

    [TestMethod]
    public async Task Booking_RejectsInvalidOccupancy_WithoutWriting()
    {
        foreach (var count in new object?[] { 0, -1, 4, 1.5, "2", null })
            await Assert.ThrowsExceptionAsync<ValidationException>(() => _bookings.BookPublicAsync(Json(new { phongId = _room, soNguoi = count, hoTen = "Fixture", soDienThoai = "0000000001", email = "fixture@example.test", thoiGian = DateTime.Now.AddDays(1) })));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM dat_lich_xem_phong"));
    }

    [TestMethod]
    public async Task Contract_RejectsInvalidOccupancy_AndPersistsValidCount()
    {
        await _db.ExecuteAsync("UPDATE ho_so_khach_thue SET phong_id=@p; UPDATE phong SET trang_thai='DaThue' WHERE id=@p", new { p = _room });
        foreach (var count in new object?[] { 0, -1, 4, 1.5, "2", null })
            await Assert.ThrowsExceptionAsync<ValidationException>(() => _contracts.CreateAsync(_owner, Json(new { phongId = _room, nguoiDaiDienId = _tenant, soNguoi = count, ngayBatDau = "2026-01-01", ngayKetThuc = "2027-12-31", giaThue = 2000000, trangThai = "HieuLuc" })));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong"));
        var created = Json(await _contracts.CreateAsync(_owner, Json(new { phongId = _room, nguoiDaiDienId = _tenant, soNguoi = 2, ngayBatDau = "2026-01-01", ngayKetThuc = "2027-12-31", giaThue = 2000000, trangThai = "HieuLuc" })));
        var contractId = created.GetProperty("hopDongId").GetInt32();
        Assert.AreEqual(2, Json(await _contracts.GetAllAsync(_owner, Json(new { })))[0].GetProperty("soNguoi").GetInt32());
        var tenant = new SessionInfo(_tenant, "fixture", VaiTroNguoiDung.KhachThue, null, null, "fixture");
        Assert.AreEqual(2, Json((await _bookings.MyContractAsync(tenant))!).GetProperty("soNguoi").GetInt32());

        var occupantsPayload = Json(new
        {
            hopDongId = contractId,
            nguoiOCung = new[] { new { hoTen = "Người ở cùng", cccd = "000000000099", ngaySinh = "2001-02-03", queQuan = "Đà Nẵng", noiLamViec = "Sinh viên", soDienThoai = "0900000009" } }
        });
        await _contracts.PhuLucCapNhatAsync(_owner, occupantsPayload);
        await _contracts.PhuLucCapNhatAsync(_owner, occupantsPayload); // Lưu lại không được tạo người ở chung trùng lặp.
        Assert.AreEqual(1, await _db.ScalarT<int>(@"SELECT COUNT(*) FROM phu_luc_hop_dong
            WHERE hop_dong_id=@id AND loai='ThemNguoi' AND trang_thai='HieuLuc'", new { id = contractId }));
        var police = new SessionInfo(99, "police", VaiTroNguoiDung.CongAn, null, null, "police");
        var residents = Json(await new LuuTruService(_db).XuatHoSoTamTruAsync(police, Json(new { })));
        Assert.AreEqual(2, residents.GetArrayLength(), "Công an phải thấy người đại diện và người ở chung của hợp đồng hiệu lực.");
        Assert.IsTrue(residents.EnumerateArray().Any(x => x.GetProperty("hoTen").GetString() == "Người ở cùng"));
        Assert.IsTrue(residents.EnumerateArray().All(x => x.GetProperty("trangThaiHopDong").GetString() == "HieuLuc"));
        Assert.IsTrue(residents.EnumerateArray().All(x => x.GetProperty("soNguoiHopDong").GetInt32() == 2));
    }

    [TestMethod]
    public async Task BookingOccupancy_MustMatchContract_AndIsPersisted()
    {
        var tenantSession = new SessionInfo(_tenant, "fixture", VaiTroNguoiDung.KhachThue, null, null, "fixture");
        var booking = Json(await _bookings.BookPublicAsync(Json(new
        {
            phongId = _room, soNguoi = 2, hoTen = "Fixture", soDienThoai = "0000000001",
            email = "fixture@example.test", thoiGian = DateTime.Now.AddDays(1)
        }), tenantSession));
        var bookingId = booking.GetProperty("datLichId").GetInt32();
        await _db.ExecuteAsync(@"UPDATE dat_lich_xem_phong SET xac_nhan_boi=@owner, chuyen_thue_luc=NOW() WHERE id=@id",
            new { owner = _owner.TaiKhoanId, id = bookingId });
        await _db.ExecuteAsync("UPDATE lich_kiem_tra SET trang_thai='HoanThanh' WHERE dat_lich_id=@id", new { id = bookingId });

        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => _contracts.CreateAsync(_owner, Json(new
        {
            phongId = _room, datLichId = bookingId, nguoiDaiDienId = _tenant, soNguoi = 1,
            ngayBatDau = "2026-01-01", ngayKetThuc = "2027-12-31", giaThue = 2000000, trangThai = "ChoNhanPhong"
        })));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong"));
        var valid = Json(await _contracts.CreateAsync(_owner, Json(new
        {
            phongId = _room, datLichId = bookingId, nguoiDaiDienId = _tenant, soNguoi = 2,
            ngayBatDau = "2026-01-01", ngayKetThuc = "2027-12-31", giaThue = 2000000, trangThai = "ChoNhanPhong"
        })));
        Assert.AreEqual(2, await _db.ScalarT<int>("SELECT so_nguoi FROM hop_dong WHERE id=@id",
            new { id = valid.GetProperty("hopDongId").GetInt32() }));
    }

    [TestMethod]
    public async Task Booking_RejectsNonDigitPhone_WithoutWriting()
    {
        await Assert.ThrowsExceptionAsync<ValidationException>(() => _bookings.BookPublicAsync(Json(new {
            phongId = _room, soNguoi = 1, hoTen = "Fixture", soDienThoai = "+++++++++",
            email = "fixture@example.test", thoiGian = DateTime.Now.AddDays(1) })));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM dat_lich_xem_phong"));
    }

    [TestMethod]
    public async Task Checkin_RechecksPlannedOccupancy_WithoutConsumingCode()
    {
        var repo = new HopDongRepository(_db);
        var id = await _db.ExecuteAsync(@"INSERT INTO hop_dong
            (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc,trang_thai,so_nguoi)
            VALUES (@p,@t,CURDATE(),CURDATE()+INTERVAL 1 YEAR,2000000,0,'ChoNhanPhong',3)",
            new { p = _room, t = _tenant });
        await _db.ExecuteAsync(@"INSERT INTO hop_dong_dieu_khoan
            (hop_dong_id,phien_ban,noi_dung,nguoi_gui_id,han_phan_hoi,phan_hoi,phan_hoi_boi,phan_hoi_luc)
            VALUES (@h,1,'Fixture',@t,NOW()+INTERVAL 7 DAY,'DongY',@t,NOW())",
            new { h = id, t = _tenant });
        await repo.ThemPhuLucAsync(id, "ThemNguoi", "Them nguoi o chung: A | CCCD: 000000000091 | NS: 2001-01-01 | QQ: Test | NLV: - | SDT: 0900000001", null);
        await repo.ThemPhuLucAsync(id, "ThemNguoi", "Them nguoi o chung: B | CCCD: 000000000092 | NS: 2002-02-02 | QQ: Test | NLV: - | SDT: 0900000002", null);
        await repo.ThemMaAsync(id, "00000000", "QLT|fixture");
        await _db.ExecuteAsync("UPDATE phong SET so_nguoi_toi_da=2 WHERE id=@p", new { p = _room });
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => repo.NhanPhongAsync("00000000", _tenant));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT da_su_dung FROM ma_nhan_phong WHERE hop_dong_id=@h", new { h = id }));
        Assert.IsNull(await _db.ScalarT<int?>("SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id=@t", new { t = _tenant }));
        await _db.ExecuteAsync("UPDATE phong SET so_nguoi_toi_da=3 WHERE id=@p", new { p = _room });
        Assert.IsNotNull(await repo.NhanPhongAsync("00000000", _tenant));
    }

    [TestMethod]
    public async Task Registration_RejectsInvalidLimits_BeforeEmailVerification()
    {
        var service = new TenantService(new TenantRepository(_db), new RoomRepository(_db), new SiteRepository(_db));
        foreach (var (field, value, message) in new[] {
            ("matKhau", "      ", "khoảng trắng"), ("matKhau", new string('a', 201), "200"),
            ("tenDangNhap", new string('a', 51), "50"), ("hoTen", new string('a', 101), "100"),
            ("queQuan", new string('a', 201), "200"), ("ngaySinh", "0001-01-01", "Ngày sinh"),
            ("soDienThoai", "+++++++++", "điện thoại") })
        {
            var data = new Dictionary<string, string> { ["tenDangNhap"] = "000000000002", ["matKhau"] = "fixture-only", ["hoTen"] = "Fixture", ["cccd"] = "000000000002", ["ngaySinh"] = "2000-01-01", ["soDienThoai"] = "0000000002", ["queQuan"] = "Fixture" };
            data[field] = value;
            var error = await Assert.ThrowsExceptionAsync<ValidationException>(() => service.RegisterAsync(Json(data)));
            StringAssert.Contains(error.Message, message, field);
        }
    }
}

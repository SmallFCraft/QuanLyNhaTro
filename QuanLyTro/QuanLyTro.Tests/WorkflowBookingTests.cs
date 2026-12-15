using System.Text.Json;
using MySqlConnector;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
[DoNotParallelize]
public class WorkflowBookingTests
{
    private readonly string _databaseName = "quanly_nhatro_test_flow_" + Guid.NewGuid().ToString("N");
    private Database _db = null!;
    private RequestRouter _router = null!;
    private EmailFixture _email = null!;
    private SessionStore _sessions = null!;
    private int _room, _site, _tenant, _other, _owner, _reception, _staff;
    private const string Manager = "manager";

    [TestInitialize]
    public async Task Setup()
    {
        var cs = new MySqlConnectionStringBuilder(TestDb.ConnectionString) { Database = "" };
        await using var conn = new MySqlConnection(cs.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"CREATE DATABASE `{_databaseName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci";
        await cmd.ExecuteNonQueryAsync();
        cs.Database = _databaseName;
        _db = new Database(cs.ConnectionString);
        await new SchemaInitializer(_db).InitializeAsync();
        await new SchemaInitializer(_db).InitializeAsync();
        _sessions = new SessionStore();
        _email = new EmailFixture();
        _router = _email.CreateRouter(_db, _sessions);
        _owner = await User("owner", "ChuTro");
        _reception = await User("reception", "LeTan");
        _staff = await User("staff", "NhanVien");
        _tenant = await User("tenant", "KhachThue", "100000000011");
        _other = await User("other", "KhachThue", "100000000012");
        _site = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Test','Test')");
        _room = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@s,'T1',1000000,1)", new { s = _site });
        // Chủ trọ chỉ giám sát; dẫn xem và hợp đồng thuộc quản lý khu đã được ủy quyền.
        await AddManagerAsync(Manager, delegated: true);
        await _sessions.AddAsync(new(_owner, "owner", VaiTroNguoiDung.ChuTro, null, null, "owner"));
        await _sessions.AddAsync(new(_reception, "reception", VaiTroNguoiDung.LeTan, null, null, "reception"));
        await _sessions.AddAsync(new(_staff, "staff", VaiTroNguoiDung.NhanVien, null, null, "staff"));
        await _sessions.AddAsync(new(_tenant, "tenant", VaiTroNguoiDung.KhachThue, null, null, "tenant"));
        await _sessions.AddAsync(new(_other, "other", VaiTroNguoiDung.KhachThue, null, null, "other"));
    }

    [TestCleanup]
    public async Task Cleanup()
    {
        // Only this test's freshly-created database is disposable; never reset TestDb.
        var cs = new MySqlConnectionStringBuilder(TestDb.ConnectionString) { Database = "" };
        await using var conn = new MySqlConnection(cs.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"DROP DATABASE IF EXISTS `{_databaseName}`";
        await cmd.ExecuteNonQueryAsync();
    }

    private async Task<int> User(string name, string role, string? cccd = null)
    {
        var id = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES (@n,'unused',@n,@r)", new { n = name, r = role });
        if (cccd is not null)
            await _db.ExecuteAsync("INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan) VALUES (@id,@c,'2000-01-01','0900000000','Test')", new { id, c = cccd });
        return id;
    }

    private async Task AddManagerAsync(string name, bool delegated)
    {
        var id = await User(name, "QuanLy");
        await _db.ExecuteAsync("UPDATE tai_khoan SET khu_tro_id=@site WHERE id=@id", new { site = _site, id });
        if (delegated)
        {
            await _db.ExecuteAsync("UPDATE khu_tro SET quan_ly_tai_khoan_id=@id WHERE id=@site", new { id, site = _site });
            await _db.ExecuteAsync(@"INSERT INTO khu_tro_uy_quyen
                (khu_tro_id,quan_ly_tai_khoan_id,nguoi_cap_tai_khoan_id,so_van_ban,ngay_bat_dau,ngay_ket_thuc)
                VALUES (@site,@id,@owner,'TEST-UQ',DATE_SUB(CURDATE(),INTERVAL 1 DAY),DATE_ADD(CURDATE(),INTERVAL 30 DAY))",
                new { id, site = _site, owner = _owner });
        }
        await _sessions.AddAsync(new(id, name, VaiTroNguoiDung.QuanLy, _site, null, name));
    }

    private Task<ResponsePacket> Call(string action, string? token, object data) =>
        _email.CallAsync(_router, action, token, data, "workflow-test");
    private Task<ResponsePacket> Book(string? token = null) => Call(ActionNames.KhachThueDatLich, token,
        new { phongId = _room, hoTen = "Test", soDienThoai = "0900000000", thoiGian = DateTime.Now.AddDays(1), taiKhoanId = _other });
    private static JsonElement Data(ResponsePacket response)
    {
        Assert.IsTrue(response.Success, response.Message);
        return JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options);
    }

    [TestMethod]
    public async Task Booking_BindsSession_NotPayloadOrSharedPhone()
    {
        var booked = Data(await Book("tenant"));
        var id = booked.GetProperty("datLichId").GetInt32();
        Assert.AreEqual(_tenant, await _db.ScalarT<int>("SELECT tai_khoan_id FROM dat_lich_xem_phong WHERE id=@id", new { id }));
        Assert.IsFalse((await Book("expired-token")).Success, "Stale sessions must not silently become guest bookings");
        var mine = Data(await Call("DAT_LICH_CUA_TOI", "other", new { }));
        Assert.AreEqual(0, mine.GetArrayLength(), "A shared phone must never link accounts");
    }

    private Task<ResponsePacket> Contract(int tenant, int? booking = null, string status = "ChoNhanPhong", int deposit = 0) =>
        Call(ActionNames.HopDongTao, Manager, new { phongId = _room, nguoiDaiDienId = tenant, datLichId = booking,
            ngayBatDau = "2026-12-01", ngayKetThuc = "2027-12-01", giaThue = 1000000, tienCoc = deposit, trangThai = status,
            dieuKhoan = "Giá thuê 1.000.000 đồng/tháng; thời hạn 12 tháng." });

    private async Task ViewedAsync(int lichId)
    {
        Data(await Call(ActionNames.LichKiemTraGanNv, Manager, new { lichId, nhanVienId = _staff }));
        Data(await Call(ActionNames.LichKiemTraNhanViec, "staff", new { lichId }));
        Data(await Call(ActionNames.LichKiemTraHoanThanh, "staff", new { lichId, ketQua = "Khách đã xem, đồng ý thuê" }));
    }

    private async Task<int> ConfirmedBooking(string token, string cccd)
    {
        var booked = Data(await Call(ActionNames.KhachThueDatLich, token, new { phongId = _room, hoTen = "Test",
            soDienThoai = "0900000000", thoiGian = DateTime.Now.AddDays(token == "tenant" ? 1 : 2) }));
        var id = booked.GetProperty("datLichId").GetInt32();
        var lichId = booked.GetProperty("lichId").GetInt32();
        Data(await Call(ActionNames.LichKiemTraDuyet, "reception", new { lichId }));
        await ViewedAsync(lichId);
        Data(await Call("DAT_LICH_CHUYEN_THUE", "reception", new { datLichId = id }));
        Data(await Call("DAT_LICH_XAC_NHAN", Manager, new { datLichId = id, cccd }));
        return id;
    }

    [TestMethod]
    public async Task ReceptionApproves_StaffViews_ReceptionConfirmsIdentityBeforeHandoff()
    {
        var booked = Data(await Book("tenant"));
        var id = booked.GetProperty("datLichId").GetInt32();
        var lichId = booked.GetProperty("lichId").GetInt32();
        Data(await Call(ActionNames.LichKiemTraDuyet, "reception", new { lichId }));
        Assert.IsFalse((await Call(ActionNames.LichKiemTraNhanViec, "reception", new { lichId })).Success);
        Assert.IsFalse((await Call(ActionNames.LichKiemTraNhanViec, "staff", new { lichId })).Success,
            "Nhân viên chưa được giao không thể nhận lịch.");
        Data(await Call(ActionNames.LichKiemTraGanNv, "manager", new { lichId, nhanVienId = _staff }));
        Data(await Call(ActionNames.LichKiemTraNhanViec, "staff", new { lichId }));
        Assert.IsFalse((await Call(ActionNames.DatLichChuyenThue, "reception", new { datLichId = id })).Success,
            "Phải ghi nhận khách xem xong trước khi chuyển yêu cầu thuê.");

        var other = Data(await Call(ActionNames.KhachThueDatLich, "other", new { phongId = _room, hoTen = "Other",
            soDienThoai = "0900000001", thoiGian = DateTime.Now.AddDays(2) }));
        var otherLich = other.GetProperty("lichId").GetInt32();
        var otherBooking = other.GetProperty("datLichId").GetInt32();
        Data(await Call(ActionNames.LichKiemTraDuyet, "reception", new { lichId = otherLich }));
        Data(await Call(ActionNames.LichKiemTraGanNv, "manager", new { lichId = otherLich, nhanVienId = _staff }));
        Data(await Call(ActionNames.LichKiemTraNhanViec, "staff", new { lichId = otherLich }));
        Data(await Call(ActionNames.LichKiemTraHoanThanh, "staff", new { lichId = otherLich, ketQua = "Khách xem nhưng không đồng ý." }));
        Assert.IsFalse((await Call(ActionNames.LichKiemTraTuChoi, "reception", new { lichId = otherLich, lyDo = "Khách không thuê" })).Success);
        Data(await Call("DAT_LICH_NHU_CAU", "reception", new { datLichId = otherBooking, nhuCauThue = "KhongThue" }));
        Assert.AreEqual("HoanThanh", await _db.ScalarT<string>("SELECT trang_thai FROM lich_kiem_tra WHERE id=@id", new { id = otherLich }));
        Assert.IsFalse((await Call(ActionNames.DatLichChuyenThue, "reception", new { datLichId = otherBooking })).Success);

        Data(await Call(ActionNames.LichKiemTraHoanThanh, "staff", new { lichId, ketQua = "Khách đã xem xong." }));
        var before = Data(await Call(ActionNames.LichKiemTraLay, "reception", new { })).EnumerateArray().Single(row => row.GetProperty("datLichId").GetInt32() == id);
        Assert.AreEqual(id, before.GetProperty("datLichId").GetInt32());
        Assert.IsFalse(before.GetProperty("daChuyenThue").GetBoolean());
        Assert.IsFalse((await Call(ActionNames.DatLichXacNhan, "reception", new { datLichId = id, cccd = "100000000011" })).Success,
            "Phải chuyển yêu cầu thuê trước khi đối chiếu CCCD.");
        Data(await Call(ActionNames.DatLichChuyenThue, "reception", new { datLichId = id }));
        Data(await Call(ActionNames.DatLichXacNhan, "reception", new { datLichId = id, cccd = "100000000011" }));
        Assert.IsTrue(Data(await Call(ActionNames.LichKiemTraLay, "reception", new { })).EnumerateArray().Single(row => row.GetProperty("datLichId").GetInt32() == id).GetProperty("daChuyenThue").GetBoolean());
        Assert.IsFalse((await Call(ActionNames.DatLichChuyenThue, "reception", new { datLichId = id })).Success);
        Assert.IsFalse((await Call(ActionNames.DatLichChuyenThue, "staff", new { datLichId = id })).Success);
        Assert.IsFalse((await Call(ActionNames.HopDongTao, "staff", new { })).Success);
    }

    [TestMethod]
    public async Task StaffBookingList_ReturnsInspectionId_ForScopedViewing()
    {
        const string token = Manager;
        var elsewhere = await User("manager2", "QuanLy");
        var otherSite = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Other','Other')");
        await _db.ExecuteAsync("UPDATE tai_khoan SET khu_tro_id=@s WHERE id=@id", new { s = otherSite, id = elsewhere });
        await _sessions.AddAsync(new(elsewhere, "manager2", VaiTroNguoiDung.QuanLy, otherSite, null, "wrong-site"));
        // A legacy inspection without a booking keeps the two ID sequences distinct.
        await _db.ExecuteAsync("INSERT INTO lich_kiem_tra (phong_id,thoi_gian) VALUES (@p,NOW())", new { p = _room });
        var booked = Data(await Book("tenant"));
        var bookingId = booked.GetProperty("datLichId").GetInt32();
        var lichId = booked.GetProperty("lichId").GetInt32();
        Assert.AreNotEqual(bookingId, lichId);
        var listed = Data(await Call(ActionNames.DatLichLay, token, new { }))[0];
        Assert.AreEqual(bookingId, listed.GetProperty("datLichId").GetInt32());
        Assert.AreEqual(lichId, listed.GetProperty("lichId").GetInt32());
        Assert.AreEqual(0, Data(await Call(ActionNames.DatLichLay, "wrong-site", new { })).GetArrayLength());
        Assert.IsFalse((await Call(ActionNames.LichKiemTraGanNv, token, new { lichId, nhanVienId = _staff })).Success,
            "Phải duyệt trước khi phân công.");
        Data(await Call(ActionNames.LichKiemTraDuyet, "reception", new { lichId }));
        Assert.IsFalse((await Call(ActionNames.LichKiemTraGanNv, "reception", new { lichId, nhanVienId = _staff })).Success);
        Assert.IsFalse((await Call(ActionNames.LichKiemTraGanNv, "wrong-site", new { lichId, nhanVienId = _staff })).Success);
        Data(await Call(ActionNames.LichKiemTraGanNv, token, new { lichId, nhanVienId = _staff }));
        Assert.AreEqual(_staff, Data(await Call(ActionNames.DatLichLay, token, new { }))[0].GetProperty("nhanVienId").GetInt32());
        Assert.AreEqual(1, Data(await Call(ActionNames.LichKiemTraCuaToi, "staff", new { })).GetArrayLength());

        var replacement = await User("replacement", "NhanVien");
        await _sessions.AddAsync(new(replacement, "replacement", VaiTroNguoiDung.NhanVien, null, null, "replacement"));
        Data(await Call(ActionNames.LichKiemTraGanNv, token, new { lichId, nhanVienId = replacement }));
        Assert.AreEqual(0, Data(await Call(ActionNames.LichKiemTraCuaToi, "staff", new { })).GetArrayLength());
        Assert.AreEqual(1, Data(await Call(ActionNames.LichKiemTraCuaToi, "replacement", new { })).GetArrayLength());
        Assert.IsFalse((await Call(ActionNames.LichKiemTraNhanViec, "staff", new { lichId })).Success);
        var repo = new QuanLyTro.Server.Repositories.LichKiemTraRepository(_db);
        Assert.AreEqual(0, await repo.AcceptTaskAsync(lichId, _staff), "Phân công cũ không được vượt kiểm tra trong transaction.");
        Data(await Call(ActionNames.LichKiemTraNhanViec, "replacement", new { lichId }));
        Assert.AreEqual("DangLam", await _db.ScalarT<string>("SELECT trang_thai FROM dat_lich_xem_phong WHERE id=@id", new { id = bookingId }));
        Assert.IsFalse((await Call(ActionNames.LichKiemTraGanNv, token, new { lichId, nhanVienId = _staff })).Success);
        Assert.IsFalse((await Call(ActionNames.LichKiemTraHoanThanh, "staff", new { lichId, ketQua = "Viewed" })).Success);
        Assert.AreEqual(0, await repo.CompleteTaskAsync(lichId, "Wrong employee", _staff));
        Data(await Call(ActionNames.LichKiemTraHoanThanh, "replacement", new { lichId, ketQua = "Viewed" }));
        Assert.AreEqual("HoanThanh", Data(await Call(ActionNames.DatLichLay, token, new { }))[0].GetProperty("trangThai").GetString());
        Assert.AreEqual("HoanThanh", await _db.ScalarT<string>("SELECT trang_thai FROM dat_lich_xem_phong WHERE id=@id", new { id = bookingId }));
        Assert.AreEqual("Viewed", await _db.ScalarT<string>("SELECT ket_qua FROM lich_kiem_tra WHERE id=@id", new { id = lichId }));
        Assert.AreEqual("ChoDuyet", await _db.ScalarT<string>("SELECT trang_thai FROM lich_kiem_tra WHERE dat_lich_id IS NULL"));
    }

    [TestMethod]
    public async Task SuspendedSite_BlocksApprovalAssignmentAndHandoff_ButAllowsRejection()
    {
        var booked = Data(await Book("tenant"));
        var id = booked.GetProperty("datLichId").GetInt32();
        var lichId = booked.GetProperty("lichId").GetInt32();
        Data(await Call(ActionNames.KHU_TRO_NGUNG_HOAT_DONG, "owner", new { khuTroId = _site }));
        Assert.IsFalse((await Call(ActionNames.LichKiemTraDuyet, "reception", new { lichId })).Success);
        Assert.IsFalse((await Call(ActionNames.LichKiemTraGanNv, "reception", new { lichId, nhanVienId = _staff })).Success);
        Data(await Call(ActionNames.LichKiemTraTuChoi, "reception", new { lichId, lyDo = "Khu đã ngừng hoạt động." }));
        Assert.AreEqual("TuChoi", await _db.ScalarT<string>("SELECT trang_thai FROM lich_kiem_tra WHERE id=@id", new { id = lichId }));
        Assert.IsFalse((await Call(ActionNames.DatLichChuyenThue, "reception", new { datLichId = id })).Success);
    }

    [TestMethod]
    public async Task ContractConsentAndDeposit_GateEveryCheckinCode_AndRevisionInvalidatesConsent()
    {
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var created = Data(await Contract(_tenant, booking, deposit: 2000000));
        Assert.IsFalse(created.TryGetProperty("pin", out _), "Lập hợp đồng chỉ gửi điều khoản, không phát mã nhận phòng");
        var id = created.GetProperty("hopDongId").GetInt32();
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM ma_nhan_phong WHERE hop_dong_id=@id", new { id }), "Không lưu mã nhận phòng trước khi khách đồng ý.");
        var own = Data(await Call(ActionNames.HopDongCuaToi, "tenant", new { }));
        Assert.AreEqual(1, own.GetProperty("phienBanDieuKhoan").GetInt32());
        Assert.AreEqual("Giá thuê 1.000.000 đồng/tháng; thời hạn 12 tháng.", own.GetProperty("dieuKhoan").GetString());
        Assert.IsFalse((await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id })).Success);
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = "00000000" })).Success);
        Assert.IsFalse((await Call("HOP_DONG_DONG_Y", "other", new { hopDongId = id, phienBan = 1 })).Success);
        Data(await Call("HOP_DONG_DONG_Y", "tenant", new { hopDongId = id, phienBan = 1 }));
        Assert.IsFalse((await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id })).Success, "Còn thiếu xác nhận đã thu đủ tiền cọc");
        Data(await Call("HOP_DONG_GHI_NHAN_COC", Manager, new { hopDongId = id, soTien = 2000000 }));
        var code1 = Data(await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id }));
        Data(await Call(ActionNames.HopDongCapNhatDieuKhoan, Manager, new { hopDongId = id, dieuKhoan = "Điều khoản phiên bản 2." }));
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = code1.GetProperty("maPin").GetString() })).Success,
            "Sửa điều khoản phải vô hiệu mã đã phát theo phiên bản cũ");
        Assert.IsFalse((await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id })).Success);
        Data(await Call(ActionNames.HopDongDongY, "tenant", new { hopDongId = id, phienBan = 2 }));
        var code = Data(await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id }));
        Assert.IsTrue(code.TryGetProperty("maPin", out _));
        Assert.IsTrue((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = code.GetProperty("maPin").GetString() })).Success);
    }

    [TestMethod]
    public async Task ManagerSiteList_OnlyReturnsAssignedSite_OrEmptyWhenUnassigned()
    {
        var manager = await User("site-manager", "QuanLy");
        await _sessions.AddAsync(new(manager, "site-manager", VaiTroNguoiDung.QuanLy, null, null, "site-manager"));
        Assert.AreEqual(0, Data(await Call(ActionNames.KHU_TRO_LAY_TAT_CA, "site-manager", new { })).GetArrayLength());

        // Mỗi khu chỉ một quản lý, nên tài khoản này nhận một khu riêng.
        var ownSite = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Managed site','Other')");
        await _db.ExecuteAsync("UPDATE tai_khoan SET khu_tro_id=@site WHERE id=@id", new { site = ownSite, id = manager });
        await _sessions.AddAsync(new(manager, "site-manager", VaiTroNguoiDung.QuanLy, ownSite, null, "site-manager-assigned"));
        var sites = Data(await Call(ActionNames.KHU_TRO_LAY_TAT_CA, "site-manager-assigned", new { }));
        Assert.AreEqual(1, sites.GetArrayLength());
        Assert.AreEqual(ownSite, sites[0].GetProperty("id").GetInt32());
        Assert.AreEqual(2, Data(await Call(ActionNames.KHU_TRO_LAY_TAT_CA, "owner", new { })).GetArrayLength());
    }

    [TestMethod]
    public async Task LegacyCheckinExpiry_MigratesWithoutLosingCodes_AndAllowsCheckin()
    {
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var id = Data(await Contract(_tenant, booking)).GetProperty("hopDongId").GetInt32();
        Data(await Call(ActionNames.HopDongDongY, "tenant", new { hopDongId = id, phienBan = 1 }));
        var pin = Data(await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id })).GetProperty("maPin").GetString();
        var before = (await _db.QueryAsync("SELECT * FROM ma_nhan_phong WHERE hop_dong_id=@id", new { id })).Single();
        await _db.ExecuteAsync("ALTER TABLE ma_nhan_phong MODIFY het_han DATE NOT NULL");

        await new SchemaInitializer(_db).InitializeAsync();
        await new SchemaInitializer(_db).InitializeAsync();

        Assert.AreEqual("YES", await _db.ScalarT<string>(@"SELECT IS_NULLABLE FROM information_schema.columns
            WHERE table_schema=DATABASE() AND table_name='ma_nhan_phong' AND column_name='het_han'"));
        var after = (await _db.QueryAsync("SELECT * FROM ma_nhan_phong WHERE hop_dong_id=@id", new { id })).Single();
        CollectionAssert.AreEquivalent(before.Keys.ToArray(), after.Keys.ToArray());
        foreach (var column in before.Keys) Assert.AreEqual(before[column], after[column], column);

        Data(await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = pin }));
        Assert.AreEqual("HieuLuc", await _db.ScalarT<string>("SELECT trang_thai FROM hop_dong WHERE id=@id", new { id }));
        Assert.AreEqual("DaThue", await _db.ScalarT<string>("SELECT trang_thai FROM phong WHERE id=@id", new { id = _room }));
        Assert.AreEqual(_room, await _db.ScalarT<int>("SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id = _tenant }));
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM lich_su_cu_tru WHERE loai_bien_dong='NhanPhong'"));
        Assert.AreEqual(1, await _db.ScalarT<int>(@"SELECT COUNT(*) FROM ma_nhan_phong
            WHERE hop_dong_id=@id AND da_su_dung=1 AND ma_pin_hash IS NULL AND ma_qr_token_hash IS NULL AND het_han IS NULL", new { id }));
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = pin })).Success);
    }

    [DataTestMethod]
    [DataRow("consent")]
    [DataRow("expiry")]
    [DataRow("deposit")]
    public async Task Checkin_RechecksCurrentConsentAndDeposit(string changed)
    {
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var id = Data(await Contract(_tenant, booking, deposit: 2000000)).GetProperty("hopDongId").GetInt32();
        Data(await Call(ActionNames.HopDongDongY, "tenant", new { hopDongId = id, phienBan = 1 }));
        Data(await Call(ActionNames.HopDongGhiNhanCoc, Manager, new { hopDongId = id, soTien = 2000000 }));
        var pin = Data(await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id })).GetProperty("maPin").GetString();
        var change = changed switch
        {
            "consent" => "UPDATE hop_dong_dieu_khoan SET phan_hoi=NULL WHERE hop_dong_id=@id",
            "expiry" => "UPDATE hop_dong_dieu_khoan SET han_phan_hoi=DATE_SUB(NOW(), INTERVAL 1 DAY) WHERE hop_dong_id=@id",
            _ => "DELETE FROM hop_dong_tien_coc WHERE hop_dong_id=@id"
        };
        await _db.ExecuteAsync(change, new { id });
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = pin })).Success);
        Assert.AreEqual("ChoNhanPhong", await _db.ScalarT<string>("SELECT trang_thai FROM hop_dong WHERE id=@id", new { id }));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM lich_su_cu_tru"));
    }

    [TestMethod]
    public async Task CodeWrite_RechecksConsentInsideTransaction()
    {
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var id = Data(await Contract(_tenant, booking)).GetProperty("hopDongId").GetInt32();
        var repo = new QuanLyTro.Server.Repositories.HopDongRepository(_db);
        var pin = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16));
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => repo.VoHieuVaThemMaAsync(id, pin, $"QLT|{id}|{pin}", DateOnly.FromDateTime(DateTime.Today).AddDays(1)));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM ma_nhan_phong WHERE hop_dong_id=@id", new { id }));
    }

    [TestMethod]
    public async Task TermsRevision_RollsBackWhenCodeInvalidationFails()
    {
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var id = Data(await Contract(_tenant, booking)).GetProperty("hopDongId").GetInt32();
        Data(await Call(ActionNames.HopDongDongY, "tenant", new { hopDongId = id, phienBan = 1 }));
        Data(await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id }));
        await _db.ExecuteAsync(@"CREATE TRIGGER audit_reject_code_update BEFORE UPDATE ON ma_nhan_phong
            FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='audit rollback check'");
        Assert.IsFalse((await Call(ActionNames.HopDongCapNhatDieuKhoan, Manager, new { hopDongId = id, dieuKhoan = "Điều khoản mới" })).Success);
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT MAX(phien_ban) FROM hop_dong_dieu_khoan WHERE hop_dong_id=@id", new { id }));
    }

    [TestMethod]
    public async Task LegacyContractWithoutTerms_IsNotTreatedAsConsented()
    {
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var created = Data(await Contract(_tenant, booking));
        var id = created.GetProperty("hopDongId").GetInt32();
        await _db.ExecuteAsync("DELETE FROM hop_dong_dieu_khoan WHERE hop_dong_id=@id", new { id });
        Assert.IsFalse((await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id })).Success);
        var own = Data(await Call(ActionNames.HopDongCuaToi, "tenant", new { }));
        Assert.IsFalse(own.TryGetProperty("dieuKhoan", out var terms) && terms.ValueKind == JsonValueKind.String);
    }

    [TestMethod]
    public async Task ZeroDeposit_StillRequiresTenantConsent_BeforeCodeIssue()
    {
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var created = Data(await Contract(_tenant, booking));
        var id = created.GetProperty("hopDongId").GetInt32();
        Data(await Call("HOP_DONG_DONG_Y", "tenant", new { hopDongId = id, phienBan = 1 }));
        Assert.IsTrue((await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id })).Success);
    }

    [TestMethod]
    public async Task TenantCanRejectContract_AndRoomIsReleased()
    {
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var created = Data(await Contract(_tenant, booking));
        var id = created.GetProperty("hopDongId").GetInt32();
        Data(await Call("HOP_DONG_TU_CHOI", "tenant", new { hopDongId = id, phienBan = 1, lyDo = "Không phù hợp" }));
        Assert.IsFalse((await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id })).Success);
        Assert.AreEqual(1, Data(await Call(ActionNames.PhongLayTrongPublic, null, new { })).GetArrayLength());
    }

    [TestMethod]
    public async Task Contract_RequiresVerifiedBooking_ReservesRoom_AndCheckinRechecksCapacity()
    {
        Assert.IsFalse((await Contract(_tenant)).Success, "Unverified tenants cannot bypass the booking workflow");
        Assert.IsFalse((await Contract(_tenant, status: "HieuLuc")).Success, "New tenants must check in with their own code");
        var booking = await ConfirmedBooking("tenant", "100000000011");
        var created = Data(await Contract(_tenant, booking));
        Assert.IsFalse(created.TryGetProperty("pin", out _), "Không cấp mã trước khi khách đồng ý");
        var id = created.GetProperty("hopDongId").GetInt32();
        var pending = Data(await Call(ActionNames.HopDongCuaToi, "tenant", new { }));
        Assert.AreEqual("ChoNhanPhong", pending.GetProperty("trangThai").GetString());
        Assert.AreEqual(1, pending.GetProperty("phienBanDieuKhoan").GetInt32());
        Assert.AreEqual(JsonValueKind.Null, Data(await Call(ActionNames.HopDongCuaToi, "other", new { })).ValueKind);
        Assert.AreEqual(0, Data(await Call(ActionNames.PhongLayTrongPublic, null, new { })).GetArrayLength());
        Assert.IsFalse((await Book("other")).Success, "Reserved rooms must also reject direct booking requests");
        Data(await Call(ActionNames.HopDongDongY, "tenant", new { hopDongId = id, phienBan = 1 }));
        var code = Data(await Call(ActionNames.HopDongSinhQr, Manager, new { hopDongId = id }));
        var pin = code.GetProperty("maPin").GetString()!;
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "other", new { tokenOrPin = pin })).Success);
        await _db.ExecuteAsync("UPDATE phong SET trang_thai='BaoTri' WHERE id=@id", new { id = _room });
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = pin })).Success);
        await _db.ExecuteAsync("UPDATE phong SET trang_thai='Trong' WHERE id=@id", new { id = _room });
        await _db.ExecuteAsync("UPDATE ho_so_khach_thue SET phong_id=@id WHERE tai_khoan_id=@who", new { id = _room, who = _other });
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = pin })).Success);
        await _db.ExecuteAsync("UPDATE ho_so_khach_thue SET phong_id=NULL WHERE tai_khoan_id=@who", new { who = _other });
        await _db.ExecuteAsync("UPDATE ma_nhan_phong SET het_han='2000-01-01'");
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = pin })).Success);
        await _db.ExecuteAsync("UPDATE ma_nhan_phong SET het_han=DATE_ADD(CURDATE(), INTERVAL 1 DAY)");
        Data(await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = pin }));
        Assert.IsFalse((await Call(ActionNames.KhachThueNhanPhongQr, "tenant", new { tokenOrPin = pin })).Success);
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM lich_su_cu_tru WHERE loai_bien_dong='NhanPhong'"));
    }

    [TestMethod]
    public async Task TwoConfirmedTenants_RacingOneRoom_OnlyOneContractWins()
    {
        var first = await ConfirmedBooking("tenant", "100000000011");
        var second = await ConfirmedBooking("other", "100000000012");
        var results = await Task.WhenAll(Contract(_tenant, first), Contract(_other, second));
        Assert.AreEqual(1, results.Count(r => r.Success));
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong"));
    }

    [TestMethod]
    public async Task LegacyProfilePaths_CannotAssignFirstRoom()
    {
        var repo = new QuanLyTro.Server.Repositories.TenantRepository(_db);
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => repo.RegisterAsync("new-tenant", "unused", "Test",
            "100000000099", new DateOnly(2000, 1, 1), "0900000000", "Test", null, _room));
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => repo.UpdateProfileAsync(_tenant, "Test", "100000000011",
            new DateOnly(2000, 1, 1), "0900000000", "Test", null, null, _room, _owner));
        Assert.IsFalse((await Call(ActionNames.KHACH_THUE_CHUYEN_PHONG, "owner", new { taiKhoanId = _tenant, phongIdMoi = _room })).Success);
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM ho_so_khach_thue WHERE phong_id IS NOT NULL"));
    }

    [TestMethod]
    public async Task Migration_CreatesRealForeignKeys_AndIsRepeatable()
    {
        var fks = await _db.QueryAsync(@"SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL
              AND ((TABLE_NAME='dat_lich_xem_phong' AND COLUMN_NAME IN ('tai_khoan_id','xac_nhan_boi')) OR (TABLE_NAME='hop_dong' AND COLUMN_NAME='dat_lich_id'))");
        Assert.AreEqual(3, fks.Count, "REFERENCES trong định nghĩa cột bị MySQL bỏ qua; phải tạo FK thật.");
        var indexes = await _db.QueryAsync(@"SELECT INDEX_NAME, NON_UNIQUE FROM information_schema.statistics
            WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='hop_dong' AND COLUMN_NAME='dat_lich_id'");
        Assert.IsTrue(indexes.Any(i => Convert.ToInt32(i["NON_UNIQUE"]) == 0), "Mỗi lịch chỉ được liên kết một hợp đồng.");
    }

    [DataTestMethod]
    [DataRow(false, false)]
    [DataRow(false, true)]
    [DataRow(true, false)]
    [DataRow(true, true)]
    public async Task ViewingDecision_PreservesVisitAndLocksFinalChoice(bool wait, bool rent)
    {
        var booked = Data(await Book("tenant"));
        var datLichId = booked.GetProperty("datLichId").GetInt32();
        var lichId = booked.GetProperty("lichId").GetInt32();
        var maTraCuu = booked.GetProperty("maTraCuu").GetString();
        Task<ResponsePacket> Decision(string nhuCauThue, string actor = "reception") =>
            Call("DAT_LICH_NHU_CAU", actor, new { datLichId, nhuCauThue });
        Task<ResponsePacket> Forward(string actor) => Call(ActionNames.DatLichChuyenThue, actor, new { datLichId });
        async Task<JsonElement> Queue() => Data(await Call(ActionNames.LichKiemTraLay, "reception", new { table = true, draw = 1, start = 0, length = 25, actionable = true }));
        async Task CheckStatus(string? expected, bool moved)
        {
            var receipt = Data(await Call("DAT_LICH_TRA_CUU", null, new { maTraCuu }));
            var mine = Data(await Call("DAT_LICH_CUA_TOI", "tenant", new { }))[0];
            var reception = Data(await Call(ActionNames.LichKiemTraLay, "reception", new { }))[0];
            var intake = Data(await Call(ActionNames.DatLichLay, Manager, new { table = true, draw = 1, start = 0, length = 25 }));
            foreach (var row in new[] { receipt, mine, reception, intake.GetProperty("data")[0] })
            {
                Assert.AreEqual("HoanThanh", row.GetProperty("trangThai").GetString());
                Assert.AreEqual(expected, row.TryGetProperty("nhuCauThue", out var value) ? value.GetString() : null);
                Assert.AreEqual(moved, row.GetProperty("daChuyenThue").GetBoolean());
            }
            Assert.IsFalse(receipt.TryGetProperty("ketQua", out _));
            Assert.AreEqual("Đã dẫn xem", reception.GetProperty("ketQua").GetString());
        }

        Assert.IsFalse((await Decision("KhongThue")).Success);
        Data(await Call(ActionNames.LichKiemTraDuyet, "reception", new { lichId }));
        Data(await Call(ActionNames.LichKiemTraGanNv, "manager", new { lichId, nhanVienId = _staff }));
        Data(await Call(ActionNames.LichKiemTraNhanViec, "staff", new { lichId }));
        Assert.IsFalse((await Decision("ChoPhanHoi")).Success);
        Data(await Call(ActionNames.LichKiemTraHoanThanh, "staff", new { lichId, ketQua = "Đã dẫn xem" }));
        Assert.IsFalse((await Decision("DongYThue")).Success, "Đồng ý thuê phải đi qua thao tác chuyển hồ sơ.");
        Assert.IsFalse((await Decision("KhongThue", "staff")).Success);
        Assert.IsFalse((await Decision("KhongThue", "tenant")).Success);
        Assert.AreEqual(1, (await Queue()).GetProperty("recordsFiltered").GetInt32());
        if (wait)
        {
            Data(await Decision("ChoPhanHoi"));
            await CheckStatus("ChoPhanHoi", false);
            var queue = await Queue();
            Assert.AreEqual(1, queue.GetProperty("summary").GetProperty("waiting").GetInt32());
            Assert.AreEqual(1, queue.GetProperty("recordsFiltered").GetInt32());
            var pending = Data(await Call(ActionNames.LichKiemTraLay, "reception", new { table = true, draw = 1, start = 0, length = 25, nhuCauThue = "ChoPhanHoi" }));
            Assert.AreEqual(1, pending.GetProperty("recordsFiltered").GetInt32());
        }
        if (rent) Data(await Forward("reception"));
        else Data(await Decision("KhongThue"));
        Assert.IsFalse((await Decision("ChoPhanHoi")).Success);
        Assert.IsFalse((await Decision("KhongThue")).Success);
        Assert.IsFalse((await Forward(Manager)).Success);
        Assert.IsFalse((await Forward("reception")).Success);
        Assert.IsFalse((await Call(ActionNames.LichKiemTraTuChoi, "reception", new { lichId, lyDo = "Hủy lịch" })).Success);
        await new SchemaInitializer(_db).InitializeAsync();
        await CheckStatus(rent ? null : "KhongThue", rent);
        var final = await Queue();
        Assert.AreEqual(0, final.GetProperty("recordsFiltered").GetInt32());
        Assert.AreEqual(0, final.GetProperty("summary").GetProperty("actionable").GetInt32());
        Assert.AreEqual(0, final.GetProperty("summary").GetProperty("waiting").GetInt32());
        var waiting = Data(await Call(ActionNames.LichKiemTraLay, "reception", new { table = true, draw = 1, start = 0, length = 25, nhuCauThue = "ChoPhanHoi" }));
        Assert.AreEqual(0, waiting.GetProperty("recordsFiltered").GetInt32());
    }

    [TestMethod]
    public async Task RejectedViewing_BlocksForwardConfirmAndContract()
    {
        var booked = Data(await Book("tenant"));
        var id = booked.GetProperty("datLichId").GetInt32();
        var lichId = booked.GetProperty("lichId").GetInt32();
        Data(await Call(ActionNames.LichKiemTraDuyet, "reception", new { lichId }));
        Assert.IsFalse((await Call("DAT_LICH_CHUYEN_THUE", "reception", new { datLichId = id })).Success,
            "Chưa xem phòng thì chưa được chuyển yêu cầu thuê");
        Data(await Call(ActionNames.LichKiemTraTuChoi, "reception", new { lichId, lyDo = "Khách hủy lịch." }));
        Assert.IsFalse((await Call("DAT_LICH_CHUYEN_THUE", "reception", new { datLichId = id })).Success);
        Assert.IsFalse((await Call("DAT_LICH_XAC_NHAN", "owner", new { datLichId = id, cccd = "100000000011" })).Success);
        Assert.IsFalse((await Contract(_tenant, id)).Success, "Lịch bị từ chối thì không lập được hợp đồng");
    }

    [TestMethod]
    public async Task Guest_Receipt_Claim_Forward_ExactIdentity_ScopedAndRoleProtected()
    {
        var booked = Data(await Book());
        var id = booked.GetProperty("datLichId").GetInt32();
        var code = booked.GetProperty("maTraCuu").GetString()!;
        Assert.AreEqual(22, code.Length);
        Assert.AreNotEqual(code, await _db.ScalarT<string>("SELECT ma_tra_cuu_hash FROM dat_lich_xem_phong WHERE id=@id", new { id }));
        Assert.IsFalse((await Call("DAT_LICH_TRA_CUU", null, new { maTraCuu = "wrong" })).Success);
        Data(await Call("DAT_LICH_TRA_CUU", null, new { maTraCuu = code }));
        var claimed = await Call("DAT_LICH_NHAN", "tenant", new { maTraCuu = code });
        Assert.IsTrue(claimed.Success, claimed.Message);
        Data(await Call("DAT_LICH_NHAN", "tenant", new { maTraCuu = code }));
        Assert.IsFalse((await Call("DAT_LICH_NHAN", "other", new { maTraCuu = code })).Success);
        Assert.IsFalse((await Call("DAT_LICH_XAC_NHAN", "reception", new { datLichId = id, cccd = "100000000011" })).Success);
        var lichId = booked.GetProperty("lichId").GetInt32();
        Data(await Call(ActionNames.LichKiemTraDuyet, "reception", new { lichId }));
        await ViewedAsync(lichId);
        Data(await Call("DAT_LICH_CHUYEN_THUE", "reception", new { datLichId = id }));
        var otherSite = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Other','Test')");
        var wrongManager = await User("other-manager", "QuanLy");
        await _db.ExecuteAsync("UPDATE tai_khoan SET khu_tro_id=@site WHERE id=@id", new { site = otherSite, id = wrongManager });
        await _sessions.AddAsync(new(wrongManager, "other-manager", VaiTroNguoiDung.QuanLy, otherSite, null, "wrong-site"));
        Assert.IsFalse((await Call("DAT_LICH_XAC_NHAN", "wrong-site", new { datLichId = id, cccd = "100000000011" })).Success);
        Assert.IsFalse((await Call("DAT_LICH_XAC_NHAN", Manager, new { datLichId = id, cccd = "100000000012" })).Success);
        var confirmed = Data(await Call("DAT_LICH_XAC_NHAN", Manager, new { datLichId = id, cccd = "100000000011" }));
        Assert.AreEqual(_tenant, confirmed.GetProperty("taiKhoanId").GetInt32());
        Assert.IsFalse((await Call(ActionNames.HopDongTao, "reception", new { })).Success);
    }
}

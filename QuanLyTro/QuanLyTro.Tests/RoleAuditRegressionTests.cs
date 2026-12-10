using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
public class RoleAuditRegressionTests
{
    private readonly IsolatedTestDb _isolated = new();
    private Database _db = null!;
    private SessionStore _sessions = null!;
    private RequestRouter _router = null!;
    private EmailFixture _email = null!;
    private int _site, _otherSite, _room, _otherRoom, _manager, _staff, _tenant, _pending, _otherPending;

    [TestInitialize]
    public async Task Setup()
    {
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        _sessions = new SessionStore();
        _email = new EmailFixture();
        _router = _email.CreateRouter(_db, _sessions);
        _site = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('A','Test')");
        _otherSite = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('B','Test')");
        _room = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'101',1000000,2)", new { k = _site });
        _otherRoom = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'101',1000000,2)", new { k = _otherSite });
        await AddAccount("audit-owner", VaiTroNguoiDung.ChuTro);
        await AddAccount("audit-admin", VaiTroNguoiDung.Administrator);
        _manager = await AddAccount("audit-manager", VaiTroNguoiDung.QuanLy, _site);
        _staff = await AddAccount("audit-staff", VaiTroNguoiDung.NhanVien);
        await AddAccount("audit-reception", VaiTroNguoiDung.LeTan);
        await AddAccount("audit-police", VaiTroNguoiDung.CongAn);
        _tenant = await AddTenant("audit-tenant", "100000000101", _room);
        await AddTenant("audit-other", "100000000102", _otherRoom);
        _pending = await AddTenant("audit-pending", "100000000103", null);
        _otherPending = await AddTenant("audit-pending-other", "100000000104", null);
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    private async Task<int> AddAccount(string name, VaiTroNguoiDung role, int? site = null)
    {
        var id = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES (@name,'unused',@name,@role,@site)", new { name, role = role.ToString(), site });
        await _sessions.AddAsync(new(id, name, role, site, null, name));
        return id;
    }

    private async Task<int> AddTenant(string name, string cccd, int? room)
    {
        var id = await AddAccount(name, VaiTroNguoiDung.KhachThue);
        await _db.ExecuteAsync("INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan,phong_id) VALUES (@id,@cccd,'2000-01-01','0900000000','Test',@room)", new { id, cccd, room });
        return id;
    }

    private Task<ResponsePacket> Call(string action, string token, object data) =>
        token == "audit-admin"
            ? _router.HandleConsoleAsync(RequestPacket.Create(action, token, data))
            : _email.CallAsync(_router, action, token, data, "role-audit");

    private static JsonElement Data(ResponsePacket response)
    {
        Assert.IsTrue(response.Success, response.Message);
        return JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options);
    }

    [TestMethod]
    public async Task UnassignedManager_CannotListRoomsFromAnySite()
    {
        await AddAccount("audit-unassigned", VaiTroNguoiDung.QuanLy);
        Assert.IsFalse((await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-unassigned", new { })).Success);
        Assert.IsFalse((await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-unassigned", new { khuTroId = _otherSite })).Success);
        var ownRooms = Data(await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-manager", new { khuTroId = _otherSite }));
        Assert.AreEqual(1, ownRooms.GetArrayLength());
        Assert.AreEqual(_room, ownRooms[0].GetProperty("id").GetInt32());
        Assert.AreEqual(2, Data(await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-owner", new { })).GetArrayLength());
    }

    [TestMethod]
    public async Task RoutedLogin_FailuresPersistAcrossRequests()
    {
        var password = Guid.NewGuid().ToString("N");
        await _db.ExecuteAsync("UPDATE tai_khoan SET mat_khau_hash=@h WHERE id=@id", new { h = PasswordHasher.Hash(password), id = _manager });
        for (var i = 0; i < 5; i++)
            Assert.IsFalse((await Call(ActionNames.DANG_NHAP, "", new { tenDangNhap = "audit-manager", matKhau = "fixture-wrong" })).Success);
        Assert.IsFalse((await Call(ActionNames.DANG_NHAP, "", new { tenDangNhap = "audit-manager", matKhau = password })).Success,
            "A correct password must not bypass the accumulated cooldown.");
    }

    [TestMethod]
    public async Task RoutedLogin_CaseVariantsShareAccountCooldown()
    {
        var password = Guid.NewGuid().ToString("N");
        await _db.ExecuteAsync("UPDATE tai_khoan SET mat_khau_hash=@h WHERE id=@id", new { h = PasswordHasher.Hash(password), id = _manager });
        for (var i = 0; i < 5; i++)
        {
            var username = i % 2 == 0 ? "audit-manager" : "AUDIT-MANAGER";
            Assert.IsFalse((await Call(ActionNames.DANG_NHAP, "", new { tenDangNhap = username, matKhau = "fixture-wrong" })).Success);
        }
        Assert.IsFalse((await Call(ActionNames.DANG_NHAP, "", new { tenDangNhap = "audit-manager", matKhau = password })).Success,
            "Case-insensitive account lookup must share one failure counter.");
    }

    [TestMethod]
    public async Task MissingUserFailuresDoNotCreateLockoutState()
    {
        string? firstMessage = null;
        for (var i = 0; i < 6; i++)
        {
            var response = await Call(ActionNames.DANG_NHAP, "", new { tenDangNhap = "missing-repeated", matKhau = "fixture-wrong" });
            Assert.IsFalse(response.Success);
            firstMessage ??= response.Message;
            Assert.AreEqual(firstMessage, response.Message, "Unknown usernames must not accumulate lockout state.");
        }
    }

    [TestMethod]
    public async Task Login_ExpiredCooldown_StartsFreshFailureStreak()
    {
        var id = await AddAccount("fixture-lockout", VaiTroNguoiDung.ChuTro);
        await _db.ExecuteAsync("UPDATE tai_khoan SET mat_khau_hash=@h WHERE id=@id", new { h = PasswordHasher.Hash("fixture-correct"), id });
        var clock = new FakeTimeProvider();
        var auth = new AuthenticationService(_db, _sessions, clock);
        for (var i = 0; i < 5; i++)
            await Assert.ThrowsExceptionAsync<AuthenticationFailedException>(() => auth.LoginAsync("fixture-lockout", "wrong"));
        await Assert.ThrowsExceptionAsync<AccountLockedException>(() => auth.LoginAsync("fixture-lockout", "wrong"));
        clock.Advance(TimeSpan.FromSeconds(61));
        for (var i = 0; i < 5; i++)
            await Assert.ThrowsExceptionAsync<AuthenticationFailedException>(() => auth.LoginAsync("fixture-lockout", "wrong"));
        await Assert.ThrowsExceptionAsync<AccountLockedException>(() => auth.LoginAsync("fixture-lockout", "wrong"));
    }

    [TestMethod]
    public async Task PolicePermissions_StoredWriteGrantCannotMutateBusinessData()
    {
        await _db.ExecuteAsync("INSERT INTO quyen_vai_tro_tuy_chinh (vai_tro) VALUES ('CongAn') ON DUPLICATE KEY UPDATE ngay_cap_nhat=NOW()");
        await _db.ExecuteAsync("INSERT IGNORE INTO quyen_vai_tro (vai_tro,hanh_dong) VALUES ('CongAn',@a)", new { a = ActionNames.CAU_HINH_CAP_NHAT });
        Assert.IsFalse((await Call(ActionNames.CAU_HINH_CAP_NHAT, "audit-police", new { soTaiKhoan = "fixture-account", tenNganHang = "Fixture Bank" })).Success);
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM cau_hinh_he_thong WHERE so_tai_khoan='fixture-account'"));
    }

    [TestMethod]
    public async Task PolicePermissions_InvalidGrantRejectedBeforeAnyPermissionWrite()
    {
        var before = await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro WHERE vai_tro='CongAn'");
        var response = await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new
        {
            vaiTro = "CongAn", thuHoi = new[] { ActionNames.PHONG_LAY_TAT_CA }, capQuyen = new[] { ActionNames.PHONG_THEM }
        });
        Assert.IsFalse(response.Success);
        Assert.AreEqual(before, await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro WHERE vai_tro='CongAn'"));
        Data(await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-police", new { }));
    }

    [TestMethod]
    public async Task PolicePermissions_AllowedReadsRemainRevocable()
    {
        Data(await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-police", new { }));
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "CongAn", thuHoi = new[] { ActionNames.PHONG_LAY_TAT_CA } }));
        Assert.IsFalse((await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-police", new { })).Success);
    }

    [TestMethod]
    public async Task ManagerPasswordReset_OnlyTenantInAssignedSite_CanBeChanged()
    {
        var newPassword = Guid.NewGuid().ToString("N");
        foreach (var name in new[] { "audit-owner", "audit-manager", "audit-other", "audit-pending" })
        {
            var response = await Call(ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU, "audit-manager", new { tenDangNhap = name, matKhauMoi = newPassword });
            Assert.IsFalse(response.Success, "Manager reset must be scoped to resident tenants in their site.");
            Assert.AreEqual("unused", await _db.ScalarT<string>("SELECT mat_khau_hash FROM tai_khoan WHERE ten_dang_nhap=@name", new { name }));
        }
        Data(await Call(ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU, "audit-manager", new { tenDangNhap = "audit-tenant", matKhauMoi = newPassword }));
        Assert.IsTrue(PasswordHasher.Verify(newPassword, (await _db.ScalarT<string>("SELECT mat_khau_hash FROM tai_khoan WHERE id=@id", new { id = _tenant }))!));
        Assert.IsFalse((await Call(ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU, "audit-owner", new { tenDangNhap = "audit-other", matKhauMoi = newPassword })).Success);
        Data(await Call(ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU, "audit-admin", new { tenDangNhap = "audit-other", matKhauMoi = newPassword }));
    }

    [TestMethod]
    public async Task PendingTenantProfiles_AreNotSharedWithOtherPendingTenantsOrManagers()
    {
        var mine = Data(await Call(ActionNames.KHACH_THUE_LAY_THEO_PHONG, "audit-pending", new { phongId = 0 }));
        Assert.AreEqual(1, mine.GetArrayLength());
        Assert.AreEqual(_pending, mine[0].GetProperty("id").GetInt32());
        Assert.IsFalse(mine.EnumerateArray().Any(x => x.GetProperty("id").GetInt32() == _otherPending));
        Assert.IsFalse((await Call(ActionNames.KHACH_THUE_LAY_THEO_PHONG, "audit-manager", new { phongId = 0 })).Success);
        Assert.AreEqual(0, Data(await Call(ActionNames.KHACH_THUE_LAY_THEO_PHONG, "audit-police", new { phongId = 0 })).GetArrayLength());
        Assert.AreEqual(2, Data(await Call(ActionNames.KHACH_THUE_LAY_THEO_PHONG, "audit-owner", new { phongId = 0 })).GetArrayLength());
        Assert.AreEqual(1, Data(await Call(ActionNames.KHACH_THUE_LAY_THEO_PHONG, "audit-manager", new { phongId = _room })).GetArrayLength());
    }

    [TestMethod]
    public async Task ReassignedOrLockedManager_MustAuthenticateAgainBeforeUsingOldSession()
    {
        Data(await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-manager", new { }));
        Data(await Call(ActionNames.KHU_TRO_PHAN_CONG_QUAN_LY, "audit-owner", new { khuTroId = _otherSite, tenDangNhapQuanLy = "audit-manager" }));
        Assert.IsFalse((await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-manager", new { })).Success);
        await _sessions.AddAsync(new(_manager, "audit-manager", VaiTroNguoiDung.QuanLy, _otherSite, null, "audit-manager-new"));
        var rooms = Data(await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-manager-new", new { }));
        Assert.AreEqual(_otherRoom, rooms[0].GetProperty("id").GetInt32());
        await _db.ExecuteAsync("UPDATE tai_khoan SET bi_khoa=1 WHERE id=@id", new { id = _manager });
        Assert.IsFalse((await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-manager-new", new { })).Success);
    }

    [TestMethod]
    public async Task StaffIncident_OnlyForAssignedRoom()
    {
        await _db.ExecuteAsync("INSERT INTO lich_kiem_tra (phong_id,thoi_gian,trang_thai,nhan_vien_id) VALUES (@p,NOW(),'HoanThanh',@nv)", new { p = _room, nv = _staff });
        Assert.IsFalse((await Call(ActionNames.SuCoTao, "audit-staff", new { phongId = _otherRoom, mucDo = "Thap", moTa = "Rò rỉ" })).Success);
        Data(await Call(ActionNames.SuCoTao, "audit-staff", new { phongId = _room, mucDo = "Thap", moTa = "Rò rỉ" }));
    }

    [TestMethod]
    public async Task StaffIncident_ListsOwnAndAssignedRoomReportsOnly()
    {
        var otherStaff = await AddAccount("audit-staff-2", VaiTroNguoiDung.NhanVien);
        await _db.ExecuteAsync("INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,mo_ta) VALUES (@p,@nb,'Thap','Rò rỉ')", new { p = _room, nb = _staff });
        await _db.ExecuteAsync("INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,mo_ta) VALUES (@p,@nb,'Cao','Của người khác')", new { p = _room, nb = otherStaff });
        var tenantReport = Data(await Call(ActionNames.SuCoTao, "audit-tenant", new { mucDo = "KhanCap", moTa = "Khách báo hỏng điện" })).GetProperty("suCoId").GetInt32();
        Data(await Call(ActionNames.SuCoTao, "audit-other", new { mucDo = "Cao", moTa = "Sự cố ngoài phòng được giao" }));
        Assert.AreEqual(1, Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-staff", new { })).GetArrayLength());
        await _db.ExecuteAsync("INSERT INTO lich_kiem_tra (phong_id,thoi_gian,trang_thai,nhan_vien_id) VALUES (@p,NOW(),'HoanThanh',@nv)", new { p = _room, nv = _staff });
        var visible = Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-staff", new { nguoiBaoCaoId = _tenant, phongId = _otherRoom }));
        Assert.AreEqual(3, visible.GetArrayLength());
        Assert.IsTrue(visible.EnumerateArray().Any(x => x.GetProperty("id").GetInt32() == tenantReport));
        Assert.IsTrue(visible.EnumerateArray().All(x => x.GetProperty("phongId").GetInt32() == _room));
        Assert.AreEqual(4, Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-owner", new { })).GetArrayLength());
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = tenantReport, trangThai = "DangXuLy" })).Success, "Sự cố khẩn cấp do quản lý xử lý.");
        Data(await Call(ActionNames.SuCoCapNhatTrangThai, "audit-manager", new { suCoId = tenantReport, trangThai = "DangXuLy" }));
    }

    [TestMethod]
    public async Task StaffIncident_ReceivesAndCompletesTenantReportWithoutManagerApproval()
    {
        var id = Data(await Call(ActionNames.SuCoTao, "audit-tenant", new { moTa = "Rò rỉ nước" })).GetProperty("suCoId").GetInt32();
        await _db.ExecuteAsync("INSERT INTO lich_kiem_tra (phong_id,thoi_gian,trang_thai,nhan_vien_id) VALUES (@p,NOW(),'HoanThanh',@nv)", new { p = _room, nv = _staff });
        var assigned = Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-staff", new { }));
        Assert.IsTrue(assigned[0].GetProperty("coTheXuLy").GetBoolean());
        Data(await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "DangXuLy" }));
        var history = Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-tenant", new { }));
        Assert.AreEqual("DangXuLy", history[0].GetProperty("trangThai").GetString());
        Data(await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "DaXuLy", ketQua = "  Đã thay vòi nước  " }));
        history = Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-tenant", new { }));
        Assert.AreEqual("DaXuLy", history[0].GetProperty("trangThai").GetString());
        Assert.AreEqual("Đã thay vòi nước", history[0].GetProperty("ketQua").GetString());
        Assert.AreNotEqual(JsonValueKind.Null, history[0].GetProperty("xuLyXongLuc").ValueKind);
        foreach (var token in new[] { "audit-owner", "audit-manager" })
            Assert.AreEqual("DaXuLy", Data(await Call(ActionNames.SuCoLayTheoKhu, token, new { }))[0].GetProperty("trangThai").GetString());
    }

    [TestMethod]
    public async Task StaffIncident_CannotHandleUnassignedRoomEvenOwnReportOrForgedScope()
    {
        var ownId = await _db.ExecuteAsync("INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,mo_ta) VALUES (@p,@nb,'Thap','Báo cáo cũ')", new { p = _otherRoom, nb = _staff });
        var own = Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-staff", new { }));
        Assert.IsFalse(own[0].GetProperty("coTheXuLy").GetBoolean());
        await _db.ExecuteAsync("INSERT INTO lich_kiem_tra (phong_id,thoi_gian,trang_thai,nhan_vien_id) VALUES (@p,NOW(),'HoanThanh',@nv)", new { p = _room, nv = _staff });
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = ownId, trangThai = "DangXuLy", phongId = _room, nhanVienId = _staff, khuTroId = _site })).Success);
        Assert.AreEqual("Moi", await _db.ScalarT<string>("SELECT trang_thai FROM su_co WHERE id=@id", new { id = ownId }));
        var id = Data(await Call(ActionNames.SuCoTao, "audit-tenant", new { moTa = "Hỏng đèn" })).GetProperty("suCoId").GetInt32();
        await AddAccount("audit-unassigned-staff", VaiTroNguoiDung.NhanVien);
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-unassigned-staff", new { suCoId = id, trangThai = "DangXuLy", nhanVienId = _staff })).Success);
        await _db.ExecuteAsync("DELETE FROM lich_kiem_tra WHERE nhan_vien_id=@nv", new { nv = _staff });
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "DangXuLy" })).Success);
        Assert.AreEqual("Moi", await _db.ScalarT<string>("SELECT trang_thai FROM su_co WHERE id=@id", new { id }));
    }

    [TestMethod]
    public async Task StaffIncident_ForwardOnlyAndPermissionRevocationRemainEnforced()
    {
        var id = Data(await Call(ActionNames.SuCoTao, "audit-tenant", new { moTa = "Hỏng điện" })).GetProperty("suCoId").GetInt32();
        await _db.ExecuteAsync("INSERT INTO lich_kiem_tra (phong_id,thoi_gian,trang_thai,nhan_vien_id) VALUES (@p,NOW(),'HoanThanh',@nv)", new { p = _room, nv = _staff });
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "DaXuLy", ketQua = "Bỏ bước tiếp nhận" })).Success);
        Data(await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "DangXuLy" }));
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "Moi" })).Success);
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "DaXuLy", ketQua = "   " })).Success);
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "DaXuLy", ketQua = new string('x', 1001) })).Success);
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "NhanVien", thuHoi = new[] { ActionNames.SuCoCapNhatTrangThai } }));
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-staff", new { suCoId = id, trangThai = "DaXuLy", ketQua = "Đã sửa" })).Success);
        Assert.AreEqual("DangXuLy", await _db.ScalarT<string>("SELECT trang_thai FROM su_co WHERE id=@id", new { id }));
    }

    [TestMethod]
    public async Task TenantIncident_HistoryIsPrivateAndShowsResolutionAcrossRoles()
    {
        var incidentId = Data(await Call(ActionNames.SuCoTao, "audit-tenant", new { mucDo = "Cao", moTa = "Rò rỉ vòi nước" })).GetProperty("suCoId").GetInt32();
        var sameRoomTenant = await AddTenant("audit-roommate", "100000000105", _room);
        Data(await Call(ActionNames.SuCoTao, "audit-roommate", new { moTa = "Báo cáo riêng của người ở cùng" }));
        Data(await Call(ActionNames.SuCoTao, "audit-other", new { moTa = "Báo cáo ở khu khác" }));
        foreach (var token in new[] { "audit-owner", "audit-manager", "audit-reception" })
            Assert.IsTrue(Data(await Call(ActionNames.SuCoLayTheoKhu, token, new { })).EnumerateArray()
                .Any(x => x.GetProperty("id").GetInt32() == incidentId), token);
        await AddAccount("audit-other-manager", VaiTroNguoiDung.QuanLy, _otherSite);
        Assert.IsFalse(Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-other-manager", new { khuTroId = _site })).EnumerateArray()
            .Any(x => x.GetProperty("id").GetInt32() == incidentId));

        foreach (var status in new[] { "DangXuLy", "DaXuLy" })
        {
            Data(await Call(ActionNames.SuCoCapNhatTrangThai, "audit-manager", new { suCoId = incidentId, trangThai = status, ketQua = "Đã thay vòi nước" }));
            var history = Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-tenant", new { khuTroId = _otherSite, phongId = _otherRoom, nguoiBaoCaoId = sameRoomTenant }));
            Assert.AreEqual(1, history.GetArrayLength());
            Assert.AreEqual(incidentId, history[0].GetProperty("id").GetInt32());
            Assert.AreEqual(status, history[0].GetProperty("trangThai").GetString());
            Assert.AreEqual("Đã thay vòi nước", history[0].GetProperty("ketQua").GetString());
            if (status == "DaXuLy") Assert.AreNotEqual(JsonValueKind.Null, history[0].GetProperty("xuLyXongLuc").ValueKind);
        }
        Assert.AreEqual(0, Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-pending", new { })).GetArrayLength());
        Assert.IsFalse((await Call(ActionNames.SuCoCapNhatTrangThai, "audit-tenant", new { suCoId = incidentId, trangThai = "DaXuLy" })).Success);
    }

    [TestMethod]
    public async Task DynamicPermissions_SelfReadRequiresAuthentication_AndSurvivesEmptyCustomGrants()
    {
        Assert.IsFalse((await Call(ActionNames.PHAN_QUYEN_CUA_TOI, "", new { })).Success);
        await _db.ExecuteAsync("INSERT INTO quyen_vai_tro_tuy_chinh (vai_tro) VALUES ('QuanLy')");
        var mine = Data(await Call(ActionNames.PHAN_QUYEN_CUA_TOI, "audit-manager", new { }));
        Assert.AreEqual("QuanLy", mine.GetProperty("vaiTro").GetString());
        Assert.AreEqual(_site, mine.GetProperty("khuTroId").GetInt32());
        CollectionAssert.AreEquivalent(new[] { ActionNames.PHAN_QUYEN_CUA_TOI },
            mine.GetProperty("quyen").EnumerateArray().Select(a => a.GetString()).ToArray());
        Assert.IsTrue(mine.GetProperty("hoTro").EnumerateArray().Any(a => a.GetString() == ActionNames.PHONG_XOA));
        Assert.IsFalse((await Call(ActionNames.PHONG_LAY_TAT_CA, "audit-manager", new { })).Success);
        var owner = Data(await Call(ActionNames.PHAN_QUYEN_CUA_TOI, "audit-owner", new { }));
        Assert.AreEqual(JsonValueKind.Null, owner.GetProperty("khuTroId").ValueKind);
    }

    [TestMethod]
    public async Task DynamicPermissions_UnsupportedGrantRejectedBeforeAnyWrite()
    {
        foreach (var action in new[] { ActionNames.TAI_KHOAN_XOA, ActionNames.KHU_TRO_XOA, ActionNames.KHACH_THUE_XOA, "UNKNOWN" })
        {
            var response = await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new
            {
                vaiTro = "QuanLy", thuHoi = new[] { ActionNames.PHONG_LAY_TAT_CA },
                capQuyen = new[] { ActionNames.PHONG_XOA, action }
            });
            Assert.IsFalse(response.Success, action);
            StringAssert.Contains(response.Message, "không hỗ trợ");
            Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro_tuy_chinh WHERE vai_tro='QuanLy'"));
            Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro WHERE vai_tro='QuanLy'"));
        }
    }

    [TestMethod]
    public async Task DynamicPermissions_LegacyUnsupportedRowsRemainStored_ButCannotAuthorize()
    {
        await _db.ExecuteAsync("INSERT INTO quyen_vai_tro (vai_tro,hanh_dong) VALUES ('QuanLy',@a)", new { a = ActionNames.TAI_KHOAN_LAY_TAT_CA });
        Assert.IsFalse((await Call(ActionNames.TAI_KHOAN_LAY_TAT_CA, "audit-manager", new { })).Success);
        var mine = Data(await Call(ActionNames.PHAN_QUYEN_CUA_TOI, "audit-manager", new { }));
        Assert.IsFalse(mine.GetProperty("quyen").EnumerateArray().Any(a => a.GetString() == ActionNames.TAI_KHOAN_LAY_TAT_CA));
        var matrix = Data(await Call(ActionNames.PHAN_QUYEN_LAY_MA_TRAN, "audit-admin", new { }));
        Assert.IsFalse(matrix.GetProperty("hieuLuc").EnumerateArray().Any(a =>
            a.GetProperty("vaiTro").GetString() == "QuanLy" && a.GetProperty("hanhDong").GetString() == ActionNames.TAI_KHOAN_LAY_TAT_CA));
        var ceiling = matrix.GetProperty("hoTro").EnumerateArray().Single(a => a.GetProperty("vaiTro").GetString() == "QuanLy").GetProperty("hanhDong");
        Assert.IsTrue(ceiling.EnumerateArray().Any(a => a.GetString() == ActionNames.PHONG_XOA));
        Assert.IsFalse(ceiling.EnumerateArray().Any(a => a.GetString() == ActionNames.TAI_KHOAN_LAY_TAT_CA));
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "QuanLy", capQuyen = new[] { ActionNames.PHONG_XOA } }));
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro WHERE vai_tro='QuanLy' AND hanh_dong=@a", new { a = ActionNames.TAI_KHOAN_LAY_TAT_CA }));
    }

    [TestMethod]
    public async Task DynamicPermissions_RecoveryAndSelfReadCannotBeRevoked()
    {
        foreach (var action in new[] { ActionNames.DANG_NHAP, ActionNames.PHAN_QUYEN_LAY_MA_TRAN, ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, ActionNames.PHAN_QUYEN_CUA_TOI })
        {
            Assert.IsFalse((await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "Administrator", thuHoi = new[] { action } })).Success, action);
            Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro_tuy_chinh WHERE vai_tro='Administrator'"));
        }
        Assert.IsFalse((await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "QuanLy", thuHoi = new[] { ActionNames.PHAN_QUYEN_CUA_TOI } })).Success);
        Data(await Call(ActionNames.PHAN_QUYEN_LAY_MA_TRAN, "audit-admin", new { }));
    }

    [TestMethod]
    public async Task DynamicPermissions_FailedWriteRollsBackEntireBatch()
    {
        await _db.ExecuteAsync("INSERT INTO quyen_vai_tro (vai_tro,hanh_dong) VALUES ('QuanLy',@a)", new { a = ActionNames.PHONG_THEM });
        await _db.ExecuteAsync("CREATE TRIGGER audit_fail_permission BEFORE INSERT ON quyen_vai_tro FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture failure'");
        var response = await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "QuanLy", thuHoi = new[] { ActionNames.PHONG_THEM }, capQuyen = new[] { ActionNames.PHONG_XOA } });
        Assert.IsFalse(response.Success);
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro_tuy_chinh WHERE vai_tro='QuanLy'"));
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro WHERE vai_tro='QuanLy' AND hanh_dong=@a", new { a = ActionNames.PHONG_THEM }));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM quyen_vai_tro WHERE vai_tro='QuanLy' AND hanh_dong=@a", new { a = ActionNames.PHONG_XOA }));
    }

    [TestMethod]
    public async Task DynamicPermissions_ManagerRoomDelete_GrantScopeAndRevoke()
    {
        var empty = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'empty',1,1)", new { k = _site });
        Assert.IsFalse((await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = empty })).Success);
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "QuanLy", capQuyen = new[] { ActionNames.PHONG_XOA } }));
        var forbidden = await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = _otherRoom });
        var missing = await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = -1 });
        Assert.IsFalse(forbidden.Success);
        Assert.AreEqual(missing.Message, forbidden.Message);
        Data(await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = empty }));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM phong WHERE id=@id", new { id = empty }));
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "QuanLy", thuHoi = new[] { ActionNames.PHONG_XOA } }));
        Assert.IsFalse((await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = _room })).Success);
    }

    [TestMethod]
    public async Task DynamicPermissions_RoomDelete_PreservesCascadeHistoryAndForeignKeyHistory()
    {
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "QuanLy", capQuyen = new[] { ActionNames.PHONG_XOA } }));
        var empty = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'history',1,1)", new { k = _site });
        var booking = await _db.ExecuteAsync("INSERT INTO dat_lich_xem_phong (phong_id,ho_ten,so_dien_thoai,thoi_gian) VALUES (@p,'Fixture','0900000000',NOW())", new { p = empty });
        var inspection = await _db.ExecuteAsync("INSERT INTO lich_kiem_tra (phong_id,thoi_gian) VALUES (@p,NOW())", new { p = empty });
        var response = await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = empty });
        Assert.IsFalse(response.Success);
        StringAssert.Contains(response.Message, "lịch sử");
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM dat_lich_xem_phong WHERE id=@id", new { id = booking }));
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM lich_kiem_tra WHERE id=@id", new { id = inspection }));
        await _db.ExecuteAsync("DELETE FROM dat_lich_xem_phong WHERE id=@id", new { id = booking });
        Assert.IsFalse((await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = empty })).Success, "Inspection history alone must prevent cascade.");
        await _db.ExecuteAsync("DELETE FROM lich_kiem_tra WHERE id=@id", new { id = inspection });
        await _db.ExecuteAsync("INSERT INTO lich_su_cu_tru (tai_khoan_khach_id,phong_id,khu_tro_id,loai_bien_dong) VALUES (@t,@p,@k,'TraPhong')", new { t = _tenant, p = empty, k = _site });
        response = await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = empty });
        Assert.IsFalse(response.Success);
        StringAssert.Contains(response.Message, "lịch sử");
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM phong WHERE id=@id", new { id = empty }));
    }

    [TestMethod]
    public async Task DynamicPermissions_ManagerRoomDelete_StillProtectsResidentsAndOpenContracts()
    {
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "QuanLy", capQuyen = new[] { ActionNames.PHONG_XOA } }));
        var response = await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = _room });
        Assert.IsFalse(response.Success);
        StringAssert.Contains(response.Message, "cư dân");
        var empty = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'contract',1,1)", new { k = _site });
        await _db.ExecuteAsync("INSERT INTO hop_dong (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,tien_coc,gia_thue,trang_thai) VALUES (@p,@t,CURDATE(),DATE_ADD(CURDATE(),INTERVAL 1 MONTH),0,1,'ChoNhanPhong')", new { p = empty, t = _pending });
        response = await Call(ActionNames.PHONG_XOA, "audit-manager", new { phongId = empty });
        Assert.IsFalse(response.Success);
        StringAssert.Contains(response.Message, "hợp đồng");
    }

    [TestMethod]
    public async Task DynamicPermissions_ProfileUpdateCannotBypassSeparateTamTruOrMoveRevocation()
    {
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-admin", new { vaiTro = "QuanLy", thuHoi = new[] { ActionNames.KHACH_THUE_CAP_NHAT_TAM_TRU, ActionNames.KHACH_THUE_CHUYEN_PHONG } }));
        var fields = new Dictionary<string, object?>
        {
            ["taiKhoanId"] = _tenant, ["hoTen"] = "Updated", ["cccd"] = "100000000101",
            ["ngaySinh"] = "2000-01-01", ["soDienThoai"] = "0900000000", ["queQuan"] = "Test",
            ["daDangKyTamTru"] = true
        };
        Assert.IsFalse((await Call(ActionNames.KHACH_THUE_CAP_NHAT, "audit-manager", fields)).Success);
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT da_dang_ky_tam_tru FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id = _tenant }));
        fields.Remove("daDangKyTamTru");
        fields["phongId"] = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'move',1,2)", new { k = _site });
        Assert.IsFalse((await Call(ActionNames.KHACH_THUE_CAP_NHAT, "audit-manager", fields)).Success);
        Assert.AreEqual(_room, await _db.ScalarT<int>("SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id = _tenant }));
        fields["phongId"] = _room;
        Data(await Call(ActionNames.KHACH_THUE_CAP_NHAT, "audit-manager", fields));
        Assert.AreEqual("Updated", await _db.ScalarT<string>("SELECT ho_ten FROM tai_khoan WHERE id=@id", new { id = _tenant }));
        Assert.IsFalse((await Call(ActionNames.KHACH_THUE_XOA, "audit-manager", new { taiKhoanId = _pending })).Success);
    }

    [TestMethod]
    public async Task PermissionMatrix_PublishesRoleCeilings_WithoutLegacyGrants()
    {
        await _db.ExecuteAsync("INSERT INTO quyen_vai_tro (vai_tro,hanh_dong) VALUES ('QuanLy',@a)",
            new { a = ActionNames.KHACH_THUE_XOA });
        var matrix = Data(await Call(ActionNames.PHAN_QUYEN_LAY_MA_TRAN, "audit-admin", new { }));
        Assert.IsTrue(matrix.TryGetProperty("hoTro", out var supported), "The permission UI needs a role ceiling.");
        Assert.AreEqual(7, supported.GetArrayLength());
        var manager = supported.EnumerateArray().Single(r => r.GetProperty("vaiTro").GetString() == "QuanLy")
            .GetProperty("hanhDong").EnumerateArray().Select(a => a.GetString()).ToArray();
        CollectionAssert.Contains(manager, ActionNames.PHONG_THEM);
        CollectionAssert.Contains(manager, ActionNames.PHONG_CAP_NHAT);
        CollectionAssert.Contains(manager, ActionNames.PHONG_XOA);
        CollectionAssert.DoesNotContain(manager, ActionNames.KHACH_THUE_XOA);
        var police = supported.EnumerateArray().Single(r => r.GetProperty("vaiTro").GetString() == "CongAn")
            .GetProperty("hanhDong").EnumerateArray().Select(a => a.GetString()).ToArray();
        CollectionAssert.Contains(police, ActionNames.XuatHoSoTamTru);
        CollectionAssert.DoesNotContain(police, ActionNames.PHONG_THEM);
    }

    [TestMethod]
    public async Task InspectionReject_RequiresNonblankReason()
    {
        var booked = Data(await Call(ActionNames.KhachThueDatLich, "audit-pending", new { phongId = _otherRoom, hoTen = "Test", soDienThoai = "0900000001", thoiGian = DateTime.Now.AddDays(1) }));
        var lichId = booked.GetProperty("lichId").GetInt32();
        Assert.IsFalse((await Call(ActionNames.LichKiemTraTuChoi, "audit-reception", new { lichId, lyDo = "   " })).Success);
        Data(await Call(ActionNames.LichKiemTraTuChoi, "audit-reception", new { lichId, lyDo = "Khung giờ không phù hợp." }));
    }
}

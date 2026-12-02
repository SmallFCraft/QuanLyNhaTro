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
    private int _site, _otherSite, _room, _otherRoom, _manager, _staff, _tenant, _pending, _otherPending;

    [TestInitialize]
    public async Task Setup()
    {
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        _sessions = new SessionStore();
        _router = new RequestRouter(_db, _sessions);
        _site = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('A','Test')");
        _otherSite = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('B','Test')");
        _room = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'101',1000000,2)", new { k = _site });
        _otherRoom = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'101',1000000,2)", new { k = _otherSite });
        await AddAccount("audit-owner", VaiTroNguoiDung.ChuTro);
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
        _router.HandleAsync(RequestPacket.Create(action, token, data), new ClientContext("role-audit"));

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
        var response = await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-owner", new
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
        Data(await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "audit-owner", new { vaiTro = "CongAn", thuHoi = new[] { ActionNames.PHONG_LAY_TAT_CA } }));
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
        Data(await Call(ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU, "audit-owner", new { tenDangNhap = "audit-other", matKhauMoi = newPassword }));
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
    public async Task StaffIncident_ListsOnlyOwnReports()
    {
        var otherStaff = await AddAccount("audit-staff-2", VaiTroNguoiDung.NhanVien);
        await _db.ExecuteAsync("INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,mo_ta) VALUES (@p,@nb,'Thap','Rò rỉ')", new { p = _room, nb = _staff });
        await _db.ExecuteAsync("INSERT INTO su_co (phong_id,nguoi_bao_cao_id,muc_do,mo_ta) VALUES (@p,@nb,'Cao','Của người khác')", new { p = _room, nb = otherStaff });
        var mine = Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-staff", new { }));
        Assert.AreEqual(1, mine.GetArrayLength());
        Assert.AreEqual("Rò rỉ", mine[0].GetProperty("moTa").GetString());
        Assert.AreEqual(2, Data(await Call(ActionNames.SuCoLayTheoKhu, "audit-owner", new { })).GetArrayLength());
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

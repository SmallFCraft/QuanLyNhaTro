using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass, DoNotParallelize]
public sealed class AdministratorRouterTests
{
    [TestMethod]
    public async Task ConsoleLoginAndLogs_AreUnavailableOverTcp_OwnerCannotElevate()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        await db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('existing-owner',@hash,'Existing owner','ChuTro')", new { hash = PasswordHasher.Hash("TestPasswordOnly123!") });
        await db.ExecuteAsync("INSERT INTO cau_hinh_he_thong (id,chu_tai_khoan) VALUES (1,'Existing configuration') ON DUPLICATE KEY UPDATE chu_tai_khoan='Existing configuration'");
        var setup = new AdministratorSetup(db);
        Assert.IsTrue(await setup.RequiredAsync());
        await setup.CreateAsync("test-system", "TestPasswordOnly123!", "TestPasswordOnly123!");
        Assert.IsFalse(await setup.RequiredAsync());
        Assert.IsFalse(await new AdministratorSetup(db).RequiredAsync(), "Khởi động lại vẫn dùng Administrator đã tạo.");
        Assert.AreEqual("Existing configuration", await db.ScalarT<string>("SELECT chu_tai_khoan FROM cau_hinh_he_thong WHERE id=1"));
        Assert.AreEqual(1, await db.ScalarT<int>("SELECT COUNT(*) FROM tai_khoan WHERE ten_dang_nhap='existing-owner' AND vai_tro='ChuTro'"));
        await Assert.ThrowsExceptionAsync<QuanLyTro.Shared.Models.BusinessRuleException>(() =>
            setup.CreateAsync("second-system", "TestPasswordOnly123!", "TestPasswordOnly123!"));
        await db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('test-owner',@hash,'Owner','ChuTro')", new { hash = PasswordHasher.Hash("TestPasswordOnly123!") });
        var router = new RequestRouter(db, new SessionStore());
        var login = RequestPacket.Create(ActionNames.DANG_NHAP, null, new { tenDangNhap = "test-system", matKhau = "TestPasswordOnly123!" });
        Assert.IsFalse((await router.HandleAsync(login, new ClientContext("tcp"))).Success);
        var console = await router.HandleConsoleAsync(login);
        Assert.IsTrue(console.Success, console.Message);
        var token = JsonSerializer.SerializeToElement(console.Data, JsonDefaults.Options).GetProperty("token").GetString();
        Assert.IsTrue((await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.NhatKyLay, token))).Success);
        Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(ActionNames.NhatKyLay, token), new ClientContext("tcp"))).Success);
        var ownerLogin = RequestPacket.Create(ActionNames.DANG_NHAP, null, new { tenDangNhap = "test-owner", matKhau = "TestPasswordOnly123!" });
        Assert.IsFalse((await router.HandleConsoleAsync(ownerLogin)).Success);
        var owner = await router.HandleAsync(ownerLogin, new ClientContext("tcp"));
        var ownerToken = JsonSerializer.SerializeToElement(owner.Data, JsonDefaults.Options).GetProperty("token").GetString();
        foreach (var action in new[] { ActionNames.NhatKyLay, ActionNames.CAU_HINH_DAY_DU, ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO,
            ActionNames.CAU_HINH_EMAIL_LAY, ActionNames.CAU_HINH_EMAIL_LUU, ActionNames.CAU_HINH_EMAIL_XOA, ActionNames.CAU_HINH_EMAIL_XAC_THUC })
            Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(action, ownerToken), new ClientContext("tcp"))).Success, action);
        Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_TAO, ownerToken, new { tenDangNhap = "elevated", matKhau = "TestPasswordOnly123!", hoTen = "Denied", vaiTro = "Administrator" }), new ClientContext("tcp"))).Success);
        Assert.IsTrue((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_TAO, ownerToken, new { tenDangNhap = "employee", matKhau = "TestPasswordOnly123!", hoTen = "Employee", vaiTro = "NhanVien", chuyenMon = "KyThuat" }), new ClientContext("tcp"))).Success);
        Assert.IsTrue((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_TAO, ownerToken, new { tenDangNhap = "reception", matKhau = "TestPasswordOnly123!", hoTen = "Reception", vaiTro = "LeTan" }), new ClientContext("tcp"))).Success);
        var accounts = await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_LAY_TAT_CA, ownerToken), new ClientContext("tcp"));
        var rows = JsonSerializer.SerializeToElement(accounts.Data, JsonDefaults.Options);
        CollectionAssert.AreEquivalent(new[] { "NhanVien", "LeTan" }, rows.EnumerateArray().Select(row => row.GetProperty("vaiTro").GetString()).ToArray());
        var id = await db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='employee'");
        var update = await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_CAP_NHAT, ownerToken,
            new { taiKhoanId = id, hoTen = "Updated employee", vaiTro = "NhanVien", khuTroId = (int?)null }), new ClientContext("tcp"));
        Assert.IsTrue(update.Success, update.Message);
        Assert.AreEqual("NhanVien", await db.ScalarT<string>("SELECT vai_tro FROM tai_khoan WHERE id=@id", new { id }));
        Assert.AreEqual("KyThuat", await db.ScalarT<string>("SELECT chuyen_mon FROM tai_khoan WHERE id=@id", new { id }));
        foreach (var role in new[] { "Administrator", "ChuTro", "CongAn", "KhachThue" })
            Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_CAP_NHAT, ownerToken,
                new { taiKhoanId = id, vaiTro = role }), new ClientContext("tcp"))).Success, role);
        Assert.IsTrue((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_KHOA, ownerToken,
            new { tenDangNhap = "employee", lyDo = "Test lock" }), new ClientContext("tcp"))).Success);
        Assert.AreEqual(1, await db.ScalarT<int>("SELECT bi_khoa FROM tai_khoan WHERE id=@id", new { id }));
        Assert.IsTrue((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_MO_KHOA, ownerToken,
            new { tenDangNhap = "employee" }), new ClientContext("tcp"))).Success);
        Assert.AreEqual(0, await db.ScalarT<int>("SELECT bi_khoa FROM tai_khoan WHERE id=@id", new { id }));
        Assert.IsTrue((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_CAP_NHAT, ownerToken,
            new { taiKhoanId = id, vaiTro = "LeTan" }), new ClientContext("tcp"))).Success);
        Assert.AreEqual(0, await db.ScalarT<int>("SELECT COUNT(*) FROM tai_khoan WHERE id=@id AND chuyen_mon IS NOT NULL", new { id }));
        Assert.IsFalse(DefaultPermissions.Allowed(QuanLyTro.Shared.Models.VaiTroNguoiDung.NhanVien, ActionNames.HOA_DON_THANH_TOAN));
        Assert.IsTrue(DefaultPermissions.Allowed(QuanLyTro.Shared.Models.VaiTroNguoiDung.LeTan, ActionNames.HOA_DON_THANH_TOAN));
    }

    [DataTestMethod]
    [DataRow("legacy")]
    [DataRow("paged")]
    [DataRow("table")]
    public async Task OwnerAccountLists_IncludeEmployees_ExcludeUnmanagedRoles(string format)
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        await db.ExecuteAsync(@"INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro)
            VALUES ('employee','unused','Employee','NhanVien'),('reception','unused','Reception','LeTan'),
                ('manager','unused','Manager','QuanLy'),('owner','unused','Owner','ChuTro'),
                ('police','unused','Police','CongAn'),('tenant','unused','Tenant','KhachThue')");
        var session = new SessionInfo(0, "owner", QuanLyTro.Shared.Models.VaiTroNguoiDung.ChuTro, null, null, "test");
        var service = new QuanLyTro.Server.Services.AccountService(db, new SessionStore());
        JsonElement Data(object value) => JsonSerializer.SerializeToElement(value, JsonDefaults.Options);
        var result = Data(format == "table"
            ? await new QuanLyTro.Server.Services.TableListService(db).ListAsync(ActionNames.TAI_KHOAN_LAY_TAT_CA, session, Data(new { table = true }))
            : await service.ListAsync(session, format == "paged" ? Data(new { page = 1 }) : default));
        var rows = format == "legacy" ? result : result.GetProperty(format == "table" ? "data" : "rows");
        CollectionAssert.AreEquivalent(new[] { "NhanVien", "LeTan", "QuanLy" }, rows.EnumerateArray().Select(row => row.GetProperty("vaiTro").GetString()).ToArray());
        if (format == "legacy") return;
        var searched = Data(format == "table"
            ? await new QuanLyTro.Server.Services.TableListService(db).ListAsync(ActionNames.TAI_KHOAN_LAY_TAT_CA, session, Data(new { table = true, search = "Nhân viên" }))
            : await service.ListAsync(session, Data(new { page = 1, keyword = "Nhân viên" })));
        Assert.AreEqual(3, searched.GetProperty(format == "table" ? "recordsTotal" : "unfilteredTotal").GetInt32());
        Assert.AreEqual(1, searched.GetProperty(format == "table" ? "recordsFiltered" : "total").GetInt32());
        Assert.AreEqual("NhanVien", searched.GetProperty(format == "table" ? "data" : "rows")[0].GetProperty("vaiTro").GetString());
    }
}

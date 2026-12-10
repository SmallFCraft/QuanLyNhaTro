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
        foreach (var action in new[] { ActionNames.NhatKyLay, ActionNames.CAU_HINH_DAY_DU, ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO })
            Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(action, ownerToken), new ClientContext("tcp"))).Success, action);
        Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_TAO, ownerToken, new { tenDangNhap = "elevated", matKhau = "TestPasswordOnly123!", hoTen = "Denied", vaiTro = "Administrator" }), new ClientContext("tcp"))).Success);
        Assert.IsTrue((await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_TAO, ownerToken, new { tenDangNhap = "reception", matKhau = "TestPasswordOnly123!", hoTen = "Reception", vaiTro = "LeTan" }), new ClientContext("tcp"))).Success);
        var accounts = await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_LAY_TAT_CA, ownerToken), new ClientContext("tcp"));
        var rows = JsonSerializer.SerializeToElement(accounts.Data, JsonDefaults.Options);
        Assert.AreEqual(1, rows.GetArrayLength());
        Assert.AreEqual("LeTan", rows[0].GetProperty("vaiTro").GetString());
    }
}

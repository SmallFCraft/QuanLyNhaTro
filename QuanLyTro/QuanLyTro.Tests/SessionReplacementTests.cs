using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Tests;

[TestClass]
public class SessionReplacementTests
{
    [TestMethod]
    public async Task NewSessionReplacesOnlySameAccountAndSurvivesOldLogout()
    {
        var store = new SessionStore();
        var first = new SessionInfo(1, "one", VaiTroNguoiDung.NhanVien, null, null, "first");
        var other = first with { TaiKhoanId = 2, Token = "other" };
        var latest = first with { Token = "latest" };
        await store.AddAsync(first);
        await store.AddAsync(other);
        await store.AddAsync(latest);
        Assert.IsNull(await store.GetAsync(first.Token));
        await store.RemoveAsync(first.Token);
        Assert.AreEqual(latest, await store.GetAsync(latest.Token));
        Assert.AreEqual(other, await store.GetAsync(other.Token));
    }
}

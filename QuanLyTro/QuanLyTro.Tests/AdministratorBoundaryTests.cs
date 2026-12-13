using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Tests;

[TestClass]
public sealed class AdministratorBoundaryTests
{
    [TestMethod]
    public void BrowserProfile_UsesFallbackWhenPreferredPathCannotBeCreated()
    {
        var method = typeof(QuanLyTro.Server.AdministratorForm).GetMethod("PrepareBrowserProfileDirectory",
            System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic)!;
        var blocked = Path.GetTempFileName();
        try
        {
            var profile = (string)method.Invoke(null, new object[] { blocked })!;
            Assert.AreEqual(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "QuanLyTro", "ServerWebView2"), profile);
            Assert.IsTrue(Directory.Exists(profile));
        }
        finally { File.Delete(blocked); }
    }

    [TestMethod]
    public void Administrator_ManagesSystemWithoutBusinessWrites()
    {
        Assert.IsTrue(Enum.TryParse<VaiTroNguoiDung>("Administrator", out var admin));
        foreach (var action in new[] { ActionNames.NhatKyLay, ActionNames.TAI_KHOAN_TAO,
            ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, ActionNames.CAU_HINH_CAP_NHAT,
            ActionNames.CAU_HINH_EMAIL_LAY, ActionNames.CAU_HINH_EMAIL_LUU, ActionNames.CAU_HINH_EMAIL_XOA,
            ActionNames.CAU_HINH_EMAIL_XAC_THUC })
            Assert.IsTrue(DefaultPermissions.Allowed(admin, action), action);
        foreach (var action in new[] { ActionNames.HOA_DON_THANH_TOAN, ActionNames.HopDongTao,
            ActionNames.DeXuatDuyet, ActionNames.KHACH_THUE_CHUYEN_PHONG })
            Assert.IsFalse(DefaultPermissions.Allowed(admin, action), action);
    }

    [TestMethod]
    public void Owner_ObservesAndApproves_ButCannotRegainTechnicalOrDailyWrites()
    {
        foreach (var action in new[] { ActionNames.NhatKyLay, ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO,
            ActionNames.CAU_HINH_DAY_DU, ActionNames.CAU_HINH_CAP_NHAT,
            ActionNames.CAU_HINH_EMAIL_LAY, ActionNames.CAU_HINH_EMAIL_LUU, ActionNames.CAU_HINH_EMAIL_XOA, ActionNames.CAU_HINH_EMAIL_XAC_THUC,
            ActionNames.HOA_DON_THANH_TOAN, ActionNames.HOA_DON_TAO,
            ActionNames.HopDongTao, ActionNames.KHACH_THUE_CHUYEN_PHONG,
            ActionNames.SuCoCapNhatTrangThai })
        {
            Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.ChuTro, action), action);
            Assert.IsFalse(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.ChuTro).Contains(action), action);
        }
        foreach (var action in new[] { ActionNames.BaoCaoTongQuan, ActionNames.HOA_DON_LAY_TAT_CA,
            ActionNames.HopDongLayTatCa, ActionNames.DeXuatDuyet, ActionNames.KHU_TRO_PHAN_CONG_QUAN_LY,
            ActionNames.KHU_TRO_UY_QUYEN })
            Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.ChuTro, action), action);
    }

    [TestMethod]
    public void CashCollection_IsExclusiveToReception()
    {
        foreach (var role in Enum.GetValues<VaiTroNguoiDung>())
        {
            Assert.AreEqual(role == VaiTroNguoiDung.LeTan,
                DefaultPermissions.Allowed(role, ActionNames.HOA_DON_THANH_TOAN), role.ToString());
            Assert.AreEqual(role == VaiTroNguoiDung.LeTan,
                DefaultPermissions.SupportedActionsFor(role).Contains(ActionNames.HOA_DON_THANH_TOAN), role.ToString());
        }
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.CAU_HINH_LAY));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.DOI_SOAT_CHAY));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.CAU_HINH_DAY_DU));
    }
}

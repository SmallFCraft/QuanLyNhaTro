using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Tests;

[TestClass]
public class PermissionMatrixTests
{
    [TestMethod]
    public void DenyByDefault_UnknownAction_IsDenied()
    {
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, "KHONG_TON_TAI"));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.ChuTro, "KHONG_TON_TAI"));
    }

    [TestMethod]
    public void QuanLy_HasNoAccountAdmin_NoPermissionAdmin_NoRevenue()
    {
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.TAI_KHOAN_KHOA));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.TAI_KHOAN_TAO));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.CAU_HINH_CAP_NHAT));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, "THONG_KE_DOANH_THU"));
    }

    [TestMethod]
    public void QuanLy_ApprovedContractPowersDoNotExpandAdministration()
    {
        var supported = DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.QuanLy);
        foreach (var action in new[] { ActionNames.CAU_HINH_LAY, ActionNames.HOA_DON_THANH_TOAN })
            Assert.IsFalse(supported.Contains(action), action);

        foreach (var action in new[] { ActionNames.HopDongTao, ActionNames.HopDongSinhQr,
            ActionNames.HopDongCapNhatDieuKhoan, ActionNames.HopDongGhiNhanCoc,
            ActionNames.PHONG_CAP_NHAT, ActionNames.HopDongLayTatCa,
            ActionNames.PhuLucCapNhat, ActionNames.DatLichXacNhan, ActionNames.LichKiemTraGanNv,
            ActionNames.PHONG_THEM, ActionNames.HopDongGiaHan, ActionNames.HOA_DON_LAY_TAT_CA, ActionNames.DIEN_NUOC_GHI_SO })
            Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, action), action);
    }

    [TestMethod]
    public void NhanVien_CreatesInvoicesAndRecordsReadings_NoPaymentOrReconciliation()
    {
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.PHONG_LAY_TAT_CA));
        foreach (var action in new[]
        {
            ActionNames.DIEN_NUOC_LAY_KY_TRUOC,
            ActionNames.DIEN_NUOC_GHI_SO,
            ActionNames.HOA_DON_TAO,
            ActionNames.HOA_DON_LAY_TAT_CA,
        })
        {
            Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, action), action);
            Assert.IsTrue(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.NhanVien).Contains(action), action);
        }
        foreach (var denied in new[]
        {
            ActionNames.HOA_DON_THANH_TOAN,
            ActionNames.DOI_SOAT_CHAY,
        })
        {
            Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, denied), denied);
            Assert.IsFalse(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.NhanVien).Contains(denied), denied);
        }
    }

    [TestMethod]
    public void ChuTro_OverseesWithoutTechnicalOrDailyWrites()
    {
        foreach (var action in new[] { ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, ActionNames.NhatKyLay, ActionNames.CAU_HINH_CAP_NHAT, ActionNames.PHONG_THEM, ActionNames.HopDongTao, ActionNames.HOA_DON_THANH_TOAN })
            Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.ChuTro, action), action);
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.ChuTro, ActionNames.BaoCaoTongQuan));
    }

    [TestMethod]
    public void CongAn_ReadOnly_PhongOnly()
    {
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.CongAn, ActionNames.PHONG_LAY_TAT_CA));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.CongAn, ActionNames.PHONG_THEM) == false);
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.CongAn, ActionNames.KHACH_THUE_THEM) == false);
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.CongAn, ActionNames.KHU_TRO_THEM) == false);
    }

    [TestMethod]
    public void KhachThue_OnlyOwnProfileActions()
    {
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.KHACH_THUE_HO_SO_CUA_TOI));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.KHACH_THUE_THEM));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.PHONG_THEM));
    }

    [TestMethod]
    public void SupportedActions_QuanLyMayBeGrantedRoomDelete_ButNotByDefault()
    {
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.PHONG_XOA));
        Assert.IsFalse(DefaultPermissions.ActionsFor(VaiTroNguoiDung.QuanLy).Contains(ActionNames.PHONG_XOA));
        Assert.IsTrue(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.QuanLy).Contains(ActionNames.PHONG_XOA));
    }

    [TestMethod]
    public void SupportedActions_DoNotExpandAdminOrSitePowers()
    {
        var manager = DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.QuanLy);
        foreach (var action in new[]
        {
            ActionNames.TAI_KHOAN_XOA, ActionNames.TAI_KHOAN_KHOA, ActionNames.KHU_TRO_XOA,
            ActionNames.KHU_TRO_THEM, ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO,
            ActionNames.CAU_HINH_CAP_NHAT, ActionNames.KHU_TRO_UY_QUYEN, ActionNames.KHU_TRO_THU_HOI_UY_QUYEN, ActionNames.BaoCaoTongQuan,
            ActionNames.CAU_HINH_EMAIL_LAY, ActionNames.CAU_HINH_EMAIL_LUU, ActionNames.CAU_HINH_EMAIL_XOA, ActionNames.CAU_HINH_EMAIL_XAC_THUC,
        })
            Assert.IsFalse(manager.Contains(action), action);

        var reception = DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.LeTan);
        Assert.IsFalse(reception.Contains(ActionNames.PHONG_XOA));
        Assert.IsFalse(reception.Contains(ActionNames.KHACH_THUE_XOA));
        Assert.IsFalse(reception.Contains(ActionNames.KHACH_THUE_CAP_NHAT));

        var police = DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.CongAn);
        Assert.IsTrue(police.Contains(ActionNames.PHONG_LAY_TAT_CA));
        foreach (var action in new[] { ActionNames.PHONG_THEM, ActionNames.CAU_HINH_CAP_NHAT,
            ActionNames.CAU_HINH_EMAIL_LAY, ActionNames.CAU_HINH_EMAIL_LUU, ActionNames.CAU_HINH_EMAIL_XOA, ActionNames.CAU_HINH_EMAIL_XAC_THUC })
            Assert.IsFalse(police.Contains(action), action);
    }

    [TestMethod]
    public void PublicRegistrationStatus_IsGrantedToNoRole()
    {
        foreach (var role in Enum.GetValues<VaiTroNguoiDung>())
            Assert.IsFalse(DefaultPermissions.ActionsFor(role).Contains(ActionNames.KHACH_THUE_DANG_KY_TRANG_THAI), role.ToString());
    }

    [TestMethod]
    public void EveryDefaultAction_IsInsideSupportedCeiling()
    {
        foreach (var role in Enum.GetValues<VaiTroNguoiDung>())
        {
            var ceiling = DefaultPermissions.SupportedActionsFor(role);
            foreach (var action in DefaultPermissions.ActionsFor(role))
                Assert.IsTrue(ceiling.Contains(action), $"{role}:{action}");
        }
    }

    [TestMethod]
    public void OwnPermissionsAction_IsAuthenticatedReadOnly_AndNotInEditableCatalog()
    {
        Assert.IsTrue(DefaultPermissions.IsRegisteredAction(ActionNames.PHAN_QUYEN_CUA_TOI));
        foreach (var role in Enum.GetValues<VaiTroNguoiDung>())
        {
            Assert.IsTrue(DefaultPermissions.Allowed(role, ActionNames.PHAN_QUYEN_CUA_TOI), role.ToString());
            Assert.IsFalse(DefaultPermissions.ActionsFor(role).Contains(ActionNames.PHAN_QUYEN_CUA_TOI), role.ToString());
            Assert.IsFalse(DefaultPermissions.SupportedActionsFor(role).Contains(ActionNames.PHAN_QUYEN_CUA_TOI), role.ToString());
        }
    }

    [TestMethod]
    public void Reception_OwnsApprovalAndIdentity_ButNotAssignmentOrViewingActions()
    {
        foreach (var action in new[] { ActionNames.LichKiemTraLay, ActionNames.LichKiemTraDuyet,
            ActionNames.LichKiemTraTuChoi, ActionNames.DatLichXacNhan, ActionNames.DatLichChuyenThue })
            Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, action), action);
        foreach (var action in new[] { ActionNames.LichKiemTraNhanVien, ActionNames.LichKiemTraGanNv,
            ActionNames.LichKiemTraNhanViec, ActionNames.LichKiemTraHoanThanh })
        {
            Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, action), action);
            Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, action), action);
        }
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.LichKiemTraCuaToi));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.LichKiemTraNhanViec));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.LichKiemTraHoanThanh));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.LichKiemTraDuyet));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.DatLichChuyenThue));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.HopDongTao));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.SuCoCapNhatTrangThai));
    }

    [TestMethod]
    public void RoleCallsInShells_ArePermittedByDefault()
    {
        // QuanLy reset password is exposed by its JS shell; KhachThue loads account payment config for QR.
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.CAU_HINH_LAY));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.SuCoCapNhatTrangThai));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.SuCoCapNhatTrangThai));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.SuCoCapNhatTrangThai));
    }

    [TestMethod]
    public void NhanVien_OnlyCreatesInvoices_NoPaymentOrReconciliation()
    {
        // Nhân viên chỉ được lập/xem hóa đơn và ghi điện nước — KHÔNG thu tiền, KHÔNG đối soát
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.HOA_DON_TAO));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.HOA_DON_LAY_TAT_CA));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.DIEN_NUOC_GHI_SO));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.DIEN_NUOC_LAY_KY_TRUOC));

        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.HOA_DON_THANH_TOAN),
            "Nhân viên không được thu tiền");
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.DOI_SOAT_CHAY),
            "Nhân viên không được đối soát");
        Assert.IsFalse(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.NhanVien).Contains(ActionNames.HOA_DON_THANH_TOAN));
        Assert.IsFalse(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.NhanVien).Contains(ActionNames.DOI_SOAT_CHAY));
    }

    [TestMethod]
    public void LeTan_CanPayInvoicesCash_AndReadElectricityWater()
    {
        // Lễ tân được thu tiền mặt, xem hóa đơn, ghi điện nước — KHÔNG lập hợp đồng
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.HOA_DON_THANH_TOAN));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.HOA_DON_LAY_TAT_CA));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.DIEN_NUOC_GHI_SO));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.DIEN_NUOC_LAY_KY_TRUOC));

        Assert.IsTrue(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.LeTan).Contains(ActionNames.HOA_DON_THANH_TOAN));
        Assert.IsTrue(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.LeTan).Contains(ActionNames.HOA_DON_LAY_TAT_CA));
        Assert.IsTrue(DefaultPermissions.SupportedActionsFor(VaiTroNguoiDung.LeTan).Contains(ActionNames.DIEN_NUOC_GHI_SO));

        // Lễ tân KHÔNG được lập/cấp mã hợp đồng
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.HopDongTao));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.HopDongSinhQr));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.HopDongGhiNhanCoc));
    }

    [TestMethod]
    public void QuanLy_ReadsInvoicesAndOperatesContracts_WithoutCollectingCash()
    {
        // Quản lý kế thừa quyền hóa đơn của lễ tân, thêm hợp đồng trong khu (cần ủy quyền ở service)
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.HOA_DON_THANH_TOAN));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.HOA_DON_LAY_TAT_CA));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.DOI_SOAT_CHAY));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.DIEN_NUOC_GHI_SO));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.DIEN_NUOC_LAY_KY_TRUOC));

        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.HopDongTao));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.HopDongSinhQr));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.HopDongGhiNhanCoc));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.LichKiemTraGanNv));
    }
}

using QuanLyTro.Shared.Models;

namespace QuanLyTro.Shared.Protocol;

/// <summary>
/// Ma tran quyen mac dinh vai tro -> hanh dong. Deny-by-default:
/// cap khong co trong tu dien nghia la bi tu choi.
/// </summary>
public static class DefaultPermissions
{
    private static readonly HashSet<string> AllActions = BuildAllActions();

    private static readonly Dictionary<VaiTroNguoiDung, HashSet<string>> Matrix = BuildMatrix();

    public static bool Allowed(VaiTroNguoiDung role, string action) =>
        action == ActionNames.PHAN_QUYEN_CUA_TOI || Matrix.TryGetValue(role, out var set) && set.Contains(action);

    public static bool IsRegisteredAction(string action) => AllActions.Contains(action);

    public static IReadOnlyCollection<string> ActionsFor(VaiTroNguoiDung role) =>
        Matrix.TryGetValue(role, out var set) ? set.ToArray() : Array.Empty<string>();

    /// <summary>Trần hành động mà chủ trọ có thể cấp cho vai trò: mặc định + quyền cộng thêm đã duyệt.</summary>
    public static IReadOnlyCollection<string> SupportedActionsFor(VaiTroNguoiDung role)
    {
        var set = new HashSet<string>(ActionsFor(role), StringComparer.Ordinal);
        if (role == VaiTroNguoiDung.QuanLy) set.Add(ActionNames.PHONG_XOA);
        return set;
    }

    public static IReadOnlyCollection<string> AllActionNames => AllActions;

    private static HashSet<string> BuildAllActions()
    {
        var set = new HashSet<string>(StringComparer.Ordinal);
        foreach (var f in typeof(ActionNames).GetFields())
            if (f.GetValue(null) is string s) set.Add(s);
        return set;
    }

    private static Dictionary<VaiTroNguoiDung, HashSet<string>> BuildMatrix()
    {
        var all = AllActions;
        var m = new Dictionary<VaiTroNguoiDung, HashSet<string>>();

        // Chủ trọ giám sát, phân công và phê duyệt; không vận hành hay quản trị kỹ thuật.
        m[VaiTroNguoiDung.ChuTro] = new HashSet<string>(StringComparer.Ordinal)
        {
            ActionNames.DANG_NHAP, ActionNames.DANG_XUAT, ActionNames.DOI_MAT_KHAU,
            ActionNames.TAI_KHOAN_LAY_TAT_CA, ActionNames.TAI_KHOAN_TAO,
            ActionNames.TAI_KHOAN_CAP_NHAT, ActionNames.TAI_KHOAN_KHOA,
            ActionNames.TAI_KHOAN_MO_KHOA, ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU,
            ActionNames.TAI_KHOAN_XOA, ActionNames.CAU_HINH_LAY,
            ActionNames.KHU_TRO_LAY_TAT_CA, ActionNames.KHU_TRO_THEM,
            ActionNames.KHU_TRO_CAP_NHAT, ActionNames.KHU_TRO_PHAN_CONG_QUAN_LY,
            ActionNames.KHU_TRO_NGUNG_HOAT_DONG, ActionNames.KHU_TRO_XOA,
            ActionNames.KHU_TRO_UY_QUYEN, ActionNames.KHU_TRO_THU_HOI_UY_QUYEN,
            ActionNames.PHONG_LAY_TAT_CA, ActionNames.PHONG_LAY_CHI_TIET,
            ActionNames.KHACH_THUE_TIM_KIEM, ActionNames.KHACH_THUE_LAY_THEO_PHONG,
            ActionNames.KHACH_THUE_LAY_TRANG, ActionNames.TamTruFileDanhSach,
            ActionNames.TamTruFileLay, ActionNames.XuatHoSoTamTru, ActionNames.LichSuCuTruLay,
            ActionNames.HopDongLayTatCa, ActionNames.PhuLucLay,
            ActionNames.HopDongChamDut, ActionNames.DeXuatLayTatCa,
            ActionNames.DeXuatDuyet, ActionNames.DeXuatTuChoi,
            ActionNames.SuCoLayTheoKhu, ActionNames.HOA_DON_LAY_TAT_CA,
            ActionNames.BaoCaoTongQuan,
        };
        m[VaiTroNguoiDung.Administrator] = new HashSet<string>(StringComparer.Ordinal)
        {
            ActionNames.DANG_NHAP, ActionNames.DANG_XUAT, ActionNames.DOI_MAT_KHAU,
            ActionNames.TAI_KHOAN_LAY_TAT_CA, ActionNames.TAI_KHOAN_TAO,
            ActionNames.TAI_KHOAN_CAP_NHAT, ActionNames.TAI_KHOAN_KHOA,
            ActionNames.TAI_KHOAN_MO_KHOA, ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU,
            ActionNames.TAI_KHOAN_XOA, ActionNames.PHAN_QUYEN_LAY_MA_TRAN,
            ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, ActionNames.CAU_HINH_LAY,
            ActionNames.CAU_HINH_DAY_DU, ActionNames.CAU_HINH_CAP_NHAT,
            ActionNames.NhatKyLay,
            ActionNames.CAU_HINH_EMAIL_LAY, ActionNames.CAU_HINH_EMAIL_LUU, ActionNames.CAU_HINH_EMAIL_XOA, ActionNames.CAU_HINH_EMAIL_XAC_THUC,
        };

        // QuanLy: nghiệp vụ khu/phòng/người thuê, hóa đơn và tác vụ trong khu được gán;
        // hợp đồng chỉ dùng khi có ủy quyền được Chủ trọ ghi nhận tại dịch vụ.
        var ql = new HashSet<string>(StringComparer.Ordinal)
        {
            ActionNames.DANG_NHAP, ActionNames.DANG_XUAT, ActionNames.DOI_MAT_KHAU,
            ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU,
            ActionNames.KHU_TRO_LAY_TAT_CA,
            ActionNames.PHONG_LAY_TAT_CA, ActionNames.PHONG_LAY_CHI_TIET,
            ActionNames.PHONG_CAP_NHAT,
            ActionNames.KHACH_THUE_THEM, ActionNames.KHACH_THUE_CAP_NHAT,
            ActionNames.KHACH_THUE_CAP_NHAT_TAM_TRU, ActionNames.KHACH_THUE_CHUYEN_PHONG,
            ActionNames.KHACH_THUE_TRA_PHONG, ActionNames.KHACH_THUE_TIM_KIEM,
            ActionNames.KHACH_THUE_LAY_THEO_PHONG,
            ActionNames.TamTruFileDanhSach, ActionNames.TamTruFileLay,
            ActionNames.KHU_TRO_UY_QUYEN_CUA_TOI,
            // Hợp đồng/điều khoản/cọc/mã chỉ dùng khi có ủy quyền tại service.
            ActionNames.DatLichLay, ActionNames.DatLichChuyenThue, ActionNames.DatLichXacNhan,
            ActionNames.HopDongLayTatCa, ActionNames.HopDongTao, ActionNames.HopDongSinhQr,
            ActionNames.HopDongCapNhatDieuKhoan, ActionNames.HopDongGhiNhanCoc,
            ActionNames.PhuLucLay, ActionNames.PhuLucCapNhat,
            ActionNames.LichKiemTraLay, ActionNames.LichKiemTraDuyet, ActionNames.LichKiemTraTuChoi, ActionNames.LichKiemTraNhanVien, ActionNames.LichKiemTraGanNv,
            ActionNames.LichKiemTraNhanViec, ActionNames.LichKiemTraHoanThanh,
            ActionNames.HOA_DON_LAY_TAT_CA, ActionNames.DOI_SOAT_CHAY,
            ActionNames.HopDongGiaHan, ActionNames.PHONG_THEM,
            ActionNames.DIEN_NUOC_LAY_KY_TRUOC, ActionNames.DIEN_NUOC_GHI_SO,
            ActionNames.DeXuatTao, ActionNames.DeXuatLayTatCa,
            ActionNames.SuCoTao, ActionNames.SuCoLayTheoKhu, ActionNames.SuCoCapNhatTrangThai,
        };
        m[VaiTroNguoiDung.QuanLy] = ql;

        // LeTan: xem phòng + xử lý lịch và nghiệp vụ thu tiền/điện nước; không phân công/duyệt hợp đồng.
        m[VaiTroNguoiDung.LeTan] = new HashSet<string>(StringComparer.Ordinal)
        {
            ActionNames.DANG_NHAP, ActionNames.DANG_XUAT, ActionNames.DOI_MAT_KHAU,
            ActionNames.PHONG_LAY_TAT_CA, ActionNames.PHONG_LAY_CHI_TIET,
            ActionNames.DatLichLay, ActionNames.DatLichChuyenThue, ActionNames.DatLichXacNhan,
            ActionNames.LichKiemTraLay, ActionNames.LichKiemTraDuyet, ActionNames.LichKiemTraTuChoi, ActionNames.DatLichNhuCau,
            ActionNames.SuCoTao, ActionNames.SuCoLayTheoKhu,
            ActionNames.CAU_HINH_LAY, ActionNames.DOI_SOAT_CHAY,
            ActionNames.HOA_DON_LAY_TAT_CA, ActionNames.HOA_DON_THANH_TOAN,
            ActionNames.DIEN_NUOC_LAY_KY_TRUOC, ActionNames.DIEN_NUOC_GHI_SO,
        };

        // NhanVien: thao tác cá nhân, lập/xem hóa đơn, ghi điện nước và công việc được giao; không thu tiền.
        m[VaiTroNguoiDung.NhanVien] = new HashSet<string>(StringComparer.Ordinal)
        {
            ActionNames.DANG_NHAP, ActionNames.DANG_XUAT, ActionNames.DOI_MAT_KHAU,
            ActionNames.PHONG_LAY_TAT_CA,
            ActionNames.DIEN_NUOC_LAY_KY_TRUOC, ActionNames.DIEN_NUOC_GHI_SO,
            ActionNames.HOA_DON_TAO, ActionNames.HOA_DON_LAY_TAT_CA,
            ActionNames.LichKiemTraCuaToi, ActionNames.LichKiemTraNhanViec, ActionNames.LichKiemTraHoanThanh,
            ActionNames.DeXuatTao, ActionNames.SuCoTao, ActionNames.SuCoLayTheoKhu,
            ActionNames.SuCoCapNhatTrangThai,
        };

        // KhachThue: ho so + nghiep vu cua chinh minh.
        m[VaiTroNguoiDung.KhachThue] = new HashSet<string>(StringComparer.Ordinal)
        {
            ActionNames.DANG_NHAP, ActionNames.DANG_XUAT, ActionNames.DOI_MAT_KHAU,
            ActionNames.CAU_HINH_LAY, // đọc cấu hình SePay để vẽ QR thanh toán cho khách
            ActionNames.KHACH_THUE_HO_SO_CUA_TOI, ActionNames.KHACH_THUE_CAP_NHAT_LIEN_HE,
            ActionNames.KHACH_THUE_LAY_THEO_PHONG,
            ActionNames.TamTruFileNop, ActionNames.TamTruFileDanhSach, ActionNames.TamTruFileLay, ActionNames.TamTruFileXoa,
            // M3: nhan phong bang QR/PIN (BR-19) — duy nhat action hop dong cua KhachThue
            ActionNames.KhachThueDatLich, ActionNames.DatLichNhan, ActionNames.DatLichCuaToi,
            ActionNames.HopDongCuaToi, ActionNames.HopDongDongY, ActionNames.HopDongTuChoi, ActionNames.KhachThueNhanPhongQr,
            // M4a: khach thue chi xem hoa don phong cua minh
            ActionNames.HOA_DON_CUA_TOI,
            ActionNames.HOA_DON_KIEM_TRA,
            // M4b: khach thue gui de xuat + bao su co phong cua minh, va xem lai trang thai
            ActionNames.DeXuatTao, ActionNames.SuCoTao, ActionNames.SuCoLayTheoKhu,
        };

        // CongAn: chi doc phong/phu luc tra cuu (M5 se cong luu tru chi doc).
        m[VaiTroNguoiDung.CongAn] = new HashSet<string>(StringComparer.Ordinal)
        {
            ActionNames.DANG_NHAP, ActionNames.DANG_XUAT, ActionNames.DOI_MAT_KHAU,
            ActionNames.PHONG_LAY_TAT_CA, ActionNames.PHONG_LAY_CHI_TIET,
            ActionNames.XuatHoSoTamTru, ActionNames.LichSuCuTruLay,
            ActionNames.KHACH_THUE_LAY_THEO_PHONG,
        };

        foreach (var role in new[] { VaiTroNguoiDung.ChuTro, VaiTroNguoiDung.QuanLy })
            m[role].UnionWith(new[] { ActionNames.HOP_DONG_MAU_LAY, ActionNames.HOP_DONG_TAI_LIEU_DU_LIEU,
                ActionNames.HOP_DONG_TAI_LIEU_TAO, ActionNames.HOP_DONG_TAI_LIEU_LAY,
                ActionNames.HOP_DONG_TAI_LIEU_TEP_LUU, ActionNames.HOP_DONG_TAI_LIEU_TEP_TAI });
        m[VaiTroNguoiDung.ChuTro].Add(ActionNames.HOP_DONG_MAU_LUU);
        m[VaiTroNguoiDung.KhachThue].UnionWith(new[] { ActionNames.HOP_DONG_TAI_LIEU_LAY, ActionNames.HOP_DONG_TAI_LIEU_TEP_TAI });
        return m;
    }
}

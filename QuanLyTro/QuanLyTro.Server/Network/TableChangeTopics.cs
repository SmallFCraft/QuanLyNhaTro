using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Network;

internal static class TableChangeTopics
{
    public static string[] For(string action) => action switch
    {
        ActionNames.TAI_KHOAN_TAO or ActionNames.TAI_KHOAN_CAP_NHAT or ActionNames.TAI_KHOAN_KHOA or
        ActionNames.TAI_KHOAN_MO_KHOA or ActionNames.TAI_KHOAN_DAT_LAI_MAT_KHAU or ActionNames.TAI_KHOAN_XOA => ["accounts"],
        ActionNames.KHU_TRO_THEM or ActionNames.KHU_TRO_CAP_NHAT or ActionNames.KHU_TRO_PHAN_CONG_QUAN_LY or
        ActionNames.KHU_TRO_UY_QUYEN or ActionNames.KHU_TRO_THU_HOI_UY_QUYEN or ActionNames.KHU_TRO_XOA or
        ActionNames.KHU_TRO_NGUNG_HOAT_DONG => ["sites", "rooms", "tenants", "contracts", "invoices", "incidents"],
        ActionNames.PHONG_THEM or ActionNames.PHONG_CAP_NHAT or ActionNames.PHONG_XOA => ["rooms", "tenants", "contracts", "invoices", "incidents", "residence"],
        ActionNames.KHACH_THUE_THEM or ActionNames.KHACH_THUE_CAP_NHAT or ActionNames.KHACH_THUE_CAP_NHAT_TAM_TRU or
        ActionNames.KHACH_THUE_CHUYEN_PHONG or ActionNames.KHACH_THUE_TRA_PHONG or ActionNames.KHACH_THUE_XOA or
        ActionNames.KHACH_THUE_CAP_NHAT_LIEN_HE => ["tenants", "accounts", "rooms", "contracts", "invoices", "residence"],
        ActionNames.HopDongTao or ActionNames.HopDongGiaHan or ActionNames.HopDongChamDut or ActionNames.HopDongGhiNhanCoc or
        ActionNames.HopDongDongY or ActionNames.HopDongTuChoi or ActionNames.HopDongCapNhatDieuKhoan or
        ActionNames.PhuLucCapNhat or ActionNames.KhachThueNhanPhongQr or ActionNames.KhachThueDatLich or ActionNames.DatLichNhan => ["contracts", "tenants", "rooms", "invoices"],
        ActionNames.HOA_DON_TAO or ActionNames.HOA_DON_THANH_TOAN or ActionNames.DIEN_NUOC_GHI_SO or ActionNames.DOI_SOAT_CHAY => ["invoices"],
        ActionNames.DeXuatTao or ActionNames.DeXuatDuyet or ActionNames.DeXuatTuChoi => ["proposals"],
        ActionNames.SuCoTao or ActionNames.SuCoCapNhatTrangThai => ["incidents"],
        ActionNames.DatLichNhuCau => ["bookings", "tasks"],
        ActionNames.DatLichChuyenThue or ActionNames.DatLichXacNhan or ActionNames.LichKiemTraDuyet or
        ActionNames.LichKiemTraTuChoi or ActionNames.LichKiemTraGanNv or ActionNames.LichKiemTraNhanViec or
        ActionNames.LichKiemTraHoanThanh => ["bookings", "tasks", "rooms", "tenants", "contracts"],
        ActionNames.TamTruFileNop or ActionNames.TamTruFileXoa => ["tenants", "residence"],
        ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO or ActionNames.CAU_HINH_CAP_NHAT => ["permissions"],
        _ => []
    };
}

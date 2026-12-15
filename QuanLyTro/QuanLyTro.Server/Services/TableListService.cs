using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Services;

// SQL/column names are application-owned; all values from the bridge stay parameters.
public sealed class TableListService(Database db)
{
    public static bool Supports(string action) => action is ActionNames.PHONG_LAY_TAT_CA or ActionNames.KHU_TRO_LAY_TAT_CA
        or ActionNames.KHACH_THUE_LAY_TRANG or ActionNames.KHACH_THUE_LAY_THEO_PHONG or ActionNames.TAI_KHOAN_LAY_TAT_CA
        or ActionNames.DeXuatLayTatCa or ActionNames.SuCoLayTheoKhu or ActionNames.HopDongLayTatCa
        or ActionNames.HOA_DON_LAY_TAT_CA or ActionNames.HOA_DON_CUA_TOI or ActionNames.DatLichLay
        or ActionNames.LichKiemTraLay or ActionNames.LichKiemTraCuaToi or ActionNames.XuatHoSoTamTru or ActionNames.LichSuCuTruLay;

    public async Task<object> ListAsync(string action, SessionInfo user, JsonElement data)
    {
        var query = TableQuery.Parse(data);
        var manager = user.VaiTro == VaiTroNguoiDung.QuanLy;
        if (manager && user.KhuTroId is null && action != ActionNames.DeXuatLayTatCa) throw new NotFoundOrDeniedException();
        var site = manager ? user.KhuTroId : (int?)null;
        var who = user.TaiKhoanId;
        var role = user.VaiTro.ToString();
        var admin = user.VaiTro == VaiTroNguoiDung.Administrator;
        var tenant = user.VaiTro == VaiTroNguoiDung.KhachThue;
        var employee = user.VaiTro == VaiTroNguoiDung.NhanVien;
        int? tenantRoom = null;
        if (tenant && action == ActionNames.KHACH_THUE_LAY_THEO_PHONG)
        {
            tenantRoom = await db.ScalarT<int?>("SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id=@who", new { who });
            var requested = AccountService.GetInt(data, "phongId");
            if (tenantRoom != (requested == 0 ? (int?)null : requested)) throw new NotFoundOrDeniedException();
        }
        var sql = "";
        var order = "id DESC";
        string[] search;
        string[] sort;
        var filters = new Dictionary<string, string>();
        var bools = new HashSet<string>();
        switch (action)
        {
            case ActionNames.PHONG_LAY_TAT_CA:
                sql = @"SELECT p.id,p.khu_tro_id AS khuTroId,k.ten_khu_tro AS tenKhuTro,p.so_phong AS soPhong,
                    p.so_nguoi_toi_da AS soNguoiToiDa,p.mo_ta AS moTa,
                    (SELECT COUNT(*) FROM ho_so_khach_thue hs WHERE hs.phong_id=p.id) AS soNguoiHienTai,
                    (SELECT h.trang_thai FROM hop_dong h WHERE h.phong_id=p.id AND h.trang_thai IN ('HieuLuc','ChoNhanPhong') ORDER BY h.id DESC LIMIT 1) AS hopDongTrangThai,
                    CASE WHEN p.trang_thai='Trong' AND (EXISTS(SELECT 1 FROM ho_so_khach_thue hs WHERE hs.phong_id=p.id)
                         OR EXISTS(SELECT 1 FROM hop_dong h WHERE h.phong_id=p.id AND h.trang_thai IN ('HieuLuc','ChoNhanPhong'))) THEN 'DaThue' ELSE p.trang_thai END AS trangThai"
                    + (manager ? "" : ",p.gia_thue AS giaThue") + @" FROM phong p JOIN khu_tro k ON k.id=p.khu_tro_id WHERE (@site IS NULL OR p.khu_tro_id=@site)";
                order = "khuTroId,soPhong,id";
                search = ["soPhong", "tenKhuTro", "moTa"];
                sort = manager ? ["tenKhuTro", "soPhong", "soNguoiToiDa", "soNguoiHienTai", "trangThai", "moTa"] : ["tenKhuTro", "soPhong", "giaThue", "soNguoiToiDa", "soNguoiHienTai", "trangThai", "moTa"];
                filters["trangThai"] = "trangThai"; filters["khuTroId"] = "khuTroId";
                break;
            case ActionNames.KHU_TRO_LAY_TAT_CA:
                sql = @"SELECT k.id,k.ten_khu_tro AS tenKhuTro,k.dia_chi AS diaChi,k.quan_ly_tai_khoan_id AS quanLyTaiKhoanId,
                    q.ho_ten AS tenQuanLy,k.bi_ngung_hoat_dong AS biNgungHoatDong,
                    EXISTS(SELECT 1 FROM khu_tro_uy_quyen u
                        JOIN tai_khoan c ON c.id=u.nguoi_cap_tai_khoan_id AND c.vai_tro='ChuTro' AND c.bi_khoa=0
                        WHERE u.khu_tro_id=k.id AND u.quan_ly_tai_khoan_id=q.id
                        AND q.khu_tro_id=k.id AND q.vai_tro='QuanLy' AND q.bi_khoa=0 AND k.bi_ngung_hoat_dong=0
                        AND u.trang_thai='HieuLuc' AND CURDATE() BETWEEN u.ngay_bat_dau AND u.ngay_ket_thuc) AS duocUyQuyen
                    FROM khu_tro k LEFT JOIN tai_khoan q ON q.id=k.quan_ly_tai_khoan_id WHERE (@site IS NULL OR k.id=@site)";
                search = ["tenKhuTro", "diaChi", "tenQuanLy"]; sort = ["tenKhuTro", "diaChi", "tenQuanLy", "biNgungHoatDong"];
                bools.UnionWith(["biNgungHoatDong", "duocUyQuyen"]);
                break;
            case ActionNames.TAI_KHOAN_LAY_TAT_CA:
                if (user.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.Administrator)) throw new NotFoundOrDeniedException();
                sql = @"SELECT t.id,t.ten_dang_nhap AS tenDangNhap,t.ho_ten AS hoTen,t.vai_tro AS vaiTro,t.khu_tro_id AS khuTroId,
                    k.ten_khu_tro AS tenKhuTro,t.chuyen_mon AS chuyenMon,t.bi_khoa AS biKhoa,t.ly_do_khoa AS lyDoKhoa,
                    CASE t.vai_tro WHEN 'QuanLy' THEN 'Quản lý' WHEN 'LeTan' THEN 'Lễ tân' WHEN 'NhanVien' THEN 'Nhân viên'
                        WHEN 'CongAn' THEN 'Công an' WHEN 'ChuTro' THEN 'Chủ trọ' ELSE 'Quản trị viên' END AS tenVaiTro
                    FROM tai_khoan t LEFT JOIN khu_tro k ON k.id=t.khu_tro_id
                    WHERE t.vai_tro<>'KhachThue' AND (@admin=1 OR t.vai_tro IN ('QuanLy','LeTan','NhanVien'))";
                search = ["tenDangNhap", "hoTen", "vaiTro", "tenVaiTro", "chuyenMon"]; sort = ["tenDangNhap", "hoTen", "vaiTro", "tenKhuTro", "chuyenMon", "biKhoa"];
                filters["vaiTro"] = "vaiTro"; bools.Add("biKhoa"); order = "hoTen,id";
                break;
            case ActionNames.KHACH_THUE_LAY_TRANG:
            case ActionNames.KHACH_THUE_LAY_THEO_PHONG:
                if (action == ActionNames.KHACH_THUE_LAY_TRANG && user.VaiTro != VaiTroNguoiDung.ChuTro) throw new NotFoundOrDeniedException();
                if (user.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy or VaiTroNguoiDung.CongAn or VaiTroNguoiDung.KhachThue)) throw new NotFoundOrDeniedException();
                sql = @"SELECT tk.id,tk.ten_dang_nhap AS tenDangNhap,tk.ho_ten AS hoTen,tk.bi_khoa AS biKhoa,tk.ly_do_khoa AS lyDoKhoa,
                    hs.cccd,DATE_FORMAT(hs.ngay_sinh,'%Y-%m-%d') AS ngaySinh,hs.so_dien_thoai AS soDienThoai,
                    hs.que_quan AS queQuan,hs.noi_lam_viec AS noiLamViec,hs.phong_id AS phongId,p.so_phong AS soPhong,
                    p.khu_tro_id AS khuTroId,hs.da_dang_ky_tam_tru AS daDangKyTamTru,
                    (SELECT h.trang_thai FROM hop_dong h WHERE h.phong_id=p.id ORDER BY FIELD(h.trang_thai,'HieuLuc','ChoNhanPhong','ChamDut'),h.id DESC LIMIT 1) AS trangThaiHopDong
                    FROM ho_so_khach_thue hs JOIN tai_khoan tk ON tk.id=hs.tai_khoan_id LEFT JOIN phong p ON p.id=hs.phong_id
                    WHERE (@site IS NULL OR p.khu_tro_id=@site) AND (@tenant=0 OR p.id=@tenantRoom OR (@tenantRoom IS NULL AND tk.id=@who))";
                search = ["hoTen", "cccd", "soDienThoai", "soPhong", "tenDangNhap"];
                sort = ["hoTen", "cccd", "soDienThoai", "ngaySinh", "soPhong", "tenDangNhap", "daDangKyTamTru", "biKhoa"];
                filters["phongId"] = "phongId"; filters["tamTru"] = "daDangKyTamTru"; filters["room"] = "soPhong";
                bools.UnionWith(["biKhoa", "daDangKyTamTru"]); order = "hoTen,id";
                break;
            case ActionNames.DeXuatLayTatCa:
                sql = @"SELECT dx.id,dx.loai,dx.noi_dung AS noiDung,dx.nguoi_gui_id AS nguoiGuiId,tk.ho_ten AS tenNguoiGui,
                    dx.khu_tro_id AS khuTroId,k.ten_khu_tro AS tenKhuTro,dx.trang_thai AS trangThai,dx.nguoi_duyet_id AS nguoiDuyetId,
                    nd.ho_ten AS tenNguoiDuyet,dx.phan_hoi AS phanHoi,DATE_FORMAT(dx.tao_luc,'%Y-%m-%d %H:%i:%s') AS taoLuc
                    FROM de_xuat dx JOIN tai_khoan tk ON tk.id=dx.nguoi_gui_id LEFT JOIN khu_tro k ON k.id=dx.khu_tro_id
                    LEFT JOIN tai_khoan nd ON nd.id=dx.nguoi_duyet_id
                    WHERE (@role='ChuTro' OR dx.nguoi_gui_id=@who OR (@role='QuanLy' AND dx.khu_tro_id=@site))";
                order = "(trangThai='ChoDuyet') DESC,taoLuc DESC,id DESC";
                search = ["loai", "noiDung", "tenNguoiGui", "tenKhuTro", "phanHoi"];
                sort = ["loai", "tenNguoiGui", "tenKhuTro", "taoLuc", "trangThai", "phanHoi"];
                filters["trangThai"] = "trangThai"; filters["loai"] = "loai";
                break;
            case ActionNames.SuCoLayTheoKhu:
                sql = @"SELECT sc.id,sc.phong_id AS phongId,p.so_phong AS soPhong,p.khu_tro_id AS khuTroId,k.ten_khu_tro AS tenKhuTro,
                    sc.muc_do AS mucDo,sc.trang_thai AS trangThai,sc.mo_ta AS moTa,sc.ket_qua AS ketQua,tk.ho_ten AS tenNguoiBao,
                    DATE_FORMAT(sc.tao_luc,'%Y-%m-%d %H:%i:%s') AS taoLuc,DATE_FORMAT(sc.xu_ly_xong_luc,'%Y-%m-%d %H:%i:%s') AS xuLyXongLuc,
                    (@role IN ('ChuTro','QuanLy') OR (@employee=1 AND sc.muc_do<>'KhanCap' AND EXISTS(SELECT 1 FROM lich_kiem_tra l WHERE l.phong_id=sc.phong_id AND l.nhan_vien_id=@who AND l.trang_thai IN ('DaDuyet','DangLam','HoanThanh')))) AS coTheXuLy
                    FROM su_co sc JOIN phong p ON p.id=sc.phong_id JOIN khu_tro k ON k.id=p.khu_tro_id JOIN tai_khoan tk ON tk.id=sc.nguoi_bao_cao_id
                    WHERE (@site IS NULL OR p.khu_tro_id=@site) AND (@tenant=0 OR sc.nguoi_bao_cao_id=@who)
                    AND (@employee=0 OR sc.nguoi_bao_cao_id=@who OR EXISTS(SELECT 1 FROM lich_kiem_tra l WHERE l.phong_id=sc.phong_id AND l.nhan_vien_id=@who AND l.trang_thai IN ('DaDuyet','DangLam','HoanThanh')))";
                search = ["moTa", "soPhong", "tenKhuTro", "tenNguoiBao", "ketQua"];
                sort = ["soPhong", "tenKhuTro", "mucDo", "moTa", "tenNguoiBao", "taoLuc", "trangThai", "ketQua"];
                order = "FIELD(mucDo,'KhanCap','Cao','TrungBinh','Thap'),FIELD(trangThai,'Moi','DangXuLy','DaXuLy'),taoLuc DESC,id DESC";
                filters["mucDo"] = "mucDo"; filters["trangThai"] = "trangThai"; filters["khuTroId"] = "khuTroId"; bools.Add("coTheXuLy");
                break;
            case ActionNames.HopDongLayTatCa:
                if (user.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy)) throw new NotFoundOrDeniedException();
                var prices = !manager || await new Repositories.SiteRepository(db).HasDelegationAsync(site!.Value, who);
                sql = @"SELECT h.id,h.phong_id AS phongId,h.nguoi_dai_dien_id AS nguoiDaiDienId,tk.ho_ten AS tenNguoiDaiDien,p.so_phong AS soPhong,
                    DATE_FORMAT(h.ngay_bat_dau,'%Y-%m-%d') AS ngayBatDau,DATE_FORMAT(h.ngay_ket_thuc,'%Y-%m-%d') AS ngayKetThuc,
                    h.so_nguoi AS soNguoi,h.trang_thai AS trangThai" + (prices ? @",h.gia_thue AS giaThue,h.tien_coc AS tienCoc,h.ghi_chu AS ghiChu,
                    d.phien_ban AS phienBanDieuKhoan,d.phan_hoi AS phanHoi,d.noi_dung AS dieuKhoan,
                    (h.tien_coc<=0 OR EXISTS(SELECT 1 FROM hop_dong_tien_coc c WHERE c.hop_dong_id=h.id AND c.so_tien>=h.tien_coc)) AS cocDaThu,
                    CASE WHEN d.phan_hoi='DongY' THEN CASE WHEN (h.tien_coc<=0 OR EXISTS(SELECT 1 FROM hop_dong_tien_coc c WHERE c.hop_dong_id=h.id AND c.so_tien>=h.tien_coc)) THEN 'SanSangCapMa' ELSE 'ChoXacNhanCoc' END ELSE 'ChoKhachDongY' END AS tinhTrangDongThuan" : "") + @"
                    FROM hop_dong h JOIN phong p ON p.id=h.phong_id JOIN tai_khoan tk ON tk.id=h.nguoi_dai_dien_id
                    LEFT JOIN hop_dong_dieu_khoan d ON d.hop_dong_id=h.id AND d.phien_ban=(SELECT MAX(d2.phien_ban) FROM hop_dong_dieu_khoan d2 WHERE d2.hop_dong_id=h.id)
                    WHERE (@site IS NULL OR p.khu_tro_id=@site)";
                search = prices ? ["soPhong", "tenNguoiDaiDien", "ghiChu"] : ["soPhong", "tenNguoiDaiDien"];
                sort = prices ? ["soPhong", "tenNguoiDaiDien", "ngayBatDau", "ngayKetThuc", "giaThue", "tienCoc", "trangThai", "soNguoi"] : ["soPhong", "tenNguoiDaiDien", "ngayBatDau", "ngayKetThuc", "trangThai", "soNguoi"];
                filters["trangThai"] = "trangThai"; bools.Add("cocDaThu");
                break;
            case ActionNames.HOA_DON_LAY_TAT_CA:
            case ActionNames.HOA_DON_CUA_TOI:
                if (action == ActionNames.HOA_DON_CUA_TOI && !tenant) throw new NotFoundOrDeniedException();
                sql = @"SELECT h.id,h.phong_id AS phongId,p.so_phong AS soPhong,h.ky_cuoc AS kyCuoc,h.tien_phong AS tienPhong,
                    h.tien_dien AS tienDien,h.tien_nuoc AS tienNuoc,h.phi_khac AS phiKhac,h.tong_tien AS tongTien,h.trang_thai AS trangThai,
                    DATE_FORMAT(h.ngay_dong,'%Y-%m-%d') AS ngayDong,h.phuong_thuc_thu AS phuongThucThu,h.ghi_chu AS ghiChu
                    FROM hoa_don h JOIN phong p ON p.id=h.phong_id WHERE (@site IS NULL OR p.khu_tro_id=@site)
                    AND (@tenant=0 OR h.phong_id=(SELECT hs.phong_id FROM ho_so_khach_thue hs WHERE hs.tai_khoan_id=@who))";
                search = ["soPhong", "kyCuoc", "trangThai", "ghiChu"];
                sort = ["soPhong", "kyCuoc", "tienPhong", "tienDien", "tienNuoc", "phiKhac", "tongTien", "trangThai", "ngayDong"];
                filters["kyCuoc"] = "kyCuoc"; filters["phongId"] = "phongId"; filters["trangThai"] = "trangThai"; order = "kyCuoc DESC,soPhong,id DESC";
                break;
            case ActionNames.DatLichLay:
            case ActionNames.LichKiemTraLay:
            case ActionNames.LichKiemTraCuaToi:
                if (action == ActionNames.LichKiemTraCuaToi ? !employee : user.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy or VaiTroNguoiDung.LeTan)) throw new NotFoundOrDeniedException();
                var intakePrices = action == ActionNames.DatLichLay && (user.VaiTro == VaiTroNguoiDung.ChuTro ||
                    (manager && await new Repositories.SiteRepository(db).HasDelegationAsync(site!.Value, who)));
                sql = @"SELECT l.id,l.id AS lichId,l.dat_lich_id AS datLichId,l.phong_id AS phongId,p.so_phong AS soPhong,k.ten_khu_tro AS tenKhu,
                    l.ho_ten AS hoTen,l.so_dien_thoai AS soDienThoai,d.email,COALESCE(d.so_nguoi,1) AS soNguoi,
                    DATE_FORMAT(l.thoi_gian,'%Y-%m-%dT%H:%i:%s') AS thoiGian,l.trang_thai AS trangThai,l.nhan_vien_id AS nhanVienId,
                    nv.ho_ten AS nhanVienTen,nv.chuyen_mon AS nhanVienChuyenMon,l.ket_qua AS ketQua,l.ly_do_tu_choi AS lyDoTuChoi,
                    d.nhu_cau_thue AS nhuCauThue,d.chuyen_thue_luc IS NOT NULL AS daChuyenThue,d.xac_nhan_boi IS NOT NULL AS daXacNhan,d.tai_khoan_id AS taiKhoanId,
                    h.id AS hopDongId,h.trang_thai AS hopDongTrangThai" + (intakePrices ? @",h.tien_coc AS tienCoc,
                    dk.phien_ban AS phienBanDieuKhoan,
                    (h.tien_coc<=0 OR EXISTS(SELECT 1 FROM hop_dong_tien_coc c WHERE c.hop_dong_id=h.id AND c.so_tien>=h.tien_coc)) AS cocDaThu,
                    CASE WHEN dk.phan_hoi='DongY' THEN CASE WHEN (h.tien_coc<=0 OR EXISTS(SELECT 1 FROM hop_dong_tien_coc c WHERE c.hop_dong_id=h.id AND c.so_tien>=h.tien_coc)) THEN 'SanSangCapMa' ELSE 'ChoXacNhanCoc' END ELSE 'ChoKhachDongY' END AS tinhTrangDongThuan" : "") + @"
                    FROM lich_kiem_tra l JOIN phong p ON p.id=l.phong_id JOIN khu_tro k ON k.id=p.khu_tro_id
                    LEFT JOIN dat_lich_xem_phong d ON d.id=l.dat_lich_id LEFT JOIN tai_khoan nv ON nv.id=l.nhan_vien_id
                    LEFT JOIN hop_dong h ON h.dat_lich_id=l.dat_lich_id" + (intakePrices ? @"
                    LEFT JOIN hop_dong_dieu_khoan dk ON dk.hop_dong_id=h.id AND dk.phien_ban=(SELECT MAX(d2.phien_ban) FROM hop_dong_dieu_khoan d2 WHERE d2.hop_dong_id=h.id)" : "") + @"
                    WHERE (@site IS NULL OR p.khu_tro_id=@site) AND (@employee=0 OR l.nhan_vien_id=@who)" + (action == ActionNames.DatLichLay ? " AND d.id IS NOT NULL" : "");
                search = ["hoTen", "soDienThoai", "soPhong", "tenKhu", "ketQua", "nhanVienTen"];
                sort = ["hoTen", "soPhong", "tenKhu", "thoiGian", "trangThai", "nhanVienTen", "ketQua"];
                if (action == ActionNames.LichKiemTraLay) filters["nhuCauThue"] = "nhuCauThue";
                filters["trangThai"] = "trangThai"; order = "FIELD(trangThai,'ChoDuyet','DaDuyet','DangLam','HoanThanh','TuChoi'),thoiGian DESC,id DESC";
                bools.UnionWith(["daChuyenThue", "daXacNhan"]);
                if (intakePrices) bools.Add("cocDaThu");
                break;
            case ActionNames.LichSuCuTruLay:
                if (user.VaiTro is not (VaiTroNguoiDung.CongAn or VaiTroNguoiDung.ChuTro)) throw new NotFoundOrDeniedException();
                sql = @"SELECT l.id,l.tai_khoan_khach_id AS khachThueId,l.tai_khoan_khach_id AS taiKhoanKhachId,t.ho_ten AS hoTen,hs.cccd,
                    hs.so_dien_thoai AS soDienThoai,l.phong_id AS phongId,p.so_phong AS soPhong,l.khu_tro_id AS khuTroId,k.ten_khu_tro AS tenKhu,
                    l.loai_bien_dong AS loaiBienDong,l.ghi_chu AS ghiChu,DATE_FORMAT(l.thoi_diem,'%Y-%m-%dT%H:%i:%s') AS thoiDiem,
                    DATE_FORMAT(l.thoi_diem,'%Y-%m-%d') AS ngayBienDong FROM lich_su_cu_tru l JOIN tai_khoan t ON t.id=l.tai_khoan_khach_id
                    LEFT JOIN ho_so_khach_thue hs ON hs.tai_khoan_id=t.id JOIN phong p ON p.id=l.phong_id JOIN khu_tro k ON k.id=l.khu_tro_id";
                search = ["hoTen", "cccd", "soPhong", "ghiChu", "loaiBienDong"];
                sort = ["hoTen", "cccd", "soPhong", "loaiBienDong", "thoiDiem", "ghiChu"];
                filters["soPhong"] = "soPhong"; filters["loaiBienDong"] = "loaiBienDong"; filters["phongId"] = "phongId"; order = "thoiDiem DESC,id DESC";
                break;
            case ActionNames.XuatHoSoTamTru:
                if (user.VaiTro is not (VaiTroNguoiDung.CongAn or VaiTroNguoiDung.ChuTro)) throw new NotFoundOrDeniedException();
                sql = ResidenceSql;
                search = ["hoTen", "cccd", "soDienThoai", "soPhong", "queQuan"];
                sort = ["hoTen", "ngaySinh", "cccd", "queQuan", "soPhong", "daDangKyTamTru", "soNguoiHopDong", "trangThaiHopDong", "ngayBatDauTamTru"];
                filters["tamTru"] = "daDangKyTamTru"; filters["room"] = "soPhong"; filters["phongId"] = "phongId";
                bools.UnionWith(["daDangKyTamTru", "laNguoiDaiDien"]); order = "soPhong,hoTen,id";
                break;
            default: throw new NotFoundOrDeniedException();
        }
        var conditions = new List<string>();
        var values = new List<object?>();
        foreach (var (input, column) in filters)
        {
            if (!data.TryGetProperty(input, out var value) || value.ValueKind is JsonValueKind.Null || value.ToString().Length == 0) continue;
            if (value.ValueKind is not (JsonValueKind.String or JsonValueKind.Number or JsonValueKind.True or JsonValueKind.False)) throw new ValidationException("Bộ lọc bảng không hợp lệ.");
            if (input == "phongId" && action is (ActionNames.KHACH_THUE_LAY_THEO_PHONG or ActionNames.KHACH_THUE_LAY_TRANG) && value.ToString() == "0")
            {
                conditions.Add("phongId IS NULL");
                continue;
            }
            conditions.Add(column + "=@f" + values.Count);
            values.Add(value.ValueKind is JsonValueKind.True or JsonValueKind.False ? value.GetBoolean() ? 1 : 0 : value.ToString());
        }
        if (action == ActionNames.XuatHoSoTamTru)
        {
            foreach (var (input, columns, minimum) in new[] { ("cccd", new[] { "cccd" }, 4), ("hoTen", new[] { "hoTen" }, 4),
                ("soDienThoai", new[] { "soDienThoai" }, 4), ("soPhong", new[] { "soPhong" }, 1),
                ("tuKhoa", new[] { "hoTen", "cccd", "soDienThoai", "soPhong" }, 4) })
            {
                if (!data.TryGetProperty(input, out var field) || field.ValueKind == JsonValueKind.Null) continue;
                if (field.ValueKind != JsonValueKind.String) throw new ValidationException("Tiêu chí tra cứu phải là chuỗi.");
                var text = field.GetString()!.Trim();
                if (text.Length == 0) continue;
                if (text.Length < minimum || text.Length > 100) throw new ValidationException($"Tiêu chí {input} phải từ {minimum} đến 100 ký tự.");
                conditions.Add("(" + string.Join(" OR ", columns.Select(c => c + " LIKE @f" + values.Count + " ESCAPE '!'")) + ")");
                values.Add("%" + text.Replace("!", "!!").Replace("%", "!%").Replace("_", "!_") + "%");
            }
        }
        if (action is ActionNames.KHACH_THUE_LAY_TRANG)
        {
            var group = AccountService.GetString(data, "loai");
            if (group is "daThue" or "chuaThue") conditions.Add("phongId IS " + (group == "daThue" ? "NOT " : "") + "NULL");
        }
        const string needsAction = "(trangThai='ChoDuyet' OR (trangThai='HoanThanh' AND datLichId IS NOT NULL AND daChuyenThue=0 AND daXacNhan=0 AND hopDongId IS NULL AND (nhuCauThue IS NULL OR nhuCauThue='ChoPhanHoi')))";
        if (action == ActionNames.LichKiemTraLay && data.TryGetProperty("actionable", out var actionable))
        {
            if (actionable.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) throw new ValidationException("Bộ lọc lịch không hợp lệ.");
            if (actionable.GetBoolean()) conditions.Add(needsAction);
        }
        if (action == ActionNames.HopDongLayTatCa && AccountService.GetString(data, "sapHetHan") == "true")
            conditions.Add("trangThai='HieuLuc' AND ngayKetThuc BETWEEN CURDATE() AND DATE_ADD(CURDATE(),INTERVAL 30 DAY)");
        if (action == ActionNames.LichSuCuTruLay)
        {
            var person = AccountService.GetOptionalInt(data, "khachThueId") ?? AccountService.GetOptionalInt(data, "taiKhoanId");
            if (person is not null) { conditions.Add("khachThueId=@f" + values.Count); values.Add(person); }
            foreach (var (input, alias, op) in new[] { ("from", "tuNgay", ">="), ("to", "denNgay", "<=") })
            {
                var value = AccountService.GetString(data, input) ?? AccountService.GetString(data, alias);
                if (string.IsNullOrEmpty(value)) continue;
                if (!DateOnly.TryParseExact(value, "yyyy-MM-dd", out _)) throw new ValidationException("Ngày lọc không hợp lệ.");
                conditions.Add("ngayBienDong" + op + "@f" + values.Count); values.Add(value);
            }
        }
        if (query.Search.Length > 0) conditions.Add("(" + string.Join(" OR ", search.Select(c => c + " LIKE @keyword ESCAPE '!'")) + ")");
        var where = conditions.Count == 0 ? "" : " WHERE " + string.Join(" AND ", conditions);
        var allowed = sort.ToDictionary(s => s, s => s, StringComparer.Ordinal);
        if (allowed.ContainsKey("mucDo")) allowed["mucDo"] = "FIELD(mucDo,'KhanCap','Cao','TrungBinh','Thap')";
        var ordered = query.Order(allowed, order);
        object Params(int offset) => new { site, who, role, admin, tenant, tenantRoom, employee, keyword = query.Pattern,
            f0 = values.ElementAtOrDefault(0), f1 = values.ElementAtOrDefault(1), f2 = values.ElementAtOrDefault(2),
            f3 = values.ElementAtOrDefault(3), f4 = values.ElementAtOrDefault(4), f5 = values.ElementAtOrDefault(5),
            f6 = values.ElementAtOrDefault(6), f7 = values.ElementAtOrDefault(7), limit = query.Length, offset };
        var source = " FROM (" + sql + ") q";
        var total = await db.ScalarT<int>("SELECT COUNT(*)" + source, Params(query.Start));
        var filtered = conditions.Count == 0 ? total : await db.ScalarT<int>("SELECT COUNT(*)" + source + where, Params(query.Start));
        var start = Math.Min(query.Start, Math.Max(0, (filtered - 1) / query.Length * query.Length));
        var rows = await db.QueryAsync("SELECT *" + source + where + " ORDER BY " + ordered + " LIMIT @limit OFFSET @offset", Params(start));
        foreach (var row in rows)
            foreach (var field in bools)
                if (row.TryGetValue(field, out var value) && value is not null) row[field] = Convert.ToInt32(value) != 0;
        if (action == ActionNames.LichKiemTraCuaToi)
            foreach (var row in rows)
            {
                row["email"] = null;
                row["daChuyenThue"] = false;
                row["daXacNhan"] = false;
                row.Remove("nhuCauThue");
                row.Remove("taiKhoanId"); row.Remove("hopDongId"); row.Remove("hopDongTrangThai");
            }
        object? summary = null;
        if (action == ActionNames.DeXuatLayTatCa)
            summary = new { pending = await db.ScalarT<int>("SELECT COUNT(*)" + source + " WHERE trangThai='ChoDuyet'", Params(0)) };
        if (action == ActionNames.PHONG_LAY_TAT_CA)
            summary = (await db.QueryAsync("SELECT COUNT(*) AS rooms,COALESCE(SUM(trangThai='Trong'),0) AS available,COALESCE(SUM(trangThai='DaThue'),0) AS occupied,COALESCE(SUM(trangThai='BaoTri'),0) AS maintenance" + source, Params(0))).Single();
        if (action == ActionNames.SuCoLayTheoKhu)
            summary = (await db.QueryAsync("SELECT COALESCE(SUM(trangThai<>'DaXuLy'),0) AS open,COALESCE(SUM(mucDo='KhanCap' AND trangThai<>'DaXuLy'),0) AS urgent" + source, Params(0))).Single();
        if (action == ActionNames.HopDongLayTatCa)
            summary = (await db.QueryAsync("SELECT COUNT(*) AS total,COALESCE(SUM(trangThai='ChoNhanPhong'),0) AS pending,COALESCE(SUM(trangThai='HieuLuc'),0) AS active,COALESCE(SUM(trangThai='ChamDut'),0) AS closed,COALESCE(SUM(trangThai='HieuLuc' AND ngayKetThuc BETWEEN CURDATE() AND DATE_ADD(CURDATE(),INTERVAL 30 DAY)),0) AS expiring" + (manager ? "" : ",COALESCE(SUM(CASE WHEN trangThai='HieuLuc' THEN tienCoc ELSE 0 END),0) AS deposit") + source, Params(0))).Single();
        if (action is ActionNames.DatLichLay or ActionNames.LichKiemTraLay or ActionNames.LichKiemTraCuaToi)
            summary = (await db.QueryAsync(@"SELECT COUNT(*) AS total,COALESCE(SUM(trangThai='ChoDuyet'),0) AS pending,
                COALESCE(SUM(trangThai IN ('DaDuyet','DangLam')),0) AS assigned,
                COALESCE(SUM(nhuCauThue='ChoPhanHoi'),0) AS waiting,
                COALESCE(SUM(" + needsAction + "),0) AS actionable" + source, Params(0))).Single();
        if (action == ActionNames.XuatHoSoTamTru)
            summary = new { total, registered = await db.ScalarT<int>("SELECT COUNT(*)" + source + " WHERE daDangKyTamTru=1", Params(0)) };
        return new { draw = query.Draw, recordsTotal = total, recordsFiltered = filtered, data = rows, start, summary };
    }

    private const string ResidenceSql = @"SELECT t.id,t.id AS taiKhoanId,t.ho_ten AS hoTen,hs.cccd,DATE_FORMAT(hs.ngay_sinh,'%Y-%m-%d') AS ngaySinh,
        hs.so_dien_thoai AS soDienThoai,hs.que_quan AS queQuan,p.so_phong AS soPhong,k.ten_khu_tro AS tenKhu,p.id AS phongId,
        hs.da_dang_ky_tam_tru AS daDangKyTamTru,h.trang_thai AS trangThaiHopDong,h.so_nguoi AS soNguoiHopDong,COALESCE(h.nguoi_dai_dien_id=t.id,0) AS laNguoiDaiDien,
        DATE_FORMAT(COALESCE((SELECT MAX(l.thoi_diem) FROM lich_su_cu_tru l WHERE l.tai_khoan_khach_id=t.id AND l.phong_id=p.id AND l.loai_bien_dong IN ('NhanPhong','ChuyenDen')),hs.ngay_cap_nhat,hs.ngay_tao),'%Y-%m-%d') AS ngayBatDauTamTru
        FROM ho_so_khach_thue hs JOIN tai_khoan t ON t.id=hs.tai_khoan_id JOIN phong p ON p.id=hs.phong_id JOIN khu_tro k ON k.id=p.khu_tro_id
        LEFT JOIN hop_dong h ON h.id=(SELECT MAX(h2.id) FROM hop_dong h2 WHERE h2.phong_id=p.id)
        UNION ALL SELECT -o.id,NULL,TRIM(SUBSTRING(o.header,21)),o.cccd,o.birth,COALESCE(o.phone,''),COALESCE(o.home,''),
        p.so_phong,k.ten_khu_tro,p.id,0,'HieuLuc',h.so_nguoi,0,DATE_FORMAT(h.ngay_bat_dau,'%Y-%m-%d')
        FROM (
          SELECT pl.id,pl.hop_dong_id,COUNT(*) AS parts,MAX(CASE WHEN j.ord=1 THEN TRIM(j.part) END) AS header,
            SUBSTRING(MIN(CASE WHEN j.ord>1 AND BINARY LEFT(TRIM(j.part),6)='CCCD: ' AND TRIM(SUBSTRING(TRIM(j.part),7))<>'-'
              THEN CONCAT(LPAD(j.ord,4,'0'),TRIM(SUBSTRING(TRIM(j.part),7))) END),5) AS cccd,
            SUBSTRING(MIN(CASE WHEN j.ord>1 AND BINARY LEFT(TRIM(j.part),4)='NS: ' AND TRIM(SUBSTRING(TRIM(j.part),5))<>'-'
              THEN CONCAT(LPAD(j.ord,4,'0'),TRIM(SUBSTRING(TRIM(j.part),5))) END),5) AS birth,
            SUBSTRING(MIN(CASE WHEN j.ord>1 AND BINARY LEFT(TRIM(j.part),4)='QQ: ' AND TRIM(SUBSTRING(TRIM(j.part),5))<>'-'
              THEN CONCAT(LPAD(j.ord,4,'0'),TRIM(SUBSTRING(TRIM(j.part),5))) END),5) AS home,
            SUBSTRING(MIN(CASE WHEN j.ord>1 AND BINARY LEFT(TRIM(j.part),5)='SDT: ' AND TRIM(SUBSTRING(TRIM(j.part),6))<>'-'
              THEN CONCAT(LPAD(j.ord,4,'0'),TRIM(SUBSTRING(TRIM(j.part),6))) END),5) AS phone
          FROM phu_luc_hop_dong pl JOIN JSON_TABLE(CONCAT('[',REPLACE(JSON_QUOTE(pl.noi_dung),'|','"",""'),']'),
            '$[*]' COLUMNS(ord FOR ORDINALITY,part VARCHAR(1000) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci PATH '$')) j
          WHERE pl.loai='ThemNguoi' AND pl.trang_thai='HieuLuc'
          GROUP BY pl.id,pl.hop_dong_id
        ) o JOIN hop_dong h ON h.id=o.hop_dong_id AND h.trang_thai='HieuLuc'
        JOIN phong p ON p.id=h.phong_id JOIN khu_tro k ON k.id=p.khu_tro_id
        WHERE o.parts>=6 AND BINARY LEFT(o.header,20)='Them nguoi o chung: ' AND TRIM(SUBSTRING(o.header,21))<>''
          AND o.cccd REGEXP '^[0-9]{12}$' AND o.birth REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND LEFT(o.birth,4) BETWEEN '0001' AND '9999' AND SUBSTRING(o.birth,6,2) BETWEEN '01' AND '12'
          AND RIGHT(o.birth,2) BETWEEN '01' AND CASE
            WHEN SUBSTRING(o.birth,6,2)='02' THEN IF(MOD(LEFT(o.birth,4),400)=0 OR (MOD(LEFT(o.birth,4),4)=0 AND MOD(LEFT(o.birth,4),100)<>0),'29','28')
            WHEN SUBSTRING(o.birth,6,2) IN ('04','06','09','11') THEN '30' ELSE '31' END";

}

using System.Text.Json;
using System.Security.Cryptography;
using System.Text;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

public sealed class DatLichService
{
    private readonly DatLichRepository _repo;
    private readonly RoomRepository _rooms;
    private readonly EmailQueue? _mail;

    public DatLichService(DatLichRepository repo, RoomRepository rooms, EmailQueue? mail = null)
    {
        _repo = repo;
        _rooms = rooms;
        _mail = mail;
    }

    public async Task<object> GetVacantRoomsPublicAsync()
    {
        var rows = await _repo.VacantRoomsPublicAsync();
        return rows.Select(r => new
        {
            phongId = Convert.ToInt32(r["phong_id"]),
            soPhong = (string)r["so_phong"]!,
            tenKhu = (string)r["ten_khu"]!,
            giaThue = Convert.ToDecimal(r["gia_thue"]),
            soNguoiToiDa = Convert.ToInt32(r["so_nguoi_toi_da"]),
        }).ToArray();
    }

    public async Task<object> BookPublicAsync(JsonElement data, SessionInfo? session = null)
    {
        if (session is not null && session.VaiTro != VaiTroNguoiDung.KhachThue) throw new NotFoundOrDeniedException();
        var phongId = AccountService.GetInt(data, "phongId");
        var soNguoi = 1;
        if (data.TryGetProperty("soNguoi", out var count) &&
            (count.ValueKind != JsonValueKind.Number || !count.TryGetInt32(out soNguoi)))
            throw new ValidationException("Số người phải là số nguyên.");
        var hoTen = AccountService.GetString(data, "hoTen")?.Trim()
            ?? throw new ValidationException("Thiếu họ tên người đặt lịch.");
        var soDienThoai = AccountService.GetString(data, "soDienThoai")?.Trim()
            ?? throw new ValidationException("Thiếu số điện thoại.");
        var thoiGianStr = AccountService.GetString(data, "thoiGian")?.Trim()
            ?? throw new ValidationException("Thiếu thời gian xem phòng.");
        if (string.IsNullOrWhiteSpace(hoTen) || hoTen.Length > 100)
            throw new ValidationException("Họ tên không hợp lệ.");
        if (soDienThoai.Length is < 9 or > 10 || !soDienThoai.All(char.IsAsciiDigit))
            throw new ValidationException("Số điện thoại phải gồm đúng 9 hoặc 10 chữ số.");
        if (!DateTime.TryParse(thoiGianStr, out var thoiGian))
            throw new ValidationException("Thời gian xem phòng không đúng định dạng.");
        if (thoiGian <= DateTime.Now)
            throw new ValidationException("Thời gian hẹn xem phòng phải ở tương lai.");
        var email = Email.EmailAddress.NormalizePublicEmail(AccountService.GetString(data, "email"));
        var phong = await _rooms.RoomByIdAsync(phongId) ?? throw new NotFoundOrDeniedException();
        if ((string)phong["trang_thai"]! != "Trong")
            throw new BusinessRuleException("Phòng không còn trống để đặt lịch xem.");
        if (soNguoi < 1 || soNguoi > Convert.ToInt32(phong["so_nguoi_toi_da"]))
            throw new ValidationException("Số người phải từ 1 đến sức chứa phòng.");
        var receipt = GenerateReceipt();
        var (datLichId, lichKiemTraId, mail) = await _repo.CreateBookingAsync(phongId, hoTen, soDienThoai, thoiGian, session?.TaiKhoanId, HashReceipt(receipt), email, soNguoi);
        if (mail is not null) _mail?.TryEnqueue(EmailTemplates.Received(mail, receipt));
        return new { id = lichKiemTraId, datLichId, lichId = lichKiemTraId, phongId, trangThai = "ChoDuyet", maTraCuu = receipt };
    }

    private static string GenerateReceipt() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(16)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    private static string HashReceipt(string code) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(code)));

    private static string Receipt(JsonElement data)
    {
        var code = AccountService.GetString(data, "maTraCuu")?.Trim();
        if (code is { Length: 48 } && code.All(Uri.IsHexDigit)) return HashReceipt(code.ToUpperInvariant());
        if (code is { Length: 22 } && code.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_')) return HashReceipt(code);
        throw new NotFoundOrDeniedException();
    }

    private const string BookingSelect = @"SELECT d.id AS dat_lich_id, l.id AS lich_id, d.phong_id, p.so_phong, k.ten_khu_tro AS ten_khu,
        d.thoi_gian, l.trang_thai, d.tai_khoan_id, d.chuyen_thue_luc, d.nhu_cau_thue, d.xac_nhan_boi,
        d.ho_ten, d.so_dien_thoai, d.email, d.so_nguoi, l.nhan_vien_id, nv.ho_ten AS nhan_vien_ten,
        h.id AS hop_dong_id, h.trang_thai AS hop_dong_trang_thai
        FROM dat_lich_xem_phong d JOIN phong p ON p.id=d.phong_id JOIN khu_tro k ON k.id=p.khu_tro_id
        JOIN lich_kiem_tra l ON l.dat_lich_id=d.id LEFT JOIN tai_khoan nv ON nv.id=l.nhan_vien_id
        LEFT JOIN hop_dong h ON h.dat_lich_id=d.id";

    private static object MapBooking(Dictionary<string, object?> r) => new
    {
        datLichId = Convert.ToInt32(r["dat_lich_id"]), lichId = Convert.ToInt32(r["lich_id"]), phongId = Convert.ToInt32(r["phong_id"]),
        soPhong = (string)r["so_phong"]!, tenKhu = (string)r["ten_khu"]!, soNguoi = Convert.ToInt32(r["so_nguoi"]),
        thoiGian = Convert.ToDateTime(r["thoi_gian"]).ToString("yyyy-MM-ddTHH:mm"),
        trangThai = (string)r["trang_thai"]!, hoTen = r["ho_ten"], soDienThoai = r["so_dien_thoai"], email = r["email"] as string,
        taiKhoanId = r["tai_khoan_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["tai_khoan_id"]),
        nhanVienId = r["nhan_vien_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["nhan_vien_id"]),
        nhanVienTen = r["nhan_vien_ten"] as string,
        nhuCauThue = r["nhu_cau_thue"],
        daChuyenThue = r["chuyen_thue_luc"] is not (null or DBNull),
        daXacNhan = r["xac_nhan_boi"] is not (null or DBNull),
        hopDongId = r["hop_dong_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["hop_dong_id"]),
        hopDongTrangThai = r["hop_dong_trang_thai"] as string
    };

    public async Task<object> LookupAsync(JsonElement data)
    {
        var rows = await _repo.Db.QueryAsync(BookingSelect + " WHERE d.ma_tra_cuu_hash=@hash", new { hash = Receipt(data) });
        var row = rows.SingleOrDefault() ?? throw new NotFoundOrDeniedException();
        // Receipt is a bearer secret; public lookup never returns contact or account identity.
        return new { datLichId = Convert.ToInt32(row["dat_lich_id"]), soPhong = row["so_phong"],
            tenKhu = row["ten_khu"], thoiGian = row["thoi_gian"], trangThai = row["trang_thai"],
            hopDongTrangThai = row["hop_dong_trang_thai"] as string,
            nhuCauThue = row["nhu_cau_thue"],
            daChuyenThue = row["chuyen_thue_luc"] is not (null or DBNull), daXacNhan = row["xac_nhan_boi"] is not (null or DBNull) };
    }

    public async Task<object> ClaimAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.KhachThue) throw new NotFoundOrDeniedException();
        var n = await _repo.Db.ExecuteAsync(@"UPDATE dat_lich_xem_phong SET tai_khoan_id=@who
            WHERE ma_tra_cuu_hash=@hash AND (tai_khoan_id IS NULL OR tai_khoan_id=@who)
              AND xac_nhan_boi IS NULL", new { who = session.TaiKhoanId, hash = Receipt(data) });
        if (n == 0) throw new NotFoundOrDeniedException();
        return new { ok = true };
    }

    public async Task<object> MineAsync(SessionInfo session)
    {
        if (session.VaiTro != VaiTroNguoiDung.KhachThue) throw new NotFoundOrDeniedException();
        var rows = await _repo.Db.QueryAsync(BookingSelect + " WHERE d.tai_khoan_id=@who ORDER BY d.id DESC", new { who = session.TaiKhoanId });
        return rows.Select(MapBooking).ToArray();
    }

    public async Task<object?> MyContractAsync(SessionInfo session)
    {
        if (session.VaiTro != VaiTroNguoiDung.KhachThue) throw new NotFoundOrDeniedException();
        var rows = await _repo.Db.QueryAsync(@"SELECT h.id, p.so_phong, h.trang_thai, h.ngay_bat_dau, h.ngay_ket_thuc, h.gia_thue, h.so_nguoi
            FROM hop_dong h JOIN phong p ON p.id=h.phong_id
            WHERE h.nguoi_dai_dien_id=@who AND h.trang_thai IN ('ChoNhanPhong','HieuLuc') ORDER BY h.id DESC LIMIT 1",
            new { who = session.TaiKhoanId });
        var row = rows.SingleOrDefault();
        if (row is null) return null;
        var terms = await _repo.Db.QueryAsync(@"SELECT d.phien_ban,d.noi_dung,d.han_phan_hoi,d.phan_hoi,d.phan_hoi_luc,
                   EXISTS(SELECT 1 FROM hop_dong_tien_coc c WHERE c.hop_dong_id=h.id AND c.so_tien>=h.tien_coc) AS cocDaThu
            FROM hop_dong h LEFT JOIN hop_dong_dieu_khoan d ON d.hop_dong_id=h.id
              AND d.phien_ban=(SELECT MAX(x.phien_ban) FROM hop_dong_dieu_khoan x WHERE x.hop_dong_id=h.id)
            WHERE h.id=@id", new { id = row["id"] });
        var t = terms.SingleOrDefault();
        return new { id = row["id"], soPhong = row["so_phong"], trangThai = row["trang_thai"], soNguoi = Convert.ToInt32(row["so_nguoi"]),
            ngayBatDau = Convert.ToDateTime(row["ngay_bat_dau"]).ToString("yyyy-MM-dd"),
            ngayKetThuc = Convert.ToDateTime(row["ngay_ket_thuc"]).ToString("yyyy-MM-dd"), giaThue = row["gia_thue"],
            phienBanDieuKhoan = t?["phien_ban"], dieuKhoan = t?["noi_dung"], hanPhanHoi = t?["han_phan_hoi"], phanHoi = t?["phan_hoi"], cocDaThu = t?["cocDaThu"] };
    }

    private static void RequireStaff(SessionInfo session, bool managerOnly = false)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy) &&
            (managerOnly || session.VaiTro != VaiTroNguoiDung.LeTan)) throw new NotFoundOrDeniedException();
        if (session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId is null) throw new NotFoundOrDeniedException();
    }

    public async Task<object> ListAsync(SessionInfo session)
    {
        RequireStaff(session);
        var rows = await _repo.Db.QueryAsync(BookingSelect + " WHERE (@site IS NULL OR p.khu_tro_id=@site) ORDER BY d.id DESC",
            new { site = session.VaiTro == VaiTroNguoiDung.QuanLy ? session.KhuTroId : null });
        return rows.Select(MapBooking).ToArray();
    }

    public async Task<object> RecordInterestAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.LeTan) throw new NotFoundOrDeniedException();
        var choice = AccountService.GetString(data, "nhuCauThue");
        if (choice is not ("ChoPhanHoi" or "KhongThue"))
            throw new ValidationException("Vui lòng chọn chờ phản hồi hoặc khách không thuê.");
        var id = AccountService.GetOptionalInt(data, "datLichId");
        if (id is null or <= 0) throw new ValidationException("Mã đặt lịch không hợp lệ.");

        var n = await _repo.Db.ExecuteAsync(@"UPDATE dat_lich_xem_phong d JOIN phong p ON p.id=d.phong_id
            JOIN khu_tro k ON k.id=p.khu_tro_id JOIN lich_kiem_tra l ON l.dat_lich_id=d.id
            SET d.nhu_cau_thue=@choice
            WHERE d.id=@id AND l.trang_thai='HoanThanh' AND k.bi_ngung_hoat_dong=0
              AND d.chuyen_thue_luc IS NULL AND d.xac_nhan_boi IS NULL
              AND (d.nhu_cau_thue IS NULL OR (d.nhu_cau_thue='ChoPhanHoi' AND @choice='KhongThue'))
              AND NOT EXISTS (SELECT 1 FROM hop_dong h WHERE h.dat_lich_id=d.id)", new { id, choice });
        if (n == 0) throw new BusinessRuleException("Không thể cập nhật nhu cầu. Hãy tải lại lịch và kiểm tra kết quả buổi xem.");
        return new { ok = true, nhuCauThue = choice };
    }

    public async Task<object> ForwardAsync(SessionInfo session, JsonElement data)
    {
        RequireStaff(session);
        // Thời điểm chuyển là dấu hiệu khách đồng ý thuê, kể cả với lịch cũ.
        var n = await _repo.Db.ExecuteAsync(@"UPDATE dat_lich_xem_phong d JOIN phong p ON p.id=d.phong_id
            JOIN khu_tro k ON k.id=p.khu_tro_id
            JOIN lich_kiem_tra l ON l.dat_lich_id=d.id SET d.chuyen_thue_luc=NOW(), d.nhu_cau_thue=NULL
            WHERE d.id=@id AND l.trang_thai='HoanThanh' AND k.bi_ngung_hoat_dong=0
              AND d.chuyen_thue_luc IS NULL AND d.xac_nhan_boi IS NULL
              AND (d.nhu_cau_thue IS NULL OR d.nhu_cau_thue='ChoPhanHoi')
              AND NOT EXISTS (SELECT 1 FROM hop_dong h WHERE h.dat_lich_id=d.id)
              AND (@site IS NULL OR p.khu_tro_id=@site)",
            new { id = AccountService.GetInt(data, "datLichId"), site = session.VaiTro == VaiTroNguoiDung.QuanLy ? session.KhuTroId : null });
        if (n == 0) throw new BusinessRuleException("Không thể chuyển yêu cầu thuê. Hãy tải lại lịch và kiểm tra quyết định của khách.");
        return new { ok = true };
    }

    public async Task<object> ConfirmAsync(SessionInfo session, JsonElement data)
    {
        RequireStaff(session);
        var cccd = AccountService.GetString(data, "cccd")?.Trim();
        if (cccd is null || cccd.Length != 12 || !cccd.All(char.IsAsciiDigit)) throw new ValidationException("CCCD phải đủ 12 chữ số.");
        var id = AccountService.GetInt(data, "datLichId");
        var n = await _repo.Db.ExecuteAsync(@"UPDATE dat_lich_xem_phong d JOIN phong p ON p.id=d.phong_id
            JOIN lich_kiem_tra l ON l.dat_lich_id=d.id
            JOIN ho_so_khach_thue hs ON hs.cccd=@cccd JOIN tai_khoan t ON t.id=hs.tai_khoan_id
            SET d.tai_khoan_id=hs.tai_khoan_id, d.xac_nhan_boi=@who
            WHERE d.id=@id AND d.chuyen_thue_luc IS NOT NULL AND d.xac_nhan_boi IS NULL
              AND l.trang_thai IN ('DaDuyet','DangLam','HoanThanh')
              AND (d.tai_khoan_id IS NULL OR d.tai_khoan_id=hs.tai_khoan_id)
              AND hs.phong_id IS NULL AND t.vai_tro='KhachThue' AND t.bi_khoa=0
              AND (@site IS NULL OR p.khu_tro_id=@site)",
            new { id, cccd, who = session.TaiKhoanId, site = session.VaiTro == VaiTroNguoiDung.QuanLy ? session.KhuTroId : null });
        if (n == 0) throw new BusinessRuleException("Không thể xác nhận. Kiểm tra khu, tài khoản đã đăng ký và CCCD đúng người đặt lịch; không ghép theo SĐT.");
        var owner = await _repo.Db.ScalarT<int>("SELECT tai_khoan_id FROM dat_lich_xem_phong WHERE id=@id", new { id });
        return new { taiKhoanId = owner, datLichId = id };
    }
}

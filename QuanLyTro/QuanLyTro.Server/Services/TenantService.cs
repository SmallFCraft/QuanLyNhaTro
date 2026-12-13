using System.Text.Json;
using System.Text.RegularExpressions;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Services;

/// <summary>
/// Nghiệp vụ người thuê: đăng ký public, quản lý hồ sơ (scope khu), chuyển/trả phòng nguyên tử,
/// tìm kiếm ≤50 kết quả với escape ký tự LIKE.
/// </summary>
public sealed class TenantService
{
    private readonly TenantRepository _repo;
    private readonly RoomRepository _rooms;
    private readonly SiteRepository _sites;
    private readonly EmailVerification? _verification;
    private readonly EmailQueue? _mail;
    private readonly Func<bool>? _yeuCauXacThuc;

    public TenantService(TenantRepository repo, RoomRepository rooms, SiteRepository sites,
        EmailVerification? verification = null, EmailQueue? mail = null, Func<bool>? yeuCauXacThucEmail = null)
    {
        _repo = repo;
        _rooms = rooms;
        _sites = sites;
        _verification = verification;
        _mail = mail;
        _yeuCauXacThuc = yeuCauXacThucEmail;
    }

    public async Task<object> RegisterAsync(JsonElement data, SessionInfo? session = null)
    {
        var tenDangNhap = AccountService.GetString(data, "tenDangNhap") ?? throw new ValidationException("Thiếu tên đăng nhập.");
        var matKhau = AccountService.GetString(data, "matKhau") ?? throw new ValidationException("Thiếu mật khẩu.");
        var hoTen = AccountService.GetString(data, "hoTen") ?? throw new ValidationException("Thiếu họ tên.");
        var cccd = AccountService.GetString(data, "cccd") ?? throw new ValidationException("Thiếu CCCD.");
        var ngaySinhStr = AccountService.GetString(data, "ngaySinh") ?? throw new ValidationException("Thiếu ngày sinh.");
        var soDienThoai = AccountService.GetString(data, "soDienThoai") ?? throw new ValidationException("Thiếu số điện thoại.");
        var queQuan = AccountService.GetString(data, "queQuan") ?? throw new ValidationException("Thiếu quê quán.");
        var noiLamViec = AccountService.GetString(data, "noiLamViec");
        int? phongId = session is not null && data.TryGetProperty("phongId", out var p) && p.ValueKind == JsonValueKind.Number && p.TryGetInt32(out var roomId) && roomId > 0
            ? roomId : null;
        bool daDangKyTamTru = session is not null && data.TryGetProperty("daDangKyTamTru", out var tt) && tt.ValueKind == JsonValueKind.True;
        if (string.IsNullOrWhiteSpace(tenDangNhap) || tenDangNhap.Length > 50)
            throw new ValidationException("Tên đăng nhập phải từ 1 đến 50 ký tự.");
        if (string.IsNullOrWhiteSpace(hoTen) || hoTen.Length > 100)
            throw new ValidationException("Họ tên phải từ 1 đến 100 ký tự.");
        if (string.IsNullOrWhiteSpace(queQuan) || queQuan.Length > 200)
            throw new ValidationException("Quê quán phải từ 1 đến 200 ký tự.");
        if (noiLamViec?.Length > 200)
            throw new ValidationException("Nơi làm việc tối đa 200 ký tự.");
        if (phongId is not null)
        {
            var room = await _rooms.RoomByIdAsync(phongId.Value) ?? throw new NotFoundOrDeniedException();
            if (session?.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId != Convert.ToInt32(room["khu_tro_id"]))
                throw new NotFoundOrDeniedException();
            if ((string)room["trang_thai"]! == "BaoTri") throw new BusinessRuleException("Phòng đang bảo trì, không thể gán khách.");
        }

        if (string.IsNullOrWhiteSpace(matKhau) || matKhau.Length is < 6 or > 200)
            throw new ValidationException("Mật khẩu phải từ 6 đến 200 ký tự, không chỉ khoảng trắng.");
        if (cccd.Length != 12 || !cccd.All(char.IsAsciiDigit))
            throw new ValidationException("CCCD phải gồm đúng 12 chữ số.");
        if (!DateOnly.TryParse(ngaySinhStr, out var ngaySinh) || ngaySinh.Year < 1000 || ngaySinh >= DateOnly.FromDateTime(DateTime.Today))
            throw new ValidationException("Ngày sinh phải từ năm 1000 và là ngày trong quá khứ.");
        if (session is null)
        {
            soDienThoai = soDienThoai.Trim();
            if (soDienThoai.Length is < 9 or > 10 || !soDienThoai.All(char.IsAsciiDigit))
                throw new ValidationException("Số điện thoại phải gồm đúng 9 hoặc 10 chữ số.");
        }
        else if (soDienThoai.Length < 9 || soDienThoai.Length > 15 || !soDienThoai.All(char.IsAsciiDigit))
            throw new ValidationException("Số điện thoại không hợp lệ.");

        var email = session is null ? EmailAddress.NormalizePublicEmail(AccountService.GetString(data, "email")) : null;
        // Chỉ khách tự đăng ký mới bỏ bước mã, và chỉ khi Administrator đã tắt xác thực email.
        var xacThuc = session is null && (_yeuCauXacThuc?.Invoke() ?? true);
        if (session is null && xacThuc && (_verification is null || string.IsNullOrWhiteSpace(AccountService.GetString(data, "yeuCauId")) ||
            string.IsNullOrWhiteSpace(AccountService.GetString(data, "maXacMinh"))))
            throw new ValidationException("Vui lòng xác minh email trước khi đăng ký.");
        // Không còn mã để giới hạn theo email, nên mỗi lần đăng ký tính vào trần tiến trình 60/giờ.
        if (session is null && !xacThuc && !(_verification?.TryAdmitRegistration() ?? false))
            throw new BusinessRuleException("Đăng ký quá nhiều lần. Vui lòng thử lại sau.");

        // trùng tên đăng nhập hoặc CCCD → validation rõ ràng, transaction rollback sạch
        var tk = await _repo.ScalarCountAsync("SELECT COUNT(*) FROM tai_khoan WHERE ten_dang_nhap = @u", new { u = tenDangNhap });
        if (tk > 0) throw new ValidationException("Tên đăng nhập đã tồn tại.");
        var hs = await _repo.ScalarCountAsync("SELECT COUNT(*) FROM ho_so_khach_thue WHERE cccd = @c", new { c = cccd });
        if (hs > 0) throw new ValidationException("Số CCCD đã được đăng ký.");

        if (email is not null && await _repo.ScalarCountAsync("SELECT COUNT(*) FROM ho_so_khach_thue WHERE email=@email", new { email }) > 0)
            throw new ValidationException("Email đã được đăng ký.");
        if (session is null && xacThuc)
            await _verification!.ConsumeAsync(email, AccountService.GetString(data, "yeuCauId"), AccountService.GetString(data, "maXacMinh"));

        (int Id, int SoLichDaGan, BookingEmailData? Sole) registration;
        try
        {
            registration = await _repo.RegisterAsync(tenDangNhap, PasswordHasher.Hash(matKhau), hoTen.Trim(),
                cccd, ngaySinh, soDienThoai, queQuan.Trim(), noiLamViec, phongId, daDangKyTamTru,
                session is not null && session.VaiTro is VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy ? session.TaiKhoanId : null, email);
        }
        catch (Exception ex) when (ex is not (ValidationException or BusinessRuleException))
        {
            // Mã một lần đã tiêu nên lần thử kế tiếp phải xin mã mới; khi không dùng mã thì không nhắc tới mã.
            throw new BusinessRuleException(session is null
                ? xacThuc ? "Không tạo được tài khoản. Mã xác minh đã được sử dụng, vui lòng xin mã mới rồi thử lại."
                    : "Không tạo được tài khoản. Vui lòng thử lại sau."
                : "Không tạo được tài khoản lúc này. Vui lòng thử lại sau.");
        }
        if (registration.SoLichDaGan > 0)
            _mail?.TryEnqueue(EmailTemplates.AccountReady(email!, registration.SoLichDaGan, registration.Sole));
        return new { taiKhoanId = registration.Id, soLichDaGan = registration.SoLichDaGan };
    }

    public async Task<object> AddAsync(SessionInfo session, JsonElement data)
    {
        // ChuTro + QuanLy thêm hồ sơ người thuê (chưa có tài khoản — tạm lưu hồ sơ thuần? Không:
        // model 1-1 bắt buộc tài khoản. Do đó "thêm" tạo cả tài khoản với tên = CCCD.
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        // đăng ký giống public nhưng do quản lý thao tác
        return await RegisterAsync(data, session);
    }

    public async Task<object> UpdateAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        var id = AccountService.GetInt(data, "taiKhoanId");
        await RequireScopeAsync(session, id);
        var hoTen = AccountService.GetString(data, "hoTen")?.Trim() ?? throw new ValidationException("Thiếu họ tên.");
        var cccd = AccountService.GetString(data, "cccd") ?? throw new ValidationException("Thiếu CCCD.");
        var ngaySinhText = AccountService.GetString(data, "ngaySinh") ?? throw new ValidationException("Thiếu ngày sinh.");
        var sdt = AccountService.GetString(data, "soDienThoai") ?? throw new ValidationException("Thiếu số điện thoại.");
        var queQuan = AccountService.GetString(data, "queQuan")?.Trim() ?? throw new ValidationException("Thiếu quê quán.");
        var noiLamViec = AccountService.GetString(data, "noiLamViec");
        if (string.IsNullOrWhiteSpace(hoTen) || hoTen.Length > 100)
            throw new ValidationException("Họ tên phải từ 1 đến 100 ký tự.");
        if (string.IsNullOrWhiteSpace(queQuan) || queQuan.Length > 200)
            throw new ValidationException("Quê quán phải từ 1 đến 200 ký tự.");
        if (noiLamViec?.Length > 200)
            throw new ValidationException("Nơi làm việc tối đa 200 ký tự.");
        if (cccd.Length != 12 || !cccd.All(char.IsAsciiDigit))
            throw new ValidationException("CCCD phải gồm đúng 12 chữ số.");
        if (!DateOnly.TryParse(ngaySinhText, out var ngaySinh) || ngaySinh.Year < 1000 || ngaySinh >= DateOnly.FromDateTime(DateTime.Today))
            throw new ValidationException("Ngày sinh phải từ năm 1000 và là ngày trong quá khứ.");
        if (sdt.Length < 9 || sdt.Length > 15 || !sdt.All(char.IsAsciiDigit))
            throw new ValidationException("Số điện thoại không hợp lệ.");
        if (await _repo.ScalarCountAsync("SELECT COUNT(*) FROM ho_so_khach_thue WHERE cccd=@c AND tai_khoan_id<>@id", new { c = cccd, id }) > 0)
            throw new ValidationException("Số CCCD đã được đăng ký.");
        bool? tamTru = data.TryGetProperty("daDangKyTamTru", out var tt) && tt.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? tt.GetBoolean() : null;
        int? phongId = data.TryGetProperty("phongId", out var p) && p.ValueKind == JsonValueKind.Number && p.TryGetInt32(out var roomId) && roomId > 0
            ? roomId : null;
        var current = await _repo.ProfileAsync(id) ?? throw new NotFoundOrDeniedException();
        int? currentRoom = current["phong_id"] is null or DBNull ? null : Convert.ToInt32(current["phong_id"]);
        if (tamTru is not null || (phongId is not null && phongId != currentRoom))
        {
            var permissions = await AccountService.EffectiveActionsAsync(_repo.Db, session.VaiTro);
            if ((tamTru is not null && !permissions.Contains(ActionNames.KHACH_THUE_CAP_NHAT_TAM_TRU)) ||
                (phongId is not null && phongId != currentRoom && !permissions.Contains(ActionNames.KHACH_THUE_CHUYEN_PHONG)))
                throw new NotFoundOrDeniedException();
        }
        if (phongId is not null && phongId != currentRoom)
        {
            var room = await _rooms.RoomByIdAsync(phongId.Value) ?? throw new NotFoundOrDeniedException();
            if (session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId != Convert.ToInt32(room["khu_tro_id"]))
                throw new NotFoundOrDeniedException();
            if ((string)room["trang_thai"]! == "BaoTri")
                throw new BusinessRuleException("Phòng đang bảo trì, không thể gán khách.");
        }
        var resetPassword = AccountService.GetString(data, "matKhauMoi");
        if (resetPassword is not null)
        {
            if (session.VaiTro != VaiTroNguoiDung.ChuTro)
                throw new NotFoundOrDeniedException();
            if (string.IsNullOrWhiteSpace(resetPassword) || resetPassword.Length is < 6 or > 200)
                throw new ValidationException("Mật khẩu mới phải từ 6 đến 200 ký tự, không chỉ khoảng trắng.");
        }
        await _repo.UpdateProfileAsync(id, hoTen, cccd, ngaySinh, sdt, queQuan, noiLamViec, tamTru,
            phongId == currentRoom ? null : phongId, session.TaiKhoanId,
            resetPassword is null ? null : PasswordHasher.Hash(resetPassword),
            session.VaiTro == VaiTroNguoiDung.QuanLy ? session.KhuTroId : null);
        return new { ok = true };
    }

    public async Task<object> UpdateTamTruAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        var id = AccountService.GetInt(data, "taiKhoanId");
        await RequireScopeAsync(session, id);
        var daDangKy = data.TryGetProperty("daDangKyTamTru", out var el) && el.GetBoolean();
        await _repo.UpdateTamTruAsync(id, daDangKy);
        return new { ok = true };
    }

    public async Task<object> MoveRoomAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        var taiKhoanId = AccountService.GetInt(data, "taiKhoanId");
        var phongIdMoi = AccountService.GetInt(data, "phongIdMoi");
        await RequireScopeAsync(session, taiKhoanId);

        var phongMoi = await _rooms.RoomByIdAsync(phongIdMoi) ?? throw new NotFoundOrDeniedException();
        if (session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId != Convert.ToInt32(phongMoi["khu_tro_id"]))
            throw new NotFoundOrDeniedException();
        if ((string)phongMoi["trang_thai"]! == "BaoTri")
            throw new BusinessRuleException("Phòng đang bảo trì, không thể chuyển vào.");

        var khuTroIdMoi = Convert.ToInt32(phongMoi["khu_tro_id"]);
        await TransactionHelper.MoveRoomAsync(_repo.Db, _repo, taiKhoanId, phongIdMoi, khuTroIdMoi, session.TaiKhoanId);
        return new { ok = true };
    }

    public async Task<object> CheckOutAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        var taiKhoanId = AccountService.GetInt(data, "taiKhoanId");
        await RequireScopeAsync(session, taiKhoanId);
        await TransactionHelper.CheckOutAsync(_repo.Db, taiKhoanId, session.TaiKhoanId);
        return new { ok = true };
    }

    public async Task<object> DeleteAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.ChuTro)
            throw new NotFoundOrDeniedException();
        var id = AccountService.GetInt(data, "taiKhoanId");
        var profile = await _repo.ProfileAsync(id) ?? throw new NotFoundOrDeniedException();
        if (profile["phong_id"] is not (null or DBNull))
            throw new BusinessRuleException("Người thuê đang ở phòng, phải trả phòng trước khi xóa.");
        var n = await _repo.DeleteAsync(id);
        if (n == 0) throw new NotFoundOrDeniedException();
        return new { ok = true };
    }

    public async Task<object> SearchAsync(SessionInfo session, JsonElement data)
    {
        var keyword = AccountService.GetString(data, "keyword") ?? throw new ValidationException("Thiếu từ khóa tìm kiếm.");
        if (string.IsNullOrWhiteSpace(keyword))
            throw new ValidationException("Từ khóa tìm kiếm không được rỗng.");
        if (keyword.Length > 50) throw new ValidationException("Từ khóa quá dài.");

        // Escape LIKE wildcard để '%' không biến thành bộ lọc toàn bộ
        var escaped = EscapeLike(keyword);
        var rows = await _repo.SearchAsync(escaped, limit: 50,
            session.VaiTro == VaiTroNguoiDung.QuanLy ? session.KhuTroId : null);
        return rows.Select(r => new
        {
            id = Convert.ToInt32(r["id"]),
            hoTen = (string)r["ho_ten"]!,
            tenDangNhap = (string)r["ten_dang_nhap"]!,
            cccd = (string)r["cccd"]!,
            ngaySinh = Convert.ToDateTime(r["ngay_sinh"]!).ToString("yyyy-MM-dd"),
            soDienThoai = (string)r["so_dien_thoai"]!,
            queQuan = (string)r["que_quan"]!,
            noiLamViec = r["noi_lam_viec"] as string,
            phongId = r["phong_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["phong_id"]),
            daDangKyTamTru = Convert.ToInt32(r["da_dang_ky_tam_tru"]) == 1,
        }).ToArray();
    }

    public async Task<object> GetMyProfileAsync(SessionInfo session)
    {
        if (session.VaiTro != VaiTroNguoiDung.KhachThue)
            throw new NotFoundOrDeniedException();
        var profile = await _repo.ProfileAsync(session.TaiKhoanId) ?? throw new NotFoundOrDeniedException();
        return new
        {
            id = Convert.ToInt32(profile["id"]),
            email = await _repo.Db.ScalarT<string?>("SELECT email FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id = session.TaiKhoanId }),
            hoTen = (string)profile["ho_ten"]!,
            tenDangNhap = (string)profile["ten_dang_nhap"]!,
            cccd = (string)profile["cccd"]!,
            ngaySinh = Convert.ToDateTime(profile["ngay_sinh"]!).ToString("yyyy-MM-dd"),
            soDienThoai = (string)profile["so_dien_thoai"]!,
            queQuan = (string)profile["que_quan"]!,
            noiLamViec = profile["noi_lam_viec"] as string,
            phongId = profile["phong_id"] is null or DBNull ? (int?)null : Convert.ToInt32(profile["phong_id"]),
            daDangKyTamTru = Convert.ToInt32(profile["da_dang_ky_tam_tru"]) == 1,
        };
    }

    /// <summary>Trang Tài khoản (chỉ Chủ trọ): trả đúng một trang hồ sơ kèm tổng; lọc và đếm trong MySQL.</summary>
    public async Task<object> ListPageAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.ChuTro) throw new NotFoundOrDeniedException();
        var loai = AccountService.GetString(data, "loai");
        if (loai is not ("daThue" or "chuaThue")) throw new ValidationException("Loại danh sách không hợp lệ.");
        var page = AccountService.GetOptionalInt(data, "page") ?? 1;
        var pageSize = AccountService.GetOptionalInt(data, "pageSize") ?? 100;
        if (page < 1) throw new ValidationException("Trang không hợp lệ.");
        if (pageSize is < 1 or > 100) throw new ValidationException("Số dòng mỗi trang phải từ 1 đến 100.");
        var phongId = AccountService.GetOptionalInt(data, "phongId");
        if (phongId is <= 0) phongId = null;
        bool? tamTru = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("tamTru", out var el) &&
                       el.ValueKind is JsonValueKind.True or JsonValueKind.False ? el.GetBoolean() : null;
        var keyword = AccountService.GetString(data, "keyword")?.Trim();
        if (keyword?.Length > 50) throw new ValidationException("Từ khóa quá dài.");
        var kw = string.IsNullOrEmpty(keyword) ? null : EscapeLike(keyword) + "%";
        var daThue = loai == "daThue";
        var total = await _repo.CountPageAsync(daThue, phongId, tamTru, kw);
        var pages = Math.Max(1, (total + pageSize - 1) / pageSize);
        page = Math.Min(page, pages);
        var rows = await _repo.PageAsync(daThue, phongId, tamTru, kw, pageSize, (page - 1) * pageSize);
        return new
        {
            page,
            pageSize,
            total,
            rows = rows.Select(r => new
            {
                id = Convert.ToInt32(r["id"]),
                tenDangNhap = (string)r["ten_dang_nhap"]!,
                hoTen = (string)r["ho_ten"]!,
                biKhoa = Convert.ToInt32(r["bi_khoa"]) == 1,
                lyDoKhoa = r["ly_do_khoa"] as string,
                cccd = (string)r["cccd"]!,
                ngaySinh = Convert.ToDateTime(r["ngay_sinh"]!).ToString("yyyy-MM-dd"),
                soDienThoai = (string)r["so_dien_thoai"]!,
                queQuan = (string)r["que_quan"]!,
                noiLamViec = r["noi_lam_viec"] as string,
                phongId = r["phong_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["phong_id"]),
                soPhong = r["so_phong"] as string,
                daDangKyTamTru = Convert.ToInt32(r["da_dang_ky_tam_tru"]) == 1,
                trangThaiHopDong = r["hop_dong_trang_thai"] as string,
            }).ToArray(),
        };
    }

    private static string EscapeLike(string keyword) =>
        keyword.Replace("!", "!!").Replace("%", "!%").Replace("_", "!_").Replace("[", "![");

    public async Task<object> GetByPhongAsync(SessionInfo session, JsonElement data)
    {
        var phongId = AccountService.GetInt(data, "phongId");
        // KhachThue chỉ xem phòng của mình; QuanLy trong scope; ChuTro/CongAn/LêTan xem hết (chỉ đọc)
        if (session.VaiTro == VaiTroNguoiDung.KhachThue)
        {
            var mine = await _repo.ProfileAsync(session.TaiKhoanId);
            int? myPhong = mine?["phong_id"] is null or DBNull ? (int?)null : Convert.ToInt32(mine["phong_id"]);
            if (myPhong != (phongId == 0 ? null : phongId)) throw new NotFoundOrDeniedException();
        }
        else if (session.VaiTro == VaiTroNguoiDung.QuanLy)
        {
            if (phongId <= 0) throw new NotFoundOrDeniedException();
            var phong = await _rooms.RoomByIdAsync(phongId) ?? throw new NotFoundOrDeniedException();
            if (session.KhuTroId != Convert.ToInt32(phong["khu_tro_id"]))
                throw new NotFoundOrDeniedException();
        }
        if (phongId == 0 && session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.KhachThue))
            return Array.Empty<object>();
        var rows = await _repo.ByPhongAsync(phongId);
        if (session.VaiTro == VaiTroNguoiDung.KhachThue && phongId == 0)
            rows = rows.Where(r => Convert.ToInt32(r["id"]) == session.TaiKhoanId).ToList();
        return rows.Select(r => new
        {
            id = Convert.ToInt32(r["id"]),
            tenDangNhap = (string)r["ten_dang_nhap"]!,
            hoTen = (string)r["ho_ten"]!,
            cccd = (string)r["cccd"]!,
            ngaySinh = Convert.ToDateTime(r["ngay_sinh"]!).ToString("yyyy-MM-dd"),
            soDienThoai = (string)r["so_dien_thoai"]!,
            queQuan = (string)r["que_quan"]!,
            noiLamViec = r["noi_lam_viec"] as string,
            phongId = r["phong_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["phong_id"]),
            daDangKyTamTru = Convert.ToInt32(r["da_dang_ky_tam_tru"]) == 1,
        }).ToArray();
    }

    public async Task<object> UpdateLienHeAsync(SessionInfo session, JsonElement data)
    {
        // KhachThue tự cập nhật liên hệ của mình; QuanLy/ChuTro cập nhật theo taiKhoanId trong scope
        var target = session.VaiTro == VaiTroNguoiDung.KhachThue
            ? session.TaiKhoanId
            : AccountService.GetInt(data, "taiKhoanId");
        if (session.VaiTro == VaiTroNguoiDung.QuanLy)
            await RequireScopeAsync(session, target);
        var sdt = AccountService.GetString(data, "soDienThoai");
        var nlv = AccountService.GetString(data, "noiLamViec");
        if (sdt is null && nlv is null)
            throw new ValidationException("Thiếu thông tin cần cập nhật.");
        if (sdt is not null && (sdt.Length < 9 || sdt.Length > 15 || !sdt.All(c => char.IsAsciiDigit(c) || c == '+')))
            throw new ValidationException("Số điện thoại không hợp lệ.");
        if (await _repo.UpdateLienHeAsync(target, sdt, nlv) == 0) throw new NotFoundOrDeniedException();
        return new { ok = true };
    }

    /// <summary>QuanLy chỉ được thao tác người thuê đang ở trong khu của mình (hoặc chưa có phòng).</summary>
    private async Task RequireScopeAsync(SessionInfo session, int taiKhoanId)
    {
        if (session.VaiTro != VaiTroNguoiDung.QuanLy) return;
        var profile = await _repo.ProfileAsync(taiKhoanId) ?? throw new NotFoundOrDeniedException();
        if (profile["phong_id"] is null or DBNull) return; // chưa ở phòng nào — cho phép (tiếp nhận mới)
        var phongId = Convert.ToInt32(profile["phong_id"]);
        var phong = await _rooms.RoomByIdAsync(phongId) ?? throw new NotFoundOrDeniedException();
        if (session.KhuTroId != Convert.ToInt32(phong["khu_tro_id"]))
            throw new NotFoundOrDeniedException();
    }
}

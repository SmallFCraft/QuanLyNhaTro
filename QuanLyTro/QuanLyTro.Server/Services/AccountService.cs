using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Services;

/// <summary>
/// Handlers M1: đăng nhập/đăng xuất/đổi mật khẩu, quản trị tài khoản (ChuTro),
/// ma trận phân quyền, cấu hình nhận tiền. DTO không bao giờ chứa hash/token.
/// </summary>
public sealed class AccountService
{
    private readonly Database _db;
    private readonly SessionStore _sessions;
    private readonly AuthenticationService _auth;

    public AccountService(Database db, SessionStore sessions)
    {
        _db = db;
        _sessions = sessions;
        _auth = new AuthenticationService(db, sessions);
    }

    // ---- Đăng nhập/đăng xuất/đổi mật khẩu ----

    public async Task<object> LoginAsync(JsonElement data, bool serverConsole = false)
    {
        var username = GetString(data, "tenDangNhap") ?? throw new ValidationException("Thiếu tên đăng nhập.");
        var password = GetString(data, "matKhau") ?? throw new ValidationException("Thiếu mật khẩu.");
        var session = await _auth.LoginAsync(username, password, administratorOnly: serverConsole, allowAdministrator: serverConsole);
        return new
        {
            token = session.Token,
            taiKhoanId = session.TaiKhoanId,
            tenDangNhap = session.TenDangNhap,
            vaiTro = session.VaiTro.ToString(),
            khuTroId = session.KhuTroId,
            chuyenMon = session.ChuyenMon?.ToString(),
        };
    }

    public async Task<object> LogoutAsync(SessionInfo session, string token)
    {
        await _sessions.RemoveAsync(token);
        return new { ok = true };
    }

    public async Task<object> ChangePasswordAsync(SessionInfo session, JsonElement data)
    {
        var matKhauCu = GetString(data, "matKhauCu") ?? throw new ValidationException("Thiếu mật khẩu cũ.");
        var matKhauMoi = GetString(data, "matKhauMoi") ?? throw new ValidationException("Thiếu mật khẩu mới.");
        RequirePassword(matKhauMoi);
        if (GetString(data, "xacNhanMatKhau") is { } xn && xn != matKhauMoi)
            throw new ValidationException("Nhập lại mật khẩu mới không khớp.");

        var row = (await _db.QueryAsync(
            "SELECT mat_khau_hash FROM tai_khoan WHERE id = @id", new { id = session.TaiKhoanId }))
            .SingleOrDefault() ?? throw new NotFoundOrDeniedException();
        if (!PasswordHasher.Verify(matKhauCu, (string)row["mat_khau_hash"]!))
            throw new ValidationException("Mật khẩu cũ không đúng.");

        await _db.ExecuteAsync(
            "UPDATE tai_khoan SET mat_khau_hash = @h, ngay_cap_nhat = NOW() WHERE id = @id",
            new { h = PasswordHasher.Hash(matKhauMoi), id = session.TaiKhoanId });
        return new { ok = true };
    }

    // ---- Quản trị tài khoản (ChuTro) ----

    private static readonly Dictionary<string, string> RoleLabels = new(StringComparer.Ordinal)
    {
        ["Administrator"] = "Quản trị viên", ["ChuTro"] = "Chủ trọ", ["QuanLy"] = "Quản lý", ["LeTan"] = "Lễ tân",
        ["NhanVien"] = "Nhân viên", ["CongAn"] = "Công an", ["KhachThue"] = "Khách thuê",
    };

    private const string StaffWhere = @"
        FROM tai_khoan
        WHERE vai_tro <> 'KhachThue' AND (@admin=1 OR vai_tro IN ('QuanLy','LeTan','NhanVien'))
          AND (@kw IS NULL OR ten_dang_nhap LIKE @kw ESCAPE '!' OR ho_ten LIKE @kw ESCAPE '!'
               OR FIND_IN_SET(vai_tro, @roles))";

    public async Task<object> ListAsync(SessionInfo session, JsonElement data)
    {
        // Không có tham số trang: giữ nguyên API cũ (mảng đầy đủ) cho phân công khu và các màn khác.
        var paged = data.ValueKind == JsonValueKind.Object &&
            (data.TryGetProperty("page", out _) || data.TryGetProperty("pageSize", out _) || data.TryGetProperty("keyword", out _));
        if (!paged)
        {
            var all = await _db.QueryAsync(
                @"SELECT id, ten_dang_nhap, ho_ten, vai_tro, khu_tro_id, chuyen_mon, bi_khoa, ly_do_khoa
                  FROM tai_khoan WHERE @admin=1 OR vai_tro IN ('QuanLy','LeTan','NhanVien') ORDER BY id", new { admin = session.VaiTro == VaiTroNguoiDung.Administrator ? 1 : 0 });
            return all.Select(AccountDto).ToArray();
        }

        var page = GetOptionalInt(data, "page") ?? 1;
        var pageSize = GetOptionalInt(data, "pageSize") ?? 100;
        if (page < 1) throw new ValidationException("Trang không hợp lệ.");
        if (pageSize is < 1 or > 100) throw new ValidationException("Số dòng mỗi trang phải từ 1 đến 100.");
        var keyword = GetString(data, "keyword")?.Trim();
        if (keyword?.Length > 50) throw new ValidationException("Từ khóa quá dài.");
        string? kw = null;
        var roles = "";
        if (!string.IsNullOrEmpty(keyword))
        {
            kw = $"%{EscapeLike(keyword)}%";
            var lower = keyword.ToLowerInvariant();
            roles = string.Join(",", RoleLabels.Where(pair => pair.Value.ToLowerInvariant().Contains(lower)).Select(pair => pair.Key));
        }
        var total = await _db.ScalarT<int>("SELECT COUNT(*)" + StaffWhere, new { kw, roles, admin = session.VaiTro == VaiTroNguoiDung.Administrator ? 1 : 0 });
        var unfilteredTotal = kw is null
            ? total
            : await _db.ScalarT<int>("SELECT COUNT(*) FROM tai_khoan WHERE vai_tro <> 'KhachThue' AND (@admin=1 OR vai_tro IN ('QuanLy','LeTan','NhanVien'))", new { admin = session.VaiTro == VaiTroNguoiDung.Administrator ? 1 : 0 });
        var pages = Math.Max(1, (total + pageSize - 1) / pageSize);
        page = Math.Min(page, pages);
        var rows = await _db.QueryAsync(
            @"SELECT id, ten_dang_nhap, ho_ten, vai_tro, khu_tro_id, chuyen_mon, bi_khoa, ly_do_khoa"
            + StaffWhere + " ORDER BY ho_ten, id LIMIT @limit OFFSET @offset",
            new { kw, roles, admin = session.VaiTro == VaiTroNguoiDung.Administrator ? 1 : 0, limit = pageSize, offset = (page - 1) * pageSize });
        return new { page, pageSize, total, unfilteredTotal, rows = rows.Select(AccountDto).ToArray() };
    }

    private static string EscapeLike(string keyword) =>
        keyword.Replace("!", "!!").Replace("%", "!%").Replace("_", "!_").Replace("[", "![");

    public async Task<object> CreateAsync(SessionInfo session, JsonElement data)
    {
        var tenDangNhap = GetString(data, "tenDangNhap") ?? throw new ValidationException("Thiếu tên đăng nhập.");
        var matKhau = GetString(data, "matKhau") ?? throw new ValidationException("Thiếu mật khẩu ban đầu.");
        var hoTen = GetString(data, "hoTen") ?? throw new ValidationException("Thiếu họ tên.");
        var vaiTro = GetString(data, "vaiTro") ?? throw new ValidationException("Thiếu vai trò.");
        if (!Enum.TryParse<VaiTroNguoiDung>(vaiTro, out var role) || !Enum.IsDefined(role) || vaiTro != role.ToString())
            throw new ValidationException("Vai trò không hợp lệ.");
        RequireManagedRole(session, vaiTro);
        if (role == VaiTroNguoiDung.Administrator) throw new ValidationException("Quản trị viên chỉ được khởi tạo trên máy server.");
        // MOD-02-04: KhachThue chỉ tự đăng ký qua action public, không phải qua quản trị tài khoản
        if (role == VaiTroNguoiDung.KhachThue)
            throw new ValidationException("Khách thuê chỉ được tạo qua đăng ký công khai.");
        // Giới hạn khớp cột CSDL và input đăng nhập, tránh tài khoản không thể đăng nhập lại.
        if (string.IsNullOrWhiteSpace(tenDangNhap) || tenDangNhap.Length > 50)
            throw new ValidationException("Tên đăng nhập phải từ 1 đến 50 ký tự.");
        if (string.IsNullOrWhiteSpace(hoTen) || hoTen.Length > 100)
            throw new ValidationException("Họ tên phải từ 1 đến 100 ký tự.");
        RequirePassword(matKhau);
        var khuTroId = GetOptionalInt(data, "khuTroId");
        var chuyenMon = GetString(data, "chuyenMon");

        // Invariant: khu_tro_id chỉ cho QuanLy, chuyen_mon chỉ cho NhanVien
        if (role != VaiTroNguoiDung.QuanLy && khuTroId is not null)
            throw new ValidationException("Chỉ vai trò QuanLy mới được gán khu trọ.");
        if (role != VaiTroNguoiDung.NhanVien && chuyenMon is not null)
            throw new ValidationException("Chỉ vai trò NhanVien mới có chuyên môn.");

        // Chủ trọ không thể tự khóa/xóa chính mình — ở đây tạo mới nên check trùng tên
        var exists = await _db.ScalarAsync(
            "SELECT COUNT(*) FROM tai_khoan WHERE ten_dang_nhap = @u", new { u = tenDangNhap });
        if (Convert.ToInt64(exists) > 0)
            throw new ValidationException("Tên đăng nhập đã tồn tại.");

        var (conn, tx) = await _db.BeginAsync();
        await using var connection = conn;
        await using var transaction = tx;
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = @"INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro, chuyen_mon)
            VALUES (@u, @h, @n, @v, @c)";
        cmd.Parameters.AddWithValue("@u", tenDangNhap);
        cmd.Parameters.AddWithValue("@h", PasswordHasher.Hash(matKhau));
        cmd.Parameters.AddWithValue("@n", hoTen);
        cmd.Parameters.AddWithValue("@v", vaiTro);
        cmd.Parameters.AddWithValue("@c", (object?)chuyenMon ?? DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
        var id = (int)cmd.LastInsertedId;
        if (khuTroId is not null)
        {
            if (!await SiteRepository.SyncManagerSiteAsync(conn, tx, id, khuTroId))
                throw new ValidationException("Khu trọ không tồn tại.");
            cmd.CommandText = "UPDATE tai_khoan SET khu_tro_id=@k WHERE id=@id";
            cmd.Parameters.AddWithValue("@k", khuTroId);
            cmd.Parameters.AddWithValue("@id", id);
            await cmd.ExecuteNonQueryAsync();
        }
        await tx.CommitAsync();
        return new { taiKhoanId = id };
    }

    public async Task<object> UpdateAsync(SessionInfo session, JsonElement data)
    {
        var id = GetInt(data, "taiKhoanId");
        var (conn, tx) = await _db.BeginAsync();
        await using (conn)
        await using (tx)
        await using (var cmd = conn.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.Parameters.AddWithValue("@id", id);
            cmd.CommandText = "SELECT vai_tro, khu_tro_id, chuyen_mon, bi_khoa FROM tai_khoan WHERE id=@id FOR UPDATE";
            string existingRole;
            int? existingSite;
            string? existingSpecialty;
            bool wasLocked;
            await using (var row = await cmd.ExecuteReaderAsync())
            {
                if (!await row.ReadAsync()) throw new NotFoundOrDeniedException();
                existingRole = row.GetString(0);
                existingSite = row.IsDBNull(1) ? null : row.GetInt32(1);
                existingSpecialty = row.IsDBNull(2) ? null : row.GetString(2);
                wasLocked = Convert.ToInt32(row.GetValue(3)) == 1;
            }

            var vaiTro = GetString(data, "vaiTro") ?? existingRole;
            if (!Enum.TryParse<VaiTroNguoiDung>(vaiTro, out var parsedRole) || !Enum.IsDefined(parsedRole) || vaiTro != parsedRole.ToString()) throw new ValidationException("Vai trò không hợp lệ.");
            RequireManagedRole(session, existingRole);
            RequireManagedRole(session, vaiTro);
            if (existingRole == nameof(VaiTroNguoiDung.Administrator) && vaiTro != existingRole) throw new NotFoundOrDeniedException();
            if (vaiTro == nameof(VaiTroNguoiDung.Administrator) && existingRole != vaiTro) throw new NotFoundOrDeniedException();
            var wasManager = existingRole == nameof(VaiTroNguoiDung.QuanLy);
            var isManager = vaiTro == nameof(VaiTroNguoiDung.QuanLy);
            var hasSite = data.TryGetProperty("khuTroId", out var khuEl);
            int? khuTroId = hasSite
                ? khuEl.ValueKind == JsonValueKind.Null ? null
                    : GetOptionalInt(data, "khuTroId") ?? throw new ValidationException("Khu trọ không hợp lệ.")
                : isManager ? existingSite : null;
            var chuyenMon = GetString(data, "chuyenMon") ?? existingSpecialty;
            if (vaiTro == nameof(VaiTroNguoiDung.ChuTro) && existingRole != vaiTro)
                throw new ValidationException("Không thể cấp vai trò ChuTro cho tài khoản khác.");
            if (vaiTro != existingRole && vaiTro != nameof(VaiTroNguoiDung.NhanVien) && !data.TryGetProperty("chuyenMon", out _))
                chuyenMon = null;
            if (!isManager && khuTroId is not null)
                throw new ValidationException("Chỉ vai trò QuanLy mới được gán khu trọ.");
            if (vaiTro != nameof(VaiTroNguoiDung.NhanVien) && chuyenMon is not null)
                throw new ValidationException("Chỉ vai trò NhanVien mới có chuyên môn.");
            var hoTen = GetString(data, "hoTen");
            var biKhoa = data.TryGetProperty("biKhoa", out var lockEl) && lockEl.ValueKind is JsonValueKind.True or JsonValueKind.False
                ? lockEl.GetBoolean() : wasLocked;
            var lyDoKhoa = GetString(data, "lyDoKhoa");
            if (biKhoa && string.IsNullOrWhiteSpace(lyDoKhoa) && !wasLocked)
                throw new ValidationException("Thiếu lý do khóa tài khoản.");
            if (!biKhoa) lyDoKhoa = null;
            if (id == session.TaiKhoanId && biKhoa)
                throw new BusinessRuleException("Không thể tự khóa tài khoản của chính mình.");

            if ((wasManager || isManager) && (hasSite || wasManager != isManager) &&
                !await SiteRepository.SyncManagerSiteAsync(conn, tx, id, khuTroId))
                throw new ValidationException("Khu trọ không tồn tại.");

            cmd.CommandText = @"UPDATE tai_khoan SET ho_ten=COALESCE(@n,ho_ten), vai_tro=@v, khu_tro_id=@k,
                                chuyen_mon=@c, bi_khoa=@b, ly_do_khoa=@l, ngay_cap_nhat=NOW() WHERE id=@id";
            cmd.Parameters.AddWithValue("@n", (object?)hoTen ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@v", vaiTro);
            cmd.Parameters.AddWithValue("@k", (object?)khuTroId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@c", (object?)chuyenMon ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@b", biKhoa ? 1 : 0);
            cmd.Parameters.AddWithValue("@l", (object?)lyDoKhoa ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
            await tx.CommitAsync();
        }
        return new { ok = true };
    }

    public async Task<object> LockAsync(SessionInfo session, JsonElement data)
    {
        var tenDangNhap = GetString(data, "tenDangNhap") ?? throw new ValidationException("Thiếu tên đăng nhập.");
        await RequireManagedAccountAsync(session, tenDangNhap);
        var lyDo = GetString(data, "lyDo") ?? throw new ValidationException("Thiếu lý do khóa.");
        if (tenDangNhap == session.TenDangNhap)
            throw new BusinessRuleException("Không thể tự khóa tài khoản của chính mình.");
        var n = await _db.ExecuteAsync(
            "UPDATE tai_khoan SET bi_khoa = 1, ly_do_khoa = @l, ngay_cap_nhat = NOW() WHERE ten_dang_nhap = @u AND bi_khoa = 0",
            new { l = lyDo, u = tenDangNhap });
        if (n == 0) throw new NotFoundOrDeniedException();
        return new { ok = true };
    }

    public async Task<object> UnlockAsync(SessionInfo session, JsonElement data)
    {
        var tenDangNhap = GetString(data, "tenDangNhap") ?? throw new ValidationException("Thiếu tên đăng nhập.");
        await RequireManagedAccountAsync(session, tenDangNhap);
        var n = await _db.ExecuteAsync(
            "UPDATE tai_khoan SET bi_khoa = 0, ly_do_khoa = NULL, ngay_cap_nhat = NOW() WHERE ten_dang_nhap = @u AND bi_khoa = 1",
            new { u = tenDangNhap });
        if (n == 0) throw new NotFoundOrDeniedException();
        return new { ok = true };
    }

    public async Task<object> ResetPasswordAsync(SessionInfo session, JsonElement data)
    {
        var tenDangNhap = GetString(data, "tenDangNhap") ?? throw new ValidationException("Thiếu tên đăng nhập.");
        var matKhauMoi = GetString(data, "matKhauMoi") ?? throw new ValidationException("Thiếu mật khẩu mới.");
        RequirePassword(matKhauMoi);
        if (session.VaiTro != VaiTroNguoiDung.QuanLy) await RequireManagedAccountAsync(session, tenDangNhap);
        if (session.VaiTro is not (VaiTroNguoiDung.Administrator or VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        var n = await _db.ExecuteAsync(
            @"UPDATE tai_khoan tk
              LEFT JOIN ho_so_khach_thue hs ON hs.tai_khoan_id = tk.id
              LEFT JOIN phong p ON p.id = hs.phong_id
              SET tk.mat_khau_hash = @h, tk.ngay_cap_nhat = NOW()
              WHERE tk.ten_dang_nhap = @u
                AND (@owner = 1 OR (tk.vai_tro = 'KhachThue' AND p.khu_tro_id = @site))",
            new { h = PasswordHasher.Hash(matKhauMoi), u = tenDangNhap,
                owner = session.VaiTro is VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.Administrator ? 1 : 0, site = session.KhuTroId });
        if (n == 0) throw new NotFoundOrDeniedException();
        return new { ok = true };
    }

    public async Task<object> DeleteAsync(SessionInfo session, JsonElement data)
    {
        var tenDangNhap = GetString(data, "tenDangNhap") ?? throw new ValidationException("Thiếu tên đăng nhập.");
        await RequireManagedAccountAsync(session, tenDangNhap);
        if (tenDangNhap == session.TenDangNhap)
            throw new BusinessRuleException("Không thể xóa tài khoản của chính mình.");
        // Không xóa khi còn dữ liệu nghiệp vụ (FK sẽ chặn) — trả lỗi rõ ràng
        try
        {
            var n = await _db.ExecuteAsync("DELETE FROM tai_khoan WHERE ten_dang_nhap = @u", new { u = tenDangNhap });
            if (n == 0) throw new NotFoundOrDeniedException();
        }
        catch (MySqlConnector.MySqlException)
        {
            throw new BusinessRuleException("Không thể xóa: tài khoản còn dữ liệu liên quan. Dùng khóa tài khoản thay thế.");
        }
        return new { ok = true };
    }

    /// <summary>Mật khẩu phải nhập được ở trang đăng nhập (maxlength 200, không chỉ khoảng trắng).</summary>
    private static void RequirePassword(string password)
    {
        if (string.IsNullOrWhiteSpace(password) || password.Length is < 6 or > 200)
            throw new ValidationException("Mật khẩu phải từ 6 đến 200 ký tự, không chỉ khoảng trắng.");
    }

    // ---- Phân quyền ----

    /// <summary>
    /// Quyền hiệu lực của vai trò: dòng tùy chỉnh ∩ trần hỗ trợ; vai trò đã tùy chỉnh mà không còn
    /// dòng nào thì rỗng; chưa tùy chỉnh thì dùng mặc định. Quyền tự xem luôn bật.
    /// </summary>
    public static async Task<HashSet<string>> EffectiveActionsAsync(Database db, VaiTroNguoiDung role)
    {
        var rows = await db.QueryAsync("SELECT hanh_dong FROM quyen_vai_tro WHERE vai_tro=@v", new { v = role.ToString() });
        var supported = DefaultPermissions.SupportedActionsFor(role);
        HashSet<string> result;
        if (rows.Count > 0)
        {
            result = rows.Select(r => (string)r["hanh_dong"]!)
                .Where(supported.Contains)
                .ToHashSet(StringComparer.Ordinal);
        }
        else
        {
            var custom = await db.ScalarT<int>(
                "SELECT COUNT(*) FROM quyen_vai_tro_tuy_chinh WHERE vai_tro=@v", new { v = role.ToString() });
            result = custom > 0
                ? new HashSet<string>(StringComparer.Ordinal)
                : new HashSet<string>(DefaultPermissions.ActionsFor(role), StringComparer.Ordinal);
        }
        result.Add(ActionNames.PHAN_QUYEN_CUA_TOI);
        return result;
    }

    public async Task<object> GetMyPermissionsAsync(SessionInfo session)
    {
        var quyen = await EffectiveActionsAsync(_db, session.VaiTro);
        return new MyPermissionsDto(
            session.VaiTro.ToString(),
            session.KhuTroId,
            quyen.OrderBy(a => a, StringComparer.Ordinal).ToArray(),
            DefaultPermissions.SupportedActionsFor(session.VaiTro).OrderBy(a => a, StringComparer.Ordinal).ToArray());
    }

    private sealed record MyPermissionsDto(
        string VaiTro,
        [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.Never)] int? KhuTroId,
        string[] Quyen,
        string[] HoTro);

    public async Task<object> GetPermissionMatrixAsync(SessionInfo session)
    {
        if (session.VaiTro != VaiTroNguoiDung.Administrator) throw new NotFoundOrDeniedException();
        var seeded = await _db.QueryAsync("SELECT vai_tro, hanh_dong FROM quyen_vai_tro");
        var supportedByRole = Enum.GetValues<VaiTroNguoiDung>().ToDictionary(
            role => role.ToString(),
            role => DefaultPermissions.SupportedActionsFor(role).ToHashSet(StringComparer.Ordinal),
            StringComparer.Ordinal);
        // Bỏ qua các dòng quyền cũ không còn nằm trong trần hỗ trợ (ví dụ quyền hóa đơn của Quản lý).
        var effective = seeded.Select(r => new { vaiTro = (string)r["vai_tro"]!, hanhDong = (string)r["hanh_dong"]! })
            .Where(r => supportedByRole.TryGetValue(r.vaiTro, out var supported) && supported.Contains(r.hanhDong))
            .ToList();
        var customized = await _db.QueryAsync("SELECT vai_tro FROM quyen_vai_tro_tuy_chinh");
        var customizedRoles = customized.Select(r => (string)r["vai_tro"]!).ToHashSet(StringComparer.Ordinal);
        foreach (var role in customizedRoles)
            if (!effective.Any(e => e.vaiTro == role)) effective.Add(new { vaiTro = role, hanhDong = "" });
        var macDinh = Enum.GetValues<VaiTroNguoiDung>()
            .Select(v => new
            {
                vaiTro = v.ToString(),
                hanhDong = DefaultPermissions.ActionsFor(v).ToArray(),
            })
            .Where(x => x.hanhDong.Length > 0)
            .ToArray();
        var hoTro = Enum.GetValues<VaiTroNguoiDung>()
            .Select(v => new { vaiTro = v.ToString(), hanhDong = DefaultPermissions.SupportedActionsFor(v).ToArray() })
            .ToArray();
        return new { macDinh, hieuLuc = effective, vaiTroTuyChinh = customizedRoles, hoTro };
    }

    public async Task<object> UpdateRolePermissionsAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.Administrator) throw new NotFoundOrDeniedException();
        var vaiTro = GetString(data, "vaiTro") ?? throw new ValidationException("Thiếu vai trò.");
        if (!Enum.TryParse<VaiTroNguoiDung>(vaiTro, out var role) || vaiTro != role.ToString())
            throw new ValidationException("Vai trò không hợp lệ.");
        var revocations = data.TryGetProperty("thuHoi", out var revokeEl) && revokeEl.ValueKind == JsonValueKind.Array
            ? revokeEl.EnumerateArray().Select(a => a.GetString()).Where(a => !string.IsNullOrEmpty(a)).ToArray()
            : Array.Empty<string?>();
        var grants = data.TryGetProperty("capQuyen", out var grantEl) && grantEl.ValueKind == JsonValueKind.Array
            ? grantEl.EnumerateArray().Select(a => a.GetString()).OfType<string>().Where(a => a.Length > 0).ToArray()
            : Array.Empty<string>();
        var supported = DefaultPermissions.SupportedActionsFor(role);
        if (grants.Any(action => !supported.Contains(action)))
            throw new BusinessRuleException("Vai trò không hỗ trợ một hoặc nhiều quyền được cấp.");
        if (revocations.Contains(ActionNames.PHAN_QUYEN_CUA_TOI))
            throw new BusinessRuleException("Không thể thu hồi quyền xem quyền của chính mình.");
        if (role == VaiTroNguoiDung.Administrator && revocations.Any(action => action is
            ActionNames.DANG_NHAP or ActionNames.PHAN_QUYEN_LAY_MA_TRAN or ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO))
            throw new BusinessRuleException("Không thể thu hồi quyền nền của Quản trị viên.");

        var (conn, tx) = await _db.BeginAsync();
        await using (conn)
        await using (tx)
        await using (var cmd = conn.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.Parameters.AddWithValue("@v", vaiTro);
            cmd.Parameters.AddWithValue("@a", "");
            cmd.CommandText = @"SELECT (SELECT COUNT(*) FROM quyen_vai_tro_tuy_chinh WHERE vai_tro=@v)
                + (SELECT COUNT(*) FROM quyen_vai_tro WHERE vai_tro=@v)";
            if (Convert.ToInt32(await cmd.ExecuteScalarAsync()) == 0)
                foreach (var action in DefaultPermissions.ActionsFor(role))
                {
                    cmd.CommandText = "INSERT IGNORE INTO quyen_vai_tro (vai_tro, hanh_dong) VALUES (@v, @a)";
                    cmd.Parameters["@a"].Value = action;
                    await cmd.ExecuteNonQueryAsync();
                }
            cmd.CommandText = "INSERT INTO quyen_vai_tro_tuy_chinh (vai_tro) VALUES (@v) ON DUPLICATE KEY UPDATE ngay_cap_nhat=NOW()";
            await cmd.ExecuteNonQueryAsync();
            foreach (var action in revocations)
            {
                cmd.CommandText = "DELETE FROM quyen_vai_tro WHERE vai_tro=@v AND hanh_dong=@a";
                cmd.Parameters["@a"].Value = action;
                await cmd.ExecuteNonQueryAsync();
            }
            foreach (var action in grants)
            {
                cmd.CommandText = "INSERT IGNORE INTO quyen_vai_tro (vai_tro, hanh_dong) VALUES (@v, @a)";
                cmd.Parameters["@a"].Value = action;
                await cmd.ExecuteNonQueryAsync();
            }
            await tx.CommitAsync();
        }
        return new { ok = true };
    }

    // ---- Cấu hình nhận tiền ----

    public async Task<object> GetConfigAsync(SessionInfo session, bool withSecret)
    {
        var rows = await _db.QueryAsync("SELECT * FROM cau_hinh_he_thong WHERE id = 1");
        var r = rows.SingleOrDefault();
        return new
        {
            soTaiKhoan = r?["so_tai_khoan"] as string,
            tenNganHang = r?["ten_ngan_hang"] as string,
            chuTaiKhoan = r?["chu_tai_khoan"] as string,
            mauQr = r?["mau_qr"] as string,
            // api_token chỉ trả cho CAU_HINH_DAY_DU của ChuTro (router đã chặn vai trò khác)
            apiToken = withSecret && session.VaiTro == VaiTroNguoiDung.Administrator ? r?["api_token"] as string : null,
            coApiToken = withSecret && session.VaiTro == VaiTroNguoiDung.Administrator && !string.IsNullOrEmpty(r?["api_token"] as string),
        };
    }

    public async Task<object> UpdateConfigAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.Administrator) throw new NotFoundOrDeniedException();
        await _db.ExecuteAsync(@"INSERT INTO cau_hinh_he_thong (id, so_tai_khoan, ten_ngan_hang, chu_tai_khoan, mau_qr, api_token, ngay_cap_nhat)
            VALUES (1, @s, @n, @c, @q, @t, NOW())
            ON DUPLICATE KEY UPDATE so_tai_khoan=@s, ten_ngan_hang=@n, chu_tai_khoan=@c, mau_qr=@q,
                api_token=IF(@keepToken, api_token, @t), ngay_cap_nhat=NOW()",
            new
            {
                s = GetString(data, "soTaiKhoan"),
                n = GetString(data, "tenNganHang"),
                c = GetString(data, "chuTaiKhoan"),
                q = GetString(data, "mauQr"),
                t = GetString(data, "apiToken"),
                keepToken = !data.TryGetProperty("apiToken", out _),
            });
        return new { ok = true };
    }

    private static void RequireManagedRole(SessionInfo session, string role)
    {
        if (session.VaiTro == VaiTroNguoiDung.Administrator) return;
        if (session.VaiTro != VaiTroNguoiDung.ChuTro || role is not ("QuanLy" or "LeTan" or "NhanVien"))
            throw new NotFoundOrDeniedException();
    }

    private async Task RequireManagedAccountAsync(SessionInfo session, string username)
    {
        var rows = await _db.QueryAsync("SELECT id, vai_tro FROM tai_khoan WHERE ten_dang_nhap=@u", new { u = username });
        var row = rows.SingleOrDefault() ?? throw new NotFoundOrDeniedException();
        RequireManagedRole(session, (string)row["vai_tro"]!);
        if ((string)row["vai_tro"]! is "ChuTro" or "Administrator") throw new NotFoundOrDeniedException();
    }

    // ---- helpers ----

    private static object AccountDto(Dictionary<string, object?> r) => new
    {
        id = Convert.ToInt32(r["id"]),
        tenDangNhap = (string)r["ten_dang_nhap"]!,
        hoTen = (string)r["ho_ten"]!,
        vaiTro = (string)r["vai_tro"]!,
        khuTroId = r["khu_tro_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["khu_tro_id"]),
        chuyenMon = r["chuyen_mon"] as string,
        biKhoa = Convert.ToInt32(r["bi_khoa"]) == 1,
        lyDoKhoa = r["ly_do_khoa"] as string,
    };

    internal static string? GetString(JsonElement data, string name) =>
        data.ValueKind == JsonValueKind.Object &&
        data.TryGetProperty(name, out var el) &&
        el.ValueKind == JsonValueKind.String ? el.GetString() : null;

    internal static int GetInt(JsonElement data, string name) =>
        data.TryGetProperty(name, out var el) && el.TryGetInt32(out var v)
            ? v : throw new ValidationException($"Thiếu hoặc sai kiểu trường {name}.");

    internal static int? GetOptionalInt(JsonElement data, string name)
    {
        if (data.ValueKind == JsonValueKind.Object &&
            data.TryGetProperty(name, out var el) &&
            el.ValueKind == JsonValueKind.Number &&
            el.TryGetInt32(out var v))
            return v;
        return null;
    }
}

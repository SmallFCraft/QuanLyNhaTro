using System.Globalization;
using System.Text.Json;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services.Email;

/// <summary>
/// Cấu hình SMTP đang hiệu lực: bản lưu trong cau_hinh_email nếu có, không thì fallback đọc từ .env lúc khởi động.
/// Lưu/xoá ghi CSDL rồi nạp lại nên thư kế tiếp dùng cấu hình mới, không cần khởi động lại server.
/// Mật khẩu không bao giờ rời khỏi server qua lớp này.
/// </summary>
public sealed class EmailSettingsService(SmtpOptions fallback)
{
    private SmtpOptions _current = fallback;

    public SmtpOptions Current => Volatile.Read(ref _current);
    public bool IsSaved { get; private set; }
    public DateTime? SavedAt { get; private set; }

    /// <summary>Đường đọc duy nhất: lúc khởi động và sau mỗi lần lưu/xoá. Bảng rỗng là tình huống bình thường.</summary>
    public async Task LoadAsync(Database db)
    {
        var rows = await db.QueryAsync("SELECT host, port, nguoi_dung, mat_khau, dia_chi_gui, ten_gui, ngay_cap_nhat FROM cau_hinh_email WHERE id = 1");
        var row = rows.SingleOrDefault();
        if (row is null)
        {
            SavedAt = null;
            IsSaved = false;
            Volatile.Write(ref _current, fallback);
            return;
        }
        SavedAt = row["ngay_cap_nhat"] is null or DBNull ? null : Convert.ToDateTime(row["ngay_cap_nhat"]);
        IsSaved = true;
        Volatile.Write(ref _current, new SmtpOptions
        {
            Host = (string)row["host"]!,
            Port = Convert.ToInt32(row["port"]),
            User = (string)row["nguoi_dung"]!,
            Password = (string)row["mat_khau"]!,
            FromAddress = (string)row["dia_chi_gui"]!,
            FromName = (string)row["ten_gui"]!,
        });
    }

    public object View(SessionInfo session)
    {
        RequireAdministrator(session);
        var current = Current;
        return new
        {
            daLuu = IsSaved,
            dangHoatDong = current.IsValid,
            host = current.Host,
            port = current.Port,
            nguoiDung = current.User,
            diaChiGui = current.FromAddress,
            tenGui = current.FromName,
            coMatKhau = current.Password.Length > 0,
            ngayCapNhat = SavedAt?.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture),
        };
    }

    public async Task<object> SaveAsync(SessionInfo session, Database db, JsonElement data)
    {
        RequireAdministrator(session);
        var current = Current;

        var host = Text(data, "host");
        if (host.Length == 0) throw new ValidationException("Máy chủ SMTP không được để trống.");
        if (host.Any(c => char.IsWhiteSpace(c) || char.IsControl(c))) throw new ValidationException("Máy chủ SMTP không được chứa khoảng trắng.");
        if (host.Length > 255) throw new ValidationException("Máy chủ SMTP tối đa 255 ký tự.");
        if (!TryReadPort(data, out var port)) throw new ValidationException("Cổng SMTP phải là số từ 1 đến 65535.");
        var user = Text(data, "nguoiDung");
        if (user.Length == 0) throw new ValidationException("Tài khoản SMTP không được để trống.");
        if (user.Length > 254 || user.Any(char.IsControl)) throw new ValidationException("Tài khoản SMTP không hợp lệ.");
        var from = Text(data, "diaChiGui");
        if (from.Length == 0) from = user;
        if (!EmailAddress.TryNormalize(from, out var fromAddress)) throw new ValidationException("Địa chỉ gửi không phải là một email hợp lệ.");
        var fromName = Text(data, "tenGui");
        if (fromName.Length == 0) fromName = "Quản lý nhà trọ";
        if (fromName.Length > 100 || fromName.Any(char.IsControl)) throw new ValidationException("Tên gửi không hợp lệ.");

        // Để trống mật khẩu = giữ mật khẩu đang hiệu lực, nhưng không mang mật khẩu cũ sang máy chủ/tài khoản khác.
        var hasPassword = TryReadPassword(data, out var entered);
        var password = hasPassword ? entered : current.Password;
        if (password.Length > 500 || password.Any(char.IsControl)) throw new ValidationException("Mật khẩu SMTP không hợp lệ.");
        if (password.Length == 0) throw new ValidationException("Nhập mật khẩu SMTP.");
        if (!hasPassword && (!string.Equals(host, current.Host, StringComparison.OrdinalIgnoreCase) || user != current.User))
            throw new ValidationException("Đổi máy chủ hoặc tài khoản thì phải nhập lại mật khẩu SMTP.");

        await db.ExecuteAsync(@"INSERT INTO cau_hinh_email (id, host, port, nguoi_dung, mat_khau, dia_chi_gui, ten_gui, ngay_cap_nhat)
            VALUES (1, @host, @port, @nguoiDung, @matKhau, @diaChiGui, @tenGui, NOW())
            ON DUPLICATE KEY UPDATE host=@host, port=@port, nguoi_dung=@nguoiDung, mat_khau=@matKhau,
                dia_chi_gui=@diaChiGui, ten_gui=@tenGui, ngay_cap_nhat=NOW()",
            new { host, port, nguoiDung = user, matKhau = password, diaChiGui = fromAddress, tenGui = fromName });
        await LoadAsync(db);
        return View(session);
    }

    public async Task<object> DeleteAsync(SessionInfo session, Database db)
    {
        RequireAdministrator(session);
        await db.ExecuteAsync("DELETE FROM cau_hinh_email WHERE id = 1");
        await LoadAsync(db);
        return View(session);
    }

    private static void RequireAdministrator(SessionInfo session)
    {
        if (session.VaiTro != VaiTroNguoiDung.Administrator) throw new NotFoundOrDeniedException();
    }

    private static string Text(JsonElement data, string name) =>
        data.ValueKind == JsonValueKind.Object && data.TryGetProperty(name, out var element) && element.ValueKind == JsonValueKind.String
            ? element.GetString()!.Trim() : "";

    private static bool TryReadPort(JsonElement data, out int port)
    {
        port = 0;
        return data.ValueKind == JsonValueKind.Object && data.TryGetProperty("port", out var element)
            && element.ValueKind == JsonValueKind.Number && element.TryGetInt32(out port) && port is >= 1 and <= 65535;
    }

    private static bool TryReadPassword(JsonElement data, out string password)
    {
        password = "";
        if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty("matKhau", out var element)
            || element.ValueKind != JsonValueKind.String) return false;
        password = element.GetString() ?? "";
        return password.Length > 0;
    }
}

using System.Collections.Concurrent;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Security;

/// <summary>
/// Đăng nhập/đăng xuất. Thông báo sai dùng chung để không tiết lộ tài khoản tồn tại.
/// Lockout: 5 sai liên tiếp theo tài khoản → khóa 1 phút (TimeProvider injectable để test).
/// </summary>
public sealed class AuthenticationService
{
    private readonly Database _db;
    private readonly SessionStore _sessions;
    private readonly TimeProvider _clock;
    private readonly ConcurrentDictionary<string, (int Count, DateTimeOffset LockUntil)> _failures = new(StringComparer.Ordinal);

    private const int MaxFailures = 5;
    private static readonly TimeSpan LockDuration = TimeSpan.FromMinutes(1);

    public AuthenticationService(Database db, SessionStore sessions, TimeProvider? clock = null)
    {
        _db = db;
        _sessions = sessions;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<SessionInfo> LoginAsync(string username, string password, bool administratorOnly = false, bool allowAdministrator = false)
    {
        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(password))
            throw new ValidationException("Vui lòng nhập tên đăng nhập và mật khẩu.");
        // Khớp maxlength của form đăng nhập; không đặt tối thiểu để giữ mật khẩu demo ngắn hiện có.
        if (username.Length > 254 || password.Length > 200)
            throw new ValidationException("Tên đăng nhập hoặc mật khẩu quá dài.");

        var rows = await _db.QueryAsync(
            @"SELECT id, ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro, khu_tro_id, chuyen_mon, bi_khoa
              FROM tai_khoan WHERE ten_dang_nhap = @u LIMIT 1", new { u = username });
        if (rows.Count == 0)
        {
            username = username.Trim();
            var isEmail = EmailAddress.TryNormalize(username, out var email);
            if (isEmail || (username.Length == 12 && username.All(char.IsAsciiDigit)))
                rows = await _db.QueryAsync(
                    @"SELECT tk.id, tk.ten_dang_nhap, tk.mat_khau_hash, tk.ho_ten, tk.vai_tro, tk.khu_tro_id, tk.chuyen_mon, tk.bi_khoa
                      FROM tai_khoan tk JOIN ho_so_khach_thue hs ON hs.tai_khoan_id = tk.id
                      WHERE tk.vai_tro = 'KhachThue' AND " + (isEmail ? "hs.email" : "hs.cccd") + " = @identifier LIMIT 1",
                    new { identifier = isEmail ? email : username });
        }
        var row = rows.Count == 1 ? rows[0] : null;
        var failureKey = row is null ? null : (string)row["ten_dang_nhap"]!;
        var now = _clock.GetUtcNow();
        if (failureKey is not null && _failures.TryGetValue(failureKey, out var f) && f.LockUntil > now)
            throw new AccountLockedException($"Tài khoản tạm khóa, thử lại sau {(int)Math.Ceiling((f.LockUntil - now).TotalSeconds)} giây.");

        if (row is null || !PasswordHasher.Verify(password, (string)row["mat_khau_hash"]!))
        {
            if (failureKey is not null) RecordFailure(failureKey, now);
            throw new AuthenticationFailedException();
        }
        if (Convert.ToInt32(row["bi_khoa"]) == 1)
            throw new AccountLockedException("Tài khoản đã bị khóa. Liên hệ chủ trọ.");

        var role = Enum.Parse<VaiTroNguoiDung>((string)row["vai_tro"]!);
        if ((administratorOnly && role != VaiTroNguoiDung.Administrator) ||
            (!allowAdministrator && role == VaiTroNguoiDung.Administrator))
            throw new AuthenticationFailedException();
        _failures.TryRemove(failureKey!, out _);

        var token = Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32))
            .Replace('+', '-').Replace('/', '_');
        var session = new SessionInfo(
            Convert.ToInt32(row["id"]),
            (string)row["ten_dang_nhap"]!,
            Enum.Parse<VaiTroNguoiDung>((string)row["vai_tro"]!),
            row["khu_tro_id"] is null or DBNull ? null : Convert.ToInt32(row["khu_tro_id"]),
            row["chuyen_mon"] is null or DBNull ? null : Enum.Parse<ChuyenMonNhanVien>((string)row["chuyen_mon"]!),
            token);
        await _sessions.AddAsync(session);
        return session;
    }

    public Task LogoutAsync(string token) => _sessions.RemoveAsync(token);

    private void RecordFailure(string username, DateTimeOffset now)
    {
        _failures.AddOrUpdate(username,
            _ => (1, DateTimeOffset.MinValue),
            (_, prev) =>
            {
                if (prev.LockUntil > now) return prev;
                var next = prev.LockUntil == DateTimeOffset.MinValue ? prev.Count + 1 : 1;
                return next >= MaxFailures
                    ? (next, now.Add(LockDuration))
                    : (next, DateTimeOffset.MinValue);
            });
    }
}

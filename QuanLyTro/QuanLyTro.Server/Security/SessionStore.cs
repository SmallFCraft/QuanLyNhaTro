using System.Collections.Concurrent;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Security;

public sealed record SessionInfo(
    int TaiKhoanId,
    string TenDangNhap,
    VaiTroNguoiDung VaiTro,
    int? KhuTroId,
    ChuyenMonNhanVien? ChuyenMon,
    string Token);

public sealed class SessionStore
{
    private readonly ConcurrentDictionary<string, SessionInfo> _sessions = new(StringComparer.Ordinal);

    private readonly object _loginLock = new();

    public event Action<SessionInfo>? SessionReplaced;

    public Task AddAsync(SessionInfo session)
    {
        var replaced = new List<SessionInfo>();
        // ponytail: scan only on login; add an account index if session volume warrants it.
        lock (_loginLock)
        {
            foreach (var (token, previous) in _sessions)
                if (previous.TaiKhoanId == session.TaiKhoanId && _sessions.TryRemove(token, out var removed))
                    replaced.Add(removed);
            _sessions[session.Token] = session;
        }
        foreach (var previous in replaced) SessionReplaced?.Invoke(previous);
        return Task.CompletedTask;
    }

    public Task<SessionInfo?> GetAsync(string token) =>
        Task.FromResult(_sessions.TryGetValue(token, out var s) ? s : null);

    public Task RemoveAsync(string token)
    {
        _sessions.TryRemove(token, out _);
        return Task.CompletedTask;
    }
}

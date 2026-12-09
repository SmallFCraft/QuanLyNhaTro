using System.Text.Json;
using System.Text.RegularExpressions;
using QuanLyTro.Server.Network;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Services;

/// <summary>
/// Đọc nhật ký sự kiện từ thư mục logs (mỗi ngày một tệp server-yyyy-MM-dd.log).
/// Mới nhất trước, lọc theo mức, phân trang theo offset; tổng đếm trên toàn bộ tệp chứ không chỉ trang hiện tại.
/// </summary>
public sealed class NhatKyService
{
    private static readonly string[] Levels = { "INFO", "WARN", "ERROR" };
    // Dòng do ServerLog ghi: yyyy-MM-dd HH:mm:ss.fff LEVEL nội dung
    private static readonly Regex LineRegex = new(
        @"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) +(INFO|WARN|ERROR) +(.*)$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private readonly string _logDir;

    public NhatKyService(string? logDir = null) =>
        _logDir = logDir ?? ServerLog.LogDirectory;

    public Task<object> ListAsync(JsonElement data) => Task.FromResult<object>(List(data));

    public object List(JsonElement data)
    {
        var mucDoRaw = AccountService.GetString(data, "mucDo");
        string? mucDo = null;
        if (!string.IsNullOrWhiteSpace(mucDoRaw))
        {
            mucDo = mucDoRaw.Trim().ToUpperInvariant();
            if (!Levels.Contains(mucDo)) throw new ValidationException("Mức độ nhật ký phải là INFO, WARN hoặc ERROR.");
        }
        var pageSize = AccountService.GetOptionalInt(data, "pageSize") ?? 50;
        if (pageSize is < 1 or > 100) throw new ValidationException("Số dòng mỗi trang phải từ 1 đến 100.");
        var offset = AccountService.GetOptionalInt(data, "offset") ?? 0;
        if (offset < 0) throw new ValidationException("Vị trí trang không hợp lệ.");
        var tuKhoa = AccountService.GetString(data, "tuKhoa")?.Trim();
        if (tuKhoa is { Length: > 100 }) throw new ValidationException("Từ khoá tìm kiếm tối đa 100 ký tự.");
        if (tuKhoa is { Length: 0 }) tuKhoa = null;

        var all = ReadAll();
        // Đếm theo mức trên toàn bộ tệp để chip giữ nguyên số khi đang tìm kiếm.
        var rows = all.Where(e => (mucDo is null || e.MucDo == mucDo)
            && (tuKhoa is null || e.NoiDung.Contains(tuKhoa, StringComparison.OrdinalIgnoreCase))).ToList();
        return new
        {
            rows = rows.Skip(offset).Take(pageSize)
                .Select(e => new
                {
                    taoLuc = e.TaoLuc, mucDo = e.MucDo, noiDung = e.NoiDung,
                    hanhDong = e.HanhDong, ketQua = e.KetQua, thoiGianMs = e.ThoiGianMs, clientIp = e.ClientIp,
                }).ToArray(),
            total = rows.Count,
            soInfo = all.Count(e => e.MucDo == "INFO"),
            soWarn = all.Count(e => e.MucDo == "WARN"),
            soError = all.Count(e => e.MucDo == "ERROR"),
            soMuc = mucDo is null ? 0 : all.Count(e => e.MucDo == mucDo),
        };
    }

    private List<NhatKyEntry> ReadAll()
    {
        var entries = new List<NhatKyEntry>();
        if (!Directory.Exists(_logDir)) return entries;
        // Tên tệp là ngày nên thứ tự tên giảm dần chính là mới nhất trước.
        foreach (var file in Directory.EnumerateFiles(_logDir, "server-*.log").OrderByDescending(Path.GetFileName, StringComparer.Ordinal))
        {
            var lines = File.ReadLines(file).ToArray();
            for (var i = lines.Length - 1; i >= 0; i--)
            {
                var match = LineRegex.Match(lines[i]);
                if (match.Success) entries.Add(NhatKyEntry.Parse(match.Groups[1].Value, match.Groups[2].Value, match.Groups[3].Value));
            }
        }
        return entries;
    }
}

/// <summary>
/// Một dòng nhật ký. Nội dung dòng request do TcpServer ghi có dạng
/// "conn | HANH_DONG | OK|Thất bại | 23 ms | ...", nên tách sẵn hành động, kết quả và thời gian
/// để giao diện hiển thị thành cột thay vì một khối chữ.
/// </summary>
public sealed record NhatKyEntry(
    string TaoLuc, string MucDo, string NoiDung, string HanhDong, string KetQua, int? ThoiGianMs, string ClientIp)
{
    private static readonly Regex ClientRegex = new(
        @"(?:client=|Client kết nối \| )(?<ep>[^|\s]+)",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex RequestRegex = new(
        @"^(?<conn>[^|]*?) \| (?<action>[^|]+?) \| (?<ketQua>OK|Thất bại|Phiên không hợp lệ) \| (?<ms>\d+) ms(?: \|.*)?$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly Regex LifecycleRegex = new(
        @"^(?<conn>[^|]*?) \| (?<action>[^|]+?)(?: \| (?<rest>.*))?$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    public static NhatKyEntry Parse(string taoLuc, string mucDo, string noiDung)
    {
        var c = ClientRegex.Match(noiDung);
        var ip = c.Success ? HostOnly(c.Groups["ep"].Value) : "";

        var m = RequestRegex.Match(noiDung);
        if (m.Success && int.TryParse(m.Groups["ms"].Value, out var ms))
            return new NhatKyEntry(taoLuc, mucDo, noiDung, m.Groups["action"].Value.Trim(), m.Groups["ketQua"].Value, ms, ip);

        // Dòng vòng đời kết nối ("conn | Client kết nối | addr") chỉ có hành động, không có kết quả.
        var l = LifecycleRegex.Match(noiDung);
        return l.Success
            ? new NhatKyEntry(taoLuc, mucDo, noiDung, l.Groups["action"].Value.Trim(), "", null, ip)
            : new NhatKyEntry(taoLuc, mucDo, noiDung, "", "", null, ip);
    }

    // "127.0.0.1:5555" -> "127.0.0.1"; "[::1]:5555" -> "::1".
    private static string HostOnly(string endpoint)
    {
        if (endpoint.StartsWith('['))
        {
            var close = endpoint.IndexOf(']');
            return close > 0 ? endpoint[1..close] : endpoint;
        }
        var colon = endpoint.LastIndexOf(':');
        return colon > 0 ? endpoint[..colon] : endpoint;
    }
}

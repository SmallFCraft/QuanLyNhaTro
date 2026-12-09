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

        var all = ReadAll();
        return new
        {
            rows = all.Where(e => mucDo is null || e.MucDo == mucDo).Skip(offset).Take(pageSize)
                .Select(e => new { taoLuc = e.TaoLuc, mucDo = e.MucDo, noiDung = e.NoiDung }).ToArray(),
            total = all.Count,
            soInfo = all.Count(e => e.MucDo == "INFO"),
            soWarn = all.Count(e => e.MucDo == "WARN"),
            soError = all.Count(e => e.MucDo == "ERROR"),
            soMuc = mucDo is null ? 0 : all.Count(e => e.MucDo == mucDo),
        };
    }

    private List<(string TaoLuc, string MucDo, string NoiDung)> ReadAll()
    {
        var entries = new List<(string, string, string)>();
        if (!Directory.Exists(_logDir)) return entries;
        // Tên tệp là ngày nên thứ tự tên giảm dần chính là mới nhất trước.
        foreach (var file in Directory.EnumerateFiles(_logDir, "server-*.log").OrderByDescending(Path.GetFileName, StringComparer.Ordinal))
        {
            var lines = File.ReadLines(file).ToArray();
            for (var i = lines.Length - 1; i >= 0; i--)
            {
                var match = LineRegex.Match(lines[i]);
                if (match.Success)
                    entries.Add((match.Groups[1].Value, match.Groups[2].Value, match.Groups[3].Value));
            }
        }
        return entries;
    }
}

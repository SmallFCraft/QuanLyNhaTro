using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using QuanLyTro.Server.Network;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

public sealed class NhatKyService
{
    private static readonly string[] Levels = { "INFO", "WARN", "ERROR" };
    private static readonly string[] Categories = { "server", "connection", "request", "auth", "database", "error" };
    private static readonly Regex LineRegex = new(
        @"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) +(INFO|WARN|ERROR) +(.*)$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);
    private readonly string _logDir;

    public NhatKyService(string? logDir = null) => _logDir = logDir ?? ServerLog.LogDirectory;

    public Task<object> ListAsync(JsonElement data, ServerMonitorSnapshot? snapshot = null) =>
        Task.FromResult(List(data, snapshot));

    public object List(JsonElement data, ServerMonitorSnapshot? snapshot = null)
    {
        var level = Filter(data, "mucDo")?.ToUpperInvariant();
        if (level is not null && !Levels.Contains(level)) throw new ValidationException("Mức độ nhật ký phải là INFO, WARN hoặc ERROR.");
        var category = Filter(data, "loai");
        if (category is not null && !Categories.Contains(category)) throw new ValidationException("Loại sự kiện không hợp lệ.");
        var outcome = Filter(data, "ketQua");
        if (outcome is not null && outcome is not ("OK" or "Thất bại" or "Phiên không hợp lệ")) throw new ValidationException("Kết quả không hợp lệ.");
        var action = Filter(data, "hanhDong");
        var ip = Filter(data, "clientIp");
        if (ip is not null)
        {
            if (!IPAddress.TryParse(ip, out var address)) throw new ValidationException("Địa chỉ IP client không hợp lệ.");
            ip = address.ToString();
        }
        var from = Filter(data, "tuNgay");
        var to = Filter(data, "denNgay");
        foreach (var day in new[] { from, to })
            if (day is not null && !DateTime.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
                throw new ValidationException("Ngày lọc phải có định dạng yyyy-MM-dd và là ngày hợp lệ.");
        if (from is not null && to is not null && string.CompareOrdinal(from, to) > 0)
            throw new ValidationException("Ngày kết thúc phải từ ngày bắt đầu trở đi.");
        var hideReads = false;
        if (data.ValueKind == JsonValueKind.Object && data.TryGetProperty("anDocNen", out var hide))
        {
            if (hide.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) throw new ValidationException("Bộ lọc đọc nền không hợp lệ.");
            hideReads = hide.GetBoolean();
        }
        var table = TableQuery.IsTable(data) ? TableQuery.Parse(data) : null;
        var pageSize = table?.Length ?? AccountService.GetOptionalInt(data, "pageSize") ?? 50;
        var offset = table?.Start ?? AccountService.GetOptionalInt(data, "offset") ?? 0;
        if (pageSize is < 1 or > 100) throw new ValidationException("Số dòng mỗi trang phải từ 1 đến 100.");
        if (offset < 0) throw new ValidationException("Vị trí trang không hợp lệ.");
        var keyword = table?.Search ?? Filter(data, "tuKhoa");
        var entries = ReadAll(from, to);
        var all = entries.Where(e =>
            (category is null || e.Loai == category) &&
            (outcome is null || e.KetQua == outcome) &&
            (action is null || e.HanhDong.Equals(action, StringComparison.OrdinalIgnoreCase)) &&
            (ip is null || e.ClientIp == ip) &&
            (!hideReads || e.MucDo != "INFO" || e.KetQua != "OK" ||
                e.HanhDong is not ("PHONG_LAY_TRONG_PUBLIC" or "NHAT_KY_LAY"))).ToList();
        var rows = all.Where(e => (level is null || e.MucDo == level) &&
            (keyword is null || e.NoiDung.Contains(keyword, StringComparison.OrdinalIgnoreCase))).ToArray();
        if (table is { } query)
        {
            Func<NhatKyEntry, object?> key = query.SortKey switch
            {
                "" or "taoLuc" => e => e.TaoLuc,
                "mucDo" => e => e.MucDo,
                "loai" => e => e.Loai,
                "clientIp" => e => e.ClientIp,
                "hanhDong" => e => e.HanhDong,
                "ketQua" => e => e.KetQua,
                "thoiGianMs" => e => e.ThoiGianMs,
                "noiDung" => e => e.NoiDung,
                _ => throw new ValidationException("Cột sắp xếp không hợp lệ.")
            };
            var ordered = query.SortKey.Length == 0 || query.SortDir == "desc" ? rows.OrderByDescending(key) : rows.OrderBy(key);
            var start = Math.Min(query.Start, Math.Max(0, (rows.Length - 1) / pageSize * pageSize));
            // Mốc thông báo phải theo cả từ khóa và mức, không phụ thuộc trang hoặc thứ tự đang xem.
            var loiMoiNhat = "";
            var soLoiKhop = 0;
            foreach (var row in rows)
            {
                if (row.MucDo != "ERROR") continue;
                soLoiKhop++;
                if (string.CompareOrdinal(row.TaoLuc, loiMoiNhat) > 0) loiMoiNhat = row.TaoLuc;
            }
            return new
            {
                loiMoiNhat, soLoiKhop,
                draw = query.Draw, recordsTotal = entries.Count, recordsFiltered = rows.Length, start,
                data = ordered.ThenByDescending(e => e.TaoLuc).Skip(start).Take(pageSize).ToArray(), total = rows.Length,
                soInfo = all.Count(e => e.MucDo == "INFO"), soWarn = all.Count(e => e.MucDo == "WARN"),
                soError = all.Count(e => e.MucDo == "ERROR"), soMuc = level is null ? 0 : all.Count(e => e.MucDo == level), mayChu = snapshot
            };
        }
        return new
        {
            rows = rows.Skip(offset).Take(pageSize).ToArray(),
            total = rows.Length,
            soInfo = all.Count(e => e.MucDo == "INFO"),
            soWarn = all.Count(e => e.MucDo == "WARN"),
            soError = all.Count(e => e.MucDo == "ERROR"),
            soMuc = level is null ? 0 : all.Count(e => e.MucDo == level),
            mayChu = snapshot,
        };
    }

    private static string? Filter(JsonElement data, string key)
    {
        if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty(key, out var value) || value.ValueKind == JsonValueKind.Null) return null;
        if (value.ValueKind != JsonValueKind.String) throw new ValidationException($"Trường {key} phải là chuỗi.");
        var text = value.GetString()!.Trim();
        if (text.Length > 100) throw new ValidationException("Bộ lọc tìm kiếm tối đa 100 ký tự.");
        return text.Length == 0 ? null : text;
    }

    private List<NhatKyEntry> ReadAll(string? from, string? to)
    {
        var entries = new List<NhatKyEntry>();
        if (!Directory.Exists(_logDir)) return entries;
        // ponytail: quét các tệp trong khoảng ngày; thêm index khi dung lượng log cần truy vấn lớn hơn bộ nhớ.
        foreach (var file in Directory.EnumerateFiles(_logDir, "server-*.log").OrderByDescending(Path.GetFileName, StringComparer.Ordinal))
        {
            var name = Path.GetFileNameWithoutExtension(file);
            var day = name.Length == 17 ? name[7..] : "";
            if (day.Length == 0 || (from is not null && string.CompareOrdinal(day, from) < 0) || (to is not null && string.CompareOrdinal(day, to) > 0)) continue;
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

public sealed record NhatKyEntry(
    string TaoLuc, string MucDo, string NoiDung, string HanhDong, string KetQua, int? ThoiGianMs, string ClientIp,
    string Loai = "server", string ConnectionId = "", string RequestId = "", int? Bytes = null,
    string ClientEndpoint = "", string ServerEndpoint = "")
{
    public static NhatKyEntry Parse(string taoLuc, string mucDo, string noiDung)
    {
        // Lọc trước khi tách metadata: lỗi đối soát nền không phải request từ client.
        const string loiSePay = "Đối soát SePay lỗi:";
        if (noiDung.StartsWith(loiSePay, StringComparison.Ordinal))
            noiDung = noiDung switch
            {
                loiSePay + " " + SePayClient.LoiHetThoiGian => "Đối soát SePay: Hết thời gian chờ phản hồi.",
                loiSePay + " " + SePayClient.LoiKetNoi => "Đối soát SePay: Không thể kết nối đến máy chủ.",
                _ => "Đối soát SePay lỗi. Xem chẩn đoán tại máy chủ."
            };

        var parts = noiDung.Split(" | ", StringSplitOptions.TrimEntries);
        var connection = parts.Length > 1 && Regex.IsMatch(parts[0], @"^(conn-\d+|c\d+|server-console)$") ? parts[0] : "";
        var action = connection.Length > 0 ? parts[1] : noiDung.StartsWith("TCP sẵn sàng | ", StringComparison.Ordinal) ? "TCP sẵn sàng" : "";
        var outcome = parts.Skip(2).FirstOrDefault(p => p is "OK" or "Thất bại" or "Phiên không hợp lệ") ?? "";
        int? ms = null;
        foreach (var part in parts.Skip(2))
            if (part.EndsWith(" ms", StringComparison.Ordinal) && int.TryParse(part[..^3], out var elapsed) && elapsed >= 0) ms = elapsed;
        string Meta(string key) => parts.FirstOrDefault(p => p.StartsWith(key + "=", StringComparison.Ordinal))?[(key.Length + 1)..] ?? "";
        var client = Meta("client");
        if (client.Length == 0 && action is "Client kết nối" or "Client ngắt kết nối") client = parts.ElementAtOrDefault(2) ?? "";
        var ip = HostOnly(client);
        if (ip.Length == 0) client = "";
        var server = Meta("server");
        if (HostOnly(server).Length == 0) server = "";
        var requestId = Guid.TryParse(Meta("request"), out var request) ? request.ToString("N") : "";
        int? bytes = int.TryParse(Meta("bytes"), out var size) && size >= 0 ? size : null;
        var category = action is "DANG_NHAP" or "DANG_XUAT" or "DOI_MAT_KHAU" or "Phiên bị thay" ? "auth"
            : action is "Client kết nối" or "Client ngắt kết nối" ? "connection"
            : noiDung.Contains("MySQL", StringComparison.OrdinalIgnoreCase) || noiDung.Contains("schema", StringComparison.OrdinalIgnoreCase) || noiDung.Contains("QUANLYTRO_CONN", StringComparison.Ordinal) || noiDung.StartsWith("DB ", StringComparison.Ordinal) ? "database"
            : mucDo == "ERROR" ? "error"
            : connection.Length > 0 ? "request" : "server";
        if (connection.Length > 0)
        {
            // Chỉ trả metadata đã nhận diện; không đưa token/payload lẫn trong log cũ ra giao diện.
            var safe = new List<string> { connection, action };
            if (outcome.Length > 0) safe.Add(outcome);
            if (ms.HasValue) safe.Add($"{ms} ms");
            if (requestId.Length > 0) safe.Add($"request={requestId}");
            if (bytes.HasValue) safe.Add($"bytes={bytes}");
            if (client.Length > 0) safe.Add(action is "Client kết nối" or "Client ngắt kết nối" ? client : $"client={client}");
            if (server.Length > 0) safe.Add($"server={server}");
            if (parts.Contains("Lỗi xử lý ngoài dự kiến")) safe.Add("Lỗi xử lý ngoài dự kiến");
            if (action == "Phiên bị thay") safe.Add("Lý do: tài khoản đăng nhập lại");
            noiDung = string.Join(" | ", safe);
        }
        return new(taoLuc, mucDo, noiDung, action, outcome, ms, ip, category, connection, requestId, bytes, client, server);
    }

    private static string HostOnly(string endpoint) => IPAddress.TryParse(endpoint, out var address) ? address.ToString()
        : IPEndPoint.TryParse(endpoint, out var socket) ? socket.Address.ToString() : "";
}

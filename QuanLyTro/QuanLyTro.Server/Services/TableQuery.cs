using System.Text.Json;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

public sealed record TableQuery(int Draw, int Start, int Length, string Search, string SortKey, string SortDir)
{
    public static bool IsTable(JsonElement data) => data.ValueKind == JsonValueKind.Object &&
        data.TryGetProperty("table", out var table) && table.ValueKind == JsonValueKind.True;

    public static TableQuery Parse(JsonElement data)
    {
        int Number(string key, int fallback)
        {
            if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty(key, out var value)) return fallback;
            if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var n) || n < 0) throw new ValidationException("Tham số phân trang không hợp lệ.");
            return n;
        }
        string Text(string key, string fallback = "")
        {
            if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty(key, out var value)) return fallback;
            if (value.ValueKind != JsonValueKind.String) throw new ValidationException("Tham số bảng phải là chuỗi.");
            return value.GetString()!.Trim();
        }
        var search = Text("search");
        var key = Text("sortKey");
        var dir = Text("sortDir", "asc");
        if (search.Length > 100 || key.Length > 50 || dir is not ("asc" or "desc"))
            throw new ValidationException("Bộ lọc hoặc thứ tự bảng không hợp lệ.");
        var length = Number("length", 25);
        if (length == 0) throw new ValidationException("Số dòng mỗi trang phải lớn hơn 0.");
        return new(Number("draw", 0), Number("start", 0), Math.Min(length, 25), search, key, dir);
    }

    public string Order(IReadOnlyDictionary<string, string> columns, string defaultOrder)
    {
        if (SortKey.Length == 0) return defaultOrder;
        if (!columns.TryGetValue(SortKey, out var sql)) throw new ValidationException("Cột sắp xếp không hợp lệ.");
        return sql + (SortDir == "desc" ? " DESC" : " ASC") + ", id DESC";
    }

    public string? Pattern => Search.Length == 0 ? null : "%" + Search.Replace("!", "!!").Replace("%", "!%").Replace("_", "!_") + "%";
}

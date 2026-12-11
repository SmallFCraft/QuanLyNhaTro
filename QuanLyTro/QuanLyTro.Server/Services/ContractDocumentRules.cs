using System.Text.Json;
using System.Text.RegularExpressions;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

public static class ContractDocumentRules
{
    public const int MaxTextLength = 60000;
    public static readonly string[] Tokens = ["soHopDong", "ngayLap", "chuTroHoTen", "chuTroCccd", "chuTroDiaChi", "chuTroDienThoai", "khachHoTen", "khachCccd", "khachDiaChi", "khachDienThoai", "soPhong", "diaChiPhong", "dienTich", "giaThue", "tienCoc", "ngayBatDau", "ngayKetThuc", "ngayBanGiao", "hanThanhToan", "phuongThucThanhToan", "phiDichVu", "thietBi", "soUyQuyen", "soNguoi", "hoanCoc", "phatViPham", "chamDut", "hieuLuc", "soBan"];
    private static readonly Regex Placeholder = new(@"\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}", RegexOptions.CultureInvariant, TimeSpan.FromSeconds(1));

    public static string PlainText(string? text, int maxLength, bool required = false)
    {
        text = text?.Trim() ?? "";
        if ((required && text.Length == 0) || text.Length > maxLength || text.Any(c => char.IsControl(c) && c is not ('\n' or '\r' or '\t')) || text.Contains('<') || text.Contains('>'))
            throw new ValidationException("Nội dung phải là văn bản thuần và nằm trong giới hạn cho phép.");
        return text;
    }

    public static Dictionary<string, string> Fields(JsonElement data, string property)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        if (!data.TryGetProperty(property, out var fields)) return result;
        if (fields.ValueKind != JsonValueKind.Object) throw new ValidationException("Thông tin bổ sung phải là đối tượng JSON.");
        foreach (var field in fields.EnumerateObject())
        {
            if (!Tokens.Contains(field.Name, StringComparer.Ordinal) || field.Value.ValueKind != JsonValueKind.String || !result.TryAdd(field.Name, PlainText(field.Value.GetString(), 2000)))
                throw new ValidationException("Trường thông tin không hợp lệ hoặc bị trùng.");
        }
        if (JsonSerializer.Serialize(result).Length > 16000) throw new ValidationException("Thông tin bổ sung quá dài.");
        return result;
    }

    public static string ValidateTemplate(string? text)
    {
        text = PlainText(text, MaxTextLength, true);
        foreach (Match match in Placeholder.Matches(text))
            if (!Tokens.Contains(match.Groups[1].Value, StringComparer.Ordinal)) throw new ValidationException("Mẫu có trường giữ chỗ không được hỗ trợ.");
        var remainder = Placeholder.Replace(text, "");
        if (remainder.Contains("{{") || remainder.Contains("}}")) throw new ValidationException("Trường giữ chỗ phải có dạng {{tenTruong}}.");
        return text;
    }

    public static Dictionary<string, string> Merge(IReadOnlyDictionary<string, string> trusted, IReadOnlyDictionary<string, string> extra)
    {
        var result = new Dictionary<string, string>(trusted, StringComparer.Ordinal);
        foreach (var pair in extra)
            if (Tokens.Contains(pair.Key, StringComparer.Ordinal) && (!result.TryGetValue(pair.Key, out var value) || string.IsNullOrWhiteSpace(value))) result[pair.Key] = PlainText(pair.Value, 2000);
        return result;
    }

    public static string Render(string template, IReadOnlyDictionary<string, string> values)
    {
        template = ValidateTemplate(template);
        if (values.Values.Any(value => value.Contains("{{") || value.Contains("}}"))) throw new ValidationException("Giá trị không được chứa trường giữ chỗ.");
        var rendered = Placeholder.Replace(template, m => values.TryGetValue(m.Groups[1].Value, out var value) && !string.IsNullOrWhiteSpace(value)
            ? value : throw new ValidationException($"Thiếu thông tin: {m.Groups[1].Value}."));
        return PlainText(rendered, MaxTextLength, true);
    }

    public static byte[] Pdf(string? encoded, string? name)
    {
        if (string.IsNullOrEmpty(encoded) || encoded.Length > TamTruFileRules.MaxFileBytes * 4 / 3 + 16) throw new ValidationException("PDF phải có dữ liệu và không vượt quá 1,5 MB.");
        byte[] bytes;
        try { bytes = Convert.FromBase64String(encoded); }
        catch (FormatException) { throw new ValidationException("Tệp base64 không hợp lệ."); }
        if (bytes.Length > TamTruFileRules.MaxFileBytes || TamTruFileRules.Detect(bytes).DuoiFile != "pdf") throw new ValidationException("Chỉ nhận PDF không vượt quá 1,5 MB.");
        TamTruFileRules.RequireMatchingExtension(name, "pdf");
        return bytes;
    }
}

using System.Text.RegularExpressions;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

/// <summary>Kiểm tra tệp tạm trú bằng chữ ký thật; tên tệp chỉ dùng để hiển thị.</summary>
public static class TamTruFileRules
{
    public const int MaxFileBytes = 1_572_864;
    public const int MaxFilesPerTenant = 5;
    public const int MaxNameLength = 160;

    public static (string LoaiFile, string DuoiFile) Detect(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length >= 5 && bytes[..5].SequenceEqual("%PDF-"u8)) return ("application/pdf", "pdf");
        if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF) return ("image/jpeg", "jpg");
        if (bytes.Length >= 8 && bytes[..8].SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }))
            return ("image/png", "png");
        throw new ValidationException("Chỉ nhận tệp PDF, JPG hoặc PNG.");
    }

    public static string SafeName(string? raw, string duoiFile)
    {
        var extension = "." + duoiFile;
        var name = Path.GetFileName((raw ?? "").Trim());
        name = Regex.Replace(name, @"[\p{Cc}]+", "-");
        name = name.Replace('/', '-').Replace('\\', '-').Trim(' ', '.', '-');
        if (name.Length == 0) return "ho-so-tam-tru" + extension;

        var hasExtension = name.EndsWith(extension, StringComparison.OrdinalIgnoreCase);
        var stem = hasExtension ? name[..^extension.Length] : Path.GetFileNameWithoutExtension(name);
        if (stem.Length == 0) stem = "ho-so-tam-tru";
        var maxStem = MaxNameLength - extension.Length;
        return (stem.Length > maxStem ? stem[..maxStem] : stem) + extension;
    }

    public static void RequireMatchingExtension(string? raw, string duoiFile)
    {
        var extension = Path.GetExtension((raw ?? "").Trim()).TrimStart('.').ToLowerInvariant();
        var matches = extension == duoiFile || (duoiFile == "jpg" && extension == "jpeg");
        if (!matches) throw new ValidationException("Phần mở rộng tệp không khớp nội dung.");
    }
}

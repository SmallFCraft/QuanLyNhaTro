using System.Net.Mail;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services.Email;

public static class EmailAddress
{
    public static bool TryNormalize(string? input, out string normalized)
    {
        normalized = "";
        if (input is null || input.Any(c => c > 127 || char.IsControl(c))) return false;
        var value = input.Trim();
        if (value.Length is 0 or > 254 || value.Any(char.IsWhiteSpace)) return false;
        var at = value.LastIndexOf('@');
        if (at <= 0 || at != value.IndexOf('@') || at == value.Length - 1) return false;
        if (!MailAddress.TryCreate(value, out var address) || address.DisplayName.Length != 0 || address.Address != value) return false;
        var local = value[..at];
        var domain = value[(at + 1)..];
        if (local.Length > 64 || local.StartsWith('.') || local.EndsWith('.') || local.Contains("..")) return false;
        if (local.Any(c => !(char.IsAsciiLetterOrDigit(c) || "!#$%&'*+-/=?^_`{|}~.".Contains(c)))) return false;
        if (domain.Split('.').Any(label => label.Length is 0 or > 63 || label.StartsWith('-') || label.EndsWith('-')
            || label.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '-'))) return false;
        normalized = local + "@" + domain.ToLowerInvariant();
        return true;
    }

    public static string Normalize(string? input) => TryNormalize(input, out var normalized)
        ? normalized : throw new ValidationException("Vui lòng nhập một địa chỉ email hợp lệ (tối đa 254 ký tự ASCII).");

    public static string NormalizePublicEmail(string? input)
    {
        var normalized = Normalize(input);
        if (!normalized[(normalized.IndexOf('@') + 1)..].Contains('.'))
            throw new ValidationException("Vui lòng nhập địa chỉ email có tên miền hợp lệ.");
        return normalized;
    }

}

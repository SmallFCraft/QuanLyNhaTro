using System.Globalization;

namespace QuanLyTro.Server.Config;

public sealed class SmtpOptions
{
    public string Host { get; init; } = "";
    public int Port { get; init; } = 587;
    public string User { get; init; } = "";
    public string Password { get; init; } = "";
    public string FromAddress { get; init; } = "";
    public string FromName { get; init; } = "Quản lý nhà trọ";

    public bool IsConfigured => Host.Length > 0 && User.Length > 0 && Password.Length > 0 && FromAddress.Length > 0;

    // Định nghĩa "cấu hình hợp lệ" dùng chung cho lúc gửi thư và trang cấu hình gửi email.
    public bool IsValid => IsConfigured && Port is >= 1 and <= 65535 && !Host.Any(char.IsWhiteSpace)
        && Services.Email.EmailAddress.TryNormalize(FromAddress, out _) && !FromName.Any(char.IsControl);

    public static SmtpOptions FromEnvironment(IReadOnlyDictionary<string, string>? fileValues = null)
    {
        string Get(string key) =>
            Environment.GetEnvironmentVariable(key) ?? fileValues?.GetValueOrDefault(key) ?? "";

        var rawPort = Get("QUANLYTRO_SMTP_PORT").Trim();
        var port = rawPort.Length == 0 ? 587
            : int.TryParse(rawPort, NumberStyles.None, CultureInfo.InvariantCulture, out var p) && p is > 0 and <= 65535 ? p
            : 0;
        var user = Get("QUANLYTRO_SMTP_USER").Trim();
        var from = Get("QUANLYTRO_SMTP_FROM").Trim();
        if (from.Length == 0 && Services.Email.EmailAddress.TryNormalize(user, out var userAddress)) from = userAddress;
        var fromName = Get("QUANLYTRO_SMTP_FROM_NAME").Trim();
        return new()
        {
            Host = Get("QUANLYTRO_SMTP_HOST").Trim(),
            Port = port,
            User = user,
            Password = Get("QUANLYTRO_SMTP_PASS"),
            FromAddress = from,
            FromName = fromName.Length > 0 ? fromName : "Quản lý nhà trọ",
        };
    }
}

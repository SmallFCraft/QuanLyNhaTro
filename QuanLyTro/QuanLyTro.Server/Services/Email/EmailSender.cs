using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using QuanLyTro.Server.Config;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services.Email;

public record EmailMessage(string To, string Subject, string HtmlBody, string TextBody, string Type, int? BusinessId = null);

public interface IEmailSender
{
    Task SendAsync(EmailMessage message, CancellationToken cancellationToken = default);
}

public sealed class SmtpEmailSender : IEmailSender
{
    private readonly Func<SmtpOptions> _options;

    public SmtpEmailSender(SmtpOptions options) : this(() => options) { }

    // Nhận provider để mỗi lần gửi lấy cấu hình hiện tại: lưu/xoá ở trang "Gửi email" có hiệu lực ngay.
    public SmtpEmailSender(Func<SmtpOptions> options) => _options = options;

    public async Task SendAsync(EmailMessage message, CancellationToken cancellationToken = default)
    {
        var options = _options();
        if (string.IsNullOrWhiteSpace(options.Host))
            throw new BusinessRuleException("Chưa cấu hình gửi email. Vui lòng liên hệ quản lý.");
        if (!options.IsValid || !EmailAddress.TryNormalize(options.FromAddress, out var from))
            throw new BusinessRuleException("Cấu hình gửi email không hợp lệ. Vui lòng liên hệ quản lý.");
        using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        budget.CancelAfter(TimeSpan.FromSeconds(8));
        try
        {
            var mail = new MimeMessage();
            mail.From.Add(new MailboxAddress(options.FromName, from));
            mail.To.Add(MailboxAddress.Parse(EmailAddress.Normalize(message.To)));
            mail.Subject = message.Subject;
            mail.Body = new BodyBuilder { HtmlBody = message.HtmlBody, TextBody = message.TextBody }.ToMessageBody();
            using var client = new SmtpClient { Timeout = 8000 };
            await client.ConnectAsync(options.Host, options.Port,
                options.Port == 465 ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls, budget.Token);
            await client.AuthenticateAsync(options.User, options.Password, budget.Token);
            await client.SendAsync(mail, budget.Token);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { throw; }
        catch (Exception)
        {
            throw new BusinessRuleException("Không thể gửi email lúc này. Vui lòng thử lại sau.");
        }
    }
}

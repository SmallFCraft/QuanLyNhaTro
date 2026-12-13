using QuanLyTro.Server.Config;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Tests.Mail;

[TestClass]
[DoNotParallelize]
public class EmailFoundationTests
{
    [TestMethod]
    public void Options_EnvironmentOverridesFileAndInvalidPortStaysInvalid()
    {
        var keys = new[] { "HOST", "PORT", "USER", "PASS", "FROM", "FROM_NAME" }.Select(k => "QUANLYTRO_SMTP_" + k).ToArray();
        var saved = keys.ToDictionary(k => k, Environment.GetEnvironmentVariable);
        try
        {
            foreach (var key in keys) Environment.SetEnvironmentVariable(key, null);
            var file = new Dictionary<string, string>
            {
                [keys[0]] = "file.example.com", [keys[1]] = "bad",
                [keys[2]] = "Name@EXAMPLE.COM", [keys[3]] = "secret"
            };
            Environment.SetEnvironmentVariable(keys[0], "env.example.com");
            var options = SmtpOptions.FromEnvironment(file);
            Assert.AreEqual("env.example.com", options.Host);
            Assert.AreEqual(0, options.Port);
            Assert.AreEqual("Name@example.com", options.FromAddress);
            Assert.AreEqual("Quản lý nhà trọ", options.FromName);
            file.Remove(keys[1]);
            Assert.AreEqual(587, SmtpOptions.FromEnvironment(file).Port);
            Environment.SetEnvironmentVariable(keys[0], null);
            Assert.AreEqual("file.example.com", SmtpOptions.FromEnvironment(file).Host);
        }
        finally { foreach (var pair in saved) Environment.SetEnvironmentVariable(pair.Key, pair.Value); }
    }

    [TestMethod]
    public void Address_NormalizesDomainOnly()
    {
        Assert.AreEqual("Name+tag@example.com", EmailAddress.Normalize(" Name+tag@EXAMPLE.COM "));
        foreach (var bad in new[] { "", "a@b.com\r\n", "Tên@example.com", "Name <a@b.com>", "a@b.com,b@c.com", "a..b@example.com", new string('a', 255) + "@b.com" })
            Assert.IsFalse(EmailAddress.TryNormalize(bad, out _), bad);
        Assert.ThrowsException<ValidationException>(() => EmailAddress.Normalize(null));
        Assert.IsTrue(EmailAddress.TryNormalize("A.B+tag@example.com", out _));
        foreach (var bad in new[] { "a@-host.com", "a@host-.com", "a@host..com", "a@ex ample.com", "a@example.com\t", "\"a\"@example.com", "a@example.com;", "a@example.com\0" })
            Assert.IsFalse(EmailAddress.TryNormalize(bad, out _), bad);
    }

    [TestMethod]
    public void EnvFile_SelectsRootAndParsesOnlySmtp()
    {
        var root = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString());
        var server = Path.Combine(root, "QuanLyTro", "Server", "bin", "Debug", "net8.0");
        Directory.CreateDirectory(server);
        try
        {
            File.WriteAllText(Path.Combine(root, ".git"), "worktree marker");
            File.WriteAllText(Path.Combine(root, "QuanLyTro", "QuanLyTro.slnx"), "");
            File.WriteAllText(Path.Combine(root, ".env"), "# comment\nQUANLYTRO_SMTP_HOST = 'mail.example.com'\nQUANLYTRO_SMTP_PASS=\"a=b#c\"\nOTHER=ignored\n");
            File.WriteAllText(Path.Combine(server, ".env"), "QUANLYTRO_SMTP_HOST=wrong");
            var values = EnvFile.Load(server);
            Assert.AreEqual(2, values.Count);
            Assert.AreEqual("mail.example.com", values["QUANLYTRO_SMTP_HOST"]);
            Assert.AreEqual("a=b#c", values["QUANLYTRO_SMTP_PASS"]);
            File.Delete(Path.Combine(root, ".env"));
            Assert.AreEqual(0, EnvFile.Load(server).Count);
            File.Delete(Path.Combine(root, ".git"));
            Assert.AreEqual("wrong", EnvFile.Load(server)["QUANLYTRO_SMTP_HOST"]);
        }
        finally { Directory.Delete(root, true); }
    }

    [TestMethod]
    public async Task DisabledSender_FailsWithoutNetworkOrSecret()
    {
        var error = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() =>
            new SmtpEmailSender(new SmtpOptions()).SendAsync(EmailTemplates.Verification("a@example.com", "012345")));
        Assert.IsFalse(error.Message.Contains("012345"));
    }

    [TestMethod]
    public void Templates_EncodeDataAndKeepReceiptIntact()
    {
        var booking = new BookingEmailData(1, "a@example.com", "<script>", "A&B", "Khu", 2700000, new DateTime(2026,12,6,14,0,0), "<address>");
        var receipt = new string('A',48);
        var received = EmailTemplates.Received(booking,receipt);
        StringAssert.Contains(received.HtmlBody, "&lt;script&gt;");
        StringAssert.Contains(received.HtmlBody, receipt);
        StringAssert.Contains(received.TextBody, receipt);
        Assert.IsFalse(received.HtmlBody.Contains("href=\"#\""));
        StringAssert.Contains(received.HtmlBody, "Mở ứng dụng");
        var approved = EmailTemplates.Approved(booking with { NhanVienTen = "Trần Minh" });
        StringAssert.Contains(approved.HtmlBody, "Nhân viên được quản lý phân công");
        Assert.IsFalse(approved.TextBody.Contains("Trần Minh"), "Không hướng dẫn khách gặp nhân viên kỹ thuật.");
        var verification = EmailTemplates.Verification("a@example.com", "012345");
        Assert.IsFalse(verification.Subject.Contains("012345"));
        StringAssert.Contains(verification.TextBody, "012345");
        StringAssert.Contains(EmailTemplates.Rejected(booking,"<bad>").HtmlBody,"&lt;bad&gt;");
        StringAssert.Contains(EmailTemplates.AccountReady(booking.Email,2).TextBody,"2");
        StringAssert.Contains(EmailTemplates.Approved(booking).TextBody,"CCCD");
    }

    [TestMethod]
    public async Task Queue_IsBoundedAndStopsOnDispose()
    {
        var sender = new BlockingSender();
        var queue = new EmailQueue(sender,1);
        var message = EmailTemplates.Verification("a@example.com","012345");
        Assert.IsTrue(queue.TryEnqueue(message));
        await sender.Started.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.IsTrue(queue.TryEnqueue(message));
        Assert.IsFalse(queue.TryEnqueue(message));
        await queue.DisposeAsync();
        Assert.IsFalse(queue.TryEnqueue(message));
    }

    [TestMethod]
    public void IsValid_RequiresCompleteAndWellFormedSettings()
    {
        var valid = new SmtpOptions { Host = "smtp.example.com", Port = 587, User = "u@example.com", Password = "p", FromAddress = "u@example.com", FromName = "Sender" };
        Assert.IsTrue(valid.IsValid);
        foreach (var broken in new[]
        {
            new SmtpOptions { Host = valid.Host, User = valid.User, FromAddress = valid.FromAddress },
            new SmtpOptions { Host = valid.Host, Port = 0, User = valid.User, Password = "p", FromAddress = valid.FromAddress },
            new SmtpOptions { Host = valid.Host, Port = 70000, User = valid.User, Password = "p", FromAddress = valid.FromAddress },
            new SmtpOptions { Host = "smtp example.com", Port = 587, User = valid.User, Password = "p", FromAddress = valid.FromAddress },
            new SmtpOptions { Host = valid.Host, Port = 587, User = valid.User, Password = "p", FromAddress = "Ten <u@example.com>" },
            new SmtpOptions { Host = valid.Host, Port = 587, User = valid.User, Password = "p", FromAddress = valid.FromAddress, FromName = "A\nB" },
        })
            Assert.IsFalse(broken.IsValid);
    }

    [TestMethod]
    public async Task Sender_ReadsProviderOnEverySend_WithoutOpeningNetwork()
    {
        var message = EmailTemplates.Verification("a@example.com", "012345");
        var fixedError = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => new SmtpEmailSender(new SmtpOptions()).SendAsync(message));
        StringAssert.Contains(fixedError.Message, "Chưa cấu hình");

        var current = new SmtpOptions();
        var sender = new SmtpEmailSender(() => current);
        StringAssert.Contains((await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => sender.SendAsync(message))).Message, "Chưa cấu hình");
        current = new SmtpOptions { Host = "smtp.example.com", User = "u", Password = "p", FromAddress = "khong-phai-email" };
        StringAssert.Contains((await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => sender.SendAsync(message))).Message, "không hợp lệ");
    }

    private sealed class BlockingSender : IEmailSender
    {
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public async Task SendAsync(EmailMessage message, CancellationToken cancellationToken = default)
        {
            Started.TrySetResult();
            await Task.Delay(Timeout.Infinite,cancellationToken);
        }
    }
}

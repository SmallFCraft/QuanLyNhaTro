using System.Text.RegularExpressions;
using QuanLyTro.Server.Services.Email;

namespace QuanLyTro.Tests;

[TestClass]
public class EmailTemplateLayoutTests
{
    [TestMethod]
    public void AllEmailHeaders_KeepTheirStatusIconBesideTheTitle()
    {
        var booking = new BookingEmailData(1, "guest@example.com", "Khách", "M102", "Khu S1", 2700000,
            new DateTime(2026, 12, 5, 16, 20, 0), "Đà Nẵng");
        var messages = new[]
        {
            EmailTemplates.Received(booking, "aBcDeFgHiJkLmNoPqRsT_w"),
            EmailTemplates.Approved(booking),
            EmailTemplates.Rejected(booking, "Lịch đã kín"),
            EmailTemplates.AccountReady(booking.Email, 1, booking),
            EmailTemplates.Verification(booking.Email, "123456")
        };
        foreach (var message in messages)
            Assert.IsTrue(Regex.IsMatch(message.HtmlBody,
                @"<tr>\s*<td[^>]*>\s*<div[^>]*>[^<]+</div>\s*</td>\s*<td[^>]*>\s*<h1[^>]*>[^<]+</h1>\s*</td>\s*</tr>",
                RegexOptions.IgnoreCase), message.Subject);
    }

    [TestMethod]
    public void ReceivedEmail_ShowsShortCodeAndHonestCopyGuidanceWithoutScripts()
    {
        var booking = new BookingEmailData(1, "guest@example.com", "Khách", "M102", "Khu S1", 2700000,
            new DateTime(2026, 12, 5, 16, 20, 0), "Đà Nẵng");
        const string code = "aBcDeFgHiJkLmNoPqRsT_w";
        var mail = EmailTemplates.Received(booking, code);
        StringAssert.Contains(mail.HtmlBody, code);
        Assert.IsFalse(Regex.IsMatch(mail.HtmlBody, @"<script\b|\bonclick\s*=", RegexOptions.IgnoreCase));
        StringAssert.Contains(mail.HtmlBody, "Chọn hoặc nhấn giữ mã để sao chép");
        StringAssert.Contains(mail.TextBody, code);
    }
}

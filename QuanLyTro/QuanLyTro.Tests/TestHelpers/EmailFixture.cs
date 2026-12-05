using System.Text.Json;
using System.Text.RegularExpressions;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Tests.TestHelpers;

internal sealed class EmailFixture : IEmailSender
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> _codes = new(StringComparer.Ordinal);
    private int _sequence;

    public RequestRouter CreateRouter(Database db, SessionStore sessions) =>
        new(db, sessions, emailVerification: new EmailVerification(this));

    public Task SendAsync(EmailMessage message, CancellationToken cancellationToken = default)
    {
        if (message.Type == "verification")
            _codes[message.To] = Regex.Match(message.TextBody, @"(?<!\d)\d{6}(?!\d)").Value;
        return Task.CompletedTask;
    }

    public string CodeFor(string email) => _codes[email];

    public async Task<ResponsePacket> CallAsync(RequestRouter router, string action, string? token, object? data, string context)
    {
        var payload = JsonSerializer.SerializeToElement(data, JsonDefaults.Options);
        if ((action is ActionNames.KHACH_THUE_DANG_KY or ActionNames.KhachThueDatLich) && payload.ValueKind == JsonValueKind.Object)
        {
            var fields = payload.EnumerateObject().ToDictionary(p => p.Name, p => (object?)p.Value, StringComparer.Ordinal);
            // Legacy fixtures omit email; explicit email/challenge inputs are never repaired.
            if (!fields.ContainsKey("email"))
            {
                var email = $"fixture-{Interlocked.Increment(ref _sequence):D4}@example.com";
                fields["email"] = email;
                if (action == ActionNames.KHACH_THUE_DANG_KY)
                {
                    var code = await router.HandleAsync(RequestPacket.Create(ActionNames.KHACH_THUE_GUI_MA_EMAIL, null, new { email }), new ClientContext(context));
                    Assert.IsTrue(code.Success, code.Message);
                    var challenge = JsonSerializer.SerializeToElement(code.Data, JsonDefaults.Options);
                    fields["yeuCauId"] = challenge.GetProperty("yeuCauId").GetString();
                    fields["maXacMinh"] = _codes[email];
                }
                data = fields;
            }
        }
        return await router.HandleAsync(RequestPacket.Create(action, token, data), new ClientContext(context));
    }
}

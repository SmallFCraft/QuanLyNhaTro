using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Tests;

[TestClass]
public class SessionInvalidationResponseTests
{
    [TestMethod]
    public async Task StaleSessionIsDistinguishableFromOrdinaryDenial()
    {
        var router = new RequestRouter(new Database(""), new SessionStore());
        foreach (var (action, invalid) in new[] { (ActionNames.CAU_HINH_LAY, true), ("UNKNOWN_ACTION", false) })
        {
            var response = await router.HandleAsync(RequestPacket.Create(action, "stale", new { }), new ClientContext("test"));
            Assert.IsFalse(response.Success);
            var json = JsonSerializer.SerializeToElement(response, JsonDefaults.Options);
            Assert.AreEqual(invalid, json.TryGetProperty("sessionInvalid", out var flag) && flag.GetBoolean());
        }
    }
}

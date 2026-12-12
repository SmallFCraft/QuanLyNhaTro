using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Tests;

[TestClass]
public class BookingReceiptTests
{
    private static MethodInfo Method(string name) => typeof(DatLichService).GetMethod(name, BindingFlags.Static | BindingFlags.NonPublic)!;
    private static string Hash(string code) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(code)));
    private static string Parse(string? code) => (string)Method("Receipt").Invoke(null, new object[] { JsonSerializer.SerializeToElement(new { maTraCuu = code }) })!;

    [TestMethod]
    public void NewReceipts_AreCompact128BitSecrets_AndKeepCaseWhenHashed()
    {
        var generate = Method("GenerateReceipt");
        Assert.IsNotNull(generate, "Đặt lịch cần sinh mã ngắn thay vì mã hex 48 ký tự.");
        var codes = new HashSet<string>();
        for (var i = 0; i < 100; i++)
        {
            var code = (string)generate.Invoke(null, null)!;
            StringAssert.Matches(code, new Regex("^[A-Za-z0-9_-]{22}$"));
            Assert.AreEqual(16, Convert.FromBase64String(code.Replace('-', '+').Replace('_', '/') + "==").Length);
            Assert.IsTrue(codes.Add(code));
            Assert.AreEqual(Hash(code), Parse(code));
        }
        const string mixed = "aBcDeFgHiJkLmNoPqRsT_w";
        Assert.AreEqual(Hash(mixed), Parse("  " + mixed + "  "));
        Assert.AreNotEqual(Parse(mixed), Parse(mixed.ToUpperInvariant()));
    }

    [TestMethod]
    public void LegacyReceipts_KeepTheirOriginalHash_AndMalformedCodesAreRejected()
    {
        var legacy = new string('a', 48);
        Assert.AreEqual(Hash(legacy.ToUpperInvariant()), Parse(legacy));
        foreach (var invalid in new string?[] { null, "", new string('A', 21), new string('A', 23), new string('G', 48), "aBcDeFgHiJkLmNoPqRsT/w", "aBcDeFgHiJkLmNoPqRsT=w", "áBcDeFgHiJkLmNoPqRsT_w" })
        {
            var error = Assert.ThrowsException<TargetInvocationException>(() => Parse(invalid));
            Assert.IsInstanceOfType<NotFoundOrDeniedException>(error.InnerException);
        }
    }
}

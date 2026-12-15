using System.Net;
using System.Text;
using Microsoft.VisualStudio.TestTools.UnitTesting;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Tests;

[TestClass]
public class SePayClientTests
{
    internal static string Page(int page = 1, bool more = false, string? transactions = null) =>
        "{\"status\":\"success\",\"data\":[" + (transactions ?? Transfer()) + "],\"meta\":{\"pagination\":{\"current_page\":" +
        page + ",\"has_more\":" + (more ? "true" : "false") + "}}}";

    internal static string Transfer(string? id = null, string memo = "M101 2026 11", long amount = 2962000,
        string account = "0000123456", string bank = "MBBank", string date = "2026-11-30 12:00:00") =>
        "{\"id\":\"" + (id ?? Guid.NewGuid().ToString()) + "\",\"transaction_content\":\"" + memo +
        "\",\"amount_in\":" + amount + ",\"amount_out\":0,\"transfer_type\":\"in\",\"account_number\":\"" + account +
        "\",\"bank_brand_name\":\"" + bank + "\",\"transaction_date\":\"" + date + "\"}";

    internal sealed class Handler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            Task.FromResult(respond(request));
    }

    internal static HttpResponseMessage Json(string body) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(body, Encoding.UTF8, "application/json")
    };

    [TestMethod]
    public void Memo_RecognizesBankSeparatorsButNotOtherRoomsOrPeriods()
    {
        foreach (var memo in new[] { "M101 2026-11", "MB.M101 2026 11.FT123", "M101202611", "m101 2026/11" })
            Assert.IsTrue(SePayClient.KhopNoiDung(memo, "M101", "2026-11"), memo);
        foreach (var memo in new[] { "XM101 2026-11", "M101 2026-111", "M101 2026-110", "M101 2026-12", "M1010 2026-11" })
            Assert.IsFalse(SePayClient.KhopNoiDung(memo, "M101", "2026-11"), memo);
    }

    [TestMethod]
    public async Task Api_ReadsAllPagesAndKeepsTokenInAuthorizationOnly()
    {
        var requests = 0;
        using var http = new HttpClient(new Handler(request =>
        {
            requests++;
            Assert.AreEqual("https", request.RequestUri!.Scheme);
            Assert.AreEqual("userapi.sepay.vn", request.RequestUri.Host);
            Assert.AreEqual("Bearer", request.Headers.Authorization!.Scheme);
            Assert.AreEqual("test-token", request.Headers.Authorization.Parameter);
            Assert.IsFalse(request.RequestUri.AbsoluteUri.Contains("test-token", StringComparison.Ordinal));
            StringAssert.Contains(request.RequestUri.Query, "transfer_type=in");
            return Json(Page(requests, requests == 1));
        }));
        var rows = await new SePayClient(http).LayGiaoDichVaoAsync("test-token", null);
        Assert.AreEqual(2, requests);
        Assert.AreEqual(2, rows.Count);
    }

    [TestMethod]
    public async Task Api_InvalidPayloadCannotReportAnEmptySuccessfulCheck()
    {
        foreach (var payload in new[] { "{}", "{\"status\":\"error\",\"data\":[]}",
            Page(transactions: Transfer(date: "bad-date")), Page(transactions: Transfer(id: new string('x', 65))) })
        {
            using var http = new HttpClient(new Handler(_ => Json(payload)));
            await Assert.ThrowsExceptionAsync<BusinessRuleException>(() =>
                new SePayClient(http).LayGiaoDichVaoAsync("test-token", null), payload);
        }
    }

    [TestMethod]
    public async Task Api_ValidEmptyResultIsAnEmptyListNotAnError()
    {
        using var empty = new HttpClient(new Handler(_ => Json(
            "{\"status\":\"success\",\"data\":[],\"meta\":{\"pagination\":{\"has_more\":false}}}")));
        var rows = await new SePayClient(empty).LayGiaoDichVaoAsync("test-token", null);
        Assert.AreEqual(0, rows.Count);
    }

    [TestMethod]
    public async Task Api_IncompletePaginationDoesNotClaimACompleteScan()
    {
        var requests = 0;
        using var http = new HttpClient(new Handler(_ => Json(Page(++requests, true, Transfer(id: "same-id")))));
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() =>
            new SePayClient(http).LayGiaoDichVaoAsync("test-token", null));
        Assert.IsTrue(requests <= 2);
    }

    [TestMethod]
    public void Memo_MatchesBankPunctuationButNotAnotherReference()
    {
        var ma = "THANHTOANHOADONNHATRO17";
        foreach (var memo in new[] { $"{ma} 2026-11", $"MB({ma})+2026/11+FT1", $"{ma}202611" })
            Assert.IsTrue(SePayClient.KhopNoiDung(memo, ma, "2026-11"), memo);
        foreach (var memo in new[] { "THANHTOANHOADONNHATR 2026 11", $"{ma}0 2026-11", $"{ma} 2026-12" })
            Assert.IsFalse(SePayClient.KhopNoiDung(memo, ma, "2026-11"), memo);
    }

    [TestMethod]
    public async Task Api_ReadsBeyondTenPages()
    {
        var requests = 0;
        using var http = new HttpClient(new Handler(_ => Json(Page(++requests, requests < 11,
            string.Join(",", Enumerable.Range(0, requests < 11 ? 100 : 1).Select(_ => Transfer()))))));
        var rows = await new SePayClient(http).LayGiaoDichVaoAsync("test-token", null);
        Assert.AreEqual(1001, rows.Count);
        Assert.AreEqual(11, requests);
    }

    [TestMethod]
    public async Task Api_DistinguishesTimeoutFromConnectionFailureAndCancellation()
    {
        foreach (var (cause, expected) in new (Exception, string)[]
        {
            (new TaskCanceledException("private-fixture", new TimeoutException()), "Hết thời gian chờ"),
            (new HttpRequestException("private-fixture"), "Không thể kết nối"),
            (new OperationCanceledException("private-fixture"), "đã bị hủy")
        })
        {
            using var http = new HttpClient(new Handler(_ => throw cause));
            var error = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() =>
                new SePayClient(http).LayGiaoDichVaoAsync(string.Empty, null));
            StringAssert.Contains(error.Message, expected);
            Assert.IsFalse(error.Message.Contains("private-fixture", StringComparison.Ordinal));
        }
    }

    [TestMethod]
    public async Task Api_NetworkAndHttpErrorsAreExplicitAndDoNotExposeSecrets()
    {
        foreach (var code in new[] { HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden, HttpStatusCode.TooManyRequests })
        {
            using var http = new HttpClient(new Handler(_ => new(code)));
            var error = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() =>
                new SePayClient(http).LayGiaoDichVaoAsync("test-token", null));
            Assert.IsFalse(error.Message.Contains("test-token", StringComparison.Ordinal));
        }
        using var broken = new HttpClient(new Handler(_ => throw new HttpRequestException("private transport details")));
        var network = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() =>
            new SePayClient(broken).LayGiaoDichVaoAsync("test-token", null));
        Assert.IsFalse(network.Message.Contains("private transport details", StringComparison.Ordinal));
    }
}

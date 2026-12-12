using QuanLyTro.Client;

namespace QuanLyTro.Tests;

[TestClass]
public class ExternalLinkTests
{
    [TestMethod]
    public void BrowserLinks_RequireUserGestureAndExternalHttps()
    {
        Assert.IsTrue(ExternalLinkPolicy.CanOpen("https://vanban.chinhphu.vn/?docid=219753&pageid=27160", true));
        foreach (var url in new[] { "javascript:alert(1)", "file:///C:/test.html", "http://example.com", "https://app.quanlytro.local/", "https://user:password@example.com", "not a url" })
            Assert.IsFalse(ExternalLinkPolicy.CanOpen(url, true), url);
        Assert.IsFalse(ExternalLinkPolicy.CanOpen("https://example.com", false));
    }
}

using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using QuanLyTro.Client.Network;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Tests;

[TestClass]
public class SessionPushTests
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(3);

    private static TcpServer Server(SessionStore sessions,
        Func<RequestPacket, ClientContext, Task<ResponsePacket>> handler, out int port)
    {
        using var reservation = new TcpListener(IPAddress.Loopback, 0);
        reservation.Start();
        port = ((IPEndPoint)reservation.LocalEndpoint).Port;
        reservation.Stop();
        return new TcpServer(new ServerOptions { TcpPort = port }, handler, sessions);
    }

    private static SessionInfo Session(int account) =>
        new(account, "test", VaiTroNguoiDung.NhanVien, null, null, Guid.NewGuid().ToString("N"));

    private static string Token(ResponsePacket response) =>
        JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options).GetProperty("token").GetString()!;

    [TestMethod]
    public async Task TableChangePush_UsesOnlyTopicsAndRevisionAndKeepsPendingRequestCorrelated()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var client = new TcpClientTransport("127.0.0.1", ((IPEndPoint)listener.LocalEndpoint).Port);
        var pushed = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var pushCount = 0;
        client.DataChanged += json => { Interlocked.Increment(ref pushCount); pushed.TrySetResult(json); };
        var request = client.SendAsync("PING", "active");
        using var peer = await listener.AcceptTcpClientAsync().WaitAsync(Timeout);
        using var reader = new StreamReader(peer.GetStream(), Encoding.UTF8);
        var packet = JsonDefaults.Deserialize<RequestPacket>((await reader.ReadLineAsync().WaitAsync(Timeout))!)!;
        var notification = new { requestId = "", eventType = "dataChanged", topics = new[] { "tenants" }, revision = 7, extra = "must not be forwarded" };
        var invalid = new object[]
        {
            new { requestId = packet.RequestId, eventType = "dataChanged", topics = new[] { "tenants" }, revision = 1 },
            new { requestId = "", eventType = "dataChanged", topics = new[] { "unknown" }, revision = 1 },
            new { requestId = "", eventType = "dataChanged", topics = Array.Empty<string>(), revision = 1 },
            new { requestId = "", eventType = "dataChanged", topics = new[] { "tenants" }, revision = 0 },
            new { requestId = "", eventType = "dataChanged", topics = new[] { "tenants" }, revision = "invalid" }
        };
        var reply = ResponsePacket.Ok(packet.RequestId, message: "pong");
        var lines = invalid.Select(x => JsonDefaults.Serialize(x)).Append(JsonDefaults.Serialize(notification)).Append(JsonDefaults.Serialize(reply));
        await peer.GetStream().WriteAsync(Encoding.UTF8.GetBytes(string.Join("\n", lines) + "\n"));
        using var change = JsonDocument.Parse(await pushed.Task.WaitAsync(Timeout));
        Assert.AreEqual("dataChanged", change.RootElement.GetProperty("eventType").GetString());
        CollectionAssert.AreEqual(new[] { "tenants" }, change.RootElement.GetProperty("topics").EnumerateArray().Select(x => x.GetString()).ToArray());
        Assert.AreEqual(7L, change.RootElement.GetProperty("revision").GetInt64());
        Assert.AreEqual("pong", (await request.WaitAsync(Timeout)).Message);
        Assert.AreEqual(1, Volatile.Read(ref pushCount));
        Assert.AreEqual(4, change.RootElement.EnumerateObject().Count());
        Assert.IsFalse(change.RootElement.TryGetProperty("extra", out _));
    }

    [TestMethod]
    public async Task Replacement_NotifiesIdleOldClient_WithoutAffectingOtherOrNewSession()
    {
        var sessions = new SessionStore();
        var server = Server(sessions, async (packet, _) =>
        {
            if (packet.Action == ActionNames.DANG_NHAP)
            {
                var session = Session(packet.Data.GetProperty("account").GetInt32());
                await sessions.AddAsync(session);
                return ResponsePacket.Ok(packet.RequestId, new { token = session.Token });
            }
            return await sessions.GetAsync(packet.Token!) is not null
                ? ResponsePacket.Ok(packet.RequestId) : ResponsePacket.InvalidSession(packet.RequestId);
        }, out var port);
        await server.StartAsync(CancellationToken.None);
        try
        {
            using var old = new TcpClientTransport("127.0.0.1", port);
            using var other = new TcpClientTransport("127.0.0.1", port);
            using var latest = new TcpClientTransport("127.0.0.1", port);
            var revoked = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            var unexpected = 0;
            old.SessionReplaced += token => revoked.TrySetResult(token);
            other.SessionReplaced += _ => Interlocked.Increment(ref unexpected);
            latest.SessionReplaced += _ => Interlocked.Increment(ref unexpected);
            var firstToken = Token(await old.SendAsync(ActionNames.DANG_NHAP, null, new { account = 1 }));
            var otherToken = Token(await other.SendAsync(ActionNames.DANG_NHAP, null, new { account = 2 }));
            Assert.IsFalse(revoked.Task.IsCompleted);
            var latestToken = Token(await latest.SendAsync(ActionNames.DANG_NHAP, null, new { account = 1 }));
            Assert.AreEqual(firstToken, await revoked.Task.WaitAsync(Timeout));
            Assert.IsTrue((await latest.SendAsync("PING", latestToken)).Success);
            Assert.IsTrue((await other.SendAsync("PING", otherToken)).Success);
            Assert.IsNull(await sessions.GetAsync(firstToken));
            Assert.IsFalse((await old.SendAsync(ActionNames.DANG_XUAT, firstToken)).Success);
            Assert.IsTrue((await latest.SendAsync("PING", latestToken)).Success);
            Assert.AreEqual(0, Volatile.Read(ref unexpected));
        }
        finally { await server.StopAsync(); }
    }

    [TestMethod]
    [DoNotParallelize]
    public async Task ReplacementBeforeLoginResponse_IsNotLost()
    {
        var originalOutput = Console.Out;
        using var output = new StringWriter();
        var writer = TextWriter.Synchronized(output);
        string ReadLog() { lock (writer) return output.ToString(); }
        var sessions = new SessionStore();
        var created = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var server = Server(sessions, async (packet, _) =>
        {
            var session = Session(1) with { TenDangNhap = "test\r\nFORGED-ROW" };
            await sessions.AddAsync(session);
            if (packet.Data.GetProperty("hold").GetBoolean())
            {
                created.TrySetResult(session.Token);
                await release.Task;
            }
            return ResponsePacket.Ok(packet.RequestId, new
            {
                token = session.Token, tenDangNhap = session.TenDangNhap, vaiTro = session.VaiTro.ToString()
            });
        }, out var port);
        Console.SetOut(writer);
        await server.StartAsync(CancellationToken.None);
        try
        {
            using var old = new TcpClientTransport("127.0.0.1", port);
            using var latest = new TcpClientTransport("127.0.0.1", port);
            var revoked = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            old.SessionReplaced += token => revoked.TrySetResult(token);
            var firstLogin = old.SendAsync(ActionNames.DANG_NHAP, null, new { hold = true });
            var firstToken = await created.Task.WaitAsync(Timeout);
            var latestToken = Token(await latest.SendAsync(ActionNames.DANG_NHAP, null, new { hold = false }));
            release.TrySetResult();
            Assert.AreEqual(firstToken, Token(await firstLogin.WaitAsync(Timeout)));
            Assert.AreEqual(firstToken, await revoked.Task.WaitAsync(Timeout));
            Assert.IsNotNull(await sessions.GetAsync(latestToken));
            const string expected = "Phiên bị thay | Lý do: tài khoản đăng nhập lại";
            Assert.IsTrue(SpinWait.SpinUntil(() => ReadLog().Contains(expected), Timeout), ReadLog());
            Assert.IsFalse(ReadLog().Contains(firstToken) || ReadLog().Contains(latestToken));
            Assert.IsFalse(ReadLog().Contains("FORGED-ROW") || ReadLog().Contains("NhanVien"));
        }
        finally
        {
            release.TrySetResult();
            await server.StopAsync();
            Console.SetOut(originalOutput);
        }
    }

    private sealed class PausedLoginLog : StringWriter
    {
        public readonly TaskCompletionSource Entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public readonly ManualResetEventSlim Release = new();
        private int _paused;

        public override void WriteLine(string? value)
        {
            lock (this) base.WriteLine(value);
            if (value?.Contains("| DANG_NHAP | OK |") == true && Interlocked.Exchange(ref _paused, 1) == 0)
            {
                Entered.TrySetResult();
                if (!Release.Wait(TimeSpan.FromSeconds(10))) throw new TimeoutException("Login log was not released.");
            }
        }

        public string Snapshot() { lock (this) return ToString(); }
    }

    [TestMethod]
    [DoNotParallelize]
    public async Task ConcurrentLoginsOnSameConnection_KeepReplacementTokenAndAccountTogether()
    {
        var originalOutput = Console.Out;
        using var output = new PausedLoginLog();
        var sessions = new SessionStore();
        var first = Session(1) with { TenDangNhap = "first-account" };
        var second = Session(2) with { TenDangNhap = "second-account" };
        var server = Server(sessions, async (packet, _) =>
        {
            var session = packet.Data.GetProperty("account").GetInt32() == 1 ? first : second;
            await sessions.AddAsync(session);
            return ResponsePacket.Ok(packet.RequestId, new { token = session.Token });
        }, out var port);
        Console.SetOut(output);
        try
        {
            await server.StartAsync(CancellationToken.None);
            using var client = new TcpClientTransport("127.0.0.1", port);
            var revoked = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            client.SessionReplaced += token => revoked.TrySetResult(token);
            Assert.AreEqual(first.Token, Token(await client.SendAsync(ActionNames.DANG_NHAP, null, new { account = 1 }).WaitAsync(Timeout)));
            await output.Entered.Task.WaitAsync(Timeout);
            Assert.AreEqual(second.Token, Token(await client.SendAsync(ActionNames.DANG_NHAP, null, new { account = 2 }).WaitAsync(Timeout)));
            // Kết nối đã chuyển sang lần đăng nhập sau; phiên đầu bị thay phải tự bắt được.
            await sessions.AddAsync(first with { Token = Guid.NewGuid().ToString("N") });
            output.Release.Set();
            Assert.AreEqual(first.Token, await revoked.Task.WaitAsync(Timeout));
            Assert.IsTrue(SpinWait.SpinUntil(() => output.Snapshot().Contains("Phiên bị thay | Lý do: tài khoản đăng nhập lại"), Timeout), output.Snapshot());
            Assert.IsFalse(output.Snapshot().Contains(first.Token) || output.Snapshot().Contains(second.Token));
        }
        finally
        {
            output.Release.Set();
            await server.StopAsync();
            Console.SetOut(originalOutput);
        }
    }

    [TestMethod]
    public async Task UnsolicitedRevocation_DoesNotConsumePendingResponse()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var client = new TcpClientTransport("127.0.0.1", ((IPEndPoint)listener.LocalEndpoint).Port);
        var revoked = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        client.SessionReplaced += token => revoked.TrySetResult(token);
        var request = client.SendAsync("PING", "latest");
        using var peer = await listener.AcceptTcpClientAsync().WaitAsync(Timeout);
        using var reader = new StreamReader(peer.GetStream(), Encoding.UTF8);
        var packet = JsonDefaults.Deserialize<RequestPacket>((await reader.ReadLineAsync().WaitAsync(Timeout))!)!;
        var push = ResponsePacket.InvalidSession("") with { Data = "old" };
        var reply = ResponsePacket.Ok(packet.RequestId, message: "pong");
        await peer.GetStream().WriteAsync(Encoding.UTF8.GetBytes(JsonDefaults.Serialize(push) + "\n" + JsonDefaults.Serialize(reply) + "\n"));
        Assert.AreEqual("old", await revoked.Task.WaitAsync(Timeout));
        Assert.AreEqual("pong", (await request.WaitAsync(Timeout)).Message);
    }

    [TestMethod]
    public async Task LateRevocationForOlderToken_DoesNotMaskNewerToken()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var client = new TcpClientTransport("127.0.0.1", ((IPEndPoint)listener.LocalEndpoint).Port);
        var request = client.SendAsync("PING", "newest");
        using var peer = await listener.AcceptTcpClientAsync().WaitAsync(Timeout);
        using var reader = new StreamReader(peer.GetStream(), Encoding.UTF8);
        var packet = JsonDefaults.Deserialize<RequestPacket>((await reader.ReadLineAsync().WaitAsync(Timeout))!)!;
        var push = ResponsePacket.InvalidSession("") with { Data = "newer" };
        var late = ResponsePacket.InvalidSession("") with { Data = "older" };
        await peer.GetStream().WriteAsync(Encoding.UTF8.GetBytes(
            JsonDefaults.Serialize(push) + "\n" + JsonDefaults.Serialize(late) + "\n" +
            JsonDefaults.Serialize(ResponsePacket.Ok(packet.RequestId)) + "\n"));
        await request.WaitAsync(Timeout);
        Assert.IsTrue(client.IsSessionReplaced("newer"), "late notification for an older token masked the newer revocation");
    }

    [TestMethod]
    public async Task ExistingSessionOnReconnectedTransport_StillReceivesReplacement()
    {
        var sessions = new SessionStore();
        var first = Session(1);
        await sessions.AddAsync(first);
        var server = Server(sessions, (packet, _) => Task.FromResult(ResponsePacket.Ok(packet.RequestId)), out var port);
        await server.StartAsync(CancellationToken.None);
        try
        {
            using var client = new TcpClientTransport("127.0.0.1", port);
            var revoked = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            client.SessionReplaced += token => revoked.TrySetResult(token);
            Assert.IsTrue((await client.SendAsync("PING", first.Token)).Success);
            await sessions.AddAsync(Session(1));
            Assert.AreEqual(first.Token, await revoked.Task.WaitAsync(Timeout));
        }
        finally { await server.StopAsync(); }
    }
}

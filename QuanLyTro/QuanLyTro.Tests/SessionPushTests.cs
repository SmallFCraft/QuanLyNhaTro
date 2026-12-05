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

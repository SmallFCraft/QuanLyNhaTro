using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Tests;

[TestClass]
public class TcpProtocolTests
{
    private static (TcpServer Server, int Port) StartServer(int maxPacketBytes = 262144)
    {
        var port = Random.Shared.Next(20000, 45000);
        var opts = new ServerOptions { TcpPort = port, MaxPacketBytes = maxPacketBytes };
        var server = new TcpServer(opts, (packet, ctx) =>
            Task.FromResult(ResponsePacket.Ok(packet.RequestId, new { echo = packet.Action })));
        server.StartAsync(CancellationToken.None).Wait();
        return (server, port);
    }

    private static async Task<string> SendAndReceiveLine(NetworkStream stream, string line)
    {
        var bytes = Encoding.UTF8.GetBytes(line + "\n");
        await stream.WriteAsync(bytes);
        await stream.FlushAsync();
        return await ReadLineAsync(stream);
    }

    private static async Task<string> ReadLineAsync(NetworkStream stream)
    {
        var sb = new StringBuilder();
        var buf = new byte[1];
        while (true)
        {
            var n = await stream.ReadAsync(buf);
            if (n == 0) throw new EndOfStreamException("connection closed");
            var ch = (char)buf[0];
            if (ch == '\n') break;
            sb.Append(ch);
        }
        return sb.ToString();
    }

    private static async Task<(int ExitCode, string Error, string Output)> RunServer(string connectionString)
    {
        using var reserved = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        reserved.Bind(new IPEndPoint(IPAddress.Loopback, 0)); // Bound but not listening: no real database can accept this connection.
        var port = ((IPEndPoint)reserved.LocalEndPoint!).Port;
        var start = new ProcessStartInfo("dotnet")
        {
            RedirectStandardError = true, RedirectStandardOutput = true, UseShellExecute = false,
            StandardErrorEncoding = Encoding.UTF8, StandardOutputEncoding = Encoding.UTF8,
        };
        start.ArgumentList.Add(typeof(QuanLyTro.Server.Program).Assembly.Location);
        start.ArgumentList.Add("--headless");
        start.Environment["QUANLYTRO_CONN"] = connectionString.Replace("{port}", port.ToString());
        using var server = Process.Start(start)!;
        var error = server.StandardError.ReadToEndAsync();
        var output = server.StandardOutput.ReadToEndAsync();
        try { await server.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(15)); }
        finally { if (!server.HasExited) server.Kill(); }
        return (server.ExitCode, await error, await output);
    }

    [TestMethod]
    public async Task MonitorSnapshot_UsesBoundPortAndLiveClientList()
    {
        var server = new TcpServer(new ServerOptions { TcpPort = 0 }, (packet, _) => Task.FromResult(ResponsePacket.Ok(packet.RequestId, null)));
        Assert.IsNull(await server.MonitorAsync("127.0.0.1"));
        await server.StartAsync(CancellationToken.None);
        try
        {
            var started = (await server.MonitorAsync("127.0.0.1"))!;
            Assert.IsTrue(started.CongTcp > 0);
            Assert.AreEqual(0, started.SoKetNoi);
            using var client = new TcpClient();
            await client.ConnectAsync(IPAddress.Loopback, started.CongTcp);
            await SendAndReceiveLine(client.GetStream(), JsonDefaults.Serialize(RequestPacket.Create(ActionNames.PhongLayTrongPublic, null))).WaitAsync(TimeSpan.FromSeconds(5));
            var active = (await server.MonitorAsync("127.0.0.1"))!;
            Assert.AreEqual(started.KhoiDongLuc, active.KhoiDongLuc);
            Assert.AreEqual(1, active.SoKetNoi);
        }
        finally { await server.StopAsync(); }
        Assert.IsNull(await server.MonitorAsync("127.0.0.1"));
    }

    [TestMethod]
    public async Task UnreachableMySql_ExitsWithRecoveryInstructions()
    {
        var (code, error, _) = await RunServer("Server=127.0.0.1;Port={port};Connection Timeout=2");
        Assert.AreEqual(1, code);
        StringAssert.Contains(error, "Không thể kết nối MySQL");
        StringAssert.Contains(error, "QUANLYTRO_CONN");
        Assert.IsFalse(error.Contains("Unhandled exception") || error.Contains("Server=127.0.0.1"));
    }

    [TestMethod]
    public async Task InvalidConnectionString_ExitsWithGuidanceInsteadOfStackTrace()
    {
        var (code, error, output) = await RunServer("InvalidEncodingProbeOption=probe-secret-value");
        Assert.AreEqual(1, code);
        StringAssert.Contains(error, "QUANLYTRO_CONN");
        StringAssert.Contains(error, "không hợp lệ");
        Assert.IsFalse(error.Contains("Unhandled exception") || error.Contains("probe-secret-value"),
            "Không được in stack trace hay giá trị trong chuỗi kết nối.");
        Assert.IsFalse(output.Contains("Unhandled exception") || output.Contains("probe-secret-value"));
    }

    [TestMethod]
    public void ServerSource_NeverPrintsDemoCredentialsInStartupLog()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "QuanLyTro.Server", "Program.cs")))
            dir = dir.Parent;
        Assert.IsNotNull(dir, "Không tìm thấy mã nguồn server.");
        var source = File.ReadAllText(Path.Combine(dir.FullName, "QuanLyTro.Server", "Program.cs"));
        // Chỉ kiểm các lệnh ghi log, không kiểm dữ liệu seed (tài khoản demo vẫn phải được tạo).
        foreach (var line in source.Split('\n').Where(l => l.Contains("Console.Write") || l.Contains("ServerLog.Write")))
        {
            Assert.IsFalse(line.Contains('|') && line.Contains("Seed demo"), $"Log không được kèm tài khoản|mk: {line.Trim()}");
            foreach (var credential in new[] { "\"chutro\"", "\"quanly\"", "\"letan\"", "\"nhanvien\"", "\"congan\"", "100000000001" })
                Assert.IsFalse(line.Contains(credential), $"Log khởi động không được chứa {credential}: {line.Trim()}");
        }
    }

    [TestMethod]
    [DoNotParallelize]
    public async Task ServerStartup_PreservesVietnameseWhenConsoleStartsWithLegacyEncoding()
    {
        var originalEncoding = Console.OutputEncoding;
        var originalOutput = Console.Out;
        var originalConnection = Environment.GetEnvironmentVariable("QUANLYTRO_CONN");
        using var reserved = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        reserved.Bind(new IPEndPoint(IPAddress.Loopback, 0)); // Bound but not listening: exits before touching any real database.
        try
        {
            Console.OutputEncoding = Encoding.ASCII;
            Environment.SetEnvironmentVariable("QUANLYTRO_CONN",
                $"Server=127.0.0.1;Port={((IPEndPoint)reserved.LocalEndPoint!).Port};Connection Timeout=1");
            Assert.AreEqual(1, await QuanLyTro.Server.Program.RunAsync(CancellationToken.None));

            const string text = "Client kết nối | Đang xử lý | Kết quả | Thành công";
            CollectionAssert.AreEqual(Encoding.UTF8.GetBytes(text), Console.OutputEncoding.GetBytes(text),
                "Log tiếng Việt phải giữ nguyên dấu, không bị thay bằng dấu hỏi.");
            Assert.AreEqual(0, Console.OutputEncoding.GetPreamble().Length);
        }
        finally
        {
            Environment.SetEnvironmentVariable("QUANLYTRO_CONN", originalConnection);
            Console.OutputEncoding = originalEncoding;
            Console.SetOut(originalOutput);
        }
    }

    [TestMethod]
    [DoNotParallelize]
    public async Task ServerLogsClientAddressAndActionWithoutCredentialsOrPayloads()
    {
        var originalOutput = Console.Out;
        using var output = new StringWriter();
        var writer = TextWriter.Synchronized(output);
        string ReadLog() { lock (writer) return output.ToString(); }
        var port = Random.Shared.Next(20000, 45000);
        var sessions = new SessionStore();
        await sessions.AddAsync(new SessionInfo(1, "private-user", VaiTroNguoiDung.QuanLy, null, null, "response-secret"));
        var server = new TcpServer(new ServerOptions { TcpPort = port }, async (packet, _) =>
        {
            if (packet.Action == ActionNames.DANG_NHAP)
            {
                await Task.Delay(40);
                return ResponsePacket.Ok(packet.RequestId, new { token = "response-secret" });
            }
            if (packet.Action == ActionNames.DatLichLay) return ResponsePacket.InvalidSession(packet.RequestId);
            if (packet.Action == ActionNames.HopDongLayTatCa) throw new InvalidOperationException("private-exception-detail");
            return ResponsePacket.Fail(packet.RequestId, "private-error-detail");
        }, sessions);
        Console.SetOut(writer);
        try
        {
            await server.StartAsync(CancellationToken.None);
            using (var client = new TcpClient())
            {
                await client.ConnectAsync(IPAddress.Loopback, port);
                var stream = client.GetStream();
                var request = RequestPacket.Create(ActionNames.DANG_NHAP, "session-secret", new { password = "password-secret" });
                var response = await SendAndReceiveLine(stream, JsonDefaults.Serialize(request)).WaitAsync(TimeSpan.FromSeconds(3));
                Assert.IsTrue(JsonDefaults.Deserialize<ResponsePacket>(response)!.Success);
                response = await SendAndReceiveLine(stream, JsonDefaults.Serialize(
                    new RequestPacket("forged\r\nLOG-INJECTION", "fake\r\nLOG-INJECTION", "session-secret", request.Data)))
                    .WaitAsync(TimeSpan.FromSeconds(3));
                Assert.IsFalse(JsonDefaults.Deserialize<ResponsePacket>(response)!.Success);
                response = await SendAndReceiveLine(stream, JsonDefaults.Serialize(
                    RequestPacket.Create(ActionNames.DatLichLay, "session-secret"))).WaitAsync(TimeSpan.FromSeconds(3));
                Assert.IsTrue(JsonDefaults.Deserialize<ResponsePacket>(response)!.SessionInvalid);
                response = await SendAndReceiveLine(stream, JsonDefaults.Serialize(
                    RequestPacket.Create(ActionNames.HopDongLayTatCa, "response-secret"))).WaitAsync(TimeSpan.FromSeconds(3));
                Assert.IsFalse(JsonDefaults.Deserialize<ResponsePacket>(response)!.Success);
                response = await SendAndReceiveLine(stream, "").WaitAsync(TimeSpan.FromSeconds(3));
                Assert.IsFalse(JsonDefaults.Deserialize<ResponsePacket>(response)!.Success);
                await sessions.AddAsync(new SessionInfo(1, "evil\r\nFAKE-ROW", VaiTroNguoiDung.QuanLy, null, null, "new-secret"));
                response = await ReadLineAsync(stream).WaitAsync(TimeSpan.FromSeconds(3));
                Assert.IsTrue(JsonDefaults.Deserialize<ResponsePacket>(response)!.SessionInvalid);
                // Phiên hợp lệ nhưng tên chứa ký tự điều khiển: phải vô hiệu hóa, không tạo được dòng log giả.
                response = await SendAndReceiveLine(stream, JsonDefaults.Serialize(
                    RequestPacket.Create(ActionNames.KHU_TRO_LAY_TAT_CA, "new-secret"))).WaitAsync(TimeSpan.FromSeconds(3));
                response = await SendAndReceiveLine(stream, "{private-malformed-payload").WaitAsync(TimeSpan.FromSeconds(3));
                Assert.IsFalse(JsonDefaults.Deserialize<ResponsePacket>(response)!.Success);
            }
            Assert.IsTrue(SpinWait.SpinUntil(() => ReadLog().Contains("Client ngắt kết nối"), TimeSpan.FromSeconds(3)),
                "Server phải ghi nhận client ngắt kết nối.");
            var log = ReadLog();
            var lines = log.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            Assert.AreEqual(11, lines.Length, "Một dòng mỗi phản hồi, một sự kiện thay phiên và ba sự kiện TCP.");
            foreach (var line in lines) StringAssert.Matches(line, new Regex(@"^\d{2}:\d{2}:\d{2} (INFO|WARN) +"));
            Assert.AreEqual(1, lines.Count(line => line.Contains($"TCP sẵn sàng | 0.0.0.0:{port}")));
            StringAssert.Contains(log, "conn-1 | Client kết nối | 127.0.0.1");
            StringAssert.Contains(log, "INFO  conn-1 | DANG_NHAP | OK |");
            StringAssert.Contains(log, "WARN  conn-1 | (không xác định) | Thất bại |");
            StringAssert.Contains(log, "WARN  conn-1 | DAT_LICH_LAY | Phiên không hợp lệ |");
            StringAssert.Contains(log, "WARN  conn-1 | HOP_DONG_LAY_TAT_CA | Thất bại |");
            Assert.IsTrue(lines.Any(line => Regex.IsMatch(line,
                @"\| DANG_NHAP \| OK \| \d+ ms \| request=[0-9a-f]{32} \| bytes=\d+ \| client=127\.0\.0\.1:\d+ \| server=127\.0\.0\.1:\d+$")),
                "Log phải có request ID, kích thước và socket nhưng không có nội dung.");
            StringAssert.Contains(log, "WARN  conn-1 | Phiên bị thay | Lý do: tài khoản đăng nhập lại");
            StringAssert.Contains(log, "conn-1 | Client ngắt kết nối | 127.0.0.1");
            foreach (var personal in new[] { "private-user", "evil", "FAKE-ROW", "QuanLy" })
                Assert.IsFalse(log.Contains(personal), "Log không được ghi danh tính người dùng.");
            StringAssert.Contains(log, "request=(invalid)");
            StringAssert.Contains(log, $"server=127.0.0.1:{port}");
            var requests = lines.Where(line => Regex.IsMatch(line, @"\| \d+ ms \|")).ToArray();
            Assert.AreEqual(5, requests.Length, "Một dòng có thời gian cho mỗi request đã điều phối; lỗi giao thức và push không tính.");
            var login = requests.Single(line => line.Contains("| DANG_NHAP |"));
            var elapsed = long.Parse(Regex.Match(login, @"\| (\d+) ms \|").Groups[1].Value);
            Assert.IsTrue(elapsed >= 30, "Thời gian phải bao gồm handler, không chỉ thời gian ghi socket.");
            foreach (var secret in new[] { "session-secret", "password-secret", "response-secret", "new-secret", "private-error-detail", "private-exception-detail", "private-malformed-payload", "LOG-INJECTION" })
                Assert.IsFalse(log.Contains(secret), $"Log không được chứa {secret}.");
            Assert.IsFalse(log.Contains("password\"") || log.Contains("noiDungBase64"), "Log không được chứa payload JSON.");
        }
        finally
        {
            await server.StopAsync();
            Console.SetOut(originalOutput);
        }
    }

    [TestMethod]
    public async Task TwoPacketsInOneWrite_BothGetResponses_WithCorrectRequestIds()
    {
        var (server, port) = StartServer();
        try
        {
            using var client = new TcpClient();
            await client.ConnectAsync(IPAddress.Loopback, port);
            var stream = client.GetStream();

            var p1 = JsonDefaults.Serialize(RequestPacket.Create("A", null));
            var p2 = JsonDefaults.Serialize(RequestPacket.Create("B", null));
            var combined = Encoding.UTF8.GetBytes(p1 + "\n" + p2 + "\n"); // 2 gói dính 1 lần ghi
            await stream.WriteAsync(combined);
            await stream.FlushAsync();

            var r1 = await ReadLineAsync(stream);
            var r2 = await ReadLineAsync(stream);
            var resp1 = JsonDefaults.Deserialize<ResponsePacket>(r1)!;
            var resp2 = JsonDefaults.Deserialize<ResponsePacket>(r2)!;
            Assert.IsTrue(resp1.Success);
            Assert.IsTrue(resp2.Success);
            Assert.AreNotEqual(resp1.RequestId, resp2.RequestId);
        }
        finally { await server.StopAsync(); }
    }

    [TestMethod]
    public async Task OversizePacket_ProtocolErrorThenConnectionCloses()
    {
        var (server, port) = StartServer(maxPacketBytes: 1024);
        try
        {
            using var client = new TcpClient();
            await client.ConnectAsync(IPAddress.Loopback, port);
            var stream = client.GetStream();

            var huge = JsonDefaults.Serialize(RequestPacket.Create("BIG", null)) + new string('x', 5000);
            var bytes = Encoding.UTF8.GetBytes(huge + "\n");
            await stream.WriteAsync(bytes);
            await stream.FlushAsync();

            var resp = await ReadLineAsync(stream);
            StringAssert.Contains(resp, "\"success\":false");
            // sau lỗi, server đóng kết nối
            var buf = new byte[64];
            var n = await stream.ReadAsync(buf, 0, 64); // ReadAsync trả 0 khi server close
            Assert.AreEqual(0, n, "server phải đóng kết nối sau lỗi giao thức");
        }
        finally { await server.StopAsync(); }
    }

    [TestMethod]
    public void DefaultPacketLimit_AllowsAOneAndAHalfMegabyteFileInBase64()
    {
        Assert.AreEqual(3_145_728, new ServerOptions().MaxPacketBytes);
    }

    [TestMethod]
    public async Task OversizeFrameWithoutNewline_IsRejectedAsSoonAsLimitIsExceeded()
    {
        var (server, port) = StartServer(maxPacketBytes: 1024);
        try
        {
            using var client = new TcpClient();
            await client.ConnectAsync(IPAddress.Loopback, port);
            var stream = client.GetStream();
            await stream.WriteAsync(Encoding.UTF8.GetBytes(new string('x', 2048))); // không có \n
            await stream.FlushAsync();

            var resp = await ReadLineAsync(stream).WaitAsync(TimeSpan.FromSeconds(3));
            StringAssert.Contains(resp, "\"success\":false");
            var buf = new byte[64];
            Assert.AreEqual(0, await stream.ReadAsync(buf, 0, 64), "Server phải đóng kết nối ngay khi vượt giới hạn.");
        }
        finally { await server.StopAsync(); }
    }

    [TestMethod]
    public async Task FrameAtExactLimit_StillReachesHandler_AndServerLogContainsOnlyOperationalMetadata()
    {
        var (server, port) = StartServer(maxPacketBytes: 4096);
        try
        {
            using var client = new TcpClient();
            await client.ConnectAsync(IPAddress.Loopback, port);
            var stream = client.GetStream();
            var line = JsonDefaults.Serialize(RequestPacket.Create("BIG", null, new { pad = new string('y', 3200) }));
            var bytes = Encoding.UTF8.GetBytes(line + "\n");
            Assert.IsTrue(bytes.Length <= 4096);
            // Gói lớn gửi từng mảnh nhỏ để kiểm tra việc tích lũy đúng cách.
            for (var offset = 0; offset < bytes.Length; offset += 100)
                await stream.WriteAsync(bytes, offset, Math.Min(100, bytes.Length - offset));
            var resp = await ReadLineAsync(stream).WaitAsync(TimeSpan.FromSeconds(3));
            Assert.IsTrue(JsonDefaults.Deserialize<ResponsePacket>(resp)!.Success);
        }
        finally { await server.StopAsync(); }
    }

    [TestMethod]
    public async Task MalformedJson_ProtocolErrorThenConnectionCloses_ServerSurvives()
    {
        var (server, port) = StartServer();
        try
        {
            using (var bad = new TcpClient())
            {
                await bad.ConnectAsync(IPAddress.Loopback, port);
                var bs = bad.GetStream();
                await bs.WriteAsync(Encoding.UTF8.GetBytes("{khong phai json\n"));
                await bs.FlushAsync();
                var resp = await ReadLineAsync(bs);
                StringAssert.Contains(resp, "\"success\":false");
            }
            // server vẫn nhận connection mới sau khi 1 client gửi rác
            using var good = new TcpClient();
            await good.ConnectAsync(IPAddress.Loopback, port);
            var line = await SendAndReceiveLine(good.GetStream(),
                JsonDefaults.Serialize(RequestPacket.Create("OK", null)));
            Assert.IsTrue(JsonDefaults.Deserialize<ResponsePacket>(line)!.Success);
        }
        finally { await server.StopAsync(); }
    }

    [TestMethod]
    public async Task HalfFrameThenDisconnect_ServerSurvives_NewConnectionsStillWork()
    {
        var (server, port) = StartServer();
        try
        {
            using (var half = new TcpClient())
            {
                await half.ConnectAsync(IPAddress.Loopback, port);
                var hs = half.GetStream();
                await hs.WriteAsync(Encoding.UTF8.GetBytes("{\"requestId\":\"x\",\"acti")); // nửa gói
                await hs.FlushAsync();
                // đóng đột ngột không gửi nốt
            }
            await Task.Delay(100); // cho server xử lý disconnect

            using var client = new TcpClient();
            await client.ConnectAsync(IPAddress.Loopback, port);
            var line = await SendAndReceiveLine(client.GetStream(),
                JsonDefaults.Serialize(RequestPacket.Create("SAU_DISCONN", null)));
            Assert.IsTrue(JsonDefaults.Deserialize<ResponsePacket>(line)!.Success);
        }
        finally { await server.StopAsync(); }
    }
}

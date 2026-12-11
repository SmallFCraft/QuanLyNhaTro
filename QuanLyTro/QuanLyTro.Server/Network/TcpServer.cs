using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Network;

public sealed record ClientContext(string ConnectionId);
public sealed record ServerMonitorSnapshot(DateTimeOffset KhoiDongLuc, int CongTcp, string IpLan, int SoKetNoi);

// Log chỉ dùng giá trị server sinh ra (mã kết nối, tên action trong danh mục) hoặc hằng số.
public static class ServerLog
{
    private static readonly object FileLock = new();
    private static int _fileFailureReported;

    public static string LogDirectory =>
        Environment.GetEnvironmentVariable("QUANLYTRO_LOG_DIR") is { Length: > 0 } dir
            ? dir
            : Path.Combine(AppContext.BaseDirectory, "logs");

    public static void Write(string level, string message) => WriteAt(level, message, DateTime.Now);

    // Thời điểm tách riêng để kiểm tra tệp log xác định được (đóng gói, không phải API public).
    public static void WriteAt(string level, string message, DateTime at)
    {
        // ERROR ra stderr để script/terminal bắt được lỗi khởi động; INFO/WARN ra stdout.
        var line = $"{at:HH:mm:ss} {level,-5} {message}";
        if (level == "ERROR") Console.Error.WriteLine(line);
        else Console.WriteLine(line);
        WriteFile(level, message, at);
    }

    // Tệp nhật ký theo ngày; lỗi ghi tệp không bao giờ được làm hỏng kết nối TCP, chỉ báo một lần ra stderr.
    private static void WriteFile(string level, string message, DateTime at)
    {
        try
        {
            lock (FileLock)
            {
                Directory.CreateDirectory(LogDirectory);
                File.AppendAllText(
                    Path.Combine(LogDirectory, $"server-{at:yyyy-MM-dd}.log"),
                    $"{at:yyyy-MM-dd HH:mm:ss.fff} {level,-5} {message}{Environment.NewLine}",
                    new UTF8Encoding(false));
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            if (Interlocked.Exchange(ref _fileFailureReported, 1) == 0)
                Console.Error.WriteLine($"Không ghi được nhật ký vào {LogDirectory}: {ex.GetType().Name}. Nhật ký vẫn in ra màn hình.");
        }
    }
}

/// <summary>
/// TCP server đa client bất đồng bộ. Framing: mỗi JSON object là một dòng kết thúc \n.
/// Ghi socket đồng bộ qua SemaphoreSlim để nhiều response song song không trộn gói.
/// </summary>
public sealed class TcpServer
{
    private readonly ServerOptions _opts;
    private readonly Func<RequestPacket, ClientContext, Task<ResponsePacket>> _handler;
    private readonly SessionStore? _sessions;
    private TcpListener? _listener;
    private readonly List<ClientConnection> _clients = new();
    private readonly SemaphoreSlim _clientsLock = new(1, 1);
    private int _connectionSeq;
    private DateTimeOffset? _startedAt;
    private int _boundPort;

    public TcpServer(ServerOptions opts, Func<RequestPacket, ClientContext, Task<ResponsePacket>> handler,
        SessionStore? sessions = null)
    {
        _opts = opts;
        _handler = handler;
        _sessions = sessions;
    }

    public async Task StartAsync(CancellationToken ct)
    {
        _listener = new TcpListener(IPAddress.Any, _opts.TcpPort);
        _listener.Start();
        _boundPort = ((IPEndPoint)_listener.LocalEndpoint).Port;
        _startedAt = DateTimeOffset.Now;
        ServerLog.Write("INFO", $"TCP sẵn sàng | {_listener.LocalEndpoint}");
        _ = AcceptLoopAsync(ct);
        await Task.CompletedTask;
    }

    public async Task<ServerMonitorSnapshot?> MonitorAsync(string lanIp)
    {
        await _clientsLock.WaitAsync();
        try { return _startedAt is { } started ? new(started, _boundPort, lanIp, _clients.Count) : null; }
        finally { _clientsLock.Release(); }
    }

    public async Task StopAsync()
    {
        _listener?.Stop();
        await _clientsLock.WaitAsync();
        try
        {
            _startedAt = null;
            foreach (var c in _clients) c.Dispose();
            _clients.Clear();
        }
        finally { _clientsLock.Release(); }
    }

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient tcp;
            try { tcp = await _listener!.AcceptTcpClientAsync(ct); }
            catch (ObjectDisposedException) { break; }
            catch (SocketException) { break; }

            var conn = new ClientConnection(tcp, _opts, _handler, Interlocked.Increment(ref _connectionSeq), _sessions);
            await _clientsLock.WaitAsync(ct);
            try { _clients.Add(conn); }
            finally { _clientsLock.Release(); }
            _ = conn.RunAsync(ct).ContinueWith(async _ =>
            {
                await _clientsLock.WaitAsync();
                try { _clients.Remove(conn); }
                finally { _clientsLock.Release(); }
                conn.Dispose();
            });
        }
    }
}

/// <summary>Một kết nối client: đọc buffer tích lũy, tách dòng, dispatch, ghi response khóa ghi.</summary>
public sealed class ClientConnection : IDisposable
{
    private readonly TcpClient _tcp;
    private readonly ServerOptions _opts;
    private readonly Func<RequestPacket, ClientContext, Task<ResponsePacket>> _handler;
    private readonly ClientContext _ctx;
    private readonly SessionStore? _sessions;
    private readonly RequestRouter? _router;
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private readonly string _remoteAddress;
    private readonly string _remoteEndpoint;
    private readonly string _listenerEndpoint;
    private NetworkStream? _stream;
    private string? _sessionToken;

    internal ClientConnection(TcpClient tcp, ServerOptions opts,
        Func<RequestPacket, ClientContext, Task<ResponsePacket>> handler, int connId, SessionStore? sessions)
    {
        _tcp = tcp;
        _opts = opts;
        _handler = handler;
        _ctx = new ClientContext($"conn-{connId}");
        _sessions = sessions;
        _router = handler.Target as RequestRouter;
        if (_router is not null) _router.DataChanged += OnDataChanged;
        _stream = tcp.GetStream();
        _remoteAddress = SafeAddress(tcp.Client.RemoteEndPoint);
        _remoteEndpoint = SafeEndpoint(tcp.Client.RemoteEndPoint);
        _listenerEndpoint = SafeEndpoint(tcp.Client.LocalEndPoint);
        if (sessions is not null) sessions.SessionReplaced += OnSessionReplaced;
        ServerLog.Write("INFO", $"{_ctx.ConnectionId} | Client kết nối | {_remoteAddress}");
    }

    private void OnDataChanged(RequestRouter.TableChange change)
    {
        var token = Volatile.Read(ref _sessionToken);
        if (token is not null && _router is not null && _stream is { } stream)
            _ = SendDataChangedAsync(stream, token, change);
    }

    private async Task SendDataChangedAsync(NetworkStream stream, string token, RequestRouter.TableChange change)
    {
        try
        {
            var payload = await _router!.ChangeForAsync(token, change, false);
            if (payload is null) return;
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            await _writeLock.WaitAsync(timeout.Token);
            try
            {
                if (!ReferenceEquals(stream, _stream) || token != Volatile.Read(ref _sessionToken) ||
                    _sessions is null || await _sessions.GetAsync(token) is null) return;
                await stream.WriteAsync(Encoding.UTF8.GetBytes(payload + "\n"), timeout.Token);
            }
            finally { _writeLock.Release(); }
        }
        catch (Exception) { /* The visible-table fallback retries after disconnect or database failure. */ }
    }

    private void OnSessionReplaced(SessionInfo session)
    {
        if (session.Token == Volatile.Read(ref _sessionToken))
            _ = NotifySessionReplacedAsync(session.Token);
    }

    private async Task NotifySessionReplacedAsync(string token)
    {
        var stream = _stream;
        if (stream is null) return;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            await WriteResponseAsync(stream, ResponsePacket.InvalidSession("") with { Data = token }, timeout.Token);
            ServerLog.Write("WARN", $"{_ctx.ConnectionId} | Phiên bị thay | Lý do: tài khoản đăng nhập lại");
        }
        catch (IOException) { }
        catch (ObjectDisposedException) { }
        catch (OperationCanceledException) { }
        catch (SocketException) { }
    }

    internal async Task RunAsync(CancellationToken ct)
    {
        var buffer = new MemoryStream();
        var readBuf = new byte[8192];
        var stream = _stream!;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                var n = await stream.ReadAsync(readBuf, ct);
                if (n == 0) break; // client đóng kết nối

                buffer.Write(readBuf, 0, n);
                buffer.Position = 0;
                await ProcessBufferedLines(buffer, stream, ct);
                if (_stream is null) return; // lỗi giao thức: đã từ chối và đóng kết nối
            }
        }
        catch (IOException) { /* disconnect giữa chừng */ }
        catch (ObjectDisposedException) { }
        catch (OperationCanceledException) { }
        finally
        {
            ServerLog.Write("INFO", $"{_ctx.ConnectionId} | Client ngắt kết nối | {_remoteAddress}");
        }
    }

    private async Task ProcessBufferedLines(MemoryStream buffer, NetworkStream stream, CancellationToken ct)
    {
        // Tách các dòng hoàn chỉnh trong buffer; giữ phần chưa kết thúc cho lần đọc sau.
        var bytes = buffer.ToArray();
        buffer.SetLength(0);
        var start = 0;
        for (var i = 0; i < bytes.Length; i++)
        {
            if (bytes[i] != (byte)'\n') continue;
            var lineLen = i - start;
            if (lineLen > 0)
                await HandleFrame(bytes, start, lineLen, stream);
            else
                await RejectProtocolError(stream, "Empty line.");
            if (_stream is null) return;
            start = i + 1;
        }
        // Phần chưa kết thúc đã vượt giới hạn: từ chối ngay, không chờ \n (chặn gói tin vô hạn).
        var pending = bytes.Length - start;
        if (pending > _opts.MaxPacketBytes)
        {
            await RejectProtocolError(stream, $"Packet vượt giới hạn {_opts.MaxPacketBytes} bytes.", pending);
            CloseConnection();
            return;
        }
        buffer.Write(bytes, start, pending); // phần nửa gói còn lại
        buffer.Position = buffer.Length;
    }

    private async Task RejectProtocolError(NetworkStream stream, string message, long receivedBytes = 0)
    {
        await WriteResponseAsync(stream, ResponsePacket.Fail(Guid.NewGuid().ToString("N"), message), CancellationToken.None);
        ServerLog.Write("WARN", $"{_ctx.ConnectionId} | {SafeAction(null)} | Thất bại | bytes={receivedBytes} | {Link()}");
    }

    private void CloseConnection()
    {
        _stream = null;
        try { _tcp.Close(); } catch { }
    }

    // Chỉ metadata socket do server quan sát; không lấy gì từ gói tin trừ action trong danh mục.
    private string Link() => $"client={_remoteEndpoint} | server={_listenerEndpoint}";

    private async Task HandleFrame(byte[] bytes, int offset, int length, NetworkStream stream)
    {
        if (length > _opts.MaxPacketBytes)
        {
            await RejectProtocolError(stream, $"Packet vượt giới hạn {_opts.MaxPacketBytes} bytes.", length);
            CloseConnection();
            return;
        }

        var line = Encoding.UTF8.GetString(bytes, offset, length);
        RequestPacket packet;
        try
        {
            packet = JsonDefaults.Deserialize<RequestPacket>(line)
                     ?? throw new InvalidOperationException();
        }
        catch
        {
            await RejectProtocolError(stream, "Packet không phải JSON hợp lệ.", length);
            CloseConnection();
            return;
        }
        var action = SafeAction(packet.Action);

        // One valid JSON frame represents one real client TCP request. Log only after its handler
        // completes; UI tab navigation is not an audit event unless it sends a real request.
        // Xử lý song song; response vẫn ghi qua _writeLock đúng requestId
        var started = Stopwatch.GetTimestamp();
        _ = Task.Run(async () =>
        {
            ResponsePacket resp;
            string? loginToken = null;
            try
            {
                if (_sessions is not null && packet.Token is not null &&
                    await _sessions.GetAsync(packet.Token) is not null)
                    Interlocked.CompareExchange(ref _sessionToken, packet.Token, null);
                resp = await _handler(packet, _ctx);
                if (_sessions is not null && packet.Action == ActionNames.DANG_NHAP && resp.Success)
                {
                    var data = System.Text.Json.JsonSerializer.SerializeToElement(resp.Data, JsonDefaults.Options);
                    loginToken = data.GetProperty("token").GetString();
                    Volatile.Write(ref _sessionToken, loginToken);
                }
                else if (packet.Action == ActionNames.DANG_XUAT && resp.Success)
                    Interlocked.CompareExchange(ref _sessionToken, null, packet.Token);
            }
            catch (Exception ex) { resp = ResponsePacket.Fail(packet.RequestId, ex.Message); }
            var s = _stream;
            if (s is not null)
            {
                await WriteResponseAsync(s, resp, CancellationToken.None);
                ServerLog.Write(resp.Success ? "INFO" : "WARN",
                    $"{_ctx.ConnectionId} | {action} | {Outcome(resp)} | {Stopwatch.GetElapsedTime(started).TotalMilliseconds:F0} ms | request={SafeRequestId(packet.RequestId)} | bytes={length} | {Link()}");
            }
            // Token của request này không bị lần đăng nhập sau trên cùng kết nối ghi đè.
            if (_sessions is not null && resp.Success && loginToken is not null &&
                await _sessions.GetAsync(loginToken) is null)
                await NotifySessionReplacedAsync(loginToken);
        });
    }

    private async Task WriteResponseAsync(NetworkStream stream, ResponsePacket resp, CancellationToken ct)
    {
        var bytes = Encoding.UTF8.GetBytes(JsonDefaults.Serialize(resp) + "\n");
        await _writeLock.WaitAsync(ct);
        try
        {
            await stream.WriteAsync(bytes, ct);
            await stream.FlushAsync(ct);
        }
        finally { _writeLock.Release(); }
    }

    private static string Outcome(ResponsePacket resp) =>
        resp.Success ? "OK" : resp.SessionInvalid ? "Phiên không hợp lệ" : "Thất bại";

    private static string SafeRequestId(string? value) =>
        Guid.TryParse(value, out var id) ? id.ToString("N") : "(invalid)";

    private static string SafeAction(string? value) =>
        value is not null && DefaultPermissions.AllActionNames.Contains(value) ? value : "(không xác định)";

    private static string SafeAddress(EndPoint? endpoint) => endpoint is IPEndPoint ip ? ip.Address.ToString() : "(không xác định)";

    private static string SafeEndpoint(EndPoint? endpoint) => endpoint is IPEndPoint ip ? ip.ToString() : "(không xác định)";

    public void Dispose()
    {
        if (_sessions is not null) _sessions.SessionReplaced -= OnSessionReplaced;
        if (_router is not null) _router.DataChanged -= OnDataChanged;
        _stream = null;
        try { _tcp.Close(); } catch { }
    }
}

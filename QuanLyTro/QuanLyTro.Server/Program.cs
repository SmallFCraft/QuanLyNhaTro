using System.Net;
using System.Net.Sockets;
using System.Text;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server;

public static class Program
{
    [STAThread]
    public static int Main(string[] args)
    {
        if (args.Contains("--headless")) return RunAsync(CancellationToken.None).GetAwaiter().GetResult();
        ApplicationConfiguration.Initialize();
        Application.Run(new AdministratorForm());
        return 0;
    }

    public static async Task<int> RunAsync(CancellationToken stop, Action<Database, RequestRouter>? ready = null)
    {
        try { Console.OutputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false); }
        catch (IOException) { /* WinExe không có console; nhật ký tệp vẫn dùng UTF-8. */ }
        var smtp = SmtpOptions.FromEnvironment(EnvFile.Load(AppContext.BaseDirectory));
        var opts = ServerOptions.FromEnvironment();
        var lanIp = GetLocalIpv4();
        ServerLog.Write("INFO", $"Server IP LAN: {lanIp}");

        // Phân tích trước khi mở kết nối: sai tuỳ chọn thì báo gọn, không in stack trace hay giá trị trong chuỗi.
        try { _ = new MySqlConnector.MySqlConnectionStringBuilder(opts.ConnectionString); }
        catch (ArgumentException)
        {
            ServerLog.Write("ERROR", "QUANLYTRO_CONN không hợp lệ. Server chưa khởi động.");
            ServerLog.Write("ERROR", "Kiểm tra tên và giá trị các tuỳ chọn trong QUANLYTRO_CONN (ví dụ Server, Port, Database, Uid, Pwd), rồi chạy lại server.");
            return 1;
        }

        var db = new Database(opts.ConnectionString);
        // Cấu hình gửi email: bản lưu trong CSDL (nếu có) ghi đè .env; đọc sau khi schema sẵn sàng.
        var emailSettings = new EmailSettingsService(smtp);
        try
        {
            await EnsureDatabaseExistsAsync(opts.ConnectionString);
            ServerLog.Write("INFO", "Khởi tạo schema...");
            await new SchemaInitializer(db).InitializeAsync();
            ServerLog.Write("INFO", "Schema OK.");
            await SeedDemoAsync(db);
            await emailSettings.LoadAsync(db);
        }
        catch (Exception ex) when (ex is SocketException or MySqlConnector.MySqlException { ErrorCode: MySqlConnector.MySqlErrorCode.UnableToConnectToHost })
        {
            ServerLog.Write("ERROR", "Không thể kết nối MySQL. Server chưa khởi động.");
            ServerLog.Write("ERROR", "Hãy bật MySQL, kiểm tra địa chỉ và cổng trong QUANLYTRO_CONN (mặc định localhost:3306), rồi chạy lại server.");
            return 1;
        }
        catch (MySqlConnector.MySqlException ex)
        {
            ServerLog.Write("ERROR", $"MySQL báo lỗi {ex.Number} khi khởi tạo cơ sở dữ liệu. Server chưa khởi động.");
            return 1;
        }

        var sessions = new SessionStore();
        var siteRepo = new SiteRepository(db);
        var roomRepo = new RoomRepository(db);
        var tenantRepo = new TenantRepository(db);
        var sender = new SmtpEmailSender(() => emailSettings.Current);
        await using var emailQueue = new EmailQueue(sender);
        var emailVerification = new EmailVerification(sender);
        var router = new RequestRouter(db, sessions, siteRepo, roomRepo, tenantRepo, emailVerification, emailQueue, emailSettings: emailSettings);

        var server = new TcpServer(opts, router.HandleAsync, sessions);
        await server.StartAsync(stop);
        router.MonitorSnapshot = () => server.MonitorAsync(lanIp);
        ready?.Invoke(db, router);

        // Đối soát SePay mỗi phút: giao dịch chuyển khoản được tự ghi nhận, không cần bấm tay.
        using var doiSoatCts = new CancellationTokenSource();
        _ = Task.Run(async () =>
        {
            using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
            try
            {
                while (await timer.WaitForNextTickAsync(doiSoatCts.Token))
                {
                    try { await router.DoiSoatTuDongAsync(); }
                    catch (Exception ex) { ServerLog.Write("ERROR", $"Đối soát SePay lỗi: {ex.Message}"); }
                }
            }
            catch (OperationCanceledException) { }
        });

        var exit = new TaskCompletionSource();
        ConsoleCancelEventHandler cancel = (_, e) => { e.Cancel = true; exit.TrySetResult(); };
        Console.CancelKeyPress += cancel;
        using var registration = stop.Register(() => exit.TrySetResult());
        try { await exit.Task; }
        finally
        {
            Console.CancelKeyPress -= cancel;
            doiSoatCts.Cancel();
            await server.StopAsync();
        }
        return 0;
    }

    private static string GetLocalIpv4()
    {
        try
        {
            var addresses = Dns.GetHostEntry(Dns.GetHostName()).AddressList;
            return addresses.FirstOrDefault(a => a.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork && !IPAddress.IsLoopback(a))?.ToString()
                ?? "127.0.0.1";
        }
        catch (SocketException)
        {
            return "127.0.0.1";
        }
    }

    /// <summary>Tạo database nếu chưa có (dev bootstrap); không dùng cho DB test.</summary>
    private static async Task EnsureDatabaseExistsAsync(string connectionString)
    {
        var builder = new MySqlConnector.MySqlConnectionStringBuilder(connectionString);
        var dbName = builder.Database;
        builder.Database = "";
        await using var conn = new MySqlConnector.MySqlConnection(builder.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"CREATE DATABASE IF NOT EXISTS `{dbName}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci";
        await cmd.ExecuteNonQueryAsync();
    }

    /// <summary>Gieo tài khoản demo khi DB dev rỗng (chỉ chạy lần đầu).</summary>
    private static async Task SeedDemoAsync(Database db)
    {
        var count = await db.ScalarT<int>("SELECT COUNT(*) FROM tai_khoan");
        if (count > 0) return;
        ServerLog.Write("INFO", "DB trống — gieo tài khoản demo...");
        foreach (var (user, pass, role) in new[]
        {
            ("chutro", "chutro", "ChuTro"), ("quanly", "quanly", "QuanLy"),
            ("letan", "letan", "LeTan"), ("nhanvien", "nhanvien", "NhanVien"),
            ("congan", "congan", "CongAn"),
        })
        {
            await db.ExecuteAsync(
                "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES (@u, @h, @n, @v)",
                new { u = user, h = PasswordHasher.Hash(pass), n = user, v = role });
        }
        const string kt = "100000000001";
        await db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES (@u, @h, @n, 'KhachThue')",
            new { u = kt, h = PasswordHasher.Hash(kt), n = "Khach Thue Demo" });
        await db.ExecuteAsync(
            "INSERT INTO ho_so_khach_thue (tai_khoan_id, cccd, ngay_sinh, so_dien_thoai, que_quan) SELECT id, @u, '2000-01-01', '0900000001', 'Da Nang' FROM tai_khoan WHERE ten_dang_nhap = @u",
            new { u = kt });
        ServerLog.Write("INFO", "Seed demo OK: 6 tài khoản demo.");
    }
}

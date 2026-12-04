using System.Net;
using System.Net.Sockets;
using System.Text;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server;

public static class Program
{
    public static async Task Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
        var opts = ServerOptions.FromEnvironment();
        Console.WriteLine($"QuanLyTro Server — TCP {opts.DisplayEndpoint} | packet {opts.MaxPacketBytes} bytes");
        Console.WriteLine($"Server IP LAN: {GetLocalIpv4()}");

        var db = new Database(opts.ConnectionString);
        await EnsureDatabaseExistsAsync(opts.ConnectionString);
        Console.WriteLine("Khoi tao schema...");
        await new SchemaInitializer(db).InitializeAsync();
        Console.WriteLine("Schema OK.");

        var sessions = new SessionStore();
        var siteRepo = new SiteRepository(db);
        var roomRepo = new RoomRepository(db);
        var tenantRepo = new TenantRepository(db);
        var router = new RequestRouter(db, sessions, siteRepo, roomRepo, tenantRepo);
        await SeedDemoAsync(db);

        var server = new TcpServer(opts, router.HandleAsync, sessions);
        await server.StartAsync(CancellationToken.None);
        Console.WriteLine($"Server dang lang nghe tai {opts.DisplayEndpoint}. Nhan Ctrl+C de tat.");

        var exit = new TaskCompletionSource();
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; exit.TrySetResult(); };
        await exit.Task;
        await server.StopAsync();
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
        Console.WriteLine("DB trong — gieo tai khoan demo...");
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
        Console.WriteLine("Seed demo OK: chutro|chutro, quanly|quanly, letan|letan, nhanvien|nhanvien, congan|congan, 100000000001|100000000001");
    }
}

using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using MySqlConnector;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests.E2E;

/// <summary>
/// Server thật chạy trong tiến trình test (có TCP thật và kênh cửa sổ server): cờ "xác thực email khi đăng ký"
/// có hiệu lực ngay và sống qua khởi động lại; bản lưu SMTP có hiệu lực ngay — chứng minh bằng một listener vô hại,
/// không bao giờ gọi máy chủ SMTP thật của máy dev.
/// </summary>
[TestClass, DoNotParallelize]
public sealed class XacThucEmailTcpE2ETests
{
    private const string AdminUser = "e2e-admin";
    private const string AdminPassword = "E2e-Paper-Password-Only-1!";
    private const string SendFailure = "Không thể gửi email xác minh lúc này. Vui lòng thử lại sau.";
    private const string CodeRequired = "Vui lòng xác minh email trước khi đăng ký.";

    private static readonly string[] SmtpKeys = new[] { "HOST", "PORT", "USER", "PASS", "FROM", "FROM_NAME" }
        .Select(k => "QUANLYTRO_SMTP_" + k).ToArray();

    [TestMethod]
    public async Task RealServer_FlagOff_RegistrationWithoutCode_LiveSmtpAndPersistence()
    {
        // An toàn với SMTP của máy dev: EnvFile.Load đọc .env ở gốc repo kể cả khi server chạy từ thư mục bin của test.
        // Biến môi trường thắng .env; " " sau khi cắt khoảng trắng là "chưa cấu hình". Không in giá trị nào ra.
        var saved = SmtpKeys.Concat(new[] { "QUANLYTRO_CONN", "QUANLYTRO_PORT" }).ToDictionary(k => k, Environment.GetEnvironmentVariable);
        var savedEncoding = Console.OutputEncoding;
        var savedOutput = Console.Out;
        try
        {
            foreach (var key in SmtpKeys) Environment.SetEnvironmentVariable(key, " ");
            await using var isolated = new IsolatedTestDb();
            await isolated.InitializeAsync(); // không gọi SchemaInitializer: để server tự tạo schema như lúc chạy thật
            var schema = await isolated.Db.ScalarT<string>("SELECT DATABASE()");
            StringAssert.StartsWith(schema!, "quanly_nhatro_test_flow_");
            var connection = new MySqlConnectionStringBuilder(TestDb.ConnectionString) { Database = schema, Pooling = false }.ConnectionString;
            var smtpPort = FreePort();
            string staleToken;

            // ---- Server thứ nhất ----
            await using (var first = await StartServerAsync(connection, FreePort()))
            {
                Assert.IsTrue(await FlagAsync(first.Port), "Mặc định là bật xác thực");

                // Chốt an toàn: chứng minh server này đang dùng cấu hình TRỐNG (không phải SMTP trong .env) trước khi xin mã.
                await new AdministratorSetup(first.Db).CreateAsync(AdminUser, AdminPassword, AdminPassword);
                var token = staleToken = await LoginAsync(first);
                var blank = Data(await ServerConsoleAsync(first, ActionNames.CAU_HINH_EMAIL_LAY, token));
                Assert.IsFalse(blank.GetProperty("daLuu").GetBoolean());
                Assert.IsFalse(blank.GetProperty("dangHoatDong").GetBoolean(), "Server phải dùng cấu hình trống");
                Assert.AreEqual("", blank.GetProperty("host").GetString());
                Assert.AreEqual("", blank.GetProperty("nguoiDung").GetString());
                Assert.IsTrue(blank.GetProperty("xacThucEmail").GetBoolean());

                // 2. Chưa cấu hình: sender bỏ lỗi trước khi mở kết nối.
                var unsent = await SendAsync(first.Port, ActionNames.KHACH_THUE_GUI_MA_EMAIL, null, new { email = "e2e-unsent@example.com" });
                Assert.IsFalse(unsent.Success);
                Assert.AreEqual(SendFailure, unsent.Message);

                // 3. Bật: vẫn phải có mã; thiếu email vẫn bị từ chối.
                Assert.AreEqual(CodeRequired, (await SendAsync(first.Port, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "e2e-on-first@example.com"))).Message);
                Assert.IsFalse((await SendAsync(first.Port, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, null))).Success, "Email vẫn bắt buộc");
                Assert.AreEqual(0, await first.Db.ScalarT<int>("SELECT COUNT(*) FROM ho_so_khach_thue WHERE email IS NOT NULL"));

                // 4. Dữ liệu nền, một lịch đặt chưa có chủ, và bản lưu SMTP vô hại trỏ về máy này.
                var khu = await first.Db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro, dia_chi) VALUES ('Khu E2E', 'Da Nang')");
                var phong = await first.Db.ExecuteAsync(
                    "INSERT INTO phong (khu_tro_id, so_phong, gia_thue, so_nguoi_toi_da) VALUES (@k, 'E101', 2500000, 2)", new { k = khu });
                await new DatLichRepository(first.Db).CreateBookingAsync(phong, "Test", "0901000001", DateTime.Now.AddDays(1), email: "Bind-E2E@example.com");
                var savedSmtp = Data(await ServerConsoleAsync(first, ActionNames.CAU_HINH_EMAIL_LUU, token, new
                {
                    host = "127.0.0.1", port = smtpPort, nguoiDung = "e2e@example.invalid", matKhau = "e2e-only", diaChiGui = "e2e@example.invalid",
                }));
                Assert.IsTrue(savedSmtp.GetProperty("daLuu").GetBoolean());
                Assert.IsTrue(savedSmtp.GetProperty("dangHoatDong").GetBoolean());

                // 5. Có hiệu lực ngay, không khởi động lại. Listener giữ mở tới hết vòng đời của server thứ nhất:
                // mọi kết nối tới cổng đã lưu đều được nhận, đóng ngay và đếm — không để một lời kết nối treo sót lại
                // rồi hoàn tất sau này trên listener của bước 9.
                using var smtp = new TcpListener(IPAddress.Loopback, smtpPort);
                smtp.Start();
                var connections = 0;
                var accountReady = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                var closing = Task.Run(async () =>
                {
                    try
                    {
                        while (true)
                        {
                            using var client = await smtp.AcceptTcpClientAsync();
                            if (Interlocked.Increment(ref connections) == 2) accountReady.TrySetResult();
                        }
                    }
                    catch (Exception ex) when (ex is SocketException or ObjectDisposedException or InvalidOperationException) { }
                });
                var sent = await SendAsync(first.Port, ActionNames.KHACH_THUE_GUI_MA_EMAIL, null, new { email = "e2e-live@example.com" }, timeoutSeconds: 20);
                Assert.IsFalse(sent.Success);
                Assert.AreEqual(SendFailure, sent.Message);
                Assert.IsTrue(connections >= 1, "Phải có đúng một kết nối tới cổng đã lưu");

                // 6. Tắt: đăng ký không cần mã, vẫn gắn được lịch đặt cùng email.
                var off = Data(await ServerConsoleAsync(first, ActionNames.CAU_HINH_EMAIL_XAC_THUC, token, new { bat = false }));
                Assert.IsFalse(off.GetProperty("xacThucEmail").GetBoolean());
                Assert.IsFalse(await FlagAsync(first.Port));
                var registered = await SendAsync(first.Port, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "e2e-off@example.com"));
                Assert.IsTrue(registered.Success, registered.Message);
                var bound = await SendAsync(first.Port, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(2, "Bind-E2E@example.com"));
                Assert.IsTrue(bound.Success, bound.Message);
                Assert.AreEqual(1, Data(bound).GetProperty("soLichDaGan").GetInt32());
                // Thư "tài khoản sẵn sàng" của hàng đợi nền cũng phải đi tới cổng đã lưu.
                await accountReady.Task.WaitAsync(TimeSpan.FromSeconds(10));

                // 7. Bật lại: không mã thì bị từ chối lại.
                var on = Data(await ServerConsoleAsync(first, ActionNames.CAU_HINH_EMAIL_XAC_THUC, token, new { bat = true }));
                Assert.IsTrue(on.GetProperty("xacThucEmail").GetBoolean());
                Assert.IsTrue(await FlagAsync(first.Port));
                var denied = await SendAsync(first.Port, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(3, "e2e-on@example.com"));
                Assert.IsFalse(denied.Success);
                Assert.AreEqual(CodeRequired, denied.Message);

                // 8. Tắt lần nữa rồi dừng server; khởi động lại trên cùng CSDL ở dưới.
                await ServerConsoleAsync(first, ActionNames.CAU_HINH_EMAIL_XAC_THUC, token, new { bat = false });
                smtp.Stop();
                await closing;
                Assert.AreEqual(2, Volatile.Read(ref connections), "Đúng hai thư chạm tới máy chủ đã lưu: mã xác minh và tài khoản sẵn sàng");
                Assert.AreEqual(0, await first.StopAsync(), "Server phải dừng sạch");
            }

            // ---- Server thứ hai: cùng CSDL, cổng khác ----
            await using (var second = await StartServerAsync(connection, FreePort()))
            {
                Assert.IsFalse(await FlagAsync(second.Port), "Cờ đã lưu phải sống qua khởi động lại");
                var stale = await ServerConsoleAsync(second, ActionNames.CAU_HINH_EMAIL_LAY, staleToken);
                Assert.IsTrue(stale.SessionInvalid, "Phiên Administrator không sống qua khởi động lại");
                var token2 = await LoginAsync(second);

                // 9. Xoá bản lưu: về .env (ở đây là cấu hình trống), không còn kết nối tới máy chủ đã lưu.
                var deleted = Data(await ServerConsoleAsync(second, ActionNames.CAU_HINH_EMAIL_XOA, token2));
                Assert.IsFalse(deleted.GetProperty("daLuu").GetBoolean());
                Assert.IsFalse(deleted.GetProperty("dangHoatDong").GetBoolean());
                Assert.IsFalse(deleted.GetProperty("xacThucEmail").GetBoolean(), "Xoá cấu hình SMTP không được đổi cờ xác thực");
                using (var smtp = new TcpListener(IPAddress.Loopback, smtpPort))
                {
                    smtp.Start();
                    var accepted = smtp.AcceptTcpClientAsync();
                    var afterDelete = await SendAsync(second.Port, ActionNames.KHACH_THUE_GUI_MA_EMAIL, null, new { email = "e2e-after-delete@example.com" });
                    Assert.IsFalse(afterDelete.Success);
                    Assert.AreEqual(SendFailure, afterDelete.Message);
                    await Task.Delay(1000);
                    try { await accepted.WaitAsync(TimeSpan.FromMilliseconds(200)); Assert.Fail("Vẫn còn kết nối tới máy chủ đã xoá"); }
                    catch (TimeoutException) { }
                    smtp.Stop();
                }
                Assert.AreEqual(0, await second.StopAsync(), "Server thứ hai phải dừng sạch");
            }
        }
        finally
        {
            foreach (var pair in saved) Environment.SetEnvironmentVariable(pair.Key, pair.Value);
            Console.SetOut(savedOutput);
            Console.OutputEncoding = savedEncoding;
        }
    }

    private static async Task<RunningServer> StartServerAsync(string connectionString, int port)
    {
        var ready = new TaskCompletionSource<(Database Db, RequestRouter Router)>(TaskCreationOptions.RunContinuationsAsynchronously);
        var stop = new CancellationTokenSource();
        Environment.SetEnvironmentVariable("QUANLYTRO_CONN", connectionString);
        Environment.SetEnvironmentVariable("QUANLYTRO_PORT", port.ToString());
        var run = QuanLyTro.Server.Program.RunAsync(stop.Token, (db, router) => ready.TrySetResult((db, router)));
        var finished = await Task.WhenAny(ready.Task, run).WaitAsync(TimeSpan.FromSeconds(90));
        Assert.AreSame(ready.Task, finished, "Server kết thúc trước khi mở TCP.");
        var bound = await ready.Task;
        return new RunningServer { Stop = stop, Run = run, Db = bound.Db, Router = bound.Router, Port = port };
    }

    private static async Task<ResponsePacket> SendAsync(int port, string action, string? token, object? data, int timeoutSeconds = 5)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(timeoutSeconds));
        using var client = new TcpClient();
        await client.ConnectAsync(IPAddress.Loopback, port, timeout.Token);
        var packet = RequestPacket.Create(action, token, data);
        await client.GetStream().WriteAsync(Encoding.UTF8.GetBytes(JsonDefaults.Serialize(packet) + "\n"), timeout.Token);
        using var reader = new StreamReader(client.GetStream(), Encoding.UTF8);
        var line = await reader.ReadLineAsync(timeout.Token);
        Assert.IsNotNull(line, action + ": kết nối đóng trước phản hồi.");
        var response = JsonDefaults.Deserialize<ResponsePacket>(line)!;
        Assert.AreEqual(packet.RequestId, response.RequestId, action);
        return response;
    }

    // Kênh cửa sổ server: chỉ Administrator, không đi qua socket.
    private static Task<ResponsePacket> ServerConsoleAsync(RunningServer server, string action, string? token, object? data = null) =>
        server.Router.HandleConsoleAsync(RequestPacket.Create(action, token, data));

    private static async Task<string> LoginAsync(RunningServer server)
    {
        var response = await ServerConsoleAsync(server, ActionNames.DANG_NHAP, null, new { tenDangNhap = AdminUser, matKhau = AdminPassword });
        Assert.IsTrue(response.Success, "Administrator đăng nhập qua cửa sổ server thất bại: " + response.Message);
        return Data(response).GetProperty("token").GetString()!;
    }

    private static async Task<bool> FlagAsync(int port)
    {
        var response = await SendAsync(port, ActionNames.KHACH_THUE_DANG_KY_TRANG_THAI, null, null);
        Assert.IsTrue(response.Success, response.Message);
        return Data(response).GetProperty("xacThucEmail").GetBoolean();
    }

    private static JsonElement Data(ResponsePacket response) => JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options);

    private static object DangKy(int i, string? email)
    {
        var ten = (200000000000L + i).ToString(CultureInfo.InvariantCulture);
        return new
        {
            tenDangNhap = ten, matKhau = "mk123456", hoTen = "Khach E2E", cccd = ten,
            ngaySinh = "2000-01-01", soDienThoai = "0901234567", queQuan = "Test", email,
        };
    }

    private static int FreePort()
    {
        using var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        socket.Bind(new IPEndPoint(IPAddress.Loopback, 0));
        return ((IPEndPoint)socket.LocalEndPoint!).Port;
    }

    private sealed class RunningServer : IAsyncDisposable
    {
        public required CancellationTokenSource Stop { get; init; }
        public required Task<int> Run { get; init; }
        public required Database Db { get; init; }
        public required RequestRouter Router { get; init; }
        public required int Port { get; init; }
        private bool _stopping;

        public async Task<int> StopAsync()
        {
            RequestStop();
            return await Run.WaitAsync(TimeSpan.FromSeconds(30));
        }

        // Test lỗi giữa chừng: dừng server mà không che mất lỗi gốc.
        public async ValueTask DisposeAsync()
        {
            RequestStop();
            await ((Task)Run).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }

        private void RequestStop()
        {
            if (_stopping) return;
            _stopping = true;
            Stop.Cancel();
        }
    }
}

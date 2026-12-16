using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using MySqlConnector;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests.E2E;

[TestClass]
public class DienNuocHoaDonTcpE2ETests
{
    [TestMethod]
    public async Task DefaultBillingRoles_RealTcp_LoginReadCreateAndPay()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        var schema = await db.ScalarT<string>("SELECT DATABASE()");
        StringAssert.StartsWith(schema!, "quanly_nhatro_test_flow_");
        Assert.AreNotEqual(TestDb.TestDatabaseName, schema);
        var connection = new MySqlConnectionStringBuilder(TestDb.ConnectionString) { Database = schema, Pooling = false };
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();

        var start = new ProcessStartInfo("dotnet")
        {
            RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        start.ArgumentList.Add(typeof(QuanLyTro.Server.Program).Assembly.Location);
        start.ArgumentList.Add("--headless");
        start.Environment["QUANLYTRO_CONN"] = connection.ConnectionString;
        start.Environment["QUANLYTRO_PORT"] = port.ToString();
        using var server = Process.Start(start)!;
        var output = server.StandardOutput.ReadToEndAsync();
        var errors = server.StandardError.ReadToEndAsync();
        try
        {
            using var readyTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
            while (true)
            {
                Assert.IsFalse(server.HasExited, "Server kết thúc trước khi mở TCP.");
                using var probe = new TcpClient();
                try { await probe.ConnectAsync(IPAddress.Loopback, port, readyTimeout.Token); break; }
                catch (SocketException) { await Task.Delay(100, readyTimeout.Token); }
            }

            async Task<ResponsePacket> Send(string action, string? token, object? data = null)
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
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
            async Task<JsonElement> Ok(string action, string token, object? data = null)
            {
                var response = await Send(action, token, data);
                Assert.IsTrue(response.Success, action + ": " + response.Message);
                return JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options);
            }
            async Task<string> Login(string role)
            {
                var account = DevelopmentAccount(role);
                var response = await Send(ActionNames.DANG_NHAP, null, new { tenDangNhap = account.User, matKhau = account.Password });
                Assert.IsTrue(response.Success, role + ": đăng nhập thất bại.");
                var data = JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options);
                Assert.AreEqual(role, data.GetProperty("vaiTro").GetString());
                return data.GetProperty("token").GetString()!;
            }

            var owner = await Login("ChuTro");
            var siteA = (await Ok(ActionNames.KHU_TRO_THEM, owner, new { tenKhuTro = "TCP A", diaChi = "Fixture A" })).GetProperty("khuTroId").GetInt32();
            var siteB = (await Ok(ActionNames.KHU_TRO_THEM, owner, new { tenKhuTro = "TCP B", diaChi = "Fixture B" })).GetProperty("khuTroId").GetInt32();
            await Ok(ActionNames.KHU_TRO_PHAN_CONG_QUAN_LY, owner, new { khuTroId = siteA, tenDangNhapQuanLy = DevelopmentAccount("QuanLy").User });
            var manager = await Login("QuanLy");
            // Chủ trọ chỉ giám sát; phòng là thao tác vận hành của quản lý khu.
            var roomA = (await Ok(ActionNames.PHONG_THEM, manager, new { khuTroId = siteA, soPhong = "A101", giaThue = 2500000, soNguoiToiDa = 2 })).GetProperty("phongId").GetInt32();
            var roomB = await db.ExecuteAsync("INSERT INTO phong (khu_tro_id, so_phong, gia_thue, so_nguoi_toi_da) VALUES (@k, 'B201', 3000000, 2)", new { k = siteB });
            var staff = await Login("NhanVien");
            var reception = await Login("LeTan");
            var police = await Login("CongAn");
            var actions = new[]
            {
                ActionNames.DIEN_NUOC_LAY_KY_TRUOC, ActionNames.DIEN_NUOC_GHI_SO,
                ActionNames.HOA_DON_TAO, ActionNames.HOA_DON_LAY_TAT_CA,
                ActionNames.HOA_DON_THANH_TOAN, ActionNames.DOI_SOAT_CHAY,
            };
            // Vai trò vận hành: nhân viên ghi chỉ số + lập hóa đơn, lễ tân thu tiền + đối soát, quản lý chỉ ghi chỉ số trong khu.
            foreach (var (role, token, write, create, pay, reconcile) in new[]
            {
                ("ChuTro", owner, false, false, false, false), ("NhanVien", staff, true, true, false, false),
                ("QuanLy", manager, true, false, false, true), ("LeTan", reception, true, false, true, true),
                ("CongAn", police, false, false, false, false),
            })
            {
                var permissions = (await Ok(ActionNames.PHAN_QUYEN_CUA_TOI, token)).GetProperty("quyen")
                    .EnumerateArray().Select(x => x.GetString()).ToHashSet();
                Assert.AreEqual(write, permissions.Contains(ActionNames.DIEN_NUOC_GHI_SO), role + ": GHI_SO");
                Assert.AreEqual(create, permissions.Contains(ActionNames.HOA_DON_TAO), role + ": HOA_DON_TAO");
                Assert.AreEqual(pay, permissions.Contains(ActionNames.HOA_DON_THANH_TOAN), role + ": HOA_DON_THANH_TOAN");
                Assert.AreEqual(reconcile, permissions.Contains(ActionNames.DOI_SOAT_CHAY), role + ": DOI_SOAT_CHAY");
            }

            var previous = await Ok(ActionNames.DIEN_NUOC_LAY_KY_TRUOC, staff, new { phongId = roomA, kyCuoc = "2026-12" });
            Assert.IsFalse(previous.GetProperty("coKyTruoc").GetBoolean());
            var readings = new { dienCu = 100, dienMoi = 150, giaDien = 3500, nuocCu = 10, nuocMoi = 15, giaNuoc = 12000, hinhThucNuoc = "Khoi" };
            await Ok(ActionNames.DIEN_NUOC_GHI_SO, staff, new
            {
                phongId = roomA, kyCuoc = "2026-12", readings.dienCu, readings.dienMoi,
                readings.giaDien, readings.nuocCu, readings.nuocMoi, readings.giaNuoc, readings.hinhThucNuoc,
            });
            var invoiceA = await Ok(ActionNames.HOA_DON_TAO, staff, new { phongId = roomA, kyCuoc = "2026-12", phiKhac = 10000 });
            Assert.AreEqual(2745000L, invoiceA.GetProperty("tongTien").GetInt64());
            var invoiceId = invoiceA.GetProperty("hoaDonId").GetInt32();
            var invoiceB = await Ok(ActionNames.HOA_DON_TAO, staff, new { phongId = roomB, kyCuoc = "2026-12", phiKhac = 10000, chiSo = readings });
            Assert.AreEqual(3245000L, invoiceB.GetProperty("tongTien").GetInt64());
            Assert.AreEqual(2, (await Ok(ActionNames.HOA_DON_LAY_TAT_CA, staff, new { kyCuoc = "2026-12" })).GetArrayLength());
            Assert.AreEqual(2, await db.ScalarT<int>("SELECT COUNT(*) FROM chi_so_dien_nuoc"));
            Assert.AreEqual(0, await db.ScalarT<int>("SELECT COUNT(*) FROM lich_kiem_tra"));

            // Mỗi vai trò chỉ bị kiểm đúng những action ngoài quyền của mình.
            foreach (var (role, token, deniedActions) in new[]
            {
                ("QuanLy", manager, new[] { ActionNames.HOA_DON_TAO, ActionNames.HOA_DON_THANH_TOAN }),
                ("LeTan", reception, new[] { ActionNames.HOA_DON_TAO }),
                ("CongAn", police, actions),
                // Chủ trọ chỉ đọc hóa đơn: không ghi chỉ số, lập hay thu tiền, không đối soát.
                ("ChuTro", owner, new[] { ActionNames.DIEN_NUOC_GHI_SO, ActionNames.DIEN_NUOC_LAY_KY_TRUOC, ActionNames.HOA_DON_TAO, ActionNames.HOA_DON_THANH_TOAN, ActionNames.DOI_SOAT_CHAY }),
            })
            {
                foreach (var action in deniedActions)
                {
                    object payload = action switch
                    {
                        ActionNames.HOA_DON_THANH_TOAN => new { hoaDonId = invoiceId },
                        ActionNames.DIEN_NUOC_GHI_SO => new { phongId = roomA, kyCuoc = "2027-01", dienMoi = 160, nuocMoi = 16 },
                        ActionNames.HOA_DON_TAO => new { phongId = roomA, kyCuoc = "2027-01", chiSo = readings },
                        _ => new { phongId = roomA, kyCuoc = "2026-12" },
                    };
                    var denied = await Send(action, token, payload);
                    Assert.IsFalse(denied.Success, role + ": " + action);
                    Assert.IsFalse(denied.SessionInvalid, role + ": phải từ chối quyền, không phải lỗi đăng nhập.");
                    Assert.AreEqual(new NotFoundOrDeniedException().Message, denied.Message, role + ": " + action);
                }
                Console.WriteLine(role + ": billing actions denied over TCP.");
            }
            Assert.AreEqual(2, await db.ScalarT<int>("SELECT COUNT(*) FROM hoa_don WHERE trang_thai='ChuaThu'"));
            Assert.AreEqual(2, await db.ScalarT<int>("SELECT COUNT(*) FROM chi_so_dien_nuoc"));

            await Ok(ActionNames.HOA_DON_THANH_TOAN, reception, new { hoaDonId = invoiceId });
            Assert.AreEqual("DaThu", await db.ScalarT<string>("SELECT trang_thai FROM hoa_don WHERE id=@id", new { id = invoiceId }));
            Assert.AreEqual("LeTan", await db.ScalarT<string>("SELECT tk.vai_tro FROM hoa_don h JOIN tai_khoan tk ON tk.id=h.nguoi_thu_id WHERE h.id=@id", new { id = invoiceId }));
            var reconciliation = await Ok(ActionNames.DOI_SOAT_CHAY, reception);
            Assert.IsFalse(reconciliation.GetProperty("khaDung").GetBoolean(), "Fixture không cấu hình SePay, không được gọi ngân hàng thật.");
            Console.WriteLine("NhanVien: invoice creation accepted; invoice totals persisted.");

            // Administrator không đăng nhập qua TCP, nên thu hồi quyền bằng bảng quyền trong DB.
            await db.ExecuteAsync("INSERT INTO quyen_vai_tro (vai_tro,hanh_dong) VALUES ('NhanVien',@a),('NhanVien',@b)",
                new { a = ActionNames.HOA_DON_TAO, b = ActionNames.PHONG_LAY_TAT_CA });
            var combinedDenied = await Send(ActionNames.HOA_DON_TAO, staff, new { phongId = roomA, kyCuoc = "2027-01", chiSo = readings });
            Assert.IsFalse(combinedDenied.Success);
            Assert.AreEqual(new NotFoundOrDeniedException().Message, combinedDenied.Message);
            Assert.AreEqual(0, await db.ScalarT<int>("SELECT COUNT(*) FROM chi_so_dien_nuoc WHERE ky_cuoc='2027-01'"));
            Assert.AreEqual(2, await db.ScalarT<int>("SELECT COUNT(*) FROM hoa_don"));
            Console.WriteLine("Combined invoice/readings request denied after revoking meter permission; no partial writes.");
        }
        finally
        {
            if (!server.HasExited) server.Kill(entireProcessTree: true);
            await server.WaitForExitAsync();
            await output;
            await errors;
        }
    }

    private static (string User, string Password) DevelopmentAccount(string role)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "QuanLyTro.Server", "Program.cs")))
            directory = directory.Parent;
        Assert.IsNotNull(directory, "Không tìm thấy cấu hình seed tài khoản development.");
        var source = File.ReadAllText(Path.Combine(directory.FullName, "QuanLyTro.Server", "Program.cs"));
        var account = Regex.Matches(source, "\\(\"([^\"]+)\", \"([^\"]+)\", \"([^\"]+)\"\\)")
            .Single(m => m.Groups[3].Value == role);
        return (account.Groups[1].Value, account.Groups[2].Value);
    }
}

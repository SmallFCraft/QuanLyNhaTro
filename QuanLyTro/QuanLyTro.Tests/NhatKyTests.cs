using System.Text.Json;
using System.Linq;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
public class NhatKyTests
{
    private static JsonElement Doc(object data) => JsonSerializer.SerializeToElement(data, JsonDefaults.Options);

    private static string NewLogDir() => Path.Combine(Path.GetTempPath(), "nhat-ky-" + Guid.NewGuid().ToString("N"));

    private static void WriteLog(string dir, string day, params string[] lines)
    {
        Directory.CreateDirectory(dir);
        File.WriteAllLines(Path.Combine(dir, $"server-{day}.log"), lines);
    }

    [TestMethod]
    public void List_MoiNhatTruoc_LocMucDo_KhongPhanBietHoaThuong_VaDemTrenToanBoTep()
    {
        var dir = NewLogDir();
        try
        {
            WriteLog(dir, "2026-12-01",
                "2026-12-01 09:00:00.000 INFO  yêu cầu cũ",
                "dòng rác không đúng định dạng");
            WriteLog(dir, "2026-12-02",
                "2026-12-02 10:00:00.000 INFO  yêu cầu 0",
                "2026-12-02 10:00:01.000 WARN  cảnh báo thứ 0",
                "2026-12-02 10:00:02.000 ERROR Lỗi xử lý ngoài dự kiến | conn-1 | DANG_NHAP",
                "2026-12-02 10:00:03.000 WARN  cảnh báo thứ 1");
            var service = new NhatKyService(dir);

            var all = Doc(service.List(Doc(new { })));
            var rows = all.GetProperty("rows").EnumerateArray().ToArray();
            Assert.AreEqual(5, rows.Length, "Bỏ dòng rác, gộp mọi tệp.");
            Assert.AreEqual("2026-12-02 10:00:03.000", rows[0].GetProperty("taoLuc").GetString(), "Mới nhất trước.");
            Assert.AreEqual("yêu cầu cũ", rows[^1].GetProperty("noiDung").GetString());
            Assert.AreEqual(5, all.GetProperty("total").GetInt64());
            Assert.AreEqual(1, all.GetProperty("soError").GetInt64());

            var warn = Doc(service.List(Doc(new { mucDo = "warn" })));
            var warnRows = warn.GetProperty("rows").EnumerateArray().ToArray();
            Assert.AreEqual(2, warnRows.Length, "Lọc mức không phân biệt hoa thường.");
            Assert.AreEqual(2, warn.GetProperty("soMuc").GetInt64());
            Assert.IsTrue(warnRows.All(r => r.GetProperty("mucDo").GetString() == "WARN"));
            Assert.AreEqual("cảnh báo thứ 1", warnRows[0].GetProperty("noiDung").GetString());

            var page = Doc(service.List(Doc(new { pageSize = 2, offset = 1 })));
            Assert.AreEqual(2, page.GetProperty("rows").GetArrayLength());
            Assert.AreEqual("Lỗi xử lý ngoài dự kiến | conn-1 | DANG_NHAP",
                page.GetProperty("rows")[0].GetProperty("noiDung").GetString());

            Assert.ThrowsException<ValidationException>(() => service.List(Doc(new { pageSize = 1000 })));
            Assert.ThrowsException<ValidationException>(() => service.List(Doc(new { mucDo = "TRACE" })));

            // Từ khoá lọc nội dung trên toàn bộ tệp, kết hợp được với mức.
            var search = Doc(service.List(Doc(new { tuKhoa = "CẢNH BÁO" })));
            Assert.AreEqual(2, search.GetProperty("rows").GetArrayLength(), "Tìm không phân biệt hoa thường.");
            Assert.AreEqual(2, search.GetProperty("total").GetInt64(), "Đếm theo từ khoá, không theo mức.");
            Assert.AreEqual(1, Doc(service.List(Doc(new { tuKhoa = "DANG_NHAP", mucDo = "ERROR" })))
                .GetProperty("rows").GetArrayLength());

            var none = Doc(service.List(Doc(new { tuKhoa = "không có chuỗi này" })));
            Assert.AreEqual(0, none.GetProperty("rows").GetArrayLength());
            Assert.AreEqual(0, none.GetProperty("total").GetInt64());
            Assert.AreEqual(5, none.GetProperty("soInfo").GetInt64() + none.GetProperty("soWarn").GetInt64()
                + none.GetProperty("soError").GetInt64(), "Số đếm theo mức không đổi khi tìm kiếm.");

            Assert.ThrowsException<ValidationException>(() => service.List(Doc(new { tuKhoa = new string('a', 101) })));
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
    }

    [TestMethod]
    public void List_TachHanhDong_KetQua_ThoiGianXuLy_TuDongLogRequest()
    {
        var dir = NewLogDir();
        try
        {
            WriteLog(dir, "2026-12-03",
                "2026-12-03 08:00:00.000 INFO  c1 | PHONG_LAY | OK | 23 ms | request=abc | bytes=48 | client=127.0.0.1:5555 | server=127.0.0.1:8888",
                "2026-12-03 08:00:01.000 WARN  c1 | DAT_LICH_TAO | Thất bại | 7 ms | request=def | bytes=96 | client=127.0.0.1:5555 | server=127.0.0.1:8888",
                "2026-12-03 08:00:02.000 INFO  c1 | Client kết nối | 127.0.0.1:5555",
                "2026-12-03 08:00:03.000 ERROR c1 | HOADON_TAO | Lỗi xử lý ngoài dự kiến",
                "2026-12-03 08:00:04.000 INFO  Server IP LAN: 192.168.1.5");
            var rows = Doc(new NhatKyService(dir).List(Doc(new { })))
                .GetProperty("rows").EnumerateArray().ToArray();

            // Mới nhất trước: index 0 là dòng cuối của tệp.
            Assert.AreEqual("PHONG_LAY", rows[4].GetProperty("hanhDong").GetString());
            Assert.AreEqual("OK", rows[4].GetProperty("ketQua").GetString());
            Assert.AreEqual(23, rows[4].GetProperty("thoiGianMs").GetInt32());
            Assert.AreEqual("127.0.0.1", rows[4].GetProperty("clientIp").GetString(), "Tách IP khỏi cổng client=...");

            Assert.AreEqual("DAT_LICH_TAO", rows[3].GetProperty("hanhDong").GetString());
            Assert.AreEqual("Thất bại", rows[3].GetProperty("ketQua").GetString());
            Assert.AreEqual(7, rows[3].GetProperty("thoiGianMs").GetInt32());

            // Dòng vòng đời kết nối: chỉ có hành động, không có kết quả/ms.
            Assert.AreEqual("Client kết nối", rows[2].GetProperty("hanhDong").GetString());
            Assert.AreEqual("127.0.0.1", rows[2].GetProperty("clientIp").GetString(), "Dòng vòng đời cũng mang IP client.");
            Assert.AreEqual("", rows[2].GetProperty("ketQua").GetString());
            Assert.IsFalse(rows[2].TryGetProperty("thoiGianMs", out _), "Không có ms thì bỏ hẳn trường.");

            // Dòng lỗi không kèm ms cũng không được bịa số.
            Assert.AreEqual("HOADON_TAO", rows[1].GetProperty("hanhDong").GetString());
            Assert.IsFalse(rows[1].TryGetProperty("thoiGianMs", out _));

            // Dòng không theo khuôn request (IP LAN) không bị cắt thành cột.
            Assert.AreEqual("", rows[0].GetProperty("hanhDong").GetString());
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
    }

    [TestMethod]
    public async Task Monitor_SePay_ChiHienHaiLoiDaPhanLoai_KhongDoanLogCu()
    {
        async Task<string> Loi(Exception cause)
        {
            using var http = new HttpClient(new SePayClientTests.Handler(_ => throw cause));
            var error = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() =>
                new SePayClient(http).LayGiaoDichVaoAsync(string.Empty, null));
            return $"Đối soát SePay lỗi: {error.Message}";
        }

        var timeout = await Loi(new TaskCanceledException("private-fixture", new TimeoutException()));
        var network = await Loi(new HttpRequestException("private-fixture"));
        var dir = NewLogDir();
        try
        {
            WriteLog(dir, "2026-12-14",
                "2026-12-14 08:01:38.726 ERROR Đối soát SePay lỗi: Không kết nối được SePay. Kiểm tra mạng rồi thử lại.",
                $"2026-12-14 08:02:00.000 ERROR {timeout}",
                $"2026-12-14 08:03:00.000 ERROR {network}",
                $"2026-12-14 08:04:00.000 ERROR {timeout} | private-fixture | client=127.0.0.1:5555");
            var page = Doc(new NhatKyService(dir).List(Doc(new { table = true, loai = "error" })));
            var rows = page.GetProperty("data").EnumerateArray().ToArray();
            const string generic = "Đối soát SePay lỗi. Xem chẩn đoán tại máy chủ.";
            Assert.AreEqual(generic, rows[3].GetProperty("noiDung").GetString());
            Assert.AreEqual("Đối soát SePay: Hết thời gian chờ phản hồi.", rows[2].GetProperty("noiDung").GetString());
            Assert.AreEqual("Đối soát SePay: Không thể kết nối đến máy chủ.", rows[1].GetProperty("noiDung").GetString());
            Assert.AreEqual(generic, rows[0].GetProperty("noiDung").GetString());
            Assert.AreEqual("", rows[0].GetProperty("clientIp").GetString());
            Assert.IsFalse(page.GetRawText().Contains("private-fixture", StringComparison.Ordinal));
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
    }

    [TestMethod]
    public void Monitor_LocTruocKhiPhanTrang_KhongAnLoiCuaRequestNen()
    {
        var dir = NewLogDir();
        try
        {
            WriteLog(dir, "2026-12-09", "2026-12-09 23:59:59.999 WARN  conn-1 | PHONG_LAY_TRONG_PUBLIC | Thất bại | 3 ms");
            WriteLog(dir, "2026-12-10",
                "2026-12-10 00:00:00.000 INFO  TCP sẵn sàng | 0.0.0.0:8888",
                "2026-12-10 08:00:00.000 INFO  Schema OK.",
                "2026-12-10 08:01:00.000 INFO  conn-2 | Client ngắt kết nối | ::1",
                "2026-12-10 08:02:00.000 INFO  conn-1 | PHONG_LAY_TRONG_PUBLIC | OK | 2 ms",
                "2026-12-10 08:03:00.000 WARN  conn-1 | PHONG_LAY_TRONG_PUBLIC | Thất bại | 3 ms | request=00112233445566778899aabbccddeeff | bytes=92 | client=[::1]:5333 | server=[::1]:8888 | token=private-fixture",
                "2026-12-10 08:04:00.000 WARN  conn-3 | DANG_NHAP | Thất bại | 5 ms",
                "2026-12-10 23:59:59.999 ERROR Đối soát SePay lỗi: private-fixture");
            var service = new NhatKyService(dir);
            JsonElement Query(object filter) => Doc(service.List(Doc(filter)));
            var day = Query(new { tuNgay = "2026-12-10", denNgay = "2026-12-10", anDocNen = true });
            Assert.AreEqual(6, day.GetProperty("total").GetInt32(), "Chỉ ẩn lần đọc nền thành công; giữ cảnh báo và hai đầu ngày.");
            var entries = day.GetProperty("rows").EnumerateArray().ToArray();
            CollectionAssert.AreEqual(new[] { "error", "auth", "request", "connection", "database", "server" }, entries.Select(e => e.GetProperty("loai").GetString()).ToArray());
            Assert.AreEqual("TCP sẵn sàng", entries[^1].GetProperty("hanhDong").GetString(), "Endpoint không phải hành động.");
            Assert.AreEqual("::1", entries[3].GetProperty("clientIp").GetString());
            Assert.IsFalse(day.GetRawText().Contains("private-fixture", StringComparison.Ordinal));
            var filtered = Query(new { loai = "request", hanhDong = "phong_lay_trong_public", clientIp = "::1", ketQua = "Thất bại", tuNgay = "2026-12-10", pageSize = 1 });
            Assert.AreEqual(1, filtered.GetProperty("total").GetInt32());
            var hit = filtered.GetProperty("rows")[0];
            Assert.AreEqual("00112233445566778899aabbccddeeff", hit.GetProperty("requestId").GetString());
            Assert.AreEqual("conn-1", hit.GetProperty("connectionId").GetString());
            Assert.AreEqual("[::1]:5333", hit.GetProperty("clientEndpoint").GetString());
            Assert.AreEqual("[::1]:8888", hit.GetProperty("serverEndpoint").GetString());
            Assert.AreEqual(92, hit.GetProperty("bytes").GetInt32());
            Assert.AreEqual(8, Query(new { }).GetProperty("total").GetInt32(), "Lọc không sửa file log.");
            foreach (var invalid in new object[] { new { tuNgay = "2026-02-30" }, new { tuNgay = "2026-12-11", denNgay = "2026-12-10" }, new { loai = "other" }, new { clientIp = "not-an-ip" }, new { anDocNen = "yes" } })
                Assert.ThrowsException<ValidationException>(() => service.List(Doc(invalid)));
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
    }

    [TestMethod]
    public void Table_PagesAreBoundedAndSearchAndSortRunBeforePaging()
    {
        var dir = NewLogDir();
        try
        {
            WriteLog(dir, "2026-12-11", Enumerable.Range(0, 57).Select(i => $"2026-12-11 08:00:{i:D2}.000 INFO  event-{i:D2}").ToArray());
            var service = new NhatKyService(dir);
            var page = Doc(service.List(Doc(new { table = true, draw = 3, start = 25, length = 100, sortKey = "noiDung", sortDir = "asc" })));
            Assert.IsTrue(page.TryGetProperty("recordsTotal", out var total), "Table request must return a bounded table envelope.");
            Assert.AreEqual(57, total.GetInt32());
            Assert.AreEqual(25, page.GetProperty("data").GetArrayLength());
            Assert.AreEqual("event-25", page.GetProperty("data")[0].GetProperty("noiDung").GetString());
            var filtered = Doc(service.List(Doc(new { table = true, search = "event-56", sortKey = "taoLuc", sortDir = "desc" })));
            Assert.AreEqual(1, filtered.GetProperty("recordsFiltered").GetInt32());
            Assert.AreEqual(57, filtered.GetProperty("soInfo").GetInt32());
            Assert.AreEqual("event-56", filtered.GetProperty("data")[0].GetProperty("noiDung").GetString());
            Assert.ThrowsException<ValidationException>(() => service.List(Doc(new { table = true, sortKey = "bad" })));
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
    }

    [TestMethod]
    public void Table_LoiMoiNhat_KhopBoLocTruocKhiSapXepVaPhanTrang()
    {
        var dir = NewLogDir();
        try
        {
            WriteLog(dir, "2026-12-11",
                "2026-12-11 08:00:00.000 ERROR c1 | HOADON_TAO | Thất bại",
                "2026-12-11 08:00:01.000 INFO  c1 | HOADON_TAO | OK | 2 ms",
                "2026-12-11 08:00:02.000 ERROR c2 | HOADON_TAO | Thất bại",
                "2026-12-11 08:00:03.000 ERROR c3 | DANG_NHAP | Thất bại");
            var service = new NhatKyService(dir);
            var page = Doc(service.List(Doc(new { table = true, search = "hoadon", start = 1, length = 1, sortKey = "taoLuc", sortDir = "asc" })));
            Assert.AreEqual("INFO", page.GetProperty("data")[0].GetProperty("mucDo").GetString());
            Assert.AreEqual(3, page.GetProperty("soError").GetInt32());
            Assert.IsTrue(page.TryGetProperty("loiMoiNhat", out var latest), "Thiếu mốc lỗi của bộ lọc hiện tại.");
            Assert.AreEqual("2026-12-11 08:00:02.000", latest.GetString());
            Assert.AreEqual(2, page.GetProperty("soLoiKhop").GetInt32());
            var info = Doc(service.List(Doc(new { table = true, mucDo = "INFO" })));
            Assert.AreEqual("", info.GetProperty("loiMoiNhat").GetString());
            Assert.AreEqual(0, info.GetProperty("soLoiKhop").GetInt32());
        }
        finally { if (Directory.Exists(dir)) Directory.Delete(dir, true); }
    }

    [TestMethod]
    public void List_KhongCoThuMucLog_TraDanhSachRong()
    {
        var log = Doc(new NhatKyService(NewLogDir()).List(Doc(new { })));
        Assert.AreEqual(0, log.GetProperty("total").GetInt64());
        Assert.AreEqual(0, log.GetProperty("rows").GetArrayLength());
    }

    [TestMethod]
    public async Task ServerLog_GhiTheoNgayVaoThuMucLog_VaVanInRaManHinh()
    {
        var dir = NewLogDir();
        var previousDir = Environment.GetEnvironmentVariable("QUANLYTRO_LOG_DIR");
        var originalOut = Console.Out;
        using var captured = new StringWriter();
        try
        {
            Environment.SetEnvironmentVariable("QUANLYTRO_LOG_DIR", dir);
            Console.SetOut(TextWriter.Synchronized(captured));
            var expected = new DateTime(2026, 12, 2, 10, 0, 3, DateTimeKind.Utc);
            ServerLog.WriteAt("WARN", "cảnh báo lưu tệp", expected);
            Console.SetOut(originalOut);

            var file = Path.Combine(dir, "server-2026-12-02.log");
            Assert.IsTrue(File.Exists(file), "Phải có tệp nhật ký theo ngày.");
            var line = File.ReadAllText(file);
            StringAssert.Contains(line, "2026-12-02 10:00:03.000 WARN  cảnh báo lưu tệp");
            StringAssert.Contains(captured.ToString(), "WARN");
            Assert.AreEqual("cảnh báo lưu tệp", Doc(new NhatKyService(dir).List(Doc(new { })))
                .GetProperty("rows")[0].GetProperty("noiDung").ToString());
            await Task.CompletedTask;
        }
        finally
        {
            Console.SetOut(originalOut);
            Environment.SetEnvironmentVariable("QUANLYTRO_LOG_DIR", previousDir);
            if (Directory.Exists(dir)) Directory.Delete(dir, true);
        }
    }

    [TestMethod]
    public async Task Router_AdministratorConsoleOnly_OwnerAndManagerDenied()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        foreach (var (name, role) in new[] { ("chutro", "ChuTro"), ("quanly", "QuanLy"), ("system", "Administrator") })
            await db.ExecuteAsync(
                "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES (@u, @h, @n, @r)",
                new { u = name, h = PasswordHasher.Hash(name), n = name, r = role });

        var sessions = new SessionStore();
        var auth = new AuthenticationService(db, sessions);
        var chuTro = await auth.LoginAsync("chutro", "chutro");
        var quanLy = await auth.LoginAsync("quanly", "quanly");
        var router = new RequestRouter(db, sessions);

        var admin = await auth.LoginAsync("system", "system", administratorOnly: true, allowAdministrator: true);
        var ok = await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.NhatKyLay, admin.Token));
        Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(ActionNames.NhatKyLay, chuTro.Token), new ClientContext("t1"))).Success);
        Assert.IsTrue(ok.Success, ok.Message);
        Assert.IsTrue(Doc(ok.Data!).TryGetProperty("total", out _));
        var tableRequest = RequestPacket.Create(ActionNames.NhatKyLay, admin.Token, new { table = true, length = 25 });
        var table = await router.HandleConsoleAsync(tableRequest);
        Assert.IsTrue(table.Success, table.Message);
        Assert.IsTrue(Doc(table.Data!).TryGetProperty("recordsFiltered", out _));
        Assert.IsTrue(Doc(table.Data!).GetProperty("data").GetArrayLength() <= 25);
        Assert.IsFalse((await router.HandleAsync(tableRequest, new ClientContext("socket-admin"))).Success);
        Assert.IsFalse((await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.NhatKyLay, chuTro.Token, new { table = true }))).Success);

        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.NhatKyLay));
        Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(ActionNames.NhatKyLay, quanLy.Token), new ClientContext("t2"))).Success);
        Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(ActionNames.NhatKyLay, "token-gia"), new ClientContext("t3"))).Success);
    }
}
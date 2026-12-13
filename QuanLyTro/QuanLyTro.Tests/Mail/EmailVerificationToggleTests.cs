using System.Text.Json;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests.Mail;

/// <summary>
/// Cờ "xác thực email khi đăng ký" trong EmailSettingsService và đường đăng ký không cần mã khi cờ tắt.
/// </summary>
[TestClass]
public class EmailVerificationToggleTests
{
    private static readonly SmtpOptions Fallback = new()
    {
        Host = "env.example.com", Port = 587, User = "env@example.com", Password = "env-secret", FromAddress = "env@example.com", FromName = "Env Sender",
    };
    private static readonly SessionInfo Admin = new(1, "admin", VaiTroNguoiDung.Administrator, null, null, "toggle-admin-token");
    private static readonly SessionInfo Owner = new(2, "owner", VaiTroNguoiDung.ChuTro, null, null, "toggle-owner-token");
    private const string ValidSave = """{"host":"smtp.example.com","port":587,"nguoiDung":"u@example.com","matKhau":"p","diaChiGui":"u@example.com"}""";

    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value, JsonDefaults.Options);

    private static async Task<(Database Db, EmailSettingsService Service)> OpenAsync(IsolatedTestDb isolated)
    {
        await isolated.InitializeAsync();
        await new SchemaInitializer(isolated.Db).InitializeAsync();
        var service = new EmailSettingsService(Fallback);
        await service.LoadAsync(isolated.Db);
        return (isolated.Db, service);
    }

    private static Task<int> FlagRowsAsync(Database db) => db.ScalarT<int>("SELECT COUNT(*) FROM cau_hinh_he_thong");
    private static Task<int> SavedRowsAsync(Database db) => db.ScalarT<int>("SELECT COUNT(*) FROM cau_hinh_email");
    private static Task<int> SavedFlagAsync(Database db) => db.ScalarT<int>("SELECT xac_thuc_email FROM cau_hinh_he_thong WHERE id=1");
    private static bool ViewFlag(object view) => Json(view).GetProperty("xacThucEmail").GetBoolean();

    private static async Task<EmailSettingsService> ReloadedAsync(Database db)
    {
        var reloaded = new EmailSettingsService(Fallback);
        await reloaded.LoadAsync(db);
        return reloaded;
    }

    [TestMethod]
    public async Task Schema_FlagExists_AndDefaultsOn()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        await new SchemaInitializer(isolated.Db).InitializeAsync();
        var columns = await isolated.Db.QueryAsync(
            "SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='cau_hinh_he_thong' AND column_name='xac_thuc_email'");
        Assert.AreEqual(1, columns.Count);
        await isolated.Db.ExecuteAsync("INSERT INTO cau_hinh_he_thong (id) VALUES (1)");
        Assert.AreEqual(1, await SavedFlagAsync(isolated.Db));
    }

    [TestMethod]
    public async Task NotSaved_FlagDefaultsOn_InStateAndView()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        Assert.IsTrue(service.YeuCauXacThuc);
        Assert.IsTrue(ViewFlag(service.View(Admin)));
        Assert.AreEqual(0, await FlagRowsAsync(db));
    }

    [TestMethod]
    public async Task SetFlag_Persists_Publishes_AndSurvivesReload()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);

        await service.SetVerificationAsync(Admin, db, Json(new { bat = false }));
        Assert.AreEqual(0, await SavedFlagAsync(db));
        Assert.IsFalse(service.YeuCauXacThuc);
        Assert.IsFalse(ViewFlag(service.View(Admin)));
        Assert.IsFalse((await ReloadedAsync(db)).YeuCauXacThuc);

        await service.SetVerificationAsync(Admin, db, Json(new { bat = true }));
        Assert.AreEqual(1, await SavedFlagAsync(db));
        Assert.IsTrue(service.YeuCauXacThuc);
        Assert.IsTrue(ViewFlag(service.View(Admin)));
    }

    [TestMethod]
    public async Task SetFlag_RejectsNonBoolean_AndWritesNothing()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        foreach (var payload in new object[] { new { bat = "true" }, new { bat = 1 }, new { bat = (object?)null }, new { }, new[] { true } })
        {
            var error = await Assert.ThrowsExceptionAsync<ValidationException>(() => service.SetVerificationAsync(Admin, db, Json(payload)));
            Assert.AreEqual("Trạng thái xác thực email không hợp lệ.", error.Message, payload.ToString());
            Assert.AreEqual(0, await FlagRowsAsync(db));
            Assert.IsTrue(service.YeuCauXacThuc);
        }
    }

    [TestMethod]
    public async Task SetFlag_DeniesNonAdministrator()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        await Assert.ThrowsExceptionAsync<NotFoundOrDeniedException>(() => service.SetVerificationAsync(Owner, db, Json(new { bat = false })));
        Assert.AreEqual(0, await FlagRowsAsync(db));
        Assert.IsTrue(service.YeuCauXacThuc);
    }

    [TestMethod]
    public async Task SetFlag_OnFreshDatabase_KeepsBankConfigAndAdminSetupWorking()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);

        await service.SetVerificationAsync(Admin, db, Json(new { bat = false }));

        var config = Json(await new AccountService(db, new SessionStore()).GetConfigAsync(Admin, withSecret: false));
        Assert.IsTrue(!config.TryGetProperty("soTaiKhoan", out var soTaiKhoan) || soTaiKhoan.ValueKind == JsonValueKind.Null);
        await new AdministratorSetup(db).CreateAsync("admin-after-toggle", "TestPasswordOnly123!", "TestPasswordOnly123!");
        Assert.IsFalse((await ReloadedAsync(db)).YeuCauXacThuc);
    }

    [TestMethod]
    public async Task Flag_SurvivesSmtpSaveAndDelete()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        await service.SetVerificationAsync(Admin, db, Json(new { bat = false }));

        await service.SaveAsync(Admin, db, JsonSerializer.Deserialize<JsonElement>(ValidSave));
        Assert.IsFalse(service.YeuCauXacThuc);
        Assert.IsFalse(ViewFlag(service.View(Admin)));

        await service.DeleteAsync(Admin, db);
        Assert.IsFalse(service.YeuCauXacThuc);
        Assert.IsFalse(ViewFlag(service.View(Admin)));
    }

    [TestMethod]
    public async Task SaveAndDelete_PublishConsistentState()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);

        await service.SaveAsync(Admin, db, JsonSerializer.Deserialize<JsonElement>(ValidSave));
        Assert.IsTrue(service.IsSaved);
        Assert.AreEqual("smtp.example.com", service.Current.Host);
        Assert.IsNotNull(service.SavedAt);
        var view = Json(service.View(Admin));
        Assert.IsTrue(view.GetProperty("daLuu").GetBoolean());
        Assert.AreEqual("smtp.example.com", view.GetProperty("host").GetString());
        StringAssert.Matches(view.GetProperty("ngayCapNhat").GetString()!, new System.Text.RegularExpressions.Regex(@"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$"));

        await service.DeleteAsync(Admin, db);
        Assert.IsFalse(service.IsSaved);
        Assert.AreEqual("env.example.com", service.Current.Host);
        Assert.IsNull(service.SavedAt);
        view = Json(service.View(Admin));
        Assert.IsFalse(view.GetProperty("daLuu").GetBoolean());
        Assert.AreEqual("env.example.com", view.GetProperty("host").GetString());
        Assert.IsFalse(view.TryGetProperty("ngayCapNhat", out _));
    }

    [TestMethod]
    public async Task NonStringPassword_IsRejected()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        foreach (var payload in new object[]
        {
            new { host = "smtp.example.com", port = 587, nguoiDung = "u@example.com", matKhau = 123, diaChiGui = "u@example.com" },
            new { host = "smtp.example.com", port = 587, nguoiDung = "u@example.com", matKhau = true, diaChiGui = "u@example.com" },
            new { host = "smtp.example.com", port = 587, nguoiDung = "u@example.com", matKhau = new[] { "p" }, diaChiGui = "u@example.com" },
        })
        {
            var error = await Assert.ThrowsExceptionAsync<ValidationException>(() => service.SaveAsync(Admin, db, Json(payload)));
            Assert.AreEqual("Mật khẩu SMTP không hợp lệ.", error.Message, payload.ToString());
            Assert.AreEqual(0, await SavedRowsAsync(db));
        }
    }

    // ---- Qua router: trạng thái công khai, đổi cờ ở cửa sổ server, đăng ký không cần mã ----

    private const string RegistrationCapMessage = "Đăng ký quá nhiều lần. Vui lòng thử lại sau.";

    private static async Task<(RequestRouter Router, string Token)> RouterAsync(
        Database db, VaiTroNguoiDung role, EmailSettingsService service, TimeProvider? clock = null)
    {
        var sessions = new SessionStore();
        var name = "toggle-" + role;
        var id = await db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES (@name, 'unused', @name, @role)",
            new { name, role = role.ToString() });
        const string token = "toggle-router-token";
        await sessions.AddAsync(new SessionInfo(id, name, role, null, null, token));
        return (new RequestRouter(db, sessions, emailVerification: new EmailVerification(new EmailFixture(), clock), emailSettings: service), token);
    }

    private static async Task<(RequestRouter Router, string Token)> RouterWithFlagOffAsync(
        Database db, EmailSettingsService service, TimeProvider? clock = null)
    {
        await service.SetVerificationAsync(Admin, db, Json(new { bat = false }));
        return await RouterAsync(db, VaiTroNguoiDung.Administrator, service, clock);
    }

    private static Task<ResponsePacket> Send(RequestRouter router, string action, string? token, object? data) =>
        router.HandleAsync(RequestPacket.Create(action, token, data), new ClientContext("tcp"));

    private static JsonElement Data(ResponsePacket response) => JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options);

    private static object DangKy(int i, string? email, bool withCodeFields = false)
    {
        var ten = (200000000000L + i).ToString(System.Globalization.CultureInfo.InvariantCulture);
        var payload = new
        {
            tenDangNhap = ten, matKhau = "mk123456", hoTen = "Khach Test", cccd = ten,
            ngaySinh = "2000-01-01", soDienThoai = "0901234567", queQuan = "Test", email,
        };
        if (!withCodeFields) return payload;
        var fields = Json(payload).EnumerateObject().ToDictionary(p => p.Name, p => (object?)p.Value.Clone(), StringComparer.Ordinal);
        fields["yeuCauId"] = "khong-ton-tai";
        fields["maXacMinh"] = "000000";
        return fields;
    }

    private sealed class SettableClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 12, 14, 0, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [TestMethod]
    public async Task PublicStatus_OverTcp_NeedsNoToken_AndTracksFlag()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterAsync(db, VaiTroNguoiDung.Administrator, service);

        var on = await Send(router, ActionNames.KHACH_THUE_DANG_KY_TRANG_THAI, null, null);
        Assert.IsTrue(on.Success, on.Message);
        Assert.IsTrue(Data(on).GetProperty("xacThucEmail").GetBoolean());

        await service.SetVerificationAsync(Admin, db, Json(new { bat = false }));
        var off = await Send(router, ActionNames.KHACH_THUE_DANG_KY_TRANG_THAI, null, null);
        Assert.IsTrue(off.Success, off.Message);
        Assert.IsFalse(Data(off).GetProperty("xacThucEmail").GetBoolean());
    }

    [TestMethod]
    public async Task PublicStatus_FromServerConsole_IsDenied()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterAsync(db, VaiTroNguoiDung.Administrator, service);
        Assert.IsFalse((await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.KHACH_THUE_DANG_KY_TRANG_THAI, null))).Success);
    }

    [TestMethod]
    public async Task SetFlag_WorksOnlyFromServerConsole_ForAdministrator()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, token) = await RouterAsync(db, VaiTroNguoiDung.Administrator, service);

        var overTcp = await Send(router, ActionNames.CAU_HINH_EMAIL_XAC_THUC, token, new { bat = false });
        Assert.IsFalse(overTcp.Success);
        Assert.AreEqual(0, await FlagRowsAsync(db), "Qua socket TCP không được ghi gì");

        var toggled = await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.CAU_HINH_EMAIL_XAC_THUC, token, new { bat = false }));
        Assert.IsTrue(toggled.Success, toggled.Message);
        Assert.IsFalse(Data(toggled).GetProperty("xacThucEmail").GetBoolean());
        Assert.IsFalse(Data(toggled).TryGetProperty("matKhau", out _), "Phản hồi không mang mật khẩu");
        Assert.AreEqual(0, await SavedFlagAsync(db));
        Assert.IsFalse(service.YeuCauXacThuc);
    }

    [TestMethod]
    public async Task SetFlag_TableQueryPayload_IsDenied()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, token) = await RouterAsync(db, VaiTroNguoiDung.Administrator, service);
        var response = await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.CAU_HINH_EMAIL_XAC_THUC, token, new { table = true }));
        Assert.IsFalse(response.Success);
        Assert.AreEqual(new NotFoundOrDeniedException().Message, response.Message);
        Assert.AreEqual(0, await FlagRowsAsync(db));
    }

    [TestMethod]
    public async Task SetFlag_DeniesOtherRoles_EvenWithStaleGrantRows()
    {
        foreach (var role in new[] { VaiTroNguoiDung.ChuTro, VaiTroNguoiDung.CongAn })
        {
            await using var isolated = new IsolatedTestDb();
            var (db, service) = await OpenAsync(isolated);
            if (role == VaiTroNguoiDung.CongAn)
            {
                await db.ExecuteAsync("INSERT INTO quyen_vai_tro_tuy_chinh (vai_tro) VALUES ('CongAn') ON DUPLICATE KEY UPDATE ngay_cap_nhat=NOW()");
                await db.ExecuteAsync("INSERT IGNORE INTO quyen_vai_tro (vai_tro, hanh_dong) VALUES ('CongAn', @a)", new { a = ActionNames.CAU_HINH_EMAIL_XAC_THUC });
            }
            var (router, token) = await RouterAsync(db, role, service);

            var fromConsole = await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.CAU_HINH_EMAIL_XAC_THUC, token, new { bat = false }));
            Assert.IsFalse(fromConsole.Success, role.ToString());
            var overTcp = await Send(router, ActionNames.CAU_HINH_EMAIL_XAC_THUC, token, new { bat = false });
            Assert.IsFalse(overTcp.Success, role.ToString());
            Assert.AreEqual(0, await FlagRowsAsync(db), role.ToString());
            Assert.IsTrue(service.YeuCauXacThuc, role.ToString());
        }
    }

    [TestMethod]
    public async Task Register_FlagOn_StillRequiresCode()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterAsync(db, VaiTroNguoiDung.Administrator, service);
        var response = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "on@example.com"));
        Assert.IsFalse(response.Success);
        Assert.AreEqual("Vui lòng xác minh email trước khi đăng ký.", response.Message);
    }

    [TestMethod]
    public async Task Register_WithoutFlagProvider_StillRequiresCode()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        await new SchemaInitializer(isolated.Db).InitializeAsync();
        var router = new EmailFixture().CreateRouter(isolated.Db, new SessionStore());
        var response = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "on@example.com"));
        Assert.IsFalse(response.Success);
        Assert.AreEqual("Vui lòng xác minh email trước khi đăng ký.", response.Message);
    }

    [TestMethod]
    public async Task Register_FlagOff_CreatesAccountWithoutCode()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterWithFlagOffAsync(db, service);
        var response = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "off@example.com"));
        Assert.IsTrue(response.Success, response.Message);
        var id = Data(response).GetProperty("taiKhoanId").GetInt32();
        Assert.AreEqual("off@example.com", await db.ScalarT<string>("SELECT email FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id }));
    }

    [TestMethod]
    public async Task Register_FlagOff_IgnoresSuppliedCodeFields()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterWithFlagOffAsync(db, service);
        var response = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "off@example.com", withCodeFields: true));
        Assert.IsTrue(response.Success, response.Message);
    }

    [TestMethod]
    public async Task Register_FlagOff_StillRequiresValidEmail()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterWithFlagOffAsync(db, service);
        foreach (var email in new string?[] { null, "   ", "khong-phai-email" })
        {
            var response = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, email));
            Assert.IsFalse(response.Success, email ?? "<null>");
            Assert.AreEqual(0, await db.ScalarT<int>("SELECT COUNT(*) FROM tai_khoan WHERE vai_tro='KhachThue'"), email ?? "<null>");
        }
    }

    [TestMethod]
    public async Task Register_FlagOff_StillRejectsDuplicateEmail()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterWithFlagOffAsync(db, service);
        var first = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "dup@example.com"));
        Assert.IsTrue(first.Success, first.Message);
        var second = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(2, "dup@example.com"));
        Assert.IsFalse(second.Success);
        Assert.AreEqual("Email đã được đăng ký.", second.Message);
    }

    [TestMethod]
    public async Task Register_FlagOff_BindsMatchingUnownedBookings()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterWithFlagOffAsync(db, service);
        var khu = await db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro, dia_chi) VALUES ('Khu A', 'Da Nang')");
        var phong = await db.ExecuteAsync("INSERT INTO phong (khu_tro_id, so_phong, gia_thue, so_nguoi_toi_da) VALUES (@k, '101', 2500000, 2)", new { k = khu });
        // Lịch hẹn chỉ gán khi email trùng khít bản chuẩn hoá ("Bind@example.com"): cột email là ascii_bin.
        await new DatLichRepository(db).CreateBookingAsync(phong, "Test", "0901000001", DateTime.Now.AddDays(1), email: "Bind@example.com");

        var response = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "Bind@EXAMPLE.COM"));
        Assert.IsTrue(response.Success, response.Message);
        var data = Data(response);
        Assert.AreEqual(1, data.GetProperty("soLichDaGan").GetInt32());
        Assert.AreEqual(data.GetProperty("taiKhoanId").GetInt32(),
            await db.ScalarT<int>("SELECT tai_khoan_id FROM dat_lich_xem_phong WHERE email='Bind@example.com'"));
    }

    [TestMethod]
    public async Task Register_FlagOff_CapsAtSixtyPerHour_AndTogglingDoesNotReset()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var clock = new SettableClock();
        var (router, _) = await RouterWithFlagOffAsync(db, service, clock);
        for (var i = 0; i < 60; i++)
        {
            var ok = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(i, $"off{i}@example.com"));
            Assert.IsTrue(ok.Success, ok.Message);
        }
        var denied = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(60, "off60@example.com"));
        Assert.IsFalse(denied.Success);
        Assert.AreEqual(RegistrationCapMessage, denied.Message);

        await service.SetVerificationAsync(Admin, db, Json(new { bat = true }));
        await service.SetVerificationAsync(Admin, db, Json(new { bat = false }));
        var stillDenied = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(61, "off61@example.com"));
        Assert.AreEqual(RegistrationCapMessage, stillDenied.Message);

        clock.Now += TimeSpan.FromHours(1);
        var afterHour = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(62, "off62@example.com"));
        Assert.IsTrue(afterHour.Success, afterHour.Message);
    }

    [TestMethod]
    public async Task Register_FlagOff_SharesBudgetWithCodeRequests()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterWithFlagOffAsync(db, service);
        for (var i = 0; i < 60; i++)
        {
            var code = await Send(router, ActionNames.KHACH_THUE_GUI_MA_EMAIL, null, new { email = $"code{i}@example.com" });
            Assert.IsTrue(code.Success, code.Message);
        }
        var denied = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "off@example.com"));
        Assert.IsFalse(denied.Success);
        Assert.AreEqual(RegistrationCapMessage, denied.Message);
    }

    [TestMethod]
    public async Task Register_FlagOff_StorageFailureMessageDoesNotMentionCode()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, _) = await RouterWithFlagOffAsync(db, service);
        await db.ExecuteAsync("CREATE TRIGGER toggle_fail_tk BEFORE INSERT ON tai_khoan FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'forced failure'");
        try
        {
            var response = await Send(router, ActionNames.KHACH_THUE_DANG_KY, null, DangKy(1, "fail@example.com"));
            Assert.IsFalse(response.Success);
            Assert.AreEqual("Không tạo được tài khoản. Vui lòng thử lại sau.", response.Message);
            Assert.AreEqual(0, await db.ScalarT<int>("SELECT COUNT(*) FROM ho_so_khach_thue"));
        }
        finally
        {
            await db.ExecuteAsync("DROP TRIGGER IF EXISTS toggle_fail_tk");
        }
    }
}

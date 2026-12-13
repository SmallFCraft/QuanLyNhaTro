using System.Text.Json;
using System.Text.RegularExpressions;
using QuanLyTro.Server.Config;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests.Mail;

[TestClass]
public sealed class EmailSettingsTests
{
    private const string SavedPassword = "new-secret";
    private static readonly SmtpOptions Fallback = new()
    {
        Host = "env.example.com", Port = 587, User = "env@example.com", Password = "env-secret", FromAddress = "env@example.com", FromName = "Env Sender",
    };
    private static readonly SessionInfo Admin = new(1, "admin", VaiTroNguoiDung.Administrator, null, null, "admin-token");
    private static readonly SessionInfo Owner = new(2, "owner", VaiTroNguoiDung.ChuTro, null, null, "owner-token");

    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value, JsonDefaults.Options);

    private static async Task<(Database Db, EmailSettingsService Service)> OpenAsync(IsolatedTestDb isolated, SmtpOptions? fallback = null)
    {
        await isolated.InitializeAsync();
        await new SchemaInitializer(isolated.Db).InitializeAsync();
        var service = new EmailSettingsService(fallback ?? Fallback);
        await service.LoadAsync(isolated.Db);
        return (isolated.Db, service);
    }

    private static Task<string> SavedValueAsync(Database db, string column) =>
        db.ScalarT<string>($"SELECT {column} FROM cau_hinh_email WHERE id=1");

    private static Task<int> SavedRowsAsync(Database db) =>
        db.ScalarT<int>("SELECT COUNT(*) FROM cau_hinh_email");

    [TestMethod]
    public async Task Schema_CreatesEmailSettingsTable()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        await new SchemaInitializer(isolated.Db).InitializeAsync();
        var columns = await isolated.Db.QueryAsync(
            "SELECT column_name AS ten_cot FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='cau_hinh_email'");
        CollectionAssert.AreEquivalent(
            new[] { "id", "host", "port", "nguoi_dung", "mat_khau", "dia_chi_gui", "ten_gui", "ngay_cap_nhat" },
            columns.Select(r => (string)r["ten_cot"]!).ToArray());
    }

    [TestMethod]
    public async Task NotSaved_UsesFallback_AndNeverReturnsPassword()
    {
        await using var isolated = new IsolatedTestDb();
        var (_, service) = await OpenAsync(isolated);
        var view = Json(service.View(Admin));
        Assert.IsFalse(view.GetProperty("daLuu").GetBoolean());
        Assert.IsTrue(view.GetProperty("dangHoatDong").GetBoolean());
        Assert.AreEqual("env.example.com", view.GetProperty("host").GetString());
        Assert.IsTrue(view.GetProperty("coMatKhau").GetBoolean());
        Assert.IsFalse(view.TryGetProperty("ngayCapNhat", out _), "Chưa lưu thì không có ngày lưu");
        foreach (var property in view.EnumerateObject())
        {
            Assert.AreNotEqual("matKhau", property.Name);
            Assert.AreNotEqual("password", property.Name);
            Assert.AreNotEqual("env-secret", property.Value.ToString());
        }
    }

    [TestMethod]
    public async Task Save_WritesRow_SwitchesCurrent_AndSurvivesReload()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        await service.SaveAsync(Admin, db, Json(new
        {
            host = "smtp.example.com", port = 465, nguoiDung = "User@Example.com", matKhau = SavedPassword, diaChiGui = "NoReply@Example.com", tenGui = "Nhà trọ A",
        }));

        var row = (await db.QueryAsync("SELECT host, port, nguoi_dung, mat_khau, dia_chi_gui, ten_gui, ngay_cap_nhat FROM cau_hinh_email WHERE id=1")).Single();
        Assert.AreEqual("smtp.example.com", row["host"]);
        Assert.AreEqual(465, Convert.ToInt32(row["port"]));
        Assert.AreEqual("User@Example.com", row["nguoi_dung"]);
        Assert.AreEqual(SavedPassword, row["mat_khau"]);
        Assert.AreEqual("NoReply@example.com", row["dia_chi_gui"]);
        Assert.AreEqual("Nhà trọ A", row["ten_gui"]);
        Assert.AreNotEqual(DBNull.Value, row["ngay_cap_nhat"]);

        Assert.IsTrue(service.IsSaved);
        Assert.AreEqual(465, service.Current.Port);
        Assert.AreEqual(SavedPassword, service.Current.Password);
        var view = Json(service.View(Admin));
        Assert.IsTrue(view.GetProperty("daLuu").GetBoolean());
        StringAssert.Matches(view.GetProperty("ngayCapNhat").GetString()!, new Regex(@"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$"));

        // Khởi động lại: service mới đọc lại đúng bản đã lưu, không về .env.
        var reloaded = new EmailSettingsService(new SmtpOptions());
        await reloaded.LoadAsync(db);
        Assert.IsTrue(reloaded.IsSaved);
        Assert.AreEqual("smtp.example.com", reloaded.Current.Host);
        Assert.AreEqual(465, reloaded.Current.Port);
        Assert.AreEqual("User@Example.com", reloaded.Current.User);
        Assert.AreEqual(SavedPassword, reloaded.Current.Password);
        Assert.AreEqual("NoReply@example.com", reloaded.Current.FromAddress);
        Assert.AreEqual("Nhà trọ A", reloaded.Current.FromName);
    }

    [TestMethod]
    public async Task Save_BlankPassword_KeepsEffectivePassword()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        const string host = "env.example.com";
        foreach (var payload in new object[]
        {
            new { host, port = 587, nguoiDung = "env@example.com", diaChiGui = "env@example.com", tenGui = "Env Sender" },
            new { host, port = 587, nguoiDung = "env@example.com", matKhau = "", diaChiGui = "env@example.com", tenGui = "Env Sender" },
        })
        {
            await service.SaveAsync(Admin, db, Json(payload));
            Assert.AreEqual("env-secret", await SavedValueAsync(db, "mat_khau"), "Mật khẩu của .env được giữ lại cho bản lưu đầu tiên");
        }

        await service.SaveAsync(Admin, db, Json(new { host, port = 587, nguoiDung = "env@example.com", matKhau = SavedPassword, diaChiGui = "env@example.com", tenGui = "Env Sender" }));
        await service.SaveAsync(Admin, db, Json(new { host, port = 587, nguoiDung = "env@example.com", diaChiGui = "env@example.com", tenGui = "Tên mới" }));
        Assert.AreEqual(SavedPassword, await SavedValueAsync(db, "mat_khau"));
        Assert.AreEqual("Tên mới", service.Current.FromName);
    }

    [TestMethod]
    public async Task Save_BlankPasswordWithChangedHostOrUser_IsRejected()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        const string message = "Đổi máy chủ hoặc tài khoản thì phải nhập lại mật khẩu SMTP.";
        foreach (var payload in new object[]
        {
            new { host = "other.example.com", port = 587, nguoiDung = "env@example.com", diaChiGui = "env@example.com" },
            new { host = "env.example.com", port = 587, nguoiDung = "other@example.com", diaChiGui = "env@example.com" },
        })
        {
            var error = await Assert.ThrowsExceptionAsync<ValidationException>(() => service.SaveAsync(Admin, db, Json(payload)));
            Assert.AreEqual(message, error.Message);
        }
        Assert.AreEqual(0, await SavedRowsAsync(db));
        Assert.AreEqual("env.example.com", service.Current.Host);
        Assert.IsFalse(service.IsSaved);

        // Khác hoa thường ở máy chủ vẫn là cùng một máy chủ nên được giữ mật khẩu.
        await service.SaveAsync(Admin, db, Json(new { host = "ENV.EXAMPLE.COM", port = 587, nguoiDung = "env@example.com", diaChiGui = "env@example.com" }));
        Assert.AreEqual("env-secret", await SavedValueAsync(db, "mat_khau"));
    }

    [TestMethod]
    public async Task Save_InvalidInput_IsRejectedAndChangesNothing()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        const string host = "smtp.example.com", user = "u@example.com", from = "u@example.com";
        var cases = new (object Payload, string Message)[]
        {
            (new { host, port = "587", nguoiDung = user, diaChiGui = from }, "Cổng SMTP phải là số từ 1 đến 65535."),
            (new { host, port = 0, nguoiDung = user, diaChiGui = from }, "Cổng SMTP phải là số từ 1 đến 65535."),
            (new { host, port = 65536, nguoiDung = user, diaChiGui = from }, "Cổng SMTP phải là số từ 1 đến 65535."),
            (new { host = "", port = 587, nguoiDung = user, diaChiGui = from }, "Máy chủ SMTP không được để trống."),
            (new { host = 123, port = 587, nguoiDung = user, diaChiGui = from }, "Máy chủ SMTP không được để trống."),
            (new { host = "smtp example.com", port = 587, nguoiDung = user, diaChiGui = from }, "Máy chủ SMTP không được chứa khoảng trắng."),
            (new { host = new string('a', 256), port = 587, nguoiDung = user, diaChiGui = from }, "Máy chủ SMTP tối đa 255 ký tự."),
            (new { host, port = 587, nguoiDung = "", diaChiGui = from }, "Tài khoản SMTP không được để trống."),
            (new { host, port = 587, nguoiDung = new string('u', 255), diaChiGui = from }, "Tài khoản SMTP không hợp lệ."),
            (new { host, port = 587, nguoiDung = user, diaChiGui = "khong-phai-email", matKhau = "p" }, "Địa chỉ gửi không phải là một email hợp lệ."),
            (new { host, port = 587, nguoiDung = user, diaChiGui = from, matKhau = "p", tenGui = new string('t', 101) }, "Tên gửi không hợp lệ."),
            (new { host, port = 587, nguoiDung = user, diaChiGui = from, matKhau = new string('p', 501) }, "Mật khẩu SMTP không hợp lệ."),
        };
        foreach (var (payload, message) in cases)
        {
            var error = await Assert.ThrowsExceptionAsync<ValidationException>(() => service.SaveAsync(Admin, db, Json(payload)));
            Assert.AreEqual(message, error.Message, payload.ToString());
            Assert.AreEqual(0, await SavedRowsAsync(db), message);
            Assert.IsFalse(service.IsSaved, message);
            Assert.AreEqual("env.example.com", service.Current.Host, message);
        }
    }

    [TestMethod]
    public async Task Save_KeepsPasswordVerbatim()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        const string password = "  pw-ở-nhà  ";
        await service.SaveAsync(Admin, db, Json(new { host = "smtp.example.com", port = 587, nguoiDung = "u@example.com", matKhau = password, diaChiGui = "u@example.com" }));
        Assert.AreEqual(password, await SavedValueAsync(db, "mat_khau"));
        Assert.AreEqual(password, service.Current.Password);
    }

    [TestMethod]
    public async Task Save_BlankFromAddress_UsesUser_AndBlankNameUsesDefault()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        await service.SaveAsync(Admin, db, Json(new { host = "smtp.example.com", port = 587, nguoiDung = "User@Example.com", matKhau = "p" }));
        Assert.AreEqual("User@example.com", await SavedValueAsync(db, "dia_chi_gui"));
        Assert.AreEqual("Quản lý nhà trọ", await SavedValueAsync(db, "ten_gui"));

        await service.SaveAsync(Admin, db, Json(new { host = "smtp.example.com", port = 587, nguoiDung = "User@Example.com", diaChiGui = "  ", tenGui = "  " }));
        Assert.AreEqual("User@example.com", await SavedValueAsync(db, "dia_chi_gui"));
        Assert.AreEqual("Quản lý nhà trọ", await SavedValueAsync(db, "ten_gui"));
    }

    [TestMethod]
    public async Task BlankPasswordWithoutAnyStoredPassword_IsRejected()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated, new SmtpOptions { Host = "env.example.com", User = "env@example.com" });
        var error = await Assert.ThrowsExceptionAsync<ValidationException>(() =>
            service.SaveAsync(Admin, db, Json(new { host = "env.example.com", port = 587, nguoiDung = "env@example.com", diaChiGui = "env@example.com" })));
        Assert.AreEqual("Nhập mật khẩu SMTP.", error.Message);
        Assert.AreEqual(0, await SavedRowsAsync(db));
    }

    [TestMethod]
    public async Task Delete_RemovesRow_AndReturnsToFallback()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        await service.SaveAsync(Admin, db, Json(new { host = "smtp.example.com", port = 587, nguoiDung = "u@example.com", matKhau = SavedPassword, diaChiGui = "u@example.com" }));

        await service.DeleteAsync(Admin, db);
        Assert.AreEqual(0, await SavedRowsAsync(db));
        Assert.AreEqual("env.example.com", service.Current.Host);
        Assert.AreEqual("env-secret", service.Current.Password);
        Assert.IsFalse(service.IsSaved);
        Assert.IsFalse(Json(service.View(Admin)).GetProperty("daLuu").GetBoolean());

        await service.DeleteAsync(Admin, db); // Chưa từng lưu: vẫn thành công, không ném lỗi.
        Assert.AreEqual("env.example.com", service.Current.Host);
    }

    [TestMethod]
    public async Task CorruptedSavedRow_IsStillUsed_ButReportedInvalid()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        await db.ExecuteAsync(
            "INSERT INTO cau_hinh_email (id, host, port, nguoi_dung, mat_khau, dia_chi_gui, ten_gui, ngay_cap_nhat) VALUES (1, 'smtp.example.com', 70000, 'u@example.com', 'p', 'u@example.com', 'A', NOW())");
        await service.LoadAsync(db);
        Assert.IsTrue(service.IsSaved);
        Assert.AreEqual(70000, service.Current.Port);
        Assert.IsFalse(service.Current.IsValid);
        var view = Json(service.View(Admin));
        Assert.IsFalse(view.GetProperty("dangHoatDong").GetBoolean());
        Assert.AreEqual("smtp.example.com", view.GetProperty("host").GetString());

        var error = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() =>
            new SmtpEmailSender(() => service.Current).SendAsync(EmailTemplates.Verification("a@example.com", "012345")));
        StringAssert.Contains(error.Message, "không hợp lệ");
    }

    [TestMethod]
    public async Task InvalidFallbackPort_IsReturnedRaw()
    {
        await using var isolated = new IsolatedTestDb();
        var (_, service) = await OpenAsync(isolated, new SmtpOptions { Host = "env.example.com", Port = 0, User = "u@example.com", Password = "p", FromAddress = "u@example.com" });
        var view = Json(service.View(Admin));
        Assert.AreEqual(0, view.GetProperty("port").GetInt32());
        Assert.IsFalse(view.GetProperty("dangHoatDong").GetBoolean());
    }

    [TestMethod]
    public async Task Service_DeniesNonAdministrator()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var valid = Json(new { host = "smtp.example.com", port = 587, nguoiDung = "u@example.com", matKhau = "p", diaChiGui = "u@example.com" });
        Assert.ThrowsException<NotFoundOrDeniedException>(() => service.View(Owner));
        await Assert.ThrowsExceptionAsync<NotFoundOrDeniedException>(() => service.SaveAsync(Owner, db, valid));
        await Assert.ThrowsExceptionAsync<NotFoundOrDeniedException>(() => service.DeleteAsync(Owner, db));
        Assert.AreEqual(0, await SavedRowsAsync(db));
    }

    private static readonly (string Action, object? Data)[] EmailSettingsCalls =
    {
        (ActionNames.CAU_HINH_EMAIL_LAY, null),
        (ActionNames.CAU_HINH_EMAIL_LUU, new { host = "smtp.example.com", port = 587, nguoiDung = "u@example.com", matKhau = "p", diaChiGui = "u@example.com" }),
        (ActionNames.CAU_HINH_EMAIL_XOA, null),
    };

    private static async Task<(RequestRouter Router, string Token)> RouterAsync(Database db, VaiTroNguoiDung role, EmailSettingsService service)
    {
        var sessions = new SessionStore();
        var name = "email-" + role;
        var id = await db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES (@name, 'unused', @name, @role)",
            new { name, role = role.ToString() });
        const string token = "email-router-token";
        await sessions.AddAsync(new SessionInfo(id, name, role, null, null, token));
        return (new RequestRouter(db, sessions, emailVerification: new EmailVerification(new EmailFixture()), emailSettings: service), token);
    }

    [TestMethod]
    public async Task Administrator_EmailSettings_WorkOnlyFromServerConsole()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, token) = await RouterAsync(db, VaiTroNguoiDung.Administrator, service);
        foreach (var (action, data) in EmailSettingsCalls)
            Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(action, token, data), new ClientContext("tcp"))).Success, action);
        Assert.AreEqual(0, await SavedRowsAsync(db), "Qua socket TCP không được ghi gì");

        var loaded = await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.CAU_HINH_EMAIL_LAY, token));
        Assert.IsTrue(loaded.Success, loaded.Message);
        Assert.IsFalse(JsonSerializer.SerializeToElement(loaded.Data, JsonDefaults.Options).GetProperty("daLuu").GetBoolean());

        var saved = await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.CAU_HINH_EMAIL_LUU, token, EmailSettingsCalls[1].Data));
        Assert.IsTrue(saved.Success, saved.Message);
        Assert.AreEqual(1, await SavedRowsAsync(db));
        Assert.AreEqual("smtp.example.com", service.Current.Host);
        Assert.AreEqual("p", service.Current.Password);
        Assert.IsFalse(JsonSerializer.SerializeToElement(saved.Data, JsonDefaults.Options).TryGetProperty("matKhau", out _), "Phản hồi không mang mật khẩu");

        var deleted = await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.CAU_HINH_EMAIL_XOA, token));
        Assert.IsTrue(deleted.Success, deleted.Message);
        Assert.AreEqual(0, await SavedRowsAsync(db));
        Assert.AreEqual("env.example.com", service.Current.Host);
    }

    [TestMethod]
    public async Task StaleGrantRow_CannotReadOrWriteEmailSettings()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        await db.ExecuteAsync("INSERT INTO quyen_vai_tro_tuy_chinh (vai_tro) VALUES ('CongAn') ON DUPLICATE KEY UPDATE ngay_cap_nhat=NOW()");
        await db.ExecuteAsync("INSERT IGNORE INTO quyen_vai_tro (vai_tro, hanh_dong) VALUES ('CongAn', @a)", new { a = ActionNames.CAU_HINH_EMAIL_LUU });
        var (router, token) = await RouterAsync(db, VaiTroNguoiDung.CongAn, service);
        foreach (var (action, data) in EmailSettingsCalls)
            Assert.IsFalse((await router.HandleAsync(RequestPacket.Create(action, token, data), new ClientContext("tcp"))).Success, action);
        Assert.AreEqual(0, await SavedRowsAsync(db));
        Assert.AreEqual("env.example.com", service.Current.Host);
    }

    [TestMethod]
    public async Task TableQueryPayload_IsDeniedForEmailSettings()
    {
        await using var isolated = new IsolatedTestDb();
        var (db, service) = await OpenAsync(isolated);
        var (router, token) = await RouterAsync(db, VaiTroNguoiDung.Administrator, service);
        var response = await router.HandleConsoleAsync(RequestPacket.Create(ActionNames.CAU_HINH_EMAIL_LUU, token, new { table = true }));
        Assert.IsFalse(response.Success);
        Assert.AreEqual(new NotFoundOrDeniedException().Message, response.Message);
        Assert.AreEqual(0, await SavedRowsAsync(db));
    }
}

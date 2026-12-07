using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
public class AccountPasswordValidationTests
{
    private readonly IsolatedTestDb _isolated = new();
    private Database _db = null!;
    private AccountService _accounts = null!;
    private int _ownerId, _tenantId;
    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value);

    [TestInitialize]
    public async Task Setup()
    {
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        _ownerId = await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('owner',@h,'Owner','ChuTro')",
            new { h = PasswordHasher.Hash("fixture-pass") });
        _tenantId = await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('tenant',@h,'Tenant','KhachThue')",
            new { h = PasswordHasher.Hash("fixture-pass") });
        await _db.ExecuteAsync(
            "INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan) VALUES (@t,'000000000009','2000-01-01','0000000009','Fixture')",
            new { t = _tenantId });
        _accounts = new AccountService(_db, new SessionStore());
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    private static SessionInfo Session(int id, VaiTroNguoiDung role) => new(id, "fixture", role, null, null, "fixture");

    private async Task<string> Hash(int id) =>
        await _db.ScalarT<string>("SELECT mat_khau_hash FROM tai_khoan WHERE id=@id", new { id })
        ?? throw new InvalidOperationException("Fixture account is missing.");

    [TestMethod]
    public async Task Login_RejectsOversizedInput_AndKeepsShortExistingPasswordsUsable()
    {
        foreach (var (user, password) in new[] { (new string('a', 255), "fixture-pass"), ("tenant", new string('a', 201)) })
            await Assert.ThrowsExceptionAsync<ValidationException>(() => _accounts.LoginAsync(Json(new { tenDangNhap = user, matKhau = password })));
        await _db.ExecuteAsync("UPDATE tai_khoan SET mat_khau_hash=@h WHERE id=@t",
            new { h = PasswordHasher.Hash("short"), t = _tenantId });
        Assert.IsNotNull(await _accounts.LoginAsync(Json(new { tenDangNhap = "tenant", matKhau = "short" })));
    }

    [TestMethod]
    public async Task Create_RejectsOversizedIdentity_WithoutWriting()
    {
        var owner = Session(_ownerId, VaiTroNguoiDung.ChuTro);
        foreach (var (field, value) in new (string, object)[] {
            ("tenDangNhap", new string('a', 51)), ("hoTen", new string('a', 101)),
            ("matKhau", new string('a', 201)), ("matKhau", "      ") })
        {
            var data = new Dictionary<string, object> {
                ["tenDangNhap"] = "newstaff", ["matKhau"] = "fixture-pass", ["hoTen"] = "New", ["vaiTro"] = "NhanVien" };
            data[field] = value;
            await Assert.ThrowsExceptionAsync<ValidationException>(() => _accounts.CreateAsync(owner, Json(data)), field);
        }
        Assert.AreEqual(2, await _db.ScalarT<int>("SELECT COUNT(*) FROM tai_khoan"));
    }

    [TestMethod]
    public async Task ChangePassword_EnforcesLoginLimits_AndKeepsOldHashOnReject()
    {
        var tenant = Session(_tenantId, VaiTroNguoiDung.KhachThue);
        foreach (var bad in new[] { "      ", new string('a', 201) })
            await Assert.ThrowsExceptionAsync<ValidationException>(() =>
                _accounts.ChangePasswordAsync(tenant, Json(new { matKhauCu = "fixture-pass", matKhauMoi = bad })));
        Assert.IsTrue(PasswordHasher.Verify("fixture-pass", await Hash(_tenantId)));
        await _accounts.ChangePasswordAsync(tenant, Json(new { matKhauCu = "fixture-pass", matKhauMoi = "new-pass" }));
        Assert.IsTrue(PasswordHasher.Verify("new-pass", await Hash(_tenantId)));
    }

    [TestMethod]
    public async Task ResetPassword_EnforcesLoginLimits()
    {
        var owner = Session(_ownerId, VaiTroNguoiDung.ChuTro);
        foreach (var bad in new[] { "      ", new string('a', 201) })
            await Assert.ThrowsExceptionAsync<ValidationException>(() =>
                _accounts.ResetPasswordAsync(owner, Json(new { tenDangNhap = "tenant", matKhauMoi = bad })));
        Assert.IsTrue(PasswordHasher.Verify("fixture-pass", await Hash(_tenantId)));
    }
}

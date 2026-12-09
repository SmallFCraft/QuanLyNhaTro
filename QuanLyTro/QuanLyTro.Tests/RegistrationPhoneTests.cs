using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Tests;

[TestClass]
public class RegistrationPhoneTests
{
    [DataTestMethod]
    [DataRow("0912345678", true)]
    [DataRow("091234567", true)]
    [DataRow("1234567890", true)]
    [DataRow("+84 912 345 678", false)]
    [DataRow("02438765432", false)]
    [DataRow("+84 (24) 3876-5432", false)]
    [DataRow("+842363456789", false)]
    [DataRow("09123456789", false)]
    [DataRow("0241234567", true)]
    [DataRow("12345678", false)]
    [DataRow("01234567891", false)]
    [DataRow("+840912345678", false)]
    [DataRow("09+12345678", false)]
    [DataRow("０９１２３４５６７８", false)]
    public async Task PublicRegistration_ChecksPhoneBeforeEmailVerification(string phone, bool valid)
    {
        var db = new Database("not-a-connection-string");
        var service = new TenantService(new TenantRepository(db), new RoomRepository(db), new SiteRepository(db));
        var request = JsonSerializer.SerializeToElement(new
        {
            tenDangNhap = "test", matKhau = "fixture-only", hoTen = "Test", cccd = "100000000099",
            ngaySinh = "2000-01-01", soDienThoai = phone, queQuan = "Test", email = "guest@example.com"
        });
        var error = await Assert.ThrowsExceptionAsync<ValidationException>(() => service.RegisterAsync(request));
        StringAssert.Contains(error.Message, valid ? "xác minh email" : "điện thoại");
    }
}

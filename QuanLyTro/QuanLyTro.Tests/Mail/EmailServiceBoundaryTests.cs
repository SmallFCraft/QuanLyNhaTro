using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Tests.Mail;

[TestClass]
public class EmailServiceBoundaryTests
{
    [DataTestMethod]
    [DataRow(null)]
    [DataRow("")]
    [DataRow("bad-address")]
    public async Task Registration_InvalidEmail_IsRejectedBeforeDatabaseAccess(string? email)
    {
        var db = new Database("not-a-connection-string");
        var service = new TenantService(new TenantRepository(db), new RoomRepository(db), new SiteRepository(db));
        var data = JsonSerializer.SerializeToElement(new
        {
            tenDangNhap = "test", matKhau = "test-password", hoTen = "Test", cccd = "100000000099",
            ngaySinh = "2000-01-01", soDienThoai = "0900000000", queQuan = "Test", email
        });
        await Assert.ThrowsExceptionAsync<ValidationException>(() => service.RegisterAsync(data));
    }

    [DataTestMethod]
    [DataRow(null)]
    [DataRow("")]
    [DataRow("first@example.com,second@example.com")]
    [DataRow("người@example.com")]
    [DataRow("first@example.com\r\nBcc: second@example.com")]
    public async Task Booking_InvalidEmail_IsRejectedBeforeDatabaseAccess(string? email)
    {
        // An invalid connection string makes accidental database access fail immediately.
        var db = new Database("not-a-connection-string");
        var service = new DatLichService(new DatLichRepository(db), new RoomRepository(db));
        var data = JsonSerializer.SerializeToElement(new
        {
            phongId = 1, hoTen = "Test", soDienThoai = "0900000000",
            thoiGian = DateTime.Now.AddDays(1), email
        });

        await Assert.ThrowsExceptionAsync<ValidationException>(() => service.BookPublicAsync(data));
    }
}

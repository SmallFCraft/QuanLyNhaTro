using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Tests;

[TestClass]
public class ViewingAuthorizationTests
{
    [DataTestMethod]
    [DataRow("employees")]
    [DataRow("assign")]
    [DataRow("accept")]
    [DataRow("complete")]
    public async Task Reception_CannotAssignOrPerformViewing_BeforeDatabaseAccess(string operation)
    {
        var service = new LichKiemTraService(new LichKiemTraRepository(new Database("not-a-connection-string")));
        var session = new SessionInfo(1, "fixture", VaiTroNguoiDung.LeTan, null, null, "fixture");
        var data = JsonSerializer.SerializeToElement(new { lichId = 1, nhanVienId = 2, ketQua = "Đã xem phòng" });
        await Assert.ThrowsExceptionAsync<NotFoundOrDeniedException>(() => operation switch
        {
            "employees" => service.ListEmployeesAsync(session),
            "assign" => service.AssignEmployeeAsync(session, data),
            "accept" => service.AcceptTaskAsync(session, data),
            _ => service.CompleteTaskAsync(session, data)
        });
    }

    [DataTestMethod]
    [DataRow("employees")]
    [DataRow("assign")]
    public async Task ManagerWithoutSite_CannotAssign_BeforeDatabaseAccess(string operation)
    {
        var service = new LichKiemTraService(new LichKiemTraRepository(new Database("not-a-connection-string")));
        var session = new SessionInfo(1, "fixture", VaiTroNguoiDung.QuanLy, null, null, "fixture");
        var data = JsonSerializer.SerializeToElement(new { lichId = 1, nhanVienId = 2 });
        await Assert.ThrowsExceptionAsync<NotFoundOrDeniedException>(() => operation == "employees"
            ? service.ListEmployeesAsync(session) : service.AssignEmployeeAsync(session, data));
    }
}

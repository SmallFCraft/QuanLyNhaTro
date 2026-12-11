using QuanLyTro.Server.Data;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
public sealed class ManagerStaffRegressionTests
{
    [TestMethod]
    public async Task Isolated_ManagerRoomEventsDeliverOnlyToAssignedRoomAndCurrentSession()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var room = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'A1',100,2)", new { site });
        var room2 = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'A2',100,2)", new { site });
        var employeeId = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES('employee','fixture','Employee','NhanVien')");
        var managerId = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES('manager','fixture','Manager','QuanLy',@site)", new { site });
        var checkId = await db.ExecuteAsync("INSERT INTO lich_kiem_tra(phong_id,nhan_vien_id,thoi_gian,trang_thai) VALUES(@room,@employeeId,NOW(),'DaDuyet')", new { room, employeeId });
        var sessions = new SessionStore();
        var employee = new SessionInfo(employeeId, "employee", VaiTroNguoiDung.NhanVien, null, null, "employee-token");
        await sessions.AddAsync(employee);
        var router = new QuanLyTro.Server.Network.RequestRouter(db, sessions);
        var change = new QuanLyTro.Server.Network.RequestRouter.TableChange(["tasks"], site, 1, room);
        Assert.IsNotNull(await router.ChangeForAsync(employee.Token, change, false));
        Assert.IsNull(await router.ChangeForAsync(employee.Token, change with { RoomId = room2 }, false));
        Assert.IsNull(await router.ChangeForAsync(employee.Token, change with { RoomId = null }, false));
        await db.ExecuteAsync("UPDATE lich_kiem_tra SET trang_thai='TuChoi' WHERE id=@checkId", new { checkId });
        Assert.IsNull(await router.ChangeForAsync(employee.Token, change, false));
        await db.ExecuteAsync("UPDATE lich_kiem_tra SET trang_thai='DaDuyet' WHERE id=@checkId", new { checkId });
        Assert.IsNotNull(await router.ChangeForAsync(employee.Token, change, false));
        await sessions.AddAsync(employee with { Token = "employee-new-token" });
        Assert.IsNull(await router.ChangeForAsync(employee.Token, change, false));
        Assert.IsNotNull(await router.ChangeForAsync("employee-new-token", change, false));
    }
}

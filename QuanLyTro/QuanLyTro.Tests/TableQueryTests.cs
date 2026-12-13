using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
public sealed class TableQueryTests
{
    private static JsonElement Json(object value) => JsonSerializer.SerializeToElement(value, JsonDefaults.Options);

    [TestMethod]
    public void Query_RejectsUnboundedPagesAndUnsafeSorts()
    {
        foreach (var invalid in new object[] { new { length = -1 }, new { length = "25" }, new { start = new { value = 0 } }, new { draw = false }, new { start = -1 }, new { sortDir = "drop" }, new { search = new string('x', 101) } })
            Assert.ThrowsException<ValidationException>(() => TableQuery.Parse(Json(invalid)));
        var query = TableQuery.Parse(Json(new { length = 100, start = 50, draw = 3, search = " x ", sortKey = "name", sortDir = "desc" }));
        Assert.AreEqual(25, query.Length);
        Assert.AreEqual("x", query.Search);
        Assert.ThrowsException<ValidationException>(() => query.Order(new Dictionary<string, string> { ["id"] = "id" }, "id DESC"));
    }

    [TestMethod]
    public async Task Isolated_RouterTablesKeepRbacAndLegacyResponses()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var a = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var who = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES('manager','fixture','Manager','QuanLy',@a)", new { a });
        var sessions = new SessionStore();
        await sessions.AddAsync(new(who, "manager", VaiTroNguoiDung.QuanLy, a, null, "isolated-session"));
        var router = new QuanLyTro.Server.Network.RequestRouter(db, sessions);
        var context = new QuanLyTro.Server.Network.ClientContext("isolated");
        var table = await router.HandleAsync(RequestPacket.Create(ActionNames.PHONG_LAY_TAT_CA, "isolated-session", new { table = true }), context);
        Assert.IsTrue(table.Success, table.Message);
        Assert.AreEqual(0, Json(table.Data!).GetProperty("recordsTotal").GetInt32());
        var legacy = await router.HandleAsync(RequestPacket.Create(ActionNames.PHONG_LAY_TAT_CA, "isolated-session"), context);
        Assert.IsTrue(legacy.Success, legacy.Message);
        Assert.AreEqual(JsonValueKind.Array, Json(legacy.Data!).ValueKind);
        var denied = await router.HandleAsync(RequestPacket.Create(ActionNames.TAI_KHOAN_LAY_TAT_CA, "isolated-session", new { table = true }), context);
        Assert.IsFalse(denied.Success);
    }

    [TestMethod]
    public async Task Isolated_EmployeeTablesPreserveRedactionAndActionGuards()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var who = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES('worker','fixture','Worker','NhanVien')");
        var room = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'A1',100,2)", new { site });
        var booking = await db.ExecuteAsync("INSERT INTO dat_lich_xem_phong(phong_id,ho_ten,so_dien_thoai,email,thoi_gian,chuyen_thue_luc,xac_nhan_boi) VALUES(@room,'Fixture','0000000000','fixture@example.invalid',NOW(),NOW(),@who)", new { room, who });
        await db.ExecuteAsync("INSERT INTO lich_kiem_tra(phong_id,dat_lich_id,nhan_vien_id,thoi_gian) VALUES(@room,@booking,@who,NOW())", new { room, booking, who });
        var service = new TableListService(db);
        var worker = new SessionInfo(who, "worker", VaiTroNguoiDung.NhanVien, null, null, "fixture");
        foreach (var outcome in new[] { "Z result", "A result" })
            await db.ExecuteAsync("INSERT INTO su_co(phong_id,nguoi_bao_cao_id,mo_ta,muc_do,ket_qua) VALUES(@room,@who,'Fixture','Thap',@outcome)", new { room, who, outcome });
        var incidents = Json(await service.ListAsync(ActionNames.SuCoLayTheoKhu, worker, Json(new { table = true, sortKey = "ketQua", sortDir = "asc" })));
        Assert.AreEqual("A result", incidents.GetProperty("data")[0].GetProperty("ketQua").GetString());
        var result = Json(await service.ListAsync(ActionNames.LichKiemTraCuaToi, worker, Json(new { })));
        var row = result.GetProperty("data")[0];
        Assert.AreEqual(JsonValueKind.Null, row.GetProperty("email").ValueKind);
        Assert.IsFalse(row.GetProperty("daChuyenThue").GetBoolean());
        Assert.IsFalse(row.GetProperty("daXacNhan").GetBoolean());
        Assert.IsFalse(row.TryGetProperty("taiKhoanId", out _));
        Assert.IsFalse(row.TryGetProperty("hopDongId", out _));
        foreach (var action in new[] { ActionNames.DatLichLay, ActionNames.LichKiemTraLay, ActionNames.KHACH_THUE_LAY_TRANG })
            await Assert.ThrowsExceptionAsync<NotFoundOrDeniedException>(() => service.ListAsync(action, worker, Json(new { })));
        var manager = new SessionInfo(who, "fixture", VaiTroNguoiDung.QuanLy, null, null, "fixture");
        await service.ListAsync(ActionNames.DeXuatLayTatCa, manager, Json(new { }));
    }

    [TestMethod]
    public async Task Isolated_RouterNotifiesOnlySuccessfulWriteActions()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var ownerId = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES('manager','fixture','Manager','QuanLy',@site)", new { site });
        var sessions = new SessionStore();
        var session = new SessionInfo(ownerId, "manager", VaiTroNguoiDung.QuanLy, site, null, "fixture");
        await sessions.AddAsync(session);
        var router = new QuanLyTro.Server.Network.RequestRouter(db, sessions);
        var changes = new List<QuanLyTro.Server.Network.RequestRouter.TableChange>();
        router.DataChanged += _ => throw new InvalidOperationException("fixture subscriber failure");
        router.DataChanged += changes.Add;
        var server = new QuanLyTro.Server.Network.TcpServer(new QuanLyTro.Server.Config.ServerOptions { TcpPort = 0 }, router.HandleAsync, sessions);
        await server.StartAsync(CancellationToken.None);
        try
        {
        var monitor = await server.MonitorAsync("127.0.0.1");
        using var client = new QuanLyTro.Client.Network.TcpClientTransport("127.0.0.1", monitor!.CongTcp);
        var pushed = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        client.DataChanged += json => pushed.TrySetResult(json);
        Assert.IsTrue((await client.SendAsync(ActionNames.PHONG_LAY_TAT_CA, session.Token)).Success);
        var context = new QuanLyTro.Server.Network.ClientContext("isolated");
        var write = await router.HandleAsync(RequestPacket.Create(ActionNames.PHONG_THEM, session.Token,
            new { khuTroId = site, soPhong = "A1", giaThue = 100, soNguoiToiDa = 2 }), context);
        Assert.IsTrue(write.Success, write.Message);
        using (var push = JsonDocument.Parse(await pushed.Task.WaitAsync(TimeSpan.FromSeconds(3))))
            Assert.AreEqual("rooms", push.RootElement.GetProperty("topics")[0].GetString());
        Assert.AreEqual(1, changes.Count);
        CollectionAssert.Contains(changes[0].Topics, "rooms");
        Assert.AreEqual(site, changes[0].SiteId);
        Assert.AreEqual(Json(write.Data!).GetProperty("phongId").GetInt32(), changes[0].RoomId);
        Assert.AreEqual(session.TaiKhoanId, changes[0].AccountId);
        var eventJson = await router.ChangeForAsync(session.Token, new(["rooms"], site, 1), false);
        Assert.IsNotNull(eventJson);
        using (var payload = JsonDocument.Parse(eventJson))
        {
            Assert.AreEqual(4, payload.RootElement.EnumerateObject().Count());
            Assert.AreEqual("dataChanged", payload.RootElement.GetProperty("eventType").GetString());
        }
        var adminId = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES('admin','fixture','Admin','Administrator')");
        await sessions.AddAsync(new(adminId, "admin", VaiTroNguoiDung.Administrator, null, null, "admin-fixture"));
        Assert.IsNotNull(await router.ChangeForAsync("admin-fixture", new(["accounts"], null, 1), true));
        Assert.IsNull(await router.ChangeForAsync("admin-fixture", new(["accounts"], null, 1), false));
        Assert.IsNull(await router.ChangeForAsync(session.Token, new(["rooms"], site, 1), true));
        Assert.IsNull(await router.ChangeForAsync("missing", new(["rooms"], site, 1), false));
        Assert.IsNull(await router.ChangeForAsync(session.Token, new(["rooms"], site + 1, 1), false));
        Assert.IsNull(await router.ChangeForAsync(session.Token, new(["rooms"], null, 1), false));
        await db.ExecuteAsync("UPDATE tai_khoan SET bi_khoa=1 WHERE id=@ownerId", new { ownerId });
        Assert.IsNull(await router.ChangeForAsync(session.Token, new(["rooms"], site, 1), false));
        await db.ExecuteAsync("UPDATE tai_khoan SET bi_khoa=0 WHERE id=@ownerId", new { ownerId });
        var duplicate = await router.HandleAsync(RequestPacket.Create(ActionNames.PHONG_THEM, session.Token,
            new { khuTroId = site, soPhong = "A1", giaThue = 100, soNguoiToiDa = 2 }), context);
        Assert.IsFalse(duplicate.Success);
        Assert.AreEqual(1, changes.Count);
        var read = await router.HandleAsync(RequestPacket.Create(ActionNames.PHONG_LAY_TAT_CA, session.Token), context);
        Assert.IsTrue(read.Success);
        Assert.AreEqual(1, changes.Count);
        }
        finally { await server.StopAsync(); }
    }

    [TestMethod]
    public async Task Isolated_SiteDelegationMatchesCurrentAccountAndSiteState()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var ownerId = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES('owner','fixture','Owner','ChuTro')");
        var managerId = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES('manager','fixture','Manager','QuanLy',@site)", new { site });
        await db.ExecuteAsync("UPDATE khu_tro SET quan_ly_tai_khoan_id=@managerId WHERE id=@site", new { managerId, site });
        await db.ExecuteAsync(@"INSERT INTO khu_tro_uy_quyen(khu_tro_id,quan_ly_tai_khoan_id,nguoi_cap_tai_khoan_id,so_van_ban,ngay_bat_dau,ngay_ket_thuc)
            VALUES(@site,@managerId,@ownerId,'fixture',CURDATE(),DATE_ADD(CURDATE(),INTERVAL 1 DAY))", new { site, managerId, ownerId });
        var service = new TableListService(db);
        var owner = new SessionInfo(ownerId, "fixture", VaiTroNguoiDung.ChuTro, null, null, "fixture");
        var staff = Json(await service.ListAsync(ActionNames.TAI_KHOAN_LAY_TAT_CA, owner, Json(new { search = "quản lý" })));
        Assert.AreEqual(1, staff.GetProperty("recordsFiltered").GetInt32());
        Assert.AreEqual("A", staff.GetProperty("data")[0].GetProperty("tenKhuTro").GetString());
        async Task Check(bool expected)
        {
            var result = Json(await service.ListAsync(ActionNames.KHU_TRO_LAY_TAT_CA, owner, Json(new { })));
            Assert.AreEqual(expected, result.GetProperty("data")[0].GetProperty("duocUyQuyen").GetBoolean());
        }
        await Check(true);
        await db.ExecuteAsync("UPDATE tai_khoan SET bi_khoa=1 WHERE id=@managerId", new { managerId });
        await Check(false);
        await db.ExecuteAsync("UPDATE tai_khoan SET bi_khoa=0,khu_tro_id=NULL WHERE id=@managerId", new { managerId });
        await Check(false);
        await db.ExecuteAsync("UPDATE tai_khoan SET khu_tro_id=@site WHERE id=@managerId", new { managerId, site });
        await db.ExecuteAsync("UPDATE tai_khoan SET bi_khoa=1 WHERE id=@ownerId", new { ownerId });
        await Check(false);
        await db.ExecuteAsync("UPDATE tai_khoan SET bi_khoa=0 WHERE id=@ownerId", new { ownerId });
        await db.ExecuteAsync("UPDATE khu_tro SET bi_ngung_hoat_dong=1 WHERE id=@site", new { site });
        await Check(false);
    }

    [TestMethod]
    public async Task Isolated_ReceptionActionableFilterRunsBeforePaging()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var room = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'A1',100,2)", new { site });
        for (var i = 0; i < 31; i++)
        {
            var booking = await db.ExecuteAsync("INSERT INTO dat_lich_xem_phong(phong_id,ho_ten,so_dien_thoai,email,thoi_gian,chuyen_thue_luc) VALUES(@room,'Fixture',@phone,'fixture@example.invalid',NOW(),@moved)", new { room, phone = i.ToString("D10"), moved = i == 30 ? (DateTime?)DateTime.Now : null });
            await db.ExecuteAsync("INSERT INTO lich_kiem_tra(phong_id,dat_lich_id,thoi_gian,trang_thai) VALUES(@room,@booking,NOW(),@status)", new { room, booking, status = i < 28 ? "DaDuyet" : i == 28 ? "ChoDuyet" : "HoanThanh" });
        }
        var user = new SessionInfo(1, "fixture", VaiTroNguoiDung.LeTan, null, null, "fixture");
        var result = Json(await new TableListService(db).ListAsync(ActionNames.LichKiemTraLay, user, Json(new { actionable = true })));
        Assert.AreEqual(31, result.GetProperty("recordsTotal").GetInt32());
        Assert.AreEqual(2, result.GetProperty("recordsFiltered").GetInt32());
        Assert.AreEqual(2, result.GetProperty("data").GetArrayLength());
        Assert.AreEqual(2, result.GetProperty("summary").GetProperty("actionable").GetInt32());
    }

    [TestMethod]
    public async Task Isolated_AllTableSqlRunsOnCurrentSchema()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        await new SchemaInitializer(isolated.Db).InitializeAsync();
        var service = new TableListService(isolated.Db);
        var owner = new SessionInfo(1, "fixture", VaiTroNguoiDung.ChuTro, null, null, "fixture");
        foreach (var action in new[] { ActionNames.PHONG_LAY_TAT_CA, ActionNames.KHU_TRO_LAY_TAT_CA,
            ActionNames.KHACH_THUE_LAY_TRANG, ActionNames.KHACH_THUE_LAY_THEO_PHONG, ActionNames.TAI_KHOAN_LAY_TAT_CA,
            ActionNames.DeXuatLayTatCa, ActionNames.SuCoLayTheoKhu, ActionNames.HopDongLayTatCa,
            ActionNames.HOA_DON_LAY_TAT_CA, ActionNames.DatLichLay, ActionNames.LichKiemTraLay,
            ActionNames.XuatHoSoTamTru, ActionNames.LichSuCuTruLay })
        {
            var result = Json(await service.ListAsync(action, owner, Json(new { search = "nonexistent" })));
            Assert.AreEqual(0, result.GetProperty("recordsFiltered").GetInt32(), action);
            Assert.AreEqual(0, result.GetProperty("data").GetArrayLength(), action);
        }
    }

    [TestMethod]
    public async Task Isolated_TenantRoomScopeAndZeroDepositMatchLegacyRules()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var room = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'A101',100,4)", new { site });
        var people = new List<int>();
        for (var i = 0; i < 3; i++)
        {
            var id = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES(@name,'fixture',@name,'KhachThue')", new { name = "tenant" + i });
            people.Add(id);
            await db.ExecuteAsync("INSERT INTO ho_so_khach_thue(tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan,phong_id) VALUES(@id,@cccd,'1990-01-01','0000000000','A',@assigned)", new { id, cccd = i.ToString("D12"), assigned = i < 2 ? (int?)room : null });
        }
        var sessions = new SessionStore();
        var tenant = new SessionInfo(people[0], "fixture", VaiTroNguoiDung.KhachThue, null, null, "fixture");
        await sessions.AddAsync(tenant);
        var router = new QuanLyTro.Server.Network.RequestRouter(db, sessions);
        Assert.IsNotNull(await router.ChangeForAsync(tenant.Token, new(["invoices"], site, 1, RoomId: room), false));
        Assert.IsNull(await router.ChangeForAsync(tenant.Token, new(["invoices"], site, 1, RoomId: room + 1), false));
        Assert.IsNull(await router.ChangeForAsync(tenant.Token, new(["invoices"], site, 1), false));
        var changes = new List<QuanLyTro.Server.Network.RequestRouter.TableChange>();
        router.DataChanged += changes.Add;
        var update = await router.HandleAsync(RequestPacket.Create(ActionNames.KHACH_THUE_CAP_NHAT_LIEN_HE, tenant.Token,
            new { soDienThoai = "0123456789" }), new("isolated"));
        Assert.IsTrue(update.Success, update.Message);
        Assert.AreEqual(room, changes.Single().RoomId);
        Assert.AreEqual(site, changes.Single().SiteId);
        Assert.AreEqual(tenant.TaiKhoanId, changes.Single().AccountId);
        var service = new TableListService(db);
        var shared = Json(await service.ListAsync(ActionNames.KHACH_THUE_LAY_THEO_PHONG, tenant, Json(new { phongId = room })));
        Assert.AreEqual(2, shared.GetProperty("recordsTotal").GetInt32());
        Assert.AreEqual(2, shared.GetProperty("data").GetArrayLength());
        await Assert.ThrowsExceptionAsync<NotFoundOrDeniedException>(() => service.ListAsync(ActionNames.KHACH_THUE_LAY_THEO_PHONG, tenant, Json(new { phongId = 0 })));
        tenant = tenant with { TaiKhoanId = people[2] };
        var unassigned = Json(await service.ListAsync(ActionNames.KHACH_THUE_LAY_THEO_PHONG, tenant, Json(new { phongId = 0 })));
        Assert.AreEqual(1, unassigned.GetProperty("recordsTotal").GetInt32());
        Assert.AreEqual(people[2], unassigned.GetProperty("data")[0].GetProperty("id").GetInt32());
        var pendingPage = Json(await service.ListAsync(ActionNames.KHACH_THUE_LAY_TRANG, tenant with { VaiTro = VaiTroNguoiDung.ChuTro }, Json(new { loai = "chuaThue", phongId = 0 })));
        Assert.AreEqual(1, pendingPage.GetProperty("recordsFiltered").GetInt32());
        var contract = await db.ExecuteAsync("INSERT INTO hop_dong(phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc) VALUES(@room,@who,'2026-01-01','2027-01-01',100,0)", new { room, who = people[0] });
        await db.ExecuteAsync("INSERT INTO hop_dong_dieu_khoan(hop_dong_id,phien_ban,noi_dung,nguoi_gui_id,han_phan_hoi,phan_hoi) VALUES(@contract,1,'Fixture',@who,NOW(),'DongY')", new { contract, who = people[0] });
        var owner = tenant with { VaiTro = VaiTroNguoiDung.ChuTro };
        await db.ExecuteAsync("UPDATE hop_dong SET ghi_chu='unique-note' WHERE id=@contract", new { contract });
        var contracts = Json(await service.ListAsync(ActionNames.HopDongLayTatCa, owner, Json(new { search = "unique-note" })));
        Assert.AreEqual(1, contracts.GetProperty("recordsFiltered").GetInt32());
        Assert.AreEqual("Fixture", contracts.GetProperty("data")[0].GetProperty("dieuKhoan").GetString());
        Assert.IsTrue(contracts.GetProperty("data")[0].GetProperty("cocDaThu").GetBoolean());
        Assert.AreEqual("SanSangCapMa", contracts.GetProperty("data")[0].GetProperty("tinhTrangDongThuan").GetString());
        var booking = await db.ExecuteAsync("INSERT INTO dat_lich_xem_phong(phong_id,ho_ten,so_dien_thoai,email,thoi_gian) VALUES(@room,'Fixture','0000000000','fixture@example.invalid',NOW())", new { room });
        await db.ExecuteAsync("INSERT INTO lich_kiem_tra(phong_id,dat_lich_id,thoi_gian) VALUES(@room,@booking,NOW())", new { room, booking });
        await db.ExecuteAsync("UPDATE hop_dong SET dat_lich_id=@booking WHERE id=@contract", new { booking, contract });
        var intake = Json(await service.ListAsync(ActionNames.DatLichLay, owner, Json(new { })));
        Assert.AreEqual("SanSangCapMa", intake.GetProperty("data")[0].GetProperty("tinhTrangDongThuan").GetString());
        Assert.IsTrue(intake.GetProperty("data")[0].GetProperty("cocDaThu").GetBoolean());
        Assert.AreEqual(1, intake.GetProperty("data")[0].GetProperty("phienBanDieuKhoan").GetInt32());
        var reception = Json(await service.ListAsync(ActionNames.DatLichLay, owner with { VaiTro = VaiTroNguoiDung.LeTan }, Json(new { })));
        Assert.IsFalse(reception.GetProperty("data")[0].TryGetProperty("tienCoc", out _));
        Assert.IsFalse(reception.GetProperty("data")[0].TryGetProperty("tinhTrangDongThuan", out _));
    }

    [TestMethod]
    public async Task Isolated_ResidenceAndHistoryCriteriaAreCombinedBeforePaging()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var room = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'A101',100,4)", new { site });
        var ids = new List<int>();
        foreach (var i in new[] { 1, 2 })
        {
            var id = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES(@name,'fixture',@name,'KhachThue')", new { name = "Resident " + i });
            ids.Add(id);
            await db.ExecuteAsync("INSERT INTO ho_so_khach_thue(tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan,phong_id) VALUES(@id,@cccd,'1990-01-01','0123456789','A',@room)", new { id, cccd = i.ToString("D12"), room });
            await db.ExecuteAsync("INSERT INTO lich_su_cu_tru(tai_khoan_khach_id,phong_id,khu_tro_id,loai_bien_dong,thoi_diem) VALUES(@id,@room,@site,'NhanPhong',@day)", new { id, room, site, day = i == 1 ? "2026-12-01" : "2026-12-02" });
        }
        var service = new TableListService(db);
        var police = new SessionInfo(ids[0], "fixture", VaiTroNguoiDung.CongAn, null, null, "fixture");
        var residence = Json(await service.ListAsync(ActionNames.XuatHoSoTamTru, police, Json(new { cccd = "0001", hoTen = "Resident", soDienThoai = "0123", soPhong = "A1", tuKhoa = "Resident", tamTru = false })));
        Assert.AreEqual(2, residence.GetProperty("recordsTotal").GetInt32());
        Assert.AreEqual(1, residence.GetProperty("recordsFiltered").GetInt32());
        Assert.AreEqual(ids[0], residence.GetProperty("data")[0].GetProperty("id").GetInt32());
        var exactRoom = Json(await service.ListAsync(ActionNames.XuatHoSoTamTru, police, Json(new { room = "no-such-room" })));
        Assert.AreEqual(0, exactRoom.GetProperty("recordsFiltered").GetInt32());
        foreach (var bad in new object[] { new { cccd = "123" }, new { hoTen = "abc" }, new { soDienThoai = 1234 }, new { tuKhoa = "abc" } })
            await Assert.ThrowsExceptionAsync<ValidationException>(() => service.ListAsync(ActionNames.XuatHoSoTamTru, police, Json(bad)));
        var history = Json(await service.ListAsync(ActionNames.LichSuCuTruLay, police, Json(new { taiKhoanId = ids[0], phongId = room, tuNgay = "2026-12-01", denNgay = "2026-12-01" })));
        Assert.AreEqual(2, history.GetProperty("recordsTotal").GetInt32());
        Assert.AreEqual(1, history.GetProperty("recordsFiltered").GetInt32());
        var empty = Json(await service.ListAsync(ActionNames.LichSuCuTruLay, police, Json(new { khachThueId = ids[1], from = "2026-12-01", to = "2026-12-01" })));
        Assert.AreEqual(0, empty.GetProperty("recordsFiltered").GetInt32());
    }

    [TestMethod]
    public async Task Isolated_ResidenceUsesRepresentativeAndRoomId()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var siteA = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var siteB = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('B','B')");
        var roomA = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'101',100,2)", new { site = siteA });
        var roomB = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'101',100,2)", new { site = siteB });
        var people = new List<int>();
        foreach (var (name, room) in new[] { ("Representative", roomA), ("Co-resident", roomA), ("Other site", roomB) })
        {
            var id = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES(@login,'fixture',@name,'KhachThue')", new { login = name.Replace(" ", "").ToLowerInvariant(), name });
            people.Add(id);
            await db.ExecuteAsync("INSERT INTO ho_so_khach_thue(tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan,phong_id,da_dang_ky_tam_tru) VALUES(@id,@cccd,'1990-01-01','0123456789','A',@room,0)", new { id, cccd = id.ToString("D12"), room });
        }
        await db.ExecuteAsync("INSERT INTO hop_dong(phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc,trang_thai,so_nguoi) VALUES(@room,@representative,'2026-01-01','2027-01-01',100,0,'HieuLuc',2)", new { room = roomA, representative = people[0] });
        var police = new SessionInfo(people[0], "fixture", VaiTroNguoiDung.CongAn, null, null, "fixture");
        var service = new TableListService(db);

        var all = Json(await service.ListAsync(ActionNames.XuatHoSoTamTru, police, Json(new { })));
        var rows = all.GetProperty("data").EnumerateArray().ToArray();
        Assert.AreEqual(3, rows.Length);
        Assert.IsTrue(rows.Single(row => row.GetProperty("taiKhoanId").GetInt32() == people[0]).GetProperty("laNguoiDaiDien").GetBoolean());
        Assert.IsFalse(rows.Single(row => row.GetProperty("taiKhoanId").GetInt32() == people[1]).GetProperty("laNguoiDaiDien").GetBoolean());

        var roomOnly = Json(await service.ListAsync(ActionNames.XuatHoSoTamTru, police, Json(new { phongId = roomA })));
        Assert.AreEqual(2, roomOnly.GetProperty("recordsFiltered").GetInt32());
        Assert.IsTrue(roomOnly.GetProperty("data").EnumerateArray().All(row => row.GetProperty("phongId").GetInt32() == roomA));
    }

    [TestMethod]
    public async Task Isolated_ResidencePagingMatchesLegacyAppendixParsing()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var room = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'P101',100,50)", new { site });
        var who = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES('fixture','fixture','Representative','KhachThue')");
        await db.ExecuteAsync("INSERT INTO ho_so_khach_thue(tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan,phong_id) VALUES(@who,'000000000001','1990-01-01','0000000000','A',@room)", new { who, room });
        var contract = await db.ExecuteAsync("INSERT INTO hop_dong(phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc,trang_thai) VALUES(@room,@who,'2026-01-01','2027-01-01',100,0,'HieuLuc')", new { room, who });
        foreach (var text in new[] {
            "Them nguoi o chung: Guest | CCCD: 000000000002 | NS: 2000-02-29 | QQ: - | NLV: - | SDT: -",
            "Them nguoi o chung: First | QQ: Da Nang | CCCD: - | CCCD: 000000000003 | NS: 1990-01-01 | NLV: - | SDT: - | SDT: 0900000000 | CCCD: invalid",
            "Them nguoi o chung:  | CCCD: 000000000004 | NS: 1990-01-01 | QQ: A | NLV: - | SDT: -",
            "Them nguoi o chung: Invalid | CCCD: 000000000005 | NS: 2001-02-29 | QQ: A | NLV: - | SDT: -",
            "Them nguoi o chung: Short | CCCD: 000000000006 | NS: 2000-01-01"
        })
            await db.ExecuteAsync("INSERT INTO phu_luc_hop_dong(hop_dong_id,loai,noi_dung,trang_thai) VALUES(@contract,'ThemNguoi',@text,'HieuLuc')", new { contract, text });
        var police = new SessionInfo(who, "fixture", VaiTroNguoiDung.CongAn, null, null, "fixture");
        var legacy = Json(await new LuuTruService(db).XuatHoSoTamTruAsync(police, Json(new { })));
        var paged = Json(await new TableListService(db).ListAsync(ActionNames.XuatHoSoTamTru, police, Json(new { })));
        Assert.AreEqual(3, legacy.GetArrayLength());
        Assert.AreEqual(3, paged.GetProperty("recordsTotal").GetInt32());
        foreach (var expected in legacy.EnumerateArray())
        {
            var actual = paged.GetProperty("data").EnumerateArray().Single(row => row.GetProperty("id").GetInt32() == expected.GetProperty("id").GetInt32());
            foreach (var field in new[] { "hoTen", "cccd", "ngaySinh", "queQuan", "soDienThoai", "laNguoiDaiDien" })
                Assert.AreEqual(expected.GetProperty(field).ToString(), actual.GetProperty(field).ToString(), field);
        }
    }

    [TestMethod]
    public async Task Isolated_PagesAndCountsStayInManagerScopeAndPreserveProposalPriority()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var a = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var b = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('B','B')");
        var who = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES('manager','fixture','Manager','QuanLy',@a)", new { a });
        for (var i = 0; i < 31; i++)
            await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,@room,100,2)", new { site = i < 30 ? a : b, room = "P" + i.ToString("D2") });
        var session = new SessionInfo(who, "manager", VaiTroNguoiDung.QuanLy, a, null, "fixture");
        var service = new TableListService(db);
        var page = Json(await service.ListAsync(ActionNames.PHONG_LAY_TAT_CA, session, Json(new { start = 25, length = 25 })));
        Assert.AreEqual(30, page.GetProperty("recordsTotal").GetInt32());
        Assert.AreEqual(5, page.GetProperty("data").GetArrayLength());
        Assert.IsFalse(page.GetProperty("data")[0].TryGetProperty("giaThue", out _));
        var filtered = Json(await service.ListAsync(ActionNames.PHONG_LAY_TAT_CA, session, Json(new { search = "P29" })));
        Assert.AreEqual(30, filtered.GetProperty("recordsTotal").GetInt32());
        Assert.AreEqual(1, filtered.GetProperty("recordsFiltered").GetInt32());
        for (var i = 0; i < 27; i++)
            await db.ExecuteAsync("INSERT INTO de_xuat(loai,noi_dung,nguoi_gui_id,khu_tro_id,trang_thai,tao_luc) VALUES('Khac',@text,@who,@a,@status,@time)",
                new { text = "Proposal " + i, who, a, status = i == 0 ? "ChoDuyet" : "DaDuyet", time = i == 0 ? "2020-01-01" : "2026-01-01" });
        var proposals = Json(await service.ListAsync(ActionNames.DeXuatLayTatCa, session, Json(new { })));
        Assert.AreEqual(25, proposals.GetProperty("data").GetArrayLength());
        Assert.AreEqual("ChoDuyet", proposals.GetProperty("data")[0].GetProperty("trangThai").GetString());
        Assert.AreEqual(1, proposals.GetProperty("summary").GetProperty("pending").GetInt32());
        await db.ExecuteAsync("UPDATE de_xuat SET tao_luc='2026-01-01 10:00:59' WHERE id=(SELECT n FROM (SELECT MIN(id)+1 n FROM de_xuat) x)");
        await db.ExecuteAsync("UPDATE de_xuat SET tao_luc='2026-01-01 10:00:01' WHERE id=(SELECT n FROM (SELECT MAX(id) n FROM de_xuat) x)");
        var sorted = Json(await service.ListAsync(ActionNames.DeXuatLayTatCa, session, Json(new { trangThai = "DaDuyet" })));
        Assert.AreEqual("Proposal 1", sorted.GetProperty("data")[0].GetProperty("noiDung").GetString());
        var roomSummary = page.GetProperty("summary");
        Assert.AreEqual(30, roomSummary.GetProperty("rooms").GetInt32());
        Assert.AreEqual(30, roomSummary.GetProperty("available").GetInt32());
        foreach (var (severity, time) in new[] { ("Thap", "2026-01-01 10:00:59"), ("KhanCap", "2026-01-01 10:00:59"), ("KhanCap", "2026-01-01 10:00:01") })
            await db.ExecuteAsync("INSERT INTO su_co(phong_id,nguoi_bao_cao_id,muc_do,mo_ta,tao_luc) VALUES((SELECT MIN(id) FROM phong),@who,@severity,'Incident',@time)", new { who, severity, time });
        var incidents = Json(await service.ListAsync(ActionNames.SuCoLayTheoKhu, session, Json(new { })));
        Assert.AreEqual("KhanCap", incidents.GetProperty("data")[0].GetProperty("mucDo").GetString());
        Assert.IsTrue(incidents.GetProperty("data")[0].GetProperty("taoLuc").GetString()!.EndsWith(":59"));
        Assert.AreEqual(3, incidents.GetProperty("summary").GetProperty("open").GetInt32());
    }
    [TestMethod]
    public async Task Isolated_IncidentsSortSeverityBeforeStatusForEveryRole()
    {
        await using var isolated = new IsolatedTestDb();
        await isolated.InitializeAsync();
        var db = isolated.Db;
        await new SchemaInitializer(db).InitializeAsync();
        var site = await db.ExecuteAsync("INSERT INTO khu_tro(ten_khu_tro,dia_chi) VALUES('A','A')");
        var who = await db.ExecuteAsync("INSERT INTO tai_khoan(ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES('fixture','fixture','Fixture','KhachThue')");
        var room = await db.ExecuteAsync("INSERT INTO phong(khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES(@site,'A1',100,2)", new { site });
        foreach (var severity in new[] { "Thap", "TrungBinh", "Cao", "KhanCap" })
            foreach (var status in new[] { "DaXuLy", "DangXuLy", "Moi" })
                await db.ExecuteAsync("INSERT INTO su_co(phong_id,nguoi_bao_cao_id,muc_do,mo_ta,trang_thai) VALUES(@room,@who,@severity,'Fixture',@status)", new { room, who, severity, status });
        var expected = new[] { "KhanCap:Moi", "KhanCap:DangXuLy", "KhanCap:DaXuLy", "Cao:Moi", "Cao:DangXuLy", "Cao:DaXuLy", "TrungBinh:Moi", "TrungBinh:DangXuLy", "TrungBinh:DaXuLy", "Thap:Moi", "Thap:DangXuLy", "Thap:DaXuLy" };
        foreach (var role in new[] { VaiTroNguoiDung.ChuTro, VaiTroNguoiDung.QuanLy, VaiTroNguoiDung.LeTan, VaiTroNguoiDung.NhanVien, VaiTroNguoiDung.KhachThue })
        {
            var session = new SessionInfo(who, "fixture", role, role == VaiTroNguoiDung.QuanLy ? site : null, null, "fixture");
            var result = Json(await new TableListService(db).ListAsync(ActionNames.SuCoLayTheoKhu, session, Json(new { table = true })));
            var actual = result.GetProperty("data").EnumerateArray().Select(row => row.GetProperty("mucDo").GetString() + ":" + row.GetProperty("trangThai").GetString()).ToArray();
            CollectionAssert.AreEqual(expected, actual, role.ToString());
        }
    }

}

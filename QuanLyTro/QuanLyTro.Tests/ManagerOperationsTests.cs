using System.Text.Json;
using MySqlConnector;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
[DoNotParallelize]
public sealed class ManagerOperationsTests
{
    private IsolatedTestDb _isolated = null!;
    private Database _db = null!;
    private RequestRouter _router = null!;
    private string _owner = null!, _manager = null!;
    private int _site, _room, _otherRoom, _contract;

    [TestInitialize]
    public async Task Setup()
    {
        _isolated = new IsolatedTestDb();
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        var owner = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('owner',@h,'Owner','ChuTro')", new { h = PasswordHasher.Hash("owner") });
        var manager = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('manager',@h,'Manager','QuanLy')", new { h = PasswordHasher.Hash("manager") });
        var tenant = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('tenant',@h,'Tenant','KhachThue')", new { h = PasswordHasher.Hash("tenant") });
        _site = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi,quan_ly_tai_khoan_id) VALUES ('A','A',@manager)", new { manager });
        var otherSite = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('B','B')");
        await _db.ExecuteAsync("UPDATE tai_khoan SET khu_tro_id=@site WHERE id=@manager", new { site = _site, manager });
        _room = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@site,'A1',2500000,3)", new { site = _site });
        _otherRoom = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@site,'B1',3500000,3)", new { site = otherSite });
        _contract = await _db.ExecuteAsync("INSERT INTO hop_dong (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,gia_thue,tien_coc,ghi_chu) VALUES (@room,@tenant,'2026-01-01','2027-01-01',2500000,5000000,'Private financial note')", new { room = _room, tenant });
        await _db.ExecuteAsync("INSERT INTO phu_luc_hop_dong (hop_dong_id,loai,noi_dung,trang_thai) VALUES (@id,'SuaGia','Private price adjustment','HieuLuc'),(@id,'ThemNguoi','Resident details','HieuLuc')", new { id = _contract });
        var sessions = new SessionStore();
        _router = new RequestRouter(_db, sessions);
        var auth = new AuthenticationService(_db, sessions);
        _owner = (await auth.LoginAsync("owner", "owner")).Token;
        _manager = (await auth.LoginAsync("manager", "manager")).Token;
        var admin = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('fixture-admin','unused','Admin','Administrator')");
        await sessions.AddAsync(new(admin, "fixture-admin", QuanLyTro.Shared.Models.VaiTroNguoiDung.Administrator, null, null, "fixture-admin"));
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    private Task<ResponsePacket> Call(string action, string token, object data) =>
        token == "fixture-admin"
            ? _router.HandleConsoleAsync(RequestPacket.Create(action, token, data))
            : _router.HandleAsync(RequestPacket.Create(action, token, JsonSerializer.SerializeToElement(data)), new ClientContext("manager-operations-test"));

    private static JsonElement Data(ResponsePacket response)
    {
        Assert.IsTrue(response.Success, response.Message);
        return JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options);
    }

    [TestMethod]
    public async Task Manager_RoomResponsesOmitPrice_OwnerRetainsPrice()
    {
        var rows = Data(await Call(ActionNames.PHONG_LAY_TAT_CA, _manager, new { khuTroId = int.MaxValue }));
        Assert.AreEqual(1, rows.GetArrayLength());
        Assert.AreEqual(_room, rows[0].GetProperty("id").GetInt32());
        Assert.IsFalse(rows[0].TryGetProperty("giaThue", out _));
        var detail = Data(await Call(ActionNames.PHONG_LAY_CHI_TIET, _manager, new { phongId = _room }));
        Assert.IsFalse(detail.TryGetProperty("giaThue", out _));
        Assert.AreEqual(2500000m, Data(await Call(ActionNames.PHONG_LAY_CHI_TIET, _owner, new { phongId = _room })).GetProperty("giaThue").GetDecimal());
        Assert.IsFalse((await Call(ActionNames.PHONG_LAY_CHI_TIET, _manager, new { phongId = _otherRoom })).Success);
    }

    [TestMethod]
    public async Task Manager_CanEditOperationsWithoutPrice_ButCannotSubmitPrice()
    {
        Data(await Call(ActionNames.PHONG_CAP_NHAT, _manager, new { phongId = _room, soPhong = "A1", soNguoiToiDa = 4, moTa = "Window", trangThai = "BaoTri" }));
        Assert.AreEqual(2500000m, await _db.ScalarT<decimal>("SELECT gia_thue FROM phong WHERE id=@id", new { id = _room }));
        Assert.AreEqual("BaoTri", await _db.ScalarT<string>("SELECT trang_thai FROM phong WHERE id=@id", new { id = _room }));
        Assert.IsFalse((await Call(ActionNames.PHONG_CAP_NHAT, _manager, new { phongId = _room, giaThue = 1, soNguoiToiDa = 4 })).Success);
        Assert.IsFalse((await Call(ActionNames.PHONG_CAP_NHAT, _manager, new { phongId = _otherRoom, soNguoiToiDa = 4 })).Success);
    }

    [TestMethod]
    public async Task Manager_ContractSelectionContainsOnlyOperationalFields()
    {
        var contract = Data(await Call(ActionNames.HopDongLayTatCa, _manager, new { }))[0];
        CollectionAssert.AreEquivalent(new[] { "id", "phongId", "nguoiDaiDienId", "tenNguoiDaiDien", "soPhong", "ngayBatDau", "ngayKetThuc", "soNguoi", "trangThai" }, contract.EnumerateObject().Select(p => p.Name).ToArray());
        Assert.AreEqual(_contract, contract.GetProperty("id").GetInt32());
        Assert.AreEqual(5000000m, Data(await Call(ActionNames.HopDongLayTatCa, _owner, new { }))[0].GetProperty("tienCoc").GetDecimal());
        var appendix = Data(await Call(ActionNames.PhuLucLay, _manager, new { hopDongId = _contract }));
        Assert.AreEqual(1, appendix.GetProperty("dsPhuLuc").GetArrayLength());
        Assert.AreEqual("ThemNguoi", appendix.GetProperty("dsPhuLuc")[0].GetProperty("loai").GetString());
    }

    [TestMethod]
    public async Task Manager_StaleFinancialGrantsAreDenied_AndCannotBeRegranted()
    {
        foreach (var action in new[] { ActionNames.CAU_HINH_LAY, ActionNames.HOA_DON_TAO,
            ActionNames.HOA_DON_THANH_TOAN })
        {
            await _db.ExecuteAsync("INSERT IGNORE INTO quyen_vai_tro (vai_tro,hanh_dong) VALUES ('QuanLy',@action)", new { action });
            Assert.IsFalse((await Call(action, _manager, new { })).Success, action);
            var granted = await Call(ActionNames.PHAN_QUYEN_CAP_NHAT_VAI_TRO, "fixture-admin", new { vaiTro = "QuanLy", capQuyen = new[] { action } });
            Assert.AreEqual(DefaultPermissions.SupportedActionsFor(QuanLyTro.Shared.Models.VaiTroNguoiDung.QuanLy).Contains(action), granted.Success, action);
        }
        // Đối soát chuyển khoản giờ là quyền mặc định của Quản lý, giới hạn trong khu của họ.
        Assert.IsTrue(DefaultPermissions.Allowed(QuanLyTro.Shared.Models.VaiTroNguoiDung.QuanLy, ActionNames.DOI_SOAT_CHAY));
    }

    [TestMethod]
    public async Task Manager_InvoiceProposalCannotRevealPaymentStatus()
    {
        var invoice = await _db.ExecuteAsync("INSERT INTO hoa_don (phong_id,ky_cuoc,tien_phong,tien_dien,tien_nuoc,phi_khac,tong_tien,trang_thai) VALUES (@room,'2026-11',2500000,0,0,0,2500000,'DaThu')", new { room = _room });
        var paid = await Call(ActionNames.DeXuatTao, _manager, new { loai = "XoaHoaDon", noiDung = "Remove", hoaDonId = invoice });
        var missing = await Call(ActionNames.DeXuatTao, _manager, new { loai = "XoaHoaDon", noiDung = "Remove", hoaDonId = int.MaxValue });
        Assert.IsFalse(paid.Success);
        Assert.AreEqual(missing.Message, paid.Message);
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM hoa_don WHERE id=@id", new { id = invoice }));
    }

    [TestMethod]
    public async Task Migration_DuplicateManagerStopsWithoutChangingAssignments()
    {
        await _db.ExecuteAsync("ALTER TABLE khu_tro ADD INDEX qa_manager_fk (quan_ly_tai_khoan_id)");
        var indexes = await _db.QueryAsync("SELECT DISTINCT index_name AS index_name FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='khu_tro' AND column_name='quan_ly_tai_khoan_id' AND non_unique=0");
        foreach (var index in indexes)
            await _db.ExecuteAsync($"ALTER TABLE khu_tro DROP INDEX `{index["index_name"]}`");
        var manager = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='manager'");
        await _db.ExecuteAsync("UPDATE khu_tro SET quan_ly_tai_khoan_id=@manager", new { manager });
        await Assert.ThrowsExceptionAsync<InvalidOperationException>(() => new SchemaInitializer(_db).InitializeAsync());
        Assert.AreEqual(2, await _db.ScalarT<int>("SELECT COUNT(*) FROM khu_tro WHERE quan_ly_tai_khoan_id=@manager", new { manager }));
        Assert.AreEqual(_site, await _db.ScalarT<int>("SELECT khu_tro_id FROM tai_khoan WHERE id=@manager", new { manager }));
    }
}

using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass, DoNotParallelize]
public sealed class PaymentDelegationTests
{
    private IsolatedTestDb _isolated = null!;
    private Database _db = null!;
    private RequestRouter _router = null!;
    private string _owner = null!, _manager = null!, _staff = null!, _reception = null!, _tenantToken = null!;
    private int _site, _managerId, _invoice, _contract, _booking, _tenant, _room;

    [TestInitialize]
    public async Task Setup()
    {
        _isolated = new IsolatedTestDb();
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        foreach (var (name, role) in new[] { ("owner", "ChuTro"), ("manager", "QuanLy"), ("staff", "NhanVien"), ("reception", "LeTan"), ("tenant", "KhachThue") })
            await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES (@name,@hash,@name,@role)", new { name, hash = PasswordHasher.Hash(name), role });
        _managerId = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='manager'");
        _tenant = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='tenant'");
        _site = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi,quan_ly_tai_khoan_id) VALUES ('A','A',@id)", new { id = _managerId });
        await _db.ExecuteAsync("UPDATE tai_khoan SET khu_tro_id=@site WHERE id=@id", new { site = _site, id = _managerId });
        _room = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@site,'A1',1000,1)", new { site = _site });
        await _db.ExecuteAsync("INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan) VALUES (@id,'123456789012','2000-01-01','0900000000','A')", new { id = _tenant });
        _booking = await _db.ExecuteAsync("INSERT INTO dat_lich_xem_phong (phong_id,ho_ten,so_dien_thoai,thoi_gian,tai_khoan_id,xac_nhan_boi,chuyen_thue_luc) VALUES (@room,'Tenant','0900000000',NOW(),@tenant,@manager,NOW())", new { room = _room, tenant = _tenant, manager = _managerId });
        await _db.ExecuteAsync("INSERT INTO lich_kiem_tra (phong_id,dat_lich_id,thoi_gian,trang_thai) VALUES (@room,@booking,NOW(),'HoanThanh')", new { room = _room, booking = _booking });
        _invoice = await _db.ExecuteAsync("INSERT INTO hoa_don (phong_id,ky_cuoc,tien_phong,tien_dien,tien_nuoc,phi_khac,tong_tien) VALUES (@room,'2026-12',1000,0,0,0,1000)", new { room = _room });
        var sessions = new SessionStore();
        _router = new RequestRouter(_db, sessions);
        var auth = new AuthenticationService(_db, sessions);
        _owner = (await auth.LoginAsync("owner", "owner")).Token;
        _manager = (await auth.LoginAsync("manager", "manager")).Token;
        _staff = (await auth.LoginAsync("staff", "staff")).Token;
        _reception = (await auth.LoginAsync("reception", "reception")).Token;
        _tenantToken = (await auth.LoginAsync("tenant", "tenant")).Token;
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    private Task<ResponsePacket> Call(string action, string token, object data) =>
        _router.HandleAsync(RequestPacket.Create(action, token, JsonSerializer.SerializeToElement(data)), new ClientContext("payment-delegation-test"));

    private object Grant(int? site = null) => new { khuTroId = site ?? _site, quanLyId = _managerId, soVanBan = "UQ-01", ngayBatDau = DateTime.Today.AddDays(-1).ToString("yyyy-MM-dd"), ngayKetThuc = DateTime.Today.AddDays(30).ToString("yyyy-MM-dd") };

    [TestMethod]
    public async Task OwnerGrantsDelegation_ManagerCreatesWithoutResidence_RevocationBlocksCode()
    {
        var payload = new { phongId = _room, nguoiDaiDienId = _tenant, datLichId = _booking, ngayBatDau = "2026-01-01", ngayKetThuc = "2027-12-31", giaThue = 1000, tienCoc = 0, soNguoi = 1, dieuKhoan = "Terms", trangThai = "ChoNhanPhong" };
        Assert.IsFalse((await Call(ActionNames.HopDongTao, _manager, payload)).Success);
        Assert.IsFalse(JsonSerializer.SerializeToElement((await Call(ActionNames.KHU_TRO_UY_QUYEN_CUA_TOI, _manager, new { })).Data, JsonDefaults.Options).GetProperty("duocUyQuyen").GetBoolean());
        var grant = await Call("KHU_TRO_UY_QUYEN", _owner, Grant());
        Assert.IsTrue(grant.Success, grant.Message);
        Assert.IsFalse((await Call("KHU_TRO_UY_QUYEN", _manager, Grant())).Success);
        Assert.IsFalse((await Call("KHU_TRO_UY_QUYEN", _owner, Grant(int.MaxValue))).Success);
        var created = await Call(ActionNames.HopDongTao, _manager, payload);
        Assert.IsTrue(created.Success, created.Message);
        var delegated = await Call(ActionNames.HopDongLayTatCa, _manager, new { });
        Assert.IsTrue(JsonSerializer.SerializeToElement(delegated.Data, JsonDefaults.Options)[0].TryGetProperty("tienCoc", out _));
        Assert.IsTrue(JsonSerializer.SerializeToElement((await Call(ActionNames.KHU_TRO_UY_QUYEN_CUA_TOI, _manager, new { })).Data, JsonDefaults.Options).GetProperty("duocUyQuyen").GetBoolean());
        _contract = JsonSerializer.SerializeToElement(created.Data, JsonDefaults.Options).GetProperty("hopDongId").GetInt32();
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT da_dang_ky_tam_tru FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id = _tenant }));
        Assert.IsFalse((await Call(ActionNames.HopDongSinhQr, _manager, new { hopDongId = _contract })).Success, "Cannot issue code before tenant consent");
        var consent = await Call(ActionNames.HopDongDongY, _tenantToken, new { hopDongId = _contract, phienBan = 1 });
        Assert.IsTrue(consent.Success, consent.Message);
        var code = await Call(ActionNames.HopDongSinhQr, _manager, new { hopDongId = _contract });
        Assert.IsTrue(code.Success, code.Message);
        var revoked = await Call("KHU_TRO_THU_HOI_UY_QUYEN", _owner, new { khuTroId = _site, quanLyId = _managerId });
        Assert.IsTrue(revoked.Success, revoked.Message);
        Assert.IsFalse((await Call(ActionNames.HopDongCapNhatDieuKhoan, _manager, new { hopDongId = _contract, dieuKhoan = "Changed" })).Success);
        Assert.IsFalse((await Call(ActionNames.HopDongSinhQr, _manager, new { hopDongId = _contract })).Success);
        Assert.IsFalse((await Call(ActionNames.HopDongCapNhatDieuKhoan, _owner, new { hopDongId = _contract, dieuKhoan = "Owner terms" })).Success);
    }

    [TestMethod]
    public async Task Delegation_ExpiredFutureAndWrongAssignmentAreInactive()
    {
        Assert.IsTrue((await Call(ActionNames.KHU_TRO_UY_QUYEN, _owner, Grant())).Success);
        foreach (var dates in new[] { (Start: -3, End: -1), (Start: 1, End: 3) })
        {
            await _db.ExecuteAsync("UPDATE khu_tro_uy_quyen SET ngay_bat_dau=CURDATE()+INTERVAL @start DAY, ngay_ket_thuc=CURDATE()+INTERVAL @end DAY", new { start = dates.Start, end = dates.End });
            var response = await Call(ActionNames.KHU_TRO_UY_QUYEN_CUA_TOI, _manager, new { });
            Assert.IsFalse(JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options).GetProperty("duocUyQuyen").GetBoolean());
        }
        await _db.ExecuteAsync("UPDATE khu_tro_uy_quyen SET ngay_bat_dau=CURDATE(), ngay_ket_thuc=CURDATE()");
        Assert.IsTrue(JsonSerializer.SerializeToElement((await Call(ActionNames.KHU_TRO_UY_QUYEN_CUA_TOI, _manager, new { })).Data, JsonDefaults.Options).GetProperty("duocUyQuyen").GetBoolean());
        await _db.ExecuteAsync("UPDATE khu_tro SET quan_ly_tai_khoan_id=NULL WHERE id=@id", new { id = _site });
        Assert.IsFalse(JsonSerializer.SerializeToElement((await Call(ActionNames.KHU_TRO_UY_QUYEN_CUA_TOI, _manager, new { })).Data, JsonDefaults.Options).GetProperty("duocUyQuyen").GetBoolean());
    }

    [TestMethod]
    public async Task ManagerRenewal_RequiresCurrentDelegation()
    {
        var contract = await _db.ExecuteAsync("INSERT INTO hop_dong (phong_id,nguoi_dai_dien_id,ngay_bat_dau,ngay_ket_thuc,tien_coc,gia_thue,trang_thai) VALUES (@room,@tenant,'2026-01-01','2027-01-01',0,1000,'HieuLuc')", new { room = _room, tenant = _tenant });
        var renewal = new { hopDongId = contract, newEndDate = "2028-01-01" };
        Assert.IsFalse((await Call(ActionNames.HopDongGiaHan, _manager, renewal)).Success);
        Assert.IsTrue((await Call(ActionNames.KHU_TRO_UY_QUYEN, _owner, Grant())).Success);
        Assert.IsTrue((await Call(ActionNames.HopDongGiaHan, _manager, renewal)).Success);
        Assert.IsTrue((await Call(ActionNames.KHU_TRO_THU_HOI_UY_QUYEN, _owner, new { khuTroId = _site, quanLyId = _managerId })).Success);
        Assert.IsFalse((await Call(ActionNames.HopDongGiaHan, _manager, new { hopDongId = contract, newEndDate = "2029-01-01" })).Success);
    }

    [TestMethod]
    public async Task StaffCannotPay_ReceptionCashIsImmutable_ManualTransferRejected()
    {
        Assert.IsFalse((await Call(ActionNames.HOA_DON_THANH_TOAN, _staff, new { hoaDonId = _invoice })).Success);
        Assert.IsFalse((await Call(ActionNames.DOI_SOAT_CHAY, _staff, new { })).Success);
        Assert.IsFalse((await Call(ActionNames.HOA_DON_THANH_TOAN, _reception, new { hoaDonId = _invoice, phuongThuc = "ChuyenKhoan" })).Success);
        Assert.AreEqual("ChuaThu", await _db.ScalarT<string>("SELECT trang_thai FROM hoa_don WHERE id=@id", new { id = _invoice }));
        var paid = await Call(ActionNames.HOA_DON_THANH_TOAN, _reception, new { hoaDonId = _invoice, phuongThuc = "TienMat" });
        Assert.IsTrue(paid.Success, paid.Message);
        Assert.AreEqual("TienMat", await _db.ScalarT<string>("SELECT phuong_thuc_thu FROM hoa_don WHERE id=@id", new { id = _invoice }));
        Assert.IsFalse((await Call(ActionNames.HOA_DON_THANH_TOAN, _reception, new { hoaDonId = _invoice })).Success);
        var list = await Call(ActionNames.HOA_DON_LAY_TAT_CA, _reception, new { });
        Assert.IsTrue(list.Success, list.Message);
        Assert.AreEqual("TienMat", JsonSerializer.SerializeToElement(list.Data, JsonDefaults.Options)[0].GetProperty("phuongThucThu").GetString());
    }
}

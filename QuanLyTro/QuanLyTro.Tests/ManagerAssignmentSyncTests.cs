using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
[DoNotParallelize]
public sealed class ManagerAssignmentSyncTests
{
    private IsolatedTestDb _isolated = null!;
    private Database _db = null!;
    private RequestRouter _router = null!;
    private string _ownerToken = null!;
    private int _managerA;
    private int _managerB;
    private int _siteA;
    private int _siteB;

    [TestInitialize]
    public async Task Setup()
    {
        _isolated = new IsolatedTestDb();
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        var sessions = new SessionStore();
        _router = new RequestRouter(_db, sessions);
        await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES ('owner', @h, 'Owner', 'ChuTro')",
            new { h = PasswordHasher.Hash("owner") });
        await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES ('manager-a', @h, 'Manager A', 'QuanLy')",
            new { h = PasswordHasher.Hash("manager-a") });
        await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES ('manager-b', @h, 'Manager B', 'QuanLy')",
            new { h = PasswordHasher.Hash("manager-b") });
        _siteA = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro, dia_chi) VALUES ('A', 'A')");
        _siteB = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro, dia_chi) VALUES ('B', 'B')");
        _managerA = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='manager-a'");
        _managerB = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='manager-b'");
        _ownerToken = (await new AuthenticationService(_db, sessions).LoginAsync("owner", "owner")).Token;
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    private Task<ResponsePacket> Call(string action, object data) =>
        _router.HandleAsync(RequestPacket.Create(action, _ownerToken, JsonSerializer.SerializeToElement(data)), new ClientContext("manager-assignment-test"));

    private Task<ResponsePacket> Assign(int siteId, string manager) =>
        Call(ActionNames.KHU_TRO_PHAN_CONG_QUAN_LY, new { khuTroId = siteId, tenDangNhapQuanLy = manager });

    [TestMethod]
    [DataRow(false)]
    [DataRow(true)]
    public async Task Schema_RejectsDuplicateAssignments(bool duplicateManager)
    {
        await new SchemaInitializer(_db).InitializeAsync();
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);
        var error = await Assert.ThrowsExceptionAsync<MySqlConnector.MySqlException>(() => duplicateManager
            ? _db.ExecuteAsync("UPDATE khu_tro SET quan_ly_tai_khoan_id=@manager WHERE id=@id", new { manager = _managerA, id = _siteB })
            : _db.ExecuteAsync("UPDATE tai_khoan SET khu_tro_id=@site WHERE id=@id", new { site = _siteA, id = _managerB }));
        Assert.AreEqual(1062, error.Number);
    }

    [TestMethod]
    public async Task AccountCreate_AssignsBothLinksAndReplacesPreviousManager()
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);
        var response = await Call(ActionNames.TAI_KHOAN_TAO,
            new { tenDangNhap = "manager-c", hoTen = "Manager C", matKhau = "manager-c", vaiTro = "QuanLy", khuTroId = _siteA });
        Assert.IsTrue(response.Success, response.Message);
        var id = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='manager-c'");
        Assert.AreEqual(id, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
        Assert.AreEqual(_siteA, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id }));
        Assert.IsNull(await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
    }

    [TestMethod]
    public async Task AccountEdit_MovingManager_UpdatesBothSiteLinks()
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);

        var response = await Call(ActionNames.TAI_KHOAN_CAP_NHAT,
            new { taiKhoanId = _managerA, vaiTro = "QuanLy", khuTroId = _siteB });

        Assert.IsTrue(response.Success, response.Message);
        Assert.AreEqual(_siteB, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.IsNull(await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
        Assert.AreEqual(_managerA, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteB }));
    }

    [TestMethod]
    [DataRow("QuanLy")]
    [DataRow("LeTan")]
    public async Task AccountEdit_UnassigningManager_ClearsSiteLink(string role)
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);

        var response = await Call(ActionNames.TAI_KHOAN_CAP_NHAT,
            new { taiKhoanId = _managerA, vaiTro = role, khuTroId = (int?)null });

        Assert.IsTrue(response.Success, response.Message);
        Assert.IsNull(await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.IsNull(await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
    }

    [TestMethod]
    public async Task DedicatedAssignment_ReplacingManager_ClearsPreviousAccountLink()
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);

        var response = await Assign(_siteA, "manager-b");

        Assert.IsTrue(response.Success, response.Message);
        Assert.IsNull(await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.AreEqual(_siteA, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerB }));
        Assert.AreEqual(_managerB, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
    }

    [TestMethod]
    public async Task DedicatedAssignment_MovingManager_ClearsPreviousSiteLink()
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);

        var response = await Assign(_siteB, "manager-a");

        Assert.IsTrue(response.Success, response.Message);
        Assert.AreEqual(_siteB, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.IsNull(await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
        Assert.AreEqual(_managerA, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteB }));
    }

    [TestMethod]
    public async Task AccountEdit_PromotingManager_AssignsBothLinks()
    {
        await _db.ExecuteAsync("UPDATE tai_khoan SET vai_tro='LeTan' WHERE id=@id", new { id = _managerA });

        var response = await Call(ActionNames.TAI_KHOAN_CAP_NHAT,
            new { taiKhoanId = _managerA, vaiTro = "QuanLy", khuTroId = _siteA });

        Assert.IsTrue(response.Success, response.Message);
        Assert.AreEqual("QuanLy", await _db.ScalarT<string>("SELECT vai_tro FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.AreEqual(_siteA, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.AreEqual(_managerA, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
    }

    [TestMethod]
    [DataRow(false)]
    [DataRow(true)]
    public async Task ReplacingManager_RemovesPreviousScopeAndOldSite(bool editAccount)
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);
        Assert.IsTrue((await Assign(_siteB, "manager-b")).Success);

        var response = editAccount
            ? await Call(ActionNames.TAI_KHOAN_CAP_NHAT, new { taiKhoanId = _managerB, khuTroId = _siteA })
            : await Assign(_siteA, "manager-b");

        Assert.IsTrue(response.Success, response.Message);
        Assert.IsNull(await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.AreEqual(_siteA, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerB }));
        Assert.AreEqual(_managerB, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
        Assert.IsNull(await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteB }));
    }

    [TestMethod]
    [DataRow(false)]
    [DataRow(true)]
    public async Task MissingSite_PreservesExistingAssignment(bool editAccount)
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);

        var response = editAccount
            ? await Call(ActionNames.TAI_KHOAN_CAP_NHAT, new { taiKhoanId = _managerA, khuTroId = int.MaxValue })
            : await Assign(int.MaxValue, "manager-a");

        Assert.IsFalse(response.Success);
        Assert.AreEqual(_siteA, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.AreEqual(_managerA, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
    }

    [TestMethod]
    [DataRow(false)]
    [DataRow(true)]
    public async Task AccountWriteFailure_RollsBackReplacementAndBothSites(bool editAccount)
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);
        Assert.IsTrue((await Assign(_siteB, "manager-b")).Success);
        await _db.ExecuteAsync(@"CREATE TRIGGER qa_fail_account_assignment BEFORE UPDATE ON tai_khoan
            FOR EACH ROW BEGIN
                IF OLD.ten_dang_nhap = 'manager-b' THEN
                    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'QA account write failure';
                END IF;
            END");

        var response = editAccount
            ? await Call(ActionNames.TAI_KHOAN_CAP_NHAT, new { taiKhoanId = _managerB, khuTroId = _siteA })
            : await Assign(_siteA, "manager-b");

        Assert.IsFalse(response.Success);
        Assert.AreEqual(_siteA, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.AreEqual(_siteB, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerB }));
        Assert.AreEqual(_managerA, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
        Assert.AreEqual(_managerB, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteB }));
    }

    [TestMethod]
    public async Task AccountEdit_SiteWriteFailure_RollsBackBothLinks()
    {
        Assert.IsTrue((await Assign(_siteA, "manager-a")).Success);
        await _db.ExecuteAsync(@"CREATE TRIGGER qa_fail_site_assignment BEFORE UPDATE ON khu_tro
            FOR EACH ROW BEGIN
                IF NEW.quan_ly_tai_khoan_id IS NOT NULL THEN
                    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'QA site write failure';
                END IF;
            END");

        var response = await Call(ActionNames.TAI_KHOAN_CAP_NHAT,
            new { taiKhoanId = _managerA, vaiTro = "QuanLy", khuTroId = _siteB });

        Assert.IsFalse(response.Success);
        Assert.AreEqual(_siteA, await _db.ScalarT<int?>("SELECT khu_tro_id FROM tai_khoan WHERE id=@id", new { id = _managerA }));
        Assert.AreEqual(_managerA, await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteA }));
        Assert.IsNull(await _db.ScalarT<int?>("SELECT quan_ly_tai_khoan_id FROM khu_tro WHERE id=@id", new { id = _siteB }));
    }
}

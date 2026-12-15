using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
[DoNotParallelize]
public sealed class InvoiceReadingMergeTests
{
    private IsolatedTestDb _isolated = null!;
    private Database _db = null!;
    private RequestRouter _router = null!;
    private int _room;
    private int _site;

    [TestInitialize]
    public async Task Setup()
    {
        _isolated = new();
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        var sessions = new SessionStore();
        _router = new EmailFixture().CreateRouter(_db, sessions);
        _site = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Test','Test')");
        _room = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@s,'T1',2500000,3)", new { s = _site });
        foreach (var role in new[] { VaiTroNguoiDung.ChuTro, VaiTroNguoiDung.QuanLy, VaiTroNguoiDung.KhachThue, VaiTroNguoiDung.NhanVien, VaiTroNguoiDung.LeTan, VaiTroNguoiDung.CongAn })
        {
            var id = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES (@r,'unused',@r,@r,@s)", new { r = role.ToString(), s = role == VaiTroNguoiDung.QuanLy ? (int?)_site : null });
            await sessions.AddAsync(new(id, role.ToString(), role, role == VaiTroNguoiDung.QuanLy ? _site : null, null, role.ToString()));
        }
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    // Chủ trọ chỉ giám sát; lập hóa đơn và ghi chỉ số thuộc nhân viên vận hành.
    private Task<ResponsePacket> Call(string action, object data, string role = "NhanVien") =>
        _router.HandleAsync(RequestPacket.Create(action, role, data), new ClientContext("invoice-merge"));
    private static JsonElement El(ResponsePacket response) => JsonSerializer.SerializeToElement(response.Data, JsonDefaults.Options);
    private object Reading(int old = 100, int current = 150, string mode = "Khoi", int people = 0) => new
    {
        dienCu = old, dienMoi = current, giaDien = 3500L,
        nuocCu = 10, nuocMoi = mode == "Khoi" ? 15 : 10, giaNuoc = 12000L,
        hinhThucNuoc = mode, soNguoiNuoc = people
    };
    private Task<ResponsePacket> Create(object? reading, string role = "NhanVien", long fee = 50000) =>
        Call(ActionNames.HOA_DON_TAO, new { phongId = _room, kyCuoc = "2026-11", phiKhac = fee, chiSo = reading }, role);
    private Task<int> Count(string table) => _db.ScalarT<int>($"SELECT COUNT(*) FROM {table} WHERE phong_id=@p", new { p = _room });
    private Task<ResponsePacket> Save(int current = 150) => SaveFor("2026-11", 100, current);
    private Task<ResponsePacket> SaveFor(string ky, int old, int current) => Call(ActionNames.DIEN_NUOC_GHI_SO, new
    {
        phongId = _room, kyCuoc = ky, dienCu = old, dienMoi = current, giaDien = 3500,
        nuocCu = 10, nuocMoi = 15, giaNuoc = 12000, hinhThucNuoc = "Khoi"
    });

    /// <summary>Thu hẹp quyền vai trò còn đúng tập đã cho (bảng quyền thay thế mặc định khi có dòng).</summary>
    private Task SetRoleActionsAsync(string role, params string[] actions) => Task.WhenAll(actions.Select(a =>
        _db.ExecuteAsync("INSERT IGNORE INTO quyen_vai_tro (vai_tro,hanh_dong) VALUES (@r,@a)", new { r = role, a })));

    [TestMethod]
    public async Task Create_WithReadings_PersistsBothAndCalculatesOnServer()
    {
        var response = await Create(Reading());
        Assert.IsTrue(response.Success, response.Message);
        Assert.AreEqual(1, await Count("chi_so_dien_nuoc"));
        Assert.AreEqual(1, await Count("hoa_don"));
        Assert.AreEqual(2785000L, El(response).GetProperty("tongTien").GetInt64());
    }

    [TestMethod]
    [DataRow("Nguoi")]
    [DataRow("DauNguoi")]
    public async Task Create_PerPersonWater_UsesPeopleTimesRate(string mode)
    {
        var response = await Create(Reading(mode: mode, people: 3));
        Assert.IsTrue(response.Success, response.Message);
        Assert.AreEqual(36000L, El(response).GetProperty("tienNuoc").GetInt64());
    }

    [TestMethod]
    public async Task Create_PreviousReadingOverridesClientOpening()
    {
        await _db.ExecuteAsync("INSERT INTO chi_so_dien_nuoc (phong_id,ky_cuoc,dien_cu,dien_moi,nuoc_cu,nuoc_moi,gia_dien,gia_nuoc) VALUES (@p,'2026-09',0,120,0,12,3500,12000)", new { p = _room });
        var response = await Create(Reading(old: 0));
        Assert.IsTrue(response.Success, response.Message);
        Assert.AreEqual(105000L, El(response).GetProperty("tienDien").GetInt64());
        Assert.AreEqual(36000L, El(response).GetProperty("tienNuoc").GetInt64());
    }

    [TestMethod]
    public async Task Create_InsertFailure_RollsBackReadingUpdate()
    {
        Assert.IsTrue((await Save()).Success);
        await _db.ExecuteAsync("CREATE TRIGGER reject_invoice BEFORE INSERT ON hoa_don FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test rejection'");
        Assert.IsFalse((await Create(Reading(current: 160))).Success);
        Assert.AreEqual(150, await _db.ScalarT<int>("SELECT dien_moi FROM chi_so_dien_nuoc WHERE phong_id=@p", new { p = _room }));
        Assert.AreEqual(0, await Count("hoa_don"));
    }

    [TestMethod]
    public async Task Create_Duplicate_DoesNotModifyLockedReadings()
    {
        Assert.IsTrue((await Create(Reading())).Success);
        Assert.IsFalse((await Create(Reading(current: 160))).Success);
        Assert.IsFalse((await Save(170)).Success);
        Assert.AreEqual(150, await _db.ScalarT<int>("SELECT dien_moi FROM chi_so_dien_nuoc WHERE phong_id=@p", new { p = _room }));
    }

    [TestMethod]
    public async Task Create_ConcurrentRequests_CreateExactlyOneInvoice()
    {
        var responses = await Task.WhenAll(Create(Reading()), Create(Reading(current: 160)));
        Assert.AreEqual(1, responses.Count(r => r.Success));
        Assert.AreEqual(1, await Count("hoa_don"));
        Assert.AreEqual(1, await Count("chi_so_dien_nuoc"));
        var total = await _db.ScalarT<long>("SELECT tien_dien FROM hoa_don WHERE phong_id=@p", new { p = _room });
        var current = await _db.ScalarT<int>("SELECT dien_moi FROM chi_so_dien_nuoc WHERE phong_id=@p", new { p = _room });
        Assert.AreEqual((current - 100) * 3500L, total);
    }

    [TestMethod]
    public async Task Create_MissingWritePermission_CannotChangeReadings()
    {
        Assert.IsTrue((await Save()).Success);
        // Vai trò có quyền lập hóa đơn nhưng bị thu hồi quyền ghi chỉ số: không được đụng chỉ số.
        await SetRoleActionsAsync("NhanVien", ActionNames.HOA_DON_TAO, ActionNames.PHONG_LAY_TAT_CA);
        Assert.IsFalse((await Create(Reading(current: 160), "NhanVien")).Success);
        Assert.AreEqual(0, await Count("hoa_don"));
        Assert.AreEqual(150, await _db.ScalarT<int>("SELECT dien_moi FROM chi_so_dien_nuoc WHERE phong_id=@p", new { p = _room }));
    }

    [TestMethod]
    [DataRow("KhachThue")]
    [DataRow("LeTan")]
    [DataRow("CongAn")]
    [DataRow("ChuTro")]
    [DataRow("QuanLy")]
    public async Task Create_ForbiddenRole_NoWrites(string role)
    {
        Assert.IsFalse((await Create(Reading(), role)).Success);
        Assert.AreEqual(0, await Count("hoa_don"));
        Assert.AreEqual(0, await Count("chi_so_dien_nuoc"));
    }

    [TestMethod]
    public async Task Create_ManagerOtherSite_NoWrites()
    {
        var other = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Other','Other')");
        await _db.ExecuteAsync("UPDATE phong SET khu_tro_id=@s WHERE id=@p", new { s = other, p = _room });
        // Quản lý khu khác không ghi được chỉ số của phòng ngoài phạm vi.
        Assert.IsFalse((await Call(ActionNames.DIEN_NUOC_GHI_SO, new
        {
            phongId = _room, kyCuoc = "2026-11", dienCu = 100, dienMoi = 150,
            giaDien = 3500, nuocCu = 10, nuocMoi = 15, giaNuoc = 12000, hinhThucNuoc = "Khoi"
        }, "QuanLy")).Success);
        Assert.AreEqual(0, await Count("chi_so_dien_nuoc"));
    }

    [TestMethod]
    public async Task Create_DecreasingReading_NoWrites()
    {
        Assert.IsFalse((await Create(Reading(current: 50))).Success);
        Assert.AreEqual(0, await Count("hoa_don"));
        Assert.AreEqual(0, await Count("chi_so_dien_nuoc"));
    }

    [TestMethod]
    public async Task Create_LegacyRequest_UsesSavedReadings()
    {
        Assert.IsTrue((await Save()).Success);
        var response = await Call(ActionNames.HOA_DON_TAO, new { phongId = _room, kyCuoc = "2026-11", phiKhac = 0 });
        Assert.IsTrue(response.Success, response.Message);
        Assert.AreEqual(2735000L, El(response).GetProperty("tongTien").GetInt64());
    }

    [TestMethod]
    [DataRow("2026-11", true)]
    [DataRow("2026-12", false)]
    public async Task Previous_ReportsCurrentPeriodState(string ky, bool current)
    {
        Assert.IsTrue((await Save()).Success);
        Assert.IsTrue((await Call(ActionNames.HOA_DON_TAO, new { phongId = _room, kyCuoc = "2026-11", phiKhac = 0 })).Success);
        var response = await Call(ActionNames.DIEN_NUOC_LAY_KY_TRUOC, new { phongId = _room, kyCuoc = ky });
        Assert.IsTrue(response.Success, response.Message);
        var el = El(response);
        Assert.AreEqual(current, el.GetProperty("daChot").GetBoolean());
        Assert.AreEqual(current, el.GetProperty("daCoHoaDon").GetBoolean());
        Assert.AreEqual(current ? null : "2026-11", el.TryGetProperty("kyTruoc", out var previous) ? previous.GetString() : null);
        Assert.AreEqual(current ? 0 : 150, el.GetProperty("dienMoi").GetInt32());
        if (current) Assert.AreEqual(150, el.GetProperty("kyNay").GetProperty("dienMoi").GetInt32());
        else Assert.IsFalse(el.TryGetProperty("kyNay", out _));
    }

    [TestMethod]
    public async Task Previous_WhenCurrentPeriodSaved_ReturnsItsOwnReadings()
    {
        Assert.IsTrue((await Save()).Success);
        var el = El(await Call(ActionNames.DIEN_NUOC_LAY_KY_TRUOC, new { phongId = _room, kyCuoc = "2026-11" }));
        Assert.IsTrue(el.GetProperty("daChot").GetBoolean());
        Assert.IsFalse(el.GetProperty("daCoHoaDon").GetBoolean());
        Assert.AreEqual(150, el.GetProperty("kyNay").GetProperty("dienMoi").GetInt32());
        Assert.IsFalse(el.GetProperty("coKyTruoc").GetBoolean());
    }

    [TestMethod]
    [DataRow(false)]
    [DataRow(true)]
    public async Task Create_Overflow_RollsBackAllWrites(bool totalOverflow)
    {
        var response = await Create(new
        {
            dienCu = 0, dienMoi = totalOverflow ? 1 : 2500,
            giaDien = totalOverflow ? long.MaxValue : 8000000000000000L,
            nuocCu = 10, nuocMoi = 10, giaNuoc = 12000L, hinhThucNuoc = "Khoi", soNguoiNuoc = 0
        }, fee: 0);
        Assert.IsFalse(response.Success);
        StringAssert.Contains(response.Message, "vượt");
        Assert.AreEqual(0, await Count("hoa_don"));
        Assert.AreEqual(0, await Count("chi_so_dien_nuoc"));
    }

    [TestMethod]
    [DataRow(false)]
    [DataRow(true)]
    public async Task Create_MalformedRate_PreservesExistingDraft(bool water)
    {
        Assert.IsTrue((await Save()).Success);
        var reading = new Dictionary<string, object?>
        {
            ["dienCu"] = 100, ["dienMoi"] = 160, ["giaDien"] = 3500L,
            ["nuocCu"] = 10, ["nuocMoi"] = 15, ["giaNuoc"] = 12000L, ["hinhThucNuoc"] = "Khoi"
        };
        reading[water ? "giaNuoc" : "giaDien"] = "3500";
        var response = await Create(reading);
        Assert.IsFalse(response.Success);
        StringAssert.Contains(response.Message, water ? "giaNuoc" : "giaDien");
        Assert.AreEqual(0, await Count("hoa_don"));
        Assert.AreEqual(150, await _db.ScalarT<int>("SELECT dien_moi FROM chi_so_dien_nuoc WHERE phong_id=@p", new { p = _room }));
        Assert.AreEqual(3500L, await _db.ScalarT<long>("SELECT gia_dien FROM chi_so_dien_nuoc WHERE phong_id=@p", new { p = _room }));
    }

    [TestMethod]
    public async Task Create_BackfilledPreviousPeriod_UsesCorrectOpeningReading()
    {
        Assert.IsTrue((await SaveFor("2026-09", 0, 120)).Success);
        Assert.IsTrue((await Save(180)).Success);
        Assert.IsTrue((await SaveFor("2026-10", 0, 140)).Success);
        var response = await Create(Reading(old: 140, current: 180), fee: 0);
        Assert.IsTrue(response.Success, response.Message);
        Assert.AreEqual(140000L, El(response).GetProperty("tienDien").GetInt64());
        Assert.AreEqual(180, await _db.ScalarT<int>("SELECT dien_moi FROM chi_so_dien_nuoc WHERE phong_id=@p AND ky_cuoc='2026-11'", new { p = _room }));
    }

    [TestMethod]
    [DataRow(1.5)]
    [DataRow("3500")]
    public async Task Save_MalformedRate_IsRejectedWithoutWriting(object rate)
    {
        Assert.IsFalse((await Call(ActionNames.DIEN_NUOC_GHI_SO, new
        {
            phongId = _room, kyCuoc = "2026-11", dienCu = 100, dienMoi = 150,
            giaDien = rate, nuocCu = 10, nuocMoi = 15, giaNuoc = 12000L, hinhThucNuoc = "Khoi"
        })).Success);
        Assert.AreEqual(0, await Count("chi_so_dien_nuoc"));
    }
}

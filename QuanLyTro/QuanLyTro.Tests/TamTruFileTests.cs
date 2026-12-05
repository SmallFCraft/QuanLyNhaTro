using System.Text;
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
public sealed class TamTruFileTests
{
    private IsolatedTestDb _isolated = null!;
    private Database _db = null!;
    private RequestRouter _router = null!;
    private SessionInfo _owner = null!, _managerA = null!, _managerB = null!, _tenantA = null!, _tenantB = null!, _unassigned = null!, _police = null!;
    private int _siteB;
    private static readonly byte[] Pdf = Encoding.ASCII.GetBytes("%PDF-1.4\nho so tam tru");
    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46];
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00];

    [TestInitialize]
    public async Task Setup()
    {
        _isolated = new IsolatedTestDb();
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        var sessions = new SessionStore();
        _router = new RequestRouter(_db, sessions);
        var siteA = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Khu A','A')");
        _siteB = await _db.ExecuteAsync("INSERT INTO khu_tro (ten_khu_tro,dia_chi) VALUES ('Khu B','B')");
        var roomA = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'A1',1000000,2)", new { k = siteA });
        var roomB = await _db.ExecuteAsync("INSERT INTO phong (khu_tro_id,so_phong,gia_thue,so_nguoi_toi_da) VALUES (@k,'B1',1000000,2)", new { k = _siteB });
        async Task<SessionInfo> Account(string username, VaiTroNguoiDung role, int? site = null, int? room = null)
        {
            var id = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro,khu_tro_id) VALUES (@u,'x',@u,@r,@k)", new { u = username, r = role.ToString(), k = site });
            if (role == VaiTroNguoiDung.KhachThue)
                await _db.ExecuteAsync(@"INSERT INTO ho_so_khach_thue (tai_khoan_id,cccd,ngay_sinh,so_dien_thoai,que_quan,phong_id)
                    VALUES (@id,@c,'2000-01-01','0900000000','Đà Nẵng',@p)", new { id, c = id.ToString("D12"), p = room });
            var session = new SessionInfo(id, username, role, site, null, Guid.NewGuid().ToString("N"));
            await sessions.AddAsync(session);
            return session;
        }
        _owner = await Account("owner", VaiTroNguoiDung.ChuTro);
        _managerA = await Account("manager-a", VaiTroNguoiDung.QuanLy, siteA);
        _managerB = await Account("manager-b", VaiTroNguoiDung.QuanLy, _siteB);
        _tenantA = await Account("tenant-a", VaiTroNguoiDung.KhachThue, room: roomA);
        _tenantB = await Account("tenant-b", VaiTroNguoiDung.KhachThue, room: roomB);
        _unassigned = await Account("tenant-x", VaiTroNguoiDung.KhachThue);
        _police = await Account("police", VaiTroNguoiDung.CongAn);
    }

    [TestCleanup]
    public Task Cleanup() => _isolated.DisposeAsync().AsTask();

    private Task<ResponsePacket> Call(SessionInfo user, string action, object data) =>
        _router.HandleAsync(RequestPacket.Create(action, user.Token, data), new ClientContext("file-test"));
    private Task<ResponsePacket> Upload(SessionInfo user, byte[] bytes, string name = "ho-so.pdf", int? target = null) =>
        Call(user, "TAM_TRU_FILE_NOP", new { tenFile = name, noiDungBase64 = Convert.ToBase64String(bytes), taiKhoanId = target });
    private static JsonElement Success(ResponsePacket result)
    {
        Assert.IsTrue(result.Success, result.Message);
        return JsonSerializer.SerializeToElement(result.Data, JsonDefaults.Options);
    }
    private Task<int> Count(SessionInfo user) => _db.ScalarT<int>("SELECT COUNT(*) FROM ho_so_tam_tru_file WHERE tai_khoan_id=@id", new { id = user.TaiKhoanId });
    private async Task<bool> Flag(SessionInfo user) => await _db.ScalarT<int>("SELECT da_dang_ky_tam_tru FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id = user.TaiKhoanId }) == 1;

    [TestMethod]
    public async Task Upload_FirstFile_SetsFlagAndListsMetadataWithoutContent()
    {
        var file = Success(await Upload(_tenantA, Pdf, "../CCCD.pdf"));
        Assert.AreEqual("CCCD.pdf", file.GetProperty("tenFile").GetString());
        Assert.AreEqual("application/pdf", file.GetProperty("loaiFile").GetString());
        Assert.AreEqual(Pdf.Length, file.GetProperty("kichThuoc").GetInt32());
        Assert.IsTrue(await Flag(_tenantA));
        var list = Success(await Call(_tenantA, "TAM_TRU_FILE_DANH_SACH", new { }));
        Assert.AreEqual(1, list.GetArrayLength());
        Assert.IsFalse(list[0].TryGetProperty("noiDungBase64", out _));
        await new SchemaInitializer(_db).InitializeAsync();
        Assert.AreEqual(1, await Count(_tenantA), "Schema nâng cấp phải idempotent, không mất tệp.");
    }

    [TestMethod]
    public async Task Upload_AcceptsJpegPngAndExactMaximumSize()
    {
        Success(await Upload(_tenantA, Jpeg, "cccd.jpg"));
        Success(await Upload(_tenantA, Png, "ho-khau.png"));
        var maximum = new byte[1572864];
        Pdf.CopyTo(maximum, 0);
        var uploaded = Success(await Upload(_tenantA, maximum, "big.pdf"));
        var file = Success(await Call(_tenantA, "TAM_TRU_FILE_LAY", new { fileId = uploaded.GetProperty("id").GetInt64() }));
        CollectionAssert.AreEqual(maximum, Convert.FromBase64String(file.GetProperty("noiDungBase64").GetString()!));
    }

    [TestMethod]
    public async Task Upload_InvalidFilesLeaveNoRowAndFlagUnchanged()
    {
        Assert.IsFalse((await Upload(_tenantA, Encoding.UTF8.GetBytes("not pdf"))).Success);
        Assert.IsFalse((await Upload(_tenantA, [])).Success);
        Assert.IsFalse((await Upload(_tenantA, Pdf, "payload.html")).Success);
        Assert.IsFalse((await Upload(_tenantA, Png, "fake.pdf")).Success);
        Assert.IsFalse((await Call(_tenantA, "TAM_TRU_FILE_NOP", new { tenFile = "x.pdf", noiDungBase64 = "%%%" })).Success);
        Assert.IsFalse((await Call(_tenantA, "TAM_TRU_FILE_NOP", new { tenFile = 42, noiDungBase64 = new[] { "abc" } })).Success);
        var large = new byte[1572865];
        Pdf.CopyTo(large, 0);
        Assert.IsFalse((await Upload(_tenantA, large)).Success);
        Assert.AreEqual(0, await Count(_tenantA));
        Assert.IsFalse(await Flag(_tenantA));
    }

    [TestMethod]
    public async Task SafeName_StripsPathsControlsAndBoundsUnicode()
    {
        var file = Success(await Upload(_tenantA, Pdf, "C:\\fake\\..\\hồ\r\nsơ.pdf"));
        Assert.AreEqual("hồ-sơ.pdf", file.GetProperty("tenFile").GetString());
        var longFile = Success(await Upload(_tenantA, Pdf, new string('x', 300) + ".pdf"));
        Assert.IsTrue(longFile.GetProperty("tenFile").GetString()!.Length <= 160);
    }

    [TestMethod]
    public async Task ConcurrentUploads_AtFourFiles_OnlyOneMaySucceed()
    {
        for (var i = 0; i < 4; i++) Success(await Upload(_tenantA, Pdf));
        var attempts = await Task.WhenAll(Upload(_tenantA, Pdf), Upload(_tenantA, Pdf));
        Assert.AreEqual(1, attempts.Count(x => x.Success));
        Assert.AreEqual(5, await Count(_tenantA));
        Assert.IsFalse((await Upload(_tenantA, Pdf)).Success);
    }

    [TestMethod]
    public async Task Tenant_CannotReadOrDeleteAnotherTenantsFiles_OrChooseUploadOwner()
    {
        var file = Success(await Upload(_tenantA, Pdf, target: _tenantB.TaiKhoanId));
        var fileId = file.GetProperty("id").GetInt64();
        Assert.AreEqual(0, await Count(_tenantB));
        Assert.AreEqual(1, Success(await Call(_tenantA, "TAM_TRU_FILE_DANH_SACH", new { taiKhoanId = _tenantB.TaiKhoanId })).GetArrayLength());
        Assert.IsFalse((await Call(_tenantB, "TAM_TRU_FILE_LAY", new { fileId })).Success);
        Assert.IsFalse((await Call(_tenantB, "TAM_TRU_FILE_XOA", new { fileId })).Success);
        var download = Success(await Call(_tenantA, "TAM_TRU_FILE_LAY", new { fileId }));
        CollectionAssert.AreEqual(Pdf, Convert.FromBase64String(download.GetProperty("noiDungBase64").GetString()!));
    }

    [TestMethod]
    public async Task DeleteLastFile_ClearsFlagOnlyAfterLastDeletion()
    {
        var first = Success(await Upload(_tenantA, Pdf)).GetProperty("id").GetInt64();
        var second = Success(await Upload(_tenantA, Pdf)).GetProperty("id").GetInt64();
        Success(await Call(_tenantA, "TAM_TRU_FILE_XOA", new { fileId = first }));
        Assert.IsTrue(await Flag(_tenantA));
        Success(await Call(_tenantA, "TAM_TRU_FILE_XOA", new { fileId = second }));
        Assert.IsFalse(await Flag(_tenantA));
        Assert.AreEqual(0, await Count(_tenantA));
    }

    [TestMethod]
    public async Task Manager_OwnSiteOnly_OwnerReadOnly_AndNoPoliceAccess()
    {
        var fileId = Success(await Upload(_tenantA, Pdf)).GetProperty("id").GetInt64();
        Success(await Upload(_unassigned, Pdf));
        Success(await Call(_managerA, "TAM_TRU_FILE_DANH_SACH", new { taiKhoanId = _tenantA.TaiKhoanId }));
        Success(await Call(_managerA, "TAM_TRU_FILE_LAY", new { fileId }));
        Assert.IsFalse((await Call(_managerB, "TAM_TRU_FILE_LAY", new { fileId })).Success);
        Assert.IsFalse((await Call(_managerA, "TAM_TRU_FILE_DANH_SACH", new { taiKhoanId = _unassigned.TaiKhoanId })).Success);
        Success(await Call(_owner, "TAM_TRU_FILE_LAY", new { fileId }));
        Success(await Call(_owner, "TAM_TRU_FILE_DANH_SACH", new { taiKhoanId = _unassigned.TaiKhoanId }));
        Assert.IsFalse((await Call(_owner, "TAM_TRU_FILE_XOA", new { fileId })).Success);
        Assert.IsFalse((await Call(_police, "TAM_TRU_FILE_LAY", new { fileId })).Success);
        Assert.IsFalse((await Upload(_managerA, Pdf)).Success);
        await _db.ExecuteAsync("UPDATE phong SET khu_tro_id=@k WHERE id=(SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id=@id)", new { k = _siteB, id = _tenantA.TaiKhoanId });
        Assert.IsFalse((await Call(_managerA, "TAM_TRU_FILE_LAY", new { fileId })).Success, "Phải kiểm lại scope ở mỗi lần lấy tệp.");
    }

    [TestMethod]
    public async Task RevokedRolePermission_DeniesFileRead()
    {
        var fileId = Success(await Upload(_tenantA, Pdf)).GetProperty("id").GetInt64();
        await _db.ExecuteAsync("INSERT INTO quyen_vai_tro_tuy_chinh (vai_tro) VALUES ('QuanLy')");
        await _db.ExecuteAsync("DELETE FROM quyen_vai_tro WHERE vai_tro='QuanLy'");
        Assert.IsFalse((await Call(_managerA, "TAM_TRU_FILE_LAY", new { fileId })).Success);
    }
}

using Microsoft.VisualStudio.TestTools.UnitTesting;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services;
using QuanLyTro.Shared.Models;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

/// <summary>
/// Đối soát SePay trên database tạm riêng: chỉ ghi nhận đúng tài khoản nhận, đúng một hóa đơn,
/// không dùng lại mã giao dịch và không đoán khi nội dung mơ hồ giữa hai khu.
/// </summary>
[TestClass]
public class SePayDoiSoatTests
{
    private readonly IsolatedTestDb _isolated = new();
    private Database _db = null!;
    private HoaDonService _hoaDon = null!;
    private readonly List<SePayGiaoDich> _giaoDichs = new();

    [TestInitialize]
    public async Task Setup()
    {
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        await _db.ExecuteAsync(
            @"INSERT INTO cau_hinh_he_thong (id, so_tai_khoan, ten_ngan_hang, api_token)
              VALUES (1, '0000123456', 'MBBank', 'test-token')");
        _hoaDon = new HoaDonService(
            new HoaDonRepository(_db), new DienNuocRepository(_db), new RoomRepository(_db),
            new FakeSePay(_giaoDichs));
    }

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    private sealed class FakeSePay(List<SePayGiaoDich> rows) : SePayClient
    {
        public override Task<List<SePayGiaoDich>> LayGiaoDichVaoAsync(string token, string? locNoiDung) =>
            Task.FromResult(rows);
    }

    private async Task<(int khu, int phong)> TaoPhongAsync(string tenKhu, string soPhong, long tien)
    {
        var khu = await _db.ExecuteAsync(
            "INSERT INTO khu_tro (ten_khu_tro, dia_chi) VALUES (@t, 'Da Nang')", new { t = tenKhu });
        var phong = await _db.ExecuteAsync(
            "INSERT INTO phong (khu_tro_id, so_phong, gia_thue, so_nguoi_toi_da) VALUES (@k, @s, 2500000, 2)",
            new { k = khu, s = soPhong });
        await _db.ExecuteAsync(
            @"INSERT INTO hoa_don (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien)
              VALUES (@p, '2026-11', @t, 0, 0, 0, @t)", new { p = phong, t = tien });
        return (khu, phong);
    }

    private static SePayGiaoDich GiaoDich(string ma, string memo, long tien,
        string taiKhoan = "0000123456", string nganHang = "MBBank") =>
        new(ma, memo, tien, new DateTime(2026, 11, 30, 12, 0, 0), taiKhoan, nganHang);

    private Task<int> IdHoaDonAsync(int phongId) => _db.ScalarT<int>(
        "SELECT id FROM hoa_don WHERE phong_id = @p", new { p = phongId });

    private async Task<string?> TrangThaiAsync(int phongId) => (string?)await _db.ScalarAsync(
        "SELECT trang_thai FROM hoa_don WHERE phong_id = @p", new { p = phongId });

    [TestMethod]
    public async Task DoiSoat_GhiNhanMotLan_BoQuaSaiTaiKhoanVaLanChayLai()
    {
        var (_, phong1) = await TaoPhongAsync("Khu A", "M101", 2962000);
        var (_, phong2) = await TaoPhongAsync("Khu B", "M102", 2962000);
        _giaoDichs.Add(GiaoDich("gd-1", $"MB.THANHTOANHOADONNHATRO{await IdHoaDonAsync(phong1)} 2026 11.FT1", 2962000));
        _giaoDichs.Add(GiaoDich("gd-2", $"THANHTOANHOADONNHATRO{await IdHoaDonAsync(phong2)} 2026 11", 2962000, taiKhoan: "999999999"));
        _giaoDichs.Add(GiaoDich("gd-3", $"THANHTOANHOADONNHATRO{await IdHoaDonAsync(phong2)} 2026 11", 2962000, nganHang: "Vietcombank"));

        Assert.IsTrue(await _hoaDon.DoiSoatTuDongAsync());
        Assert.AreEqual("DaThu", await TrangThaiAsync(phong1));
        Assert.AreEqual("ChuyenKhoan", await _db.ScalarT<string>(
            "SELECT phuong_thuc_thu FROM hoa_don WHERE phong_id=@p", new { p = phong1 }));
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phong2), "Giao dịch vào tài khoản/ngân hàng khác không được ghi nhận");

        // Chạy lại nhiều lần: mã giao dịch đã thu không được ghi cho hóa đơn khác.
        Assert.IsTrue(await _hoaDon.DoiSoatTuDongAsync());
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phong2));
        Assert.AreEqual(1, await _db.ScalarT<int>(
            "SELECT COUNT(*) FROM hoa_don WHERE ma_giao_dich = 'gd-1'"));
    }

    [TestMethod]
    public async Task DoiSoat_MemoTrungHaiKhu_KhongDoanGhiNhan()
    {
        var (_, phongA) = await TaoPhongAsync("Khu A", "M101", 2962000);
        var (_, phongB) = await TaoPhongAsync("Khu B", "M101", 2962000);
        _giaoDichs.Add(GiaoDich("gd-dup", "M101 2026 11", 2962000));

        await _hoaDon.DoiSoatTuDongAsync();
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phongA));
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phongB), "Hai khu cùng số phòng phải kiểm tra thủ công");
    }

    [TestMethod]
    public async Task DoiSoat_MemoTrungHoaDonDaThuThuCong_KhongGhiNhanPhongConLai()
    {
        var (_, phongA) = await TaoPhongAsync("Khu A", "M101", 2962000);
        var (_, phongB) = await TaoPhongAsync("Khu B", "M101", 2962000);
        await _db.ExecuteAsync("UPDATE hoa_don SET trang_thai='DaThu' WHERE phong_id=@p", new { p = phongA });
        _giaoDichs.Add(GiaoDich("gd-cu", "M101 2026 11", 2962000));

        await _hoaDon.DoiSoatTuDongAsync();
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phongB), "Giao dịch có thể thuộc hóa đơn đã thu thủ công");
    }

    [TestMethod]
    public async Task GhiNhan_DongThoiVaTaiSuDungMa_ChiThuMotHoaDon()
    {
        var (_, phongA) = await TaoPhongAsync("Khu A", "M101", 2962000);
        var (_, phongB) = await TaoPhongAsync("Khu B", "M102", 2962000);
        var idA = await _db.ScalarT<int>("SELECT id FROM hoa_don WHERE phong_id=@p", new { p = phongA });
        var idB = await _db.ScalarT<int>("SELECT id FROM hoa_don WHERE phong_id=@p", new { p = phongB });
        var repo = new HoaDonRepository(_db);
        var ngay = new DateTime(2026, 11, 30);
        var rows = await Task.WhenAll(repo.MarkPaidBySePayAsync(idA, "gd-once", null, ngay),
            repo.MarkPaidBySePayAsync(idA, "gd-once", null, ngay));
        Assert.AreEqual(1, rows.Sum());
        Assert.AreEqual(0, await repo.MarkPaidBySePayAsync(idB, "gd-once", null, ngay));
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phongB));
    }

    [TestMethod]
    public async Task KhachThueKiemTra_ChiGhiNhanPhongCuaMinh()
    {
        var (_, phong1) = await TaoPhongAsync("Khu A", "M101", 2962000);
        var (_, phong2) = await TaoPhongAsync("Khu A", "M102", 2962000);
        _giaoDichs.Add(GiaoDich("gd-101", $"THANHTOANHOADONNHATRO{await IdHoaDonAsync(phong1)} 2026 11", 2962000));

        var tk2 = await TaoKhachAsync(phong2);
        var kq2 = await _hoaDon.KhachThueKiemTraAsync(Session(tk2));
        Assert.IsFalse((bool)kq2.GetType().GetProperty("daThanhToan")!.GetValue(kq2)!);
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phong1), "Khách phòng 102 không được ghi nhận phòng 101");

        var tk1 = await TaoKhachAsync(phong1);
        var kq1 = await _hoaDon.KhachThueKiemTraAsync(Session(tk1));
        Assert.IsTrue((bool)kq1.GetType().GetProperty("daThanhToan")!.GetValue(kq1)!);
        Assert.AreEqual("DaThu", await TrangThaiAsync(phong1));
    }

    [TestMethod]
    public async Task DoiSoat_RenamedRoomDoesNotAssignHistoricalTransferToReusedCode()
    {
        var (_, original) = await TaoPhongAsync("Old", "P01", 2962000);
        await _db.ExecuteAsync("UPDATE phong SET so_phong='P02' WHERE id=@p", new { p = original });
        var (_, reused) = await TaoPhongAsync("New", "P01", 2962000);
        _giaoDichs.Add(GiaoDich("old-transfer", "P01 2026 11", 2962000));
        await _hoaDon.DoiSoatTuDongAsync();
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(reused));
        var id = await _db.ScalarT<int>("SELECT id FROM hoa_don WHERE phong_id=@p", new { p = original });
        _giaoDichs.Add(GiaoDich("stable-transfer", $"THANHTOANHOADONNHATRO{id} 2026 11", 2962000));
        await _hoaDon.DoiSoatTuDongAsync();
        Assert.AreEqual("DaThu", await TrangThaiAsync(original));
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(reused));
    }

    [TestMethod]
    public async Task DoiSoat_QrCuDaiNhatCungKhongTheTrungMaHoaDonMoi()
    {
        var (_, phongDich) = await TaoPhongAsync("New", "A+1", 2962000);
        var id = await IdHoaDonAsync(phongDich);
        // Phần mã phòng trong memo cũ có tối đa 20 ký tự; tiền tố mã mới có 21 chữ cái.
        var (_, phongCu) = await TaoPhongAsync("Old", "THANHTOANHOADONNHATR", 2962000);
        _giaoDichs.Add(GiaoDich("old-qr", "THANHTOANHOADONNHATR 2026 11", 2962000));

        await _hoaDon.DoiSoatTuDongAsync();
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phongDich));
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phongCu), "Memo cũ không được suy thành mã hóa đơn");

        _giaoDichs.Add(GiaoDich("new-qr", $"THANHTOANHOADONNHATRO{id} 2026 11", 2962000));
        await _hoaDon.DoiSoatTuDongAsync();
        Assert.AreEqual("DaThu", await TrangThaiAsync(phongDich));
        Assert.AreEqual("ChuaThu", await TrangThaiAsync(phongCu));
    }

    private async Task<int> TaoKhachAsync(int phongId)
    {
        var id = await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES (@u, 'x', 'Khach', 'KhachThue')",
            new { u = "kt" + Guid.NewGuid().ToString("N")[..8] });
        await _db.ExecuteAsync(
            @"INSERT INTO ho_so_khach_thue (tai_khoan_id, cccd, ngay_sinh, so_dien_thoai, que_quan, phong_id)
              VALUES (@t, @c, '2000-01-01', '0900000001', 'Da Nang', @p)",
            new { t = id, c = id.ToString("D12"), p = phongId });
        return id;
    }

    private static SessionInfo Session(int taiKhoanId) =>
        new(taiKhoanId, "kt", VaiTroNguoiDung.KhachThue, null, null, "token");
}

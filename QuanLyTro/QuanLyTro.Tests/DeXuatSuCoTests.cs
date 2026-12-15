using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;
using QuanLyTro.Tests.TestHelpers;

namespace QuanLyTro.Tests;

[TestClass]
public class DeXuatSuCoTests
{
    private readonly IsolatedTestDb _isolated = new();
    private Database _db = null!;
    private SessionStore _sessions = null!;
    private RequestRouter _router = null!;
    private EmailFixture _email = null!;

    private string _chuTroToken = null!;
    private string _nhanVienToken = null!;
    private string _quanLyToken = null!;
    private string _khachToken = null!;

    private int _chuTroId;
    private int _khuId;
    private int _khuB_Id;
    private int _phong1Id;
    private int _phong2Id;
    private int _khachId;
    private int _nhanVienId;

    [TestCleanup]
    public async Task Cleanup() => await _isolated.DisposeAsync();

    [TestInitialize]
    public async Task Setup()
    {
        await _isolated.InitializeAsync();
        _db = _isolated.Db;
        await new SchemaInitializer(_db).InitializeAsync();
        _sessions = new SessionStore();
        var auth = new AuthenticationService(_db, _sessions);
        _email = new EmailFixture();
        _router = _email.CreateRouter(_db, _sessions);

        // Tao tai khoan ChuTro
        _chuTroId = await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES ('chutro', @h, 'Chu Tro', 'ChuTro')",
            new { h = PasswordHasher.Hash("chutro") });
        _chuTroToken = (await auth.LoginAsync("chutro", "chutro")).Token;

        await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro, chuyen_mon) VALUES ('nhanvienxem', @h, 'Nhan Vien Xem', 'NhanVien', 'DonPhong')",
            new { h = PasswordHasher.Hash("nhanvienxem") });
        _nhanVienId = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap = 'nhanvienxem'");
        _nhanVienToken = (await auth.LoginAsync("nhanvienxem", "nhanvienxem")).Token;

        // Tao khu A, B
        _khuId = await _db.ExecuteAsync(
            "INSERT INTO khu_tro (ten_khu_tro, dia_chi) VALUES ('Khu A', 'Da Nang')");
        _khuB_Id = await _db.ExecuteAsync(
            "INSERT INTO khu_tro (ten_khu_tro, dia_chi) VALUES ('Khu B', 'Da Nang')");

        // Tao QuanLy khu A
        await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro, khu_tro_id) VALUES ('quanly', @h, 'Quan Ly A', 'QuanLy', @k)",
            new { h = PasswordHasher.Hash("quanly"), k = _khuId });
        _quanLyToken = (await auth.LoginAsync("quanly", "quanly")).Token;
        var managerId = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='quanly'");
        await _db.ExecuteAsync("UPDATE khu_tro SET quan_ly_tai_khoan_id=@managerId WHERE id=@k", new { managerId, k = _khuId });
        await _db.ExecuteAsync(@"INSERT INTO khu_tro_uy_quyen (khu_tro_id,quan_ly_tai_khoan_id,nguoi_cap_tai_khoan_id,so_van_ban,ngay_bat_dau,ngay_ket_thuc)
            VALUES (@k,@managerId,@owner,'TEST-UQ',DATE_SUB(CURDATE(),INTERVAL 1 DAY),DATE_ADD(CURDATE(),INTERVAL 30 DAY))", new { k = _khuId, managerId, owner = _chuTroId });

        // Tao 2 phong khu A + KhachThue o phong 101
        _phong1Id = await _db.ExecuteAsync(
            "INSERT INTO phong (khu_tro_id, so_phong, gia_thue, so_nguoi_toi_da, trang_thai) VALUES (@k, '101', 2500000, 2, 'DaThue')",
            new { k = _khuId });
        _phong2Id = await _db.ExecuteAsync(
            "INSERT INTO phong (khu_tro_id, so_phong, gia_thue, so_nguoi_toi_da, trang_thai) VALUES (@k, '102', 2200000, 2, 'Trong')",
            new { k = _khuId });

        _khachId = await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES ('khach01', @h, 'Khach Thu 01', 'KhachThue')",
            new { h = PasswordHasher.Hash("mk123456") });
        await _db.ExecuteAsync(
            "INSERT INTO ho_so_khach_thue (tai_khoan_id, cccd, ngay_sinh, so_dien_thoai, que_quan, phong_id) VALUES (@t, '012345678901', '2000-01-01', '0901234567', 'Quang Nam', @p)",
            new { t = _khachId, p = _phong1Id });
        _khachToken = (await auth.LoginAsync("khach01", "mk123456")).Token;
    }

    private async Task<ResponsePacket> Call(string action, string? token, object? data) =>
        await _email.CallAsync(_router, action, token, data, "test");

    private static JsonElement ToJson(ResponsePacket resp) =>
        JsonDefaults.Deserialize<JsonElement>(JsonDefaults.Serialize(resp.Data!));

    private static int GetInt(ResponsePacket resp, string prop) =>
        ToJson(resp).GetProperty(prop).GetInt32();

    private async Task<int> ConfirmRentalBookingAsync()
    {
        var booked = await Call(ActionNames.KhachThueDatLich, _khachToken, new
        {
            phongId = _phong2Id, hoTen = "Khach Thu 01", soDienThoai = "0901234567", thoiGian = DateTime.Now.AddDays(1)
        });
        Assert.IsTrue(booked.Success, booked.Message);
        var id = GetInt(booked, "datLichId");
        var lichId = GetInt(booked, "lichId");
        Assert.IsTrue((await Call(ActionNames.LichKiemTraDuyet, _quanLyToken, new { lichId })).Success);
        // Chỉ chuyển yêu cầu thuê sau khi khách đã xem phòng xong.
        Assert.IsTrue((await Call(ActionNames.LichKiemTraGanNv, _quanLyToken, new { lichId, nhanVienId = _nhanVienId })).Success);
        Assert.IsTrue((await Call(ActionNames.LichKiemTraNhanViec, _quanLyToken, new { lichId })).Success);
        Assert.IsTrue((await Call(ActionNames.LichKiemTraHoanThanh, _quanLyToken, new { lichId, ketQua = "Khách đã xem, đồng ý thuê" })).Success);
        Assert.IsTrue((await Call(ActionNames.DatLichChuyenThue, _quanLyToken, new { datLichId = id })).Success);
        Assert.IsTrue((await Call(ActionNames.DatLichXacNhan, _quanLyToken, new { datLichId = id, cccd = "012345678901" })).Success);
        return id;
    }

    // ── DE XUAT ──────────────────────────────────────────────────────────────

    [TestMethod]
    public async Task DeXuat_QuanLyGui_ChuTroDuyet_TrangThaiDung()
    {
        // QuanLy gui de xuat (thu gia mao khuTroId khac -> server phai lay tu session)
        var r1 = await Call(ActionNames.DeXuatTao, _quanLyToken, new
        {
            loai = "MuaSam",
            noiDung = "Can mua them binh chua chay",
            khuTroId = _khuB_Id
        });
        Assert.IsTrue(r1.Success, "TAO: " + r1.Message);
        var dxId = GetInt(r1, "deXuatId");

        // ChuTro duyet
        var r2 = await Call(ActionNames.DeXuatDuyet, _chuTroToken, new
        {
            deXuatId = dxId,
            phanHoi = "Dong y, mua ngay"
        });
        Assert.IsTrue(r2.Success, "DUYET: " + r2.Message);

        // Kiem tra DB: trang_thai, nguoi_duyet_id chinh xac = ChuTro, khu_tro_id = khu A
        var row = await _db.QueryAsync(
            "SELECT trang_thai, nguoi_duyet_id, phan_hoi, khu_tro_id FROM de_xuat WHERE id = @id",
            new { id = dxId });
        Assert.AreEqual(1, row.Count);
        Assert.AreEqual("DaDuyet", row[0]["trang_thai"]);
        Assert.AreEqual(_chuTroId, Convert.ToInt32(row[0]["nguoi_duyet_id"]));
        Assert.AreEqual("Dong y, mua ngay", row[0]["phan_hoi"]);
        Assert.AreEqual(_khuId, Convert.ToInt32(row[0]["khu_tro_id"]));

        // QuanLy xem lai phai thay phanHoi
        var list = await Call(ActionNames.DeXuatLayTatCa, _quanLyToken, new { });
        Assert.IsTrue(list.Success);
        var arr = ToJson(list);
        Assert.AreEqual(1, arr.GetArrayLength());
        Assert.AreEqual("Dong y, mua ngay", arr[0].GetProperty("phanHoi").GetString());
    }

    [TestMethod]
    public async Task DeXuat_QuanLyGoi_BaoCaoTongQuan_BiTuChoi()
    {
        var r = await Call(ActionNames.BaoCaoTongQuan, _quanLyToken, new { });
        Assert.IsFalse(r.Success, "QuanLy khong duoc phep goi BAO_CAO_TONG_QUAN");
    }

    [TestMethod]
    public async Task DeXuat_ChuTroGui_BiTuChoi()
    {
        var r = await Call(ActionNames.DeXuatTao, _chuTroToken, new
        {
            loai = "Khac",
            noiDung = "Chu tro khong tu gui de xuat"
        });
        Assert.IsFalse(r.Success, "ChuTro khong duoc phep gui de xuat");
    }

    [TestMethod]
    public async Task DeXuat_Badge_DemChoDuyetDung()
    {
        var r1 = await Call(ActionNames.DeXuatTao, _quanLyToken, new { loai = "Khac", noiDung = "Yeu cau 1" });
        await Call(ActionNames.DeXuatTao, _quanLyToken, new { loai = "MuaSam", noiDung = "Yeu cau 2" });
        var dx1 = GetInt(r1, "deXuatId");

        // ChuTro xem: soChoDuyet = 2
        var list1 = await Call(ActionNames.DeXuatLayTatCa, _chuTroToken, new { });
        Assert.IsTrue(list1.Success);
        var arr1 = ToJson(list1);
        Assert.AreEqual(2, arr1.GetArrayLength());
        Assert.AreEqual(2, arr1[0].GetProperty("soChoDuyet").GetInt32());

        // Duyet 1 cai -> soChoDuyet giam con 1
        var approve = await Call(ActionNames.DeXuatDuyet, _chuTroToken, new { deXuatId = dx1, phanHoi = "OK" });
        Assert.IsTrue(approve.Success);

        var list2 = await Call(ActionNames.DeXuatLayTatCa, _chuTroToken, new { });
        Assert.IsTrue(list2.Success);
        var arr2 = ToJson(list2);
        Assert.AreEqual(1, arr2[0].GetProperty("soChoDuyet").GetInt32());
    }

    [TestMethod]
    public async Task DeXuat_TuChoi_TrangThaiTuChoi_KhongDuyetLaiDuoc()
    {
        var r1 = await Call(ActionNames.DeXuatTao, _quanLyToken, new { loai = "Khac", noiDung = "Test tu choi" });
        Assert.IsTrue(r1.Success);
        var dxId = GetInt(r1, "deXuatId");

        var r2 = await Call(ActionNames.DeXuatTuChoi, _chuTroToken, new
        {
            deXuatId = dxId,
            phanHoi = "Khong duyet"
        });
        Assert.IsTrue(r2.Success, "TU_CHOI: " + r2.Message);

        var row = await _db.QueryAsync("SELECT trang_thai, nguoi_duyet_id, phan_hoi FROM de_xuat WHERE id = @id", new { id = dxId });
        Assert.AreEqual("TuChoi", row[0]["trang_thai"]);
        Assert.AreEqual(_chuTroId, Convert.ToInt32(row[0]["nguoi_duyet_id"]));
        Assert.AreEqual("Khong duyet", row[0]["phan_hoi"]);

        // Khong the duyet lai de xuat da xu ly
        var r3 = await Call(ActionNames.DeXuatDuyet, _chuTroToken, new { deXuatId = dxId });
        Assert.IsFalse(r3.Success);
    }

    // ── SU CO ─────────────────────────────────────────────────────────────────

    [TestMethod]
    public async Task SuCo_KhachThue_BaoPhongMinh_ThanhCong()
    {
        var r = await Call(ActionNames.SuCoTao, _khachToken, new
        {
            mucDo = "Cao",
            moTa = "Nuoc bi ro ri tu tran"
        });
        Assert.IsTrue(r.Success, "BAO SU CO: " + r.Message);
        var scId = GetInt(r, "suCoId");

        // Phai co trong danh sach khu
        var list = await Call(ActionNames.SuCoLayTheoKhu, _quanLyToken, new { });
        Assert.IsTrue(list.Success);
        var arr = ToJson(list);
        var found = false;
        foreach (var item in arr.EnumerateArray())
        {
            if (item.GetProperty("id").GetInt32() == scId)
            {
                Assert.AreEqual(_phong1Id, item.GetProperty("phongId").GetInt32());
                found = true;
                break;
            }
        }
        Assert.IsTrue(found, "Su co phai xuat hien trong danh sach khu");
    }

    [TestMethod]
    public async Task SuCo_KhachThue_BaoPhongNguoiKhac_BiTuChoi()
    {
        // Khach01 dang o phong1Id, thu gia mao bao su co cho phong2Id -> phai bi tu choi
        var r = await Call(ActionNames.SuCoTao, _khachToken, new
        {
            phongId = _phong2Id,
            mucDo = "Cao",
            moTa = "Thu bao su co phong nguoi khac"
        });
        Assert.IsFalse(r.Success, "KhachThue khong duoc bao su co phong khong phai cua minh");
    }

    [TestMethod]
    public async Task SuCo_KhachThue_ChuaCoPhong_BiTuChoi()
    {
        var khach2Id = await _db.ExecuteAsync(
            "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES ('khach02', @h, 'Khach 02', 'KhachThue')",
            new { h = PasswordHasher.Hash("mk123456") });
        await _db.ExecuteAsync(
            "INSERT INTO ho_so_khach_thue (tai_khoan_id, cccd, ngay_sinh, so_dien_thoai, que_quan) VALUES (@t, '012345678902', '2000-01-01', '0901234568', 'Ha Noi')",
            new { t = khach2Id });
        var auth = new AuthenticationService(_db, _sessions);
        var khach2Token = (await auth.LoginAsync("khach02", "mk123456")).Token;

        var r = await Call(ActionNames.SuCoTao, khach2Token, new
        {
            phongId = _phong1Id,
            mucDo = "Thap",
            moTa = "Khach chua co phong"
        });
        Assert.IsFalse(r.Success, "KhachThue khong co phong khong duoc bao su co");
    }

    [TestMethod]
    public async Task SuCo_NhanVien_ChiBaoDuocPhongCoLichPhanCongHopLe()
    {
        var denied = await Call(ActionNames.SuCoTao, _nhanVienToken, new
        {
            phongId = _phong1Id,
            mucDo = "TrungBinh",
            moTa = "Nhan vien chua duoc phan cong"
        });
        Assert.IsFalse(denied.Success, "Nhân viên không có lịch phân công hợp lệ không được tạo sự cố.");

        await _db.ExecuteAsync(
            @"INSERT INTO lich_kiem_tra (phong_id, thoi_gian, trang_thai, nhan_vien_id)
              VALUES (@p, NOW(), 'DangLam', @nv)",
            new { p = _phong1Id, nv = _nhanVienId });

        var allowed = await Call(ActionNames.SuCoTao, _nhanVienToken, new
        {
            phongId = _phong1Id,
            mucDo = "Cao",
            moTa = "Nhan vien phat hien su co trong lich kiem tra"
        });
        Assert.IsTrue(allowed.Success, allowed.Message);
    }

    [TestMethod]
    public async Task SuCo_KhanCap_XepDau_DanhSach()
    {
        await Call(ActionNames.SuCoTao, _khachToken, new { mucDo = "Thap", moTa = "Su co Thap" });
        await Call(ActionNames.SuCoTao, _khachToken, new { mucDo = "TrungBinh", moTa = "Su co TrungBinh" });
        await Call(ActionNames.SuCoTao, _khachToken, new { mucDo = "Cao", moTa = "Su co Cao" });
        var urgent = await Call(ActionNames.SuCoTao, _khachToken, new { mucDo = "KhanCap", moTa = "Su co KhanCap" });
        Assert.IsTrue(urgent.Success, urgent.Message);
        var urgentId = GetInt(urgent, "suCoId");
        Assert.IsTrue((await Call(ActionNames.SuCoCapNhatTrangThai, _quanLyToken,
            new { suCoId = urgentId, trangThai = "DangXuLy" })).Success);
        Assert.IsTrue((await Call(ActionNames.SuCoCapNhatTrangThai, _quanLyToken,
            new { suCoId = urgentId, trangThai = "DaXuLy" })).Success);

        var r = await Call(ActionNames.SuCoLayTheoKhu, _quanLyToken, new { });
        Assert.IsTrue(r.Success);
        var items = ToJson(r).EnumerateArray().ToList();
        Assert.AreEqual(4, items.Count);
        Assert.AreEqual("KhanCap", items[0].GetProperty("mucDo").GetString());
        Assert.AreEqual("Cao", items[1].GetProperty("mucDo").GetString());
        Assert.AreEqual("TrungBinh", items[2].GetProperty("mucDo").GetString());
        Assert.AreEqual("Thap", items[3].GetProperty("mucDo").GetString());
    }

    [TestMethod]
    public async Task DeXuat_ChoDuyet_XepTruocDeXuatDaXuLy()
    {
        var approved = await Call(ActionNames.DeXuatTao, _quanLyToken, new { loai = "Khac", noiDung = "Đề xuất đã duyệt" });
        var rejected = await Call(ActionNames.DeXuatTao, _quanLyToken, new { loai = "Khac", noiDung = "Đề xuất bị từ chối" });
        var pending = await Call(ActionNames.DeXuatTao, _quanLyToken, new { loai = "Khac", noiDung = "Đề xuất đang chờ" });
        Assert.IsTrue(approved.Success, approved.Message);
        Assert.IsTrue(rejected.Success, rejected.Message);
        Assert.IsTrue(pending.Success, pending.Message);
        var approvedId = GetInt(approved, "deXuatId");
        var rejectedId = GetInt(rejected, "deXuatId");
        var pendingId = GetInt(pending, "deXuatId");
        await _db.ExecuteAsync("UPDATE de_xuat SET tao_luc = '2026-01-01' WHERE id = @id", new { id = pendingId });

        Assert.IsTrue((await Call(ActionNames.DeXuatDuyet, _chuTroToken, new { deXuatId = approvedId })).Success);
        Assert.IsTrue((await Call(ActionNames.DeXuatTuChoi, _chuTroToken, new { deXuatId = rejectedId })).Success);
        var result = await Call(ActionNames.DeXuatLayTatCa, _chuTroToken, new { });
        Assert.IsTrue(result.Success, result.Message);
        var items = ToJson(result).EnumerateArray().ToArray();
        CollectionAssert.AreEqual(new[] { "ChoDuyet", "TuChoi", "DaDuyet" },
            items.Select(x => x.GetProperty("trangThai").GetString()).ToArray());
        CollectionAssert.AreEqual(new[] { pendingId, rejectedId, approvedId },
            items.Select(x => x.GetProperty("id").GetInt32()).ToArray());
    }

    [TestMethod]
    public async Task SuCo_KhanCap_ChiQuanLy_ChuyenTrangThai()
    {
        await _db.ExecuteAsync(
            @"INSERT INTO lich_kiem_tra (phong_id, thoi_gian, trang_thai, nhan_vien_id)
              VALUES (@p, NOW(), 'DangLam', @nv)",
            new { p = _phong1Id, nv = _nhanVienId });

        var urgent = await Call(ActionNames.SuCoTao, _nhanVienToken, new
        {
            phongId = _phong1Id,
            mucDo = "KhanCap",
            moTa = "Chap dien, co mui khoi"
        });
        Assert.IsTrue(urgent.Success, urgent.Message);
        var urgentId = GetInt(urgent, "suCoId");

        var staffList = ToJson(await Call(ActionNames.SuCoLayTheoKhu, _nhanVienToken, new { }));
        var staffRow = staffList.EnumerateArray().Single(x => x.GetProperty("id").GetInt32() == urgentId);
        Assert.IsFalse(staffRow.GetProperty("coTheXuLy").GetBoolean(),
            "Nhân viên không được xử lý sự cố Khẩn cấp.");

        var staffTry = await Call(ActionNames.SuCoCapNhatTrangThai, _nhanVienToken, new
        {
            suCoId = urgentId,
            trangThai = "DangXuLy"
        });
        Assert.IsFalse(staffTry.Success, "Nhân viên không được chuyển trạng thái sự cố Khẩn cấp.");
        Assert.AreEqual(0, await new QuanLyTro.Server.Repositories.SuCoRepository(_db)
            .CapNhatTrangThaiAsync(urgentId, "DangXuLy", null, _nhanVienId));
        var unchanged = await _db.QueryAsync("SELECT trang_thai FROM su_co WHERE id = @id", new { id = urgentId });
        Assert.AreEqual("Moi", unchanged[0]["trang_thai"]);

        foreach (var token in new[] { _quanLyToken, _chuTroToken })
        {
            var list = await Call(ActionNames.SuCoLayTheoKhu, token, new { });
            Assert.IsTrue(list.Success, list.Message);
            var row = ToJson(list).EnumerateArray().Single(x => x.GetProperty("id").GetInt32() == urgentId);
            Assert.AreEqual("Moi", row.GetProperty("trangThai").GetString());
            Assert.IsTrue(row.GetProperty("coTheXuLy").GetBoolean());
        }

        var managerTry = await Call(ActionNames.SuCoCapNhatTrangThai, _quanLyToken, new
        {
            suCoId = urgentId,
            trangThai = "DangXuLy"
        });
        Assert.IsTrue(managerTry.Success, managerTry.Message);

        var staffComplete = await Call(ActionNames.SuCoCapNhatTrangThai, _nhanVienToken, new
        {
            suCoId = urgentId,
            trangThai = "DaXuLy",
            ketQua = "Da xu ly"
        });
        Assert.IsFalse(staffComplete.Success, "Nhân viên không được hoàn tất sự cố Khẩn cấp đã tiếp nhận.");

        var managerComplete = await Call(ActionNames.SuCoCapNhatTrangThai, _quanLyToken, new
        {
            suCoId = urgentId,
            trangThai = "DaXuLy",
            ketQua = "Da cat dien, thay aptomat"
        });
        Assert.IsTrue(managerComplete.Success, managerComplete.Message);

        // Sự cố mức thường vẫn để nhân viên phụ trách xử lý như trước.
        var normal = await Call(ActionNames.SuCoTao, _nhanVienToken, new
        {
            phongId = _phong1Id,
            mucDo = "Cao",
            moTa = "Hong bong den hanh lang"
        });
        var normalId = GetInt(normal, "suCoId");
        var normalTry = await Call(ActionNames.SuCoCapNhatTrangThai, _nhanVienToken, new
        {
            suCoId = normalId,
            trangThai = "DangXuLy"
        });
        Assert.IsTrue(normalTry.Success, normalTry.Message);
    }

    [TestMethod]
    public async Task SuCo_QuanLy_CapNhatKhuKhac_BiTuChoi()
    {
        var phongB = await _db.ExecuteAsync(
            "INSERT INTO phong (khu_tro_id, so_phong, gia_thue, so_nguoi_toi_da) VALUES (@k, '201', 2000000, 2)",
            new { k = _khuB_Id });

        var receptionId = await _db.ExecuteAsync("INSERT INTO tai_khoan (ten_dang_nhap,mat_khau_hash,ho_ten,vai_tro) VALUES ('reception','unused','Reception','LeTan')");
        await _sessions.AddAsync(new(receptionId, "reception", VaiTroNguoiDung.LeTan, null, null, "reception"));
        var r1 = await Call(ActionNames.SuCoTao, "reception", new
        {
            phongId = phongB,
            mucDo = "Thap",
            moTa = "Su co khu B"
        });
        Assert.IsTrue(r1.Success, "ChuTro bao su co: " + r1.Message);
        var scId = GetInt(r1, "suCoId");

        // QuanLy khu A cap nhat su co khu B -> phai bi tu choi
        var r2 = await Call(ActionNames.SuCoCapNhatTrangThai, _quanLyToken, new
        {
            suCoId = scId,
            trangThai = "DangXuLy"
        });
        Assert.IsFalse(r2.Success, "QuanLy khong duoc cap nhat su co khu khac");
    }

    [TestMethod]
    public async Task SuCo_QuanLy_CapNhatDaXuLy_GhiThoiGian()
    {
        var r1 = await Call(ActionNames.SuCoTao, _quanLyToken, new
        {
            phongId = _phong1Id,
            mucDo = "Cao",
            moTa = "Hong khoa cua"
        });
        Assert.IsTrue(r1.Success);
        var scId = GetInt(r1, "suCoId");

        // Bắt buộc đi đúng thứ tự: Mới -> Đang xử lý -> Đã xử lý.
        var rBatDau = await Call(ActionNames.SuCoCapNhatTrangThai, _quanLyToken, new
        {
            suCoId = scId,
            trangThai = "DangXuLy"
        });
        Assert.IsTrue(rBatDau.Success, rBatDau.Message);

        var r2 = await Call(ActionNames.SuCoCapNhatTrangThai, _quanLyToken, new
        {
            suCoId = scId,
            trangThai = "DaXuLy",
            ketQua = "Da thay o khoa moi"
        });
        Assert.IsTrue(r2.Success, r2.Message);

        var row = await _db.QueryAsync("SELECT trang_thai, ket_qua, xu_ly_xong_luc FROM su_co WHERE id = @id", new { id = scId });
        Assert.AreEqual("DaXuLy", row[0]["trang_thai"]);
        Assert.AreEqual("Da thay o khoa moi", row[0]["ket_qua"]);
        Assert.IsNotNull(row[0]["xu_ly_xong_luc"]);

        // Đã hoàn tất không được chuyển ngược về Mới.
        var luiTrangThai = await Call(ActionNames.SuCoCapNhatTrangThai, _quanLyToken, new
        {
            suCoId = scId,
            trangThai = "Moi"
        });
        Assert.IsFalse(luiTrangThai.Success, "Không cho phép chuyển ngược DaXuLy -> Moi.");
        var after = await _db.QueryAsync(
            "SELECT trang_thai, xu_ly_xong_luc FROM su_co WHERE id = @id", new { id = scId });
        Assert.AreEqual("DaXuLy", after[0]["trang_thai"]);
        Assert.IsNotNull(after[0]["xu_ly_xong_luc"]);
    }

    // ── BAO CAO ───────────────────────────────────────────────────────────────

    [TestMethod]
    public async Task BaoCao_ChuTro_LayTongQuan_ThanhCong()
    {
        // Them 1 phong BaoTri + 2 hoa don (1 DaThu, 1 ChuaThu)
        await _db.ExecuteAsync(
            "INSERT INTO phong (khu_tro_id, so_phong, gia_thue, so_nguoi_toi_da, trang_thai) VALUES (@k, '103', 2000000, 2, 'BaoTri')",
            new { k = _khuId });
        await _db.ExecuteAsync(
            @"INSERT INTO hoa_don (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien, trang_thai)
              VALUES (@p, '2026-10', 2500000, 200000, 50000, 0, 2750000, 'DaThu')",
            new { p = _phong1Id });
        await _db.ExecuteAsync(
            @"INSERT INTO hoa_don (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien, trang_thai)
              VALUES (@p, '2026-11', 2500000, 250000, 50000, 0, 2800000, 'ChuaThu')",
            new { p = _phong1Id });

        var r = await Call(ActionNames.BaoCaoTongQuan, _chuTroToken, new { tuThang = "2026-09", denThang = "2026-11" });
        Assert.IsTrue(r.Success, "BAO_CAO: " + r.Message);
        var el = ToJson(r);
        Assert.AreEqual(2, el.GetProperty("tongKhu").GetInt32());
        Assert.AreEqual(3, el.GetProperty("tongPhong").GetInt32());
        Assert.AreEqual(1, el.GetProperty("phongTrong").GetInt32());
        Assert.AreEqual(1, el.GetProperty("phongDangThue").GetInt32());
        Assert.AreEqual(1, el.GetProperty("phongBaoTri").GetInt32());
        Assert.AreEqual(33.3, el.GetProperty("tyLeLapDay").GetDouble());
        Assert.AreEqual(1, el.GetProperty("tongHoaDonChuaThu").GetInt32());

        var dt = el.GetProperty("doanhThu6Thang");
        Assert.AreEqual(1, dt.GetArrayLength());
        Assert.AreEqual("2026-10", dt[0].GetProperty("kyCuoc").GetString());
        Assert.AreEqual(2750000, dt[0].GetProperty("tongThu").GetInt64());

        var chiTiet = el.GetProperty("chiTietHoaDon");
        Assert.AreEqual(2750000L, chiTiet.GetProperty("tongThu").GetInt64());
        Assert.AreEqual(2500000L, chiTiet.GetProperty("tienPhongDaThu").GetInt64());
        Assert.AreEqual(200000L, chiTiet.GetProperty("tienDienDaThu").GetInt64());
        Assert.AreEqual(50000L, chiTiet.GetProperty("tienNuocDaThu").GetInt64());
        Assert.AreEqual(2800000L, chiTiet.GetProperty("tongCongNo").GetInt64());
    }

    [TestMethod]
    public async Task BaoCao_DoanhThuNangCao_CoPhuKhuQuanLyXuHuongVaDuBao()
    {
        var managerId = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='quanly'");
        await _db.ExecuteAsync(@"INSERT INTO hoa_don (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien, trang_thai, ngay_dong, nguoi_thu_id)
            VALUES (@p, '2026-08', 1000000,0,0,0,1000000,'DaThu','2026-08-20 10:00:00',@m)", new { p = _phong1Id, m = managerId });
        await _db.ExecuteAsync(@"INSERT INTO hoa_don (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien, trang_thai, ngay_dong, nguoi_thu_id)
            VALUES (@p, '2026-09', 2000000,0,0,0,2000000,'DaThu','2026-09-20 10:00:00',@m)", new { p = _phong1Id, m = managerId });
        await _db.ExecuteAsync(@"INSERT INTO hoa_don (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien, trang_thai, ngay_dong, nguoi_thu_id)
            VALUES (@p, '2026-10', 3000000,0,0,0,3000000,'DaThu','2026-10-20 10:00:00',@m)", new { p = _phong1Id, m = managerId });
        await _db.ExecuteAsync(@"INSERT INTO hoa_don (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien, trang_thai)
            VALUES (@p, '2026-11', 9000000,0,0,0,9000000,'ChuaThu')", new { p = _phong1Id });

        var r = await Call(ActionNames.BaoCaoTongQuan, _chuTroToken, new { tuThang = "2026-08", denThang = "2026-10" });
        Assert.IsTrue(r.Success, r.Message);
        var el = ToJson(r);
        Assert.AreEqual(6000000L, el.GetProperty("tongDoanhThu").GetInt64());

        var khu = el.GetProperty("doanhThuTheoKhu");
        Assert.AreEqual(2, khu.GetArrayLength());
        Assert.AreEqual(_khuId, khu[0].GetProperty("khuTroId").GetInt32());
        Assert.AreEqual(6000000L, khu[0].GetProperty("tongThu").GetInt64());
        Assert.AreEqual(50.0, khu[0].GetProperty("tyLeLapDay").GetDouble());

        var quanLy = el.GetProperty("hieuSuatQuanLy");
        Assert.AreEqual(1, quanLy.GetArrayLength());
        Assert.AreEqual(3, quanLy[0].GetProperty("soGiaoDichThuTien").GetInt32());

        var duBao = el.GetProperty("duBaoKyToi");
        Assert.AreEqual(2000000L, duBao.GetProperty("giaTri").GetInt64());
        StringAssert.Contains(duBao.GetProperty("congThuc").GetString()!, "/ 3");
    }

    [TestMethod]
    public async Task BaoCao_ThuLechKy_DongBoThangThuVaGiuCongNoTheoKy()
    {
        var managerId = await _db.ScalarT<int>("SELECT id FROM tai_khoan WHERE ten_dang_nhap='quanly'");
        await _db.ExecuteAsync(@"INSERT INTO hoa_don
            (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien, trang_thai, ngay_dong, nguoi_thu_id)
            VALUES
            (@p1,'2026-10',2500000,150000,50000,50000,2750000,'DaThu','2026-11-02 10:00:00',@m),
            (@p1,'2026-11',1000000,100000,50000,50000,1200000,'DaThu','2026-12-01 00:00:00',@m),
            (@p1,'2026-12',500000,50000,25000,25000,600000,'DaThu','2026-11-30 23:59:59',@m),
            (@p2,'2026-09',200000,50000,25000,25000,300000,'DaThu',NULL,@m),
            (@p2,'2026-10',600000,50000,25000,25000,700000,'ChuaThu',NULL,NULL),
            (@p2,'2026-11',700000,50000,25000,25000,800000,'ChuaThu',NULL,NULL),
            (@p2,'2026-12',800000,50000,25000,25000,900000,'ChuaThu',NULL,NULL)",
            new { p1 = _phong1Id, p2 = _phong2Id, m = managerId });

        var months = new (string Month, long Paid, long Rent, long Electricity, long Water, long Fee,
            long Debt, long Issued, int Invoices, int Receipts)[]
        {
            ("2026-11", 3350000L, 3000000L, 200000L, 75000L, 75000L, 800000L, 2000000L, 2, 2),
            ("2026-09", 300000L, 200000L, 50000L, 25000L, 25000L, 0L, 300000L, 1, 1),
            ("2026-10", 0L, 0L, 0L, 0L, 0L, 700000L, 3450000L, 2, 0),
            ("2026-12", 1200000L, 1000000L, 100000L, 50000L, 50000L, 900000L, 1500000L, 2, 1),
        };
        foreach (var month in months)
        foreach (var filter in new object[]
        {
            new { kyCuoc = month.Month },
            new { tuThang = month.Month, denThang = month.Month },
        })
        {
            var result = await Call(ActionNames.BaoCaoTongQuan, _chuTroToken, filter);
            Assert.IsTrue(result.Success, result.Message);
            var report = ToJson(result);
            var context = JsonSerializer.Serialize(filter);
            Assert.AreEqual(month.Paid, report.GetProperty("tongDoanhThu").GetInt64(), context);
            Assert.AreEqual(month.Paid, report.GetProperty("soTienDaThu").GetInt64(), context);
            Assert.AreEqual(month.Debt, report.GetProperty("soTienChuaThu").GetInt64(), context);
            Assert.AreEqual(3, report.GetProperty("tongHoaDonChuaThu").GetInt32(), context);
            var trend = report.GetProperty("doanhThu6Thang").EnumerateArray().ToArray();
            Assert.AreEqual(month.Paid == 0 ? 0 : 1, trend.Length, context);
            Assert.AreEqual(month.Paid, trend.Sum(x => x.GetProperty("tongThu").GetInt64()), context);
            if (trend.Length > 0)
                Assert.AreEqual(month.Month, trend[0].GetProperty("kyCuoc").GetString(), context);
            var sites = report.GetProperty("doanhThuTheoKhu").EnumerateArray().ToArray();
            Assert.AreEqual(month.Paid, sites.Single(x => x.GetProperty("khuTroId").GetInt32() == _khuId).GetProperty("tongThu").GetInt64(), context);
            Assert.AreEqual(0L, sites.Single(x => x.GetProperty("khuTroId").GetInt32() == _khuB_Id).GetProperty("tongThu").GetInt64(), context);
            var detail = report.GetProperty("chiTietHoaDon");
            Assert.AreEqual(month.Paid, detail.GetProperty("tongThu").GetInt64(), context);
            Assert.AreEqual(month.Rent, detail.GetProperty("tienPhongDaThu").GetInt64(), context);
            Assert.AreEqual(month.Electricity, detail.GetProperty("tienDienDaThu").GetInt64(), context);
            Assert.AreEqual(month.Water, detail.GetProperty("tienNuocDaThu").GetInt64(), context);
            Assert.AreEqual(month.Fee, detail.GetProperty("phiDichVuDaThu").GetInt64(), context);
            Assert.AreEqual(month.Debt, detail.GetProperty("tongCongNo").GetInt64(), context);
            Assert.AreEqual(month.Issued, detail.GetProperty("tongTienHoaDon").GetInt64(), context);
            Assert.AreEqual(month.Invoices, detail.GetProperty("soHoaDon").GetInt32(), context);
            Assert.AreEqual(month.Receipts, report.GetProperty("hieuSuatQuanLy")[0].GetProperty("soGiaoDichThuTien").GetInt32(), context);
            Assert.AreEqual(1616666L, report.GetProperty("duBaoKyToi").GetProperty("giaTri").GetInt64(), context);
        }
    }

    [TestMethod]
    public void RBAC_MaTranQuyen_M4b_DungTheoSpec()
    {
        var m4bActions = new[]
        {
            ActionNames.DeXuatTao, ActionNames.DeXuatLayTatCa,
            ActionNames.DeXuatDuyet, ActionNames.DeXuatTuChoi,
            ActionNames.SuCoTao, ActionNames.SuCoLayTheoKhu, ActionNames.SuCoCapNhatTrangThai,
            ActionNames.BaoCaoTongQuan,
        };

        foreach (var a in m4bActions)
            Assert.AreEqual(a is ActionNames.DeXuatLayTatCa or ActionNames.DeXuatDuyet or ActionNames.DeXuatTuChoi or ActionNames.SuCoLayTheoKhu or ActionNames.BaoCaoTongQuan,
                DefaultPermissions.Allowed(VaiTroNguoiDung.ChuTro, a), a);

        // CongAn: khong co action nao nhom M4b
        foreach (var a in m4bActions)
            Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.CongAn, a), $"CongAn khong duoc co {a}");

        // QuanLy: co DE_XUAT_TAO/LAY_TAT_CA, SU_CO_*; khong co DUYET/TU_CHOI/BAO_CAO_TONG_QUAN
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.DeXuatTao));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.DeXuatLayTatCa));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.DeXuatDuyet));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.DeXuatTuChoi));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.SuCoTao));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.SuCoLayTheoKhu));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.SuCoCapNhatTrangThai));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.QuanLy, ActionNames.BaoCaoTongQuan));

        // NhanVien: DE_XUAT_TAO, SU_CO_TAO/LAY_THEO_KHU
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.DeXuatTao));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.SuCoTao));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.SuCoLayTheoKhu));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.DeXuatDuyet));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.NhanVien, ActionNames.BaoCaoTongQuan));

        // LeTan: SU_CO_TAO/LAY_THEO_KHU
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.SuCoTao));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.SuCoLayTheoKhu));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.DeXuatTao));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.LeTan, ActionNames.BaoCaoTongQuan));

        // KhachThue: gửi và xem lại báo cáo của chính mình.
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.DeXuatTao));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.SuCoTao));
        Assert.IsTrue(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.SuCoLayTheoKhu));
        Assert.IsFalse(DefaultPermissions.Allowed(VaiTroNguoiDung.KhachThue, ActionNames.BaoCaoTongQuan));
    }

    // ── DE XUAT: DUYET THUC THI NGHIEP VU GOC ────────────────────────────────

    [TestMethod]
    public async Task DeXuat_ChamDutHopDong_Duyet_ThucThiChamDut1Transaction()
    {
        // hợp đồng chờ nhận phòng (chưa ai ở): QuanLy gửi đề xuất chấm dứt → duyệt → ChamDut, phòng Trong
        await _db.ExecuteAsync("UPDATE ho_so_khach_thue SET phong_id=NULL WHERE tai_khoan_id=@t", new { t = _khachId });
        var bookingId = await ConfirmRentalBookingAsync();
        var hopDongResp = await Call(ActionNames.HopDongTao, _quanLyToken, new
        {
            phongId = _phong2Id, nguoiDaiDienId = _khachId, datLichId = bookingId,
            ngayBatDau = "2026-12-01", ngayKetThuc = "2027-12-01", giaThue = 2200000,
        });
        Assert.IsTrue(hopDongResp.Success, "TAO HD: " + hopDongResp.Message);
        var hdId = GetInt(hopDongResp, "hopDongId");

        var tao = await Call(ActionNames.DeXuatTao, _quanLyToken, new
        {
            loai = "ChamDutHopDong",
            noiDung = "Khach xin tra phong som",
            hopDongId = hdId,
            ngayBanGiao = DateOnly.FromDateTime(DateTime.Today.AddDays(35)).ToString("yyyy-MM-dd")
        });
        Assert.IsTrue(tao.Success, "TAO DX: " + tao.Message);
        var dxId = GetInt(tao, "deXuatId");

        var duyet = await Call(ActionNames.DeXuatDuyet, _chuTroToken, new { deXuatId = dxId, phanHoi = "Dong y" });
        Assert.IsTrue(duyet.Success, "DUYET: " + duyet.Message);

        Assert.AreEqual("ChamDut", await _db.ScalarT<string>("SELECT trang_thai FROM hop_dong WHERE id=@id", new { id = hdId }));
        Assert.AreEqual("Trong", await _db.ScalarT<string>("SELECT trang_thai FROM phong WHERE id=@id", new { id = _phong2Id }));
        Assert.AreEqual(0, await _db.ScalarT<int>(
            "SELECT COUNT(*) FROM ma_nhan_phong WHERE hop_dong_id=@id AND da_su_dung=0", new { id = hdId }));
    }

    [TestMethod]
    public async Task DeXuat_ChamDutHopDong_CungDoiTuongDangChoDuyet_BiTuChoi()
    {
        await _db.ExecuteAsync("UPDATE ho_so_khach_thue SET phong_id=NULL WHERE tai_khoan_id=@t", new { t = _khachId });
        var bookingId = await ConfirmRentalBookingAsync();
        var hopDong = await Call(ActionNames.HopDongTao, _quanLyToken, new
        {
            phongId = _phong2Id, nguoiDaiDienId = _khachId, datLichId = bookingId,
            ngayBatDau = "2026-12-01", ngayKetThuc = "2027-12-01", giaThue = 2200000,
        });
        Assert.IsTrue(hopDong.Success, hopDong.Message);
        var hopDongId = GetInt(hopDong, "hopDongId");
        var data = new
        {
            loai = "ChamDutHopDong", noiDung = "Yêu cầu chấm dứt",
            hopDongId, ngayBanGiao = DateOnly.FromDateTime(DateTime.Today.AddDays(35)).ToString("yyyy-MM-dd")
        };
        var first = await Call(ActionNames.DeXuatTao, _quanLyToken, data);
        Assert.IsTrue(first.Success, first.Message);
        var duplicate = await Call(ActionNames.DeXuatTao, _quanLyToken, data);
        Assert.IsFalse(duplicate.Success, "Không cho hai đề xuất chờ duyệt cùng loại/đối tượng");
    }

    [TestMethod]
    public async Task DeXuat_XoaHoaDonDaThu_BiTuChoi()
    {
        var hoaDonId = await _db.ExecuteAsync(@"INSERT INTO hoa_don (phong_id, ky_cuoc, tien_phong, tien_dien, tien_nuoc, phi_khac, tong_tien, trang_thai)
            VALUES (@p, '2026-11', 1000000, 0, 0, 0, 1000000, 'DaThu')", new { p = _phong1Id });
        var resp = await Call(ActionNames.DeXuatTao, _nhanVienToken, new
        {
            loai = "XoaHoaDon", noiDung = "Xóa hóa đơn", hoaDonId
        });
        Assert.IsFalse(resp.Success, "Không cho tạo đề xuất xóa hóa đơn đã thu");
        StringAssert.Contains(resp.Message, "đã thu");
        Assert.AreEqual(1, await _db.ScalarT<int>("SELECT COUNT(*) FROM hoa_don WHERE id=@id AND trang_thai='DaThu'", new { id = hoaDonId }));
        Assert.AreEqual(0, await _db.ScalarT<int>("SELECT COUNT(*) FROM de_xuat WHERE loai='XoaHoaDon'"));
    }

    [TestMethod]
    public async Task DeXuat_ChamDutHopDong_NeuNghiepVuLoi_DeXuatVanChoDuyet()
    {
        await _db.ExecuteAsync("UPDATE ho_so_khach_thue SET phong_id=@p WHERE tai_khoan_id=@t", new { p = _phong2Id, t = _khachId });
        await _db.ExecuteAsync("UPDATE phong SET trang_thai='DaThue' WHERE id=@p", new { p = _phong2Id });
        var hd = await Call(ActionNames.HopDongTao, _quanLyToken, new
        {
            phongId = _phong2Id, nguoiDaiDienId = _khachId,
            ngayBatDau = "2026-12-01", ngayKetThuc = "2027-12-01", giaThue = 2200000, trangThai = "HieuLuc",
        });
        Assert.IsTrue(hd.Success, hd.Message);
        var hdId = GetInt(hd, "hopDongId");
        var dx = await Call(ActionNames.DeXuatTao, _quanLyToken, new
        {
            loai = "ChamDutHopDong", noiDung = "Lý do", hopDongId = hdId,
            ngayBanGiao = DateOnly.FromDateTime(DateTime.Today.AddDays(35)).ToString("yyyy-MM-dd")
        });
        Assert.IsTrue(dx.Success, dx.Message);
        var dxId = GetInt(dx, "deXuatId");
        await _db.ExecuteAsync("UPDATE hop_dong SET trang_thai='ChamDut' WHERE id=@id", new { id = hdId });

        var duyet = await Call(ActionNames.DeXuatDuyet, _chuTroToken, new { deXuatId = dxId });
        Assert.IsFalse(duyet.Success, "Không được đánh dấu đã duyệt nếu thao tác gốc thất bại");
        Assert.AreEqual("ChoDuyet", await _db.ScalarT<string>("SELECT trang_thai FROM de_xuat WHERE id=@id", new { id = dxId }));
    }

    [TestMethod]
    public async Task DeXuat_ChamDutHopDong_ThieuDoiTuongHoacNgay30_BiTuChoi()
    {
        var r1 = await Call(ActionNames.DeXuatTao, _quanLyToken, new { loai = "ChamDutHopDong", noiDung = "Thieu hop dong id" });
        Assert.IsFalse(r1.Success, "Thiếu hopDongId phải bị từ chối");

        await _db.ExecuteAsync("UPDATE ho_so_khach_thue SET phong_id=@p WHERE tai_khoan_id=@t", new { p = _phong2Id, t = _khachId });
        await _db.ExecuteAsync("UPDATE phong SET trang_thai='DaThue' WHERE id=@p", new { p = _phong2Id });
        var hopDongResp = await Call(ActionNames.HopDongTao, _quanLyToken, new
        {
            phongId = _phong2Id, nguoiDaiDienId = _khachId,
            ngayBatDau = "2026-12-01", ngayKetThuc = "2027-12-01", giaThue = 2200000,
            trangThai = "HieuLuc",
        });
        Assert.IsTrue(hopDongResp.Success);
        var hdId = GetInt(hopDongResp, "hopDongId");
        var r2 = await Call(ActionNames.DeXuatTao, _quanLyToken, new
        {
            loai = "ChamDutHopDong", noiDung = "Ngay ban giao qua som", hopDongId = hdId,
            ngayBanGiao = DateOnly.FromDateTime(DateTime.Today.AddDays(10)).ToString("yyyy-MM-dd")
        });
        Assert.IsFalse(r2.Success, "Ngày bàn giao < hôm nay + 30 phải bị từ chối ngay khi tạo đề xuất");
    }
}

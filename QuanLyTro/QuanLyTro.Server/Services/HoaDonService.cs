using System.Text.Json;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

/// <summary>
/// M4a: lập hóa đơn từ chỉ số đã chốt + thu tiền (BR-11). Tiền phòng đọc từ hợp đồng HieuLuc;
/// M3 hop_dong chưa merge nên fallback gia_thue từ bảng phong — TODO hợp nhất sau M3.
/// QuanLy chỉ thấy/thu hóa đơn khu của mình. Hóa đơn đã thu bất biến.
/// </summary>
public sealed class HoaDonService
{
    private readonly HoaDonRepository _repo;
    private readonly DienNuocRepository _dienNuoc;
    private readonly RoomRepository _rooms;

    private readonly SePayClient _sePay;

    public HoaDonService(HoaDonRepository repo, DienNuocRepository dienNuoc, RoomRepository rooms, SePayClient? sePay = null)
    {
        _repo = repo;
        _dienNuoc = dienNuoc;
        _rooms = rooms;
        _sePay = sePay ?? new SePayClient();
    }

    public async Task<object> TaoAsync(SessionInfo session, JsonElement data)
    {
        var phongId = AccountService.GetInt(data, "phongId");
        var kyCuoc = LayKyCuoc(data);
        await RequirePhongScopeAsync(session, phongId);
        var phong = await _rooms.RoomByIdAsync(phongId) ?? throw new NotFoundOrDeniedException();
        var phiKhac = GetOptionalLong(data, "phiKhac") ?? 0;
        if (phiKhac < 0) throw new ValidationException("Phí khác không được âm.");
        var coChiSoMoi = data.ValueKind == JsonValueKind.Object && data.TryGetProperty("chiSo", out _);
        var tienPhong = await TienPhongAsync(phongId, phong, kyCuoc);

        int id;
        long tienDien, tienNuoc, tongTien;
        var (conn, tx) = await _repo.Db.BeginAsync();
        await using (conn)
        await using (tx)
        {
            try
            {
                var locked = await DienNuocRepository.LockPhongAsync(conn, tx, phongId);
                if (session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId != Convert.ToInt32(locked["khu_tro_id"]))
                    throw new NotFoundOrDeniedException();
                if (await DienNuocRepository.CoHoaDonAsync(conn, tx, phongId, kyCuoc))
                    throw new BusinessRuleException("Phòng này đã có hóa đơn cho kỳ cước trên.");

                int dienCu, dienMoi, nuocCu, nuocMoi;
                long giaDien, giaNuoc;
                string hinhThucNuoc;
                int soNguoiNuoc;
                if (coChiSoMoi)
                {
                    var prev = await DienNuocRepository.LatestBeforeAsync(conn, tx, phongId, kyCuoc);
                    var r = DienNuocService.ChuanBiChiSo(data.GetProperty("chiSo"), prev);
                    dienCu = r.DienCu; dienMoi = r.DienMoi; giaDien = r.GiaDien;
                    nuocCu = r.NuocCu; nuocMoi = r.NuocMoi; giaNuoc = r.GiaNuoc;
                    hinhThucNuoc = r.HinhThucNuoc; soNguoiNuoc = r.SoNguoiNuoc ?? 0;
                    await DienNuocRepository.UpsertAsync(conn, tx, phongId, kyCuoc,
                        dienCu, dienMoi, giaDien, nuocCu, nuocMoi, giaNuoc, hinhThucNuoc, r.SoNguoiNuoc);
                }
                else
                {
                    var cs = await DienNuocRepository.ByKyAsync(conn, tx, phongId, kyCuoc)
                        ?? throw new BusinessRuleException("Chưa có chỉ số điện nước cho kỳ này — phải chốt chỉ số trước khi lập hóa đơn.");
                    dienCu = Convert.ToInt32(cs["dien_cu"]);
                    dienMoi = Convert.ToInt32(cs["dien_moi"]);
                    nuocCu = Convert.ToInt32(cs["nuoc_cu"]);
                    nuocMoi = Convert.ToInt32(cs["nuoc_moi"]);
                    giaDien = Convert.ToInt64(cs["gia_dien"]);
                    giaNuoc = Convert.ToInt64(cs["gia_nuoc"]);
                    hinhThucNuoc = (string)cs["hinh_thuc_nuoc"]!;
                    soNguoiNuoc = cs["so_nguoi_nuoc"] is null or DBNull ? 0 : Convert.ToInt32(cs["so_nguoi_nuoc"]);
                }

                checked
                {
                    tienDien = ((long)dienMoi - dienCu) * giaDien;
                    tienNuoc = hinhThucNuoc == "Khoi" ? ((long)nuocMoi - nuocCu) * giaNuoc : soNguoiNuoc * giaNuoc;
                    tongTien = tienPhong + tienDien + tienNuoc + phiKhac;
                }
                id = await HoaDonRepository.InsertAsync(conn, tx, phongId, kyCuoc,
                    tienPhong, tienDien, tienNuoc, phiKhac, tongTien);
                await tx.CommitAsync();
            }
            catch (OverflowException)
            {
                await tx.RollbackAsync();
                throw new ValidationException("Số tiền hóa đơn vượt giới hạn cho phép.");
            }
            catch (MySqlConnector.MySqlException ex) when (ex.Number == 1062)
            {
                await tx.RollbackAsync();
                throw new BusinessRuleException("Phòng này đã có hóa đơn cho kỳ cước trên.");
            }
            catch
            {
                await tx.RollbackAsync();
                throw;
            }
        }
        return new
        {
            hoaDonId = id, phongId, kyCuoc, tienPhong, tienDien, tienNuoc, phiKhac, tongTien,
            trangThai = "ChuaThu",
        };
    }

    /// <summary>
    /// Tiền phòng: ưu tiên gia_thue của hợp đồng chưa chấm dứt (ChoNhanPhong/HieuLuc) có kỳ cước
    /// nằm trong hạn; không có hợp đồng thì fallback gia_thue danh mục của phòng.
    /// </summary>
    private async Task<long> TienPhongAsync(int phongId, Dictionary<string, object?> phong, string kyCuoc)
    {
        var dauKy = $"{kyCuoc}-01"; // 'yyyy-MM-01' — so sánh DATE với DATE, không so DATE với 'yyyy-MM'
        var hd = await _repo.Db.QueryAsync(
            @"SELECT gia_thue FROM hop_dong
              WHERE phong_id = @p AND trang_thai IN ('ChoNhanPhong','HieuLuc')
                AND ngay_bat_dau < @dauKy + INTERVAL 1 MONTH AND ngay_ket_thuc >= @dauKy
              ORDER BY id DESC LIMIT 1",
            new { p = phongId, dauKy });
        var row = hd.SingleOrDefault();
        if (row is not null && row["gia_thue"] is not null and not DBNull)
            return Convert.ToInt64(row["gia_thue"]);
        var giaThue = phong["gia_thue"] is null or DBNull ? 0L : Convert.ToInt64(phong["gia_thue"]);
        return giaThue;
    }

    public async Task<object> LayTatCaAsync(SessionInfo session, JsonElement data)
    {
        var kyCuoc = AccountService.GetString(data, "kyCuoc");
        var phongIdRaw = AccountService.GetOptionalInt(data, "phongId");

        int? khuTroId = null;
        if (session.VaiTro == VaiTroNguoiDung.QuanLy)
        {
            if (session.KhuTroId is null) throw new NotFoundOrDeniedException();
            khuTroId = session.KhuTroId;
        }

        var rows = await _repo.ListAsync(kyCuoc, phongIdRaw);
        var result = new List<object>();
        foreach (var r in rows)
        {
            var khu = Convert.ToInt32(r["khu_tro_id"]!);
            if (khuTroId is not null && khu != khuTroId) continue;
            result.Add(HoaDonDto(r));
        }
        return result;
    }

    public async Task<object> ThanhToanAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy or VaiTroNguoiDung.LeTan))
            throw new NotFoundOrDeniedException();
        var method = AccountService.GetString(data, "phuongThuc");
        if (method is not (null or "TienMat"))
            throw new ValidationException("Chỉ ghi nhận tiền mặt tại đây. Chuyển khoản được xác nhận qua đối soát ngân hàng.");
        var id = AccountService.GetInt(data, "hoaDonId");
        var hd = await _repo.ByIdAsync(id) ?? throw new NotFoundOrDeniedException();
        if (session.VaiTro == VaiTroNguoiDung.QuanLy &&
            session.KhuTroId != Convert.ToInt32(hd["khu_tro_id"]!))
            throw new NotFoundOrDeniedException();
        if ((string)hd["trang_thai"]! == "DaThu")
            throw new BusinessRuleException("Hóa đơn đã thu rồi, không thể thu lại (BR-11).");

        var n = await _repo.MarkPaidAsync(id, session.TaiKhoanId);
        if (n == 0) throw new BusinessRuleException("Hóa đơn đã thu rồi, không thể thu lại (BR-11).");
        return new { ok = true, id };
    }

    /// <summary>
    /// Hóa đơn của khách thuê: server tự suy phòng từ token (khách không gửi phongId).
    /// Trả shape khớp khach_thue.js: danhSach/tongSo/trang/soLuongMoiTrang/phongId/soPhong/chiSoKyNay.
    /// </summary>
    public async Task<object> CuaToiAsync(SessionInfo session, JsonElement data)
    {
        var page = Math.Max(1, AccountService.GetOptionalInt(data, "page") ?? 1);
        var soLuong = Math.Clamp(AccountService.GetOptionalInt(data, "soLuongMoiTrang") ?? 10, 1, 100);

        var phongId = await PhongCuaKhachAsync(session.TaiKhoanId);
        if (phongId is null)
            return new { danhSach = Array.Empty<object>(), tongSo = 0, trang = page,
                soLuongMoiTrang = soLuong, phongId = (int?)null, soPhong = (string?)null,
                hopDong = (object?)null, chiSoKyNay = (object?)null };
        var phong = await _rooms.RoomByIdAsync(phongId.Value) ?? throw new NotFoundOrDeniedException();
        var soPhong = (string)phong["so_phong"]!;
        // Hợp đồng HieuLuc của đúng phòng khách đang ở (phòng suy từ token, không tin payload):
        // người ở cùng không đứng tên hợp đồng vẫn nhận hợp đồng phòng mình, không lộ phòng khác.
        var hopDong = await HopDongHieuLucCuaPhongAsync(phongId.Value, soPhong);

        var tongSo = await _repo.CountByPhongAsync(phongId.Value);
        var rows = await _repo.ByPhongAsync(phongId.Value, page, soLuong);
        var danhSach = rows.Select(r => (object)new
        {
            id = Convert.ToInt32(r["id"]),
            kyCuoc = (string)r["ky_cuoc"]!,
            tienPhong = Convert.ToInt64(r["tien_phong"]),
            tienDien = Convert.ToInt64(r["tien_dien"]),
            tienNuoc = Convert.ToInt64(r["tien_nuoc"]),
            phiKhac = Convert.ToInt64(r["phi_khac"]),
            tongTien = Convert.ToInt64(r["tong_tien"]),
            trangThai = (string)r["trang_thai"]!,
            ngayDong = r["ngay_dong"] is null or DBNull
                ? null : Convert.ToDateTime(r["ngay_dong"]!).ToString("yyyy-MM-dd"),
            ghiChu = r["ghi_chu"] as string,
        }).ToArray();

        // chiSoKyNay = chỉ số kỳ mới nhất của phòng (UI vẽ phần "Kỳ này")
        var kyHienTai = rows.Count > 0 ? (string)rows[0]["ky_cuoc"]! : null;
        var cs = kyHienTai is null ? null : await _dienNuoc.ByKyAsync(phongId.Value, kyHienTai);
        var chiSoKyNay = cs is null ? null : new
        {
            kyCuoc = (string)cs["ky_cuoc"]!,
            dienCu = Convert.ToInt32(cs["dien_cu"]),
            dienMoi = Convert.ToInt32(cs["dien_moi"]),
            giaDien = Convert.ToInt64(cs["gia_dien"]),
            nuocCu = Convert.ToInt32(cs["nuoc_cu"]),
            nuocMoi = Convert.ToInt32(cs["nuoc_moi"]),
            giaNuoc = Convert.ToInt64(cs["gia_nuoc"]),
            hinhThucNuoc = (string)cs["hinh_thuc_nuoc"]!,
            soNguoiNuoc = cs["so_nguoi_nuoc"] is null or DBNull ? 0 : Convert.ToInt32(cs["so_nguoi_nuoc"]),
        };

        return new { danhSach, tongSo, trang = page, soLuongMoiTrang = soLuong,
            phongId = (int?)phongId.Value, soPhong, hopDong, chiSoKyNay };
    }

    /// <summary>Hợp đồng đang hiệu lực của phòng (tối đa 1 — service chặn 2 hợp đồng chưa kết thúc/phòng).</summary>
    private async Task<object?> HopDongHieuLucCuaPhongAsync(int phongId, string soPhong)
    {
        var rows = await _repo.Db.QueryAsync(
            @"SELECT id, ngay_bat_dau, ngay_ket_thuc, gia_thue, tien_coc, so_nguoi
              FROM hop_dong
              WHERE phong_id = @p AND trang_thai = 'HieuLuc'
              ORDER BY id DESC LIMIT 1", new { p = phongId });
        var hd = rows.SingleOrDefault();
        return hd is null ? null : new
        {
            id = Convert.ToInt32(hd["id"]),
            soPhong,
            ngayBatDau = Convert.ToDateTime(hd["ngay_bat_dau"]).ToString("yyyy-MM-dd"),
            ngayKetThuc = Convert.ToDateTime(hd["ngay_ket_thuc"]).ToString("yyyy-MM-dd"),
            giaThue = Convert.ToInt64(hd["gia_thue"]),
            tienCoc = Convert.ToInt64(hd["tien_coc"]),
            soNguoi = Convert.ToInt32(hd["so_nguoi"]),
        };
    }

    /// <summary>
    /// DOI_SOAT_CHAY: quét giao dịch tiền vào qua SePay API v2 và tự ghi nhận hóa đơn chưa thu
    /// khi nội dung chứa đúng mã hóa đơn và kỳ cước, số tiền khớp tuyệt đối.
    /// Quản lý chỉ đối soát khu của mình. Shape khớp cai_dat.js: khaDung / thongBao / soGiaoDichMoi / soKhop / soBoQua.
    /// </summary>
    public async Task<object> DoiSoatAsync(SessionInfo session, JsonElement data)
    {
        int? khuTroId = null;
        if (session.VaiTro == VaiTroNguoiDung.QuanLy)
        {
            if (session.KhuTroId is null) throw new NotFoundOrDeniedException();
            khuTroId = session.KhuTroId;
        }
        var kq = await DoiSoatNoiBoAsync(khuTroId, session.TaiKhoanId);
        return new
        {
            khaDung = kq.KhaDung,
            thongBao = kq.ThongBao,
            soGiaoDichMoi = kq.SoQuet,
            soKhop = kq.SoKhop,
            soBoQua = kq.SoQuet - kq.SoKhop
        };
    }

    /// <summary>Worker nền: đối soát toàn bộ, không gán người thu (tiền vào từ ngân hàng).</summary>
    public async Task<bool> DoiSoatTuDongAsync() => (await DoiSoatNoiBoAsync(null, null)).KhaDung;

    /// <summary>
    /// Khách thuê bấm "Kiểm tra thanh toán": chỉ đối soát hóa đơn chưa thu của đúng phòng
    /// suy từ token — không xem hay ghi nhận hóa đơn phòng khác.
    /// </summary>
    public async Task<object> KhachThueKiemTraAsync(SessionInfo session)
    {
        var phongId = await PhongCuaKhachAsync(session.TaiKhoanId);
        if (phongId is null)
            return new { khaDung = true, daThanhToan = false, thongBao = "Bạn chưa nhận phòng nên không có hóa đơn để kiểm tra." };
        var hd = await _repo.ChuaThuPhongAsync(phongId.Value);
        if (hd is null)
            return new { khaDung = true, daThanhToan = false, thongBao = "Không có khoản cần thanh toán cho kỳ cước gần nhất." };

        var id = Convert.ToInt32(hd["id"]);
        var kq = await DoiSoatNoiBoAsync(null, null, MaChuyenKhoan(id), id);
        return new { khaDung = kq.KhaDung, daThanhToan = kq.SoKhop > 0, thongBao = kq.ThongBao };
    }

    // Tiền tố 21 chữ cái dài hơn mã phòng cũ (tối đa 20 ký tự); giữ đồng bộ với QR khách thuê.
    private static string MaChuyenKhoan(int id) => FormattableString.Invariant($"THANHTOANHOADONNHATRO{id}");

    private sealed record KetQuaDoiSoat(bool KhaDung, int SoQuet, int SoKhop, string? ThongBao);

    /// <summary>
    /// Lõi đối soát: mỗi giao dịch tiền vào chỉ khớp một hóa đơn chưa thu khi số tiền bằng đúng
    /// tổng tiền và nội dung chứa mã chuyển khoản của chính hóa đơn đó. UPDATE có điều kiện + UNIQUE KEY
    /// ma_giao_dich bảo đảm chạy lại (worker, bấm tay, nhiều máy) không thu trùng.
    /// </summary>
    private async Task<KetQuaDoiSoat> DoiSoatNoiBoAsync(int? khuTroId, int? nguoiThuId, string? locNoiDung = null, int? hoaDonId = null)
    {
        var cfg = (await _repo.Db.QueryAsync("SELECT api_token, so_tai_khoan, ten_ngan_hang FROM cau_hinh_he_thong WHERE id=1")).SingleOrDefault();
        var token = (cfg?["api_token"] as string)?.Trim();
        if (string.IsNullOrWhiteSpace(token))
            return new(false, 0, 0, "Chưa cấu hình API token SePay ở tab Cài đặt nên chưa đối soát được.");
        var account = (cfg?["so_tai_khoan"] as string)?.Trim();
        var bank = SePayClient.ChuanHoa(cfg?["ten_ngan_hang"] as string).Replace(" ", "");
        if (string.IsNullOrEmpty(account) || string.IsNullOrEmpty(bank))
            return new(false, 0, 0, "Chưa cấu hình đủ ngân hàng và tài khoản nhận tiền.");
        if (bank == "MBBANK") bank = "MB";

        // Không suy memo cũ từ tên phòng hiện tại: đổi/tái sử dụng tên có thể thu nhầm hóa đơn.
        var hoaDons = (await _repo.ChuaThuAsync(khuTroId))
            .Where(h => hoaDonId is null || Convert.ToInt32(h["id"]) == hoaDonId).ToList();
        if (hoaDons.Count == 0) return new(true, 0, 0, "Không có hóa đơn chưa thu để đối soát.");
        var tatCa = await _repo.Db.QueryAsync(
            @"SELECT id, tong_tien, ky_cuoc FROM hoa_don");
        var daDung = (await _repo.Db.QueryAsync("SELECT ma_giao_dich FROM hoa_don WHERE ma_giao_dich IS NOT NULL"))
            .Select(h => (string)h["ma_giao_dich"]!).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var giaoDichs = await _sePay.LayGiaoDichVaoAsync(token, locNoiDung);
        var soKhop = 0;
        foreach (var gd in giaoDichs)
        {
            var bankGd = SePayClient.ChuanHoa(gd.NganHang).Replace(" ", "");
            if (bankGd == "MBBANK") bankGd = "MB";
            if (gd.SoTaiKhoan != account || bankGd != bank || daDung.Contains(gd.Ma)) continue;
            var khops = tatCa.Where(h => gd.SoTien == Convert.ToInt64(h["tong_tien"])
                && SePayClient.KhopNoiDung(gd.NoiDung, MaChuyenKhoan(Convert.ToInt32(h["id"])), (string)h["ky_cuoc"]!)).ToList();
            if (khops.Count != 1) continue;
            var hd = hoaDons.FirstOrDefault(x => Convert.ToInt32(x["id"]) == Convert.ToInt32(khops[0]["id"]));
            if (hd is null) continue;
            if (await _repo.MarkPaidBySePayAsync(Convert.ToInt32(hd["id"]), gd.Ma, nguoiThuId, gd.Ngay) > 0)
            {
                soKhop++;
                daDung.Add(gd.Ma);
                hoaDons.Remove(hd);
            }
        }
        return new(true, giaoDichs.Count, soKhop, null);
    }

    private async Task<int?> PhongCuaKhachAsync(int taiKhoanId)
    {
        var rows = await _repo.Db.QueryAsync(
            "SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id = @id", new { id = taiKhoanId });
        var phongId = rows.SingleOrDefault()?["phong_id"];
        return phongId is null or DBNull ? null : Convert.ToInt32(phongId);
    }

    private static object HoaDonDto(Dictionary<string, object?> r) => new
    {
        id = Convert.ToInt32(r["id"]),
        phongId = Convert.ToInt32(r["phong_id"]!),
        soPhong = (string)r["so_phong"]!,
        phuongThucThu = r["phuong_thuc_thu"] as string,
        kyCuoc = (string)r["ky_cuoc"]!,
        tienPhong = Convert.ToInt64(r["tien_phong"]),
        tienDien = Convert.ToInt64(r["tien_dien"]),
        tienNuoc = Convert.ToInt64(r["tien_nuoc"]),
        phiKhac = Convert.ToInt64(r["phi_khac"]),
        tongTien = Convert.ToInt64(r["tong_tien"]),
        trangThai = (string)r["trang_thai"]!,
        ngayDong = r["ngay_dong"] is null or DBNull
            ? null : Convert.ToDateTime(r["ngay_dong"]!).ToString("yyyy-MM-dd"),
        ghiChu = r["ghi_chu"] as string,
    };

    /// <summary>QuanLy chỉ được lập hóa đơn phòng thuộc khu của mình.</summary>
    private async Task RequirePhongScopeAsync(SessionInfo session, int phongId)
    {
        if (session.VaiTro != VaiTroNguoiDung.QuanLy) return;
        var phong = await _rooms.RoomByIdAsync(phongId) ?? throw new NotFoundOrDeniedException();
        if (session.KhuTroId != Convert.ToInt32(phong["khu_tro_id"]))
            throw new NotFoundOrDeniedException();
    }

    // M4a: tiền VND nguyên đồng (BIGINT) — GetOptionalInt tràn với giá lớn.
    private static long? GetOptionalLong(JsonElement data, string name)
    {
        if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty(name, out var el))
            return null;
        if (el.ValueKind != JsonValueKind.Number || !el.TryGetInt64(out var value))
            throw new ValidationException($"Trường {name} phải là số nguyên hợp lệ.");
        return value;
    }

    private static string LayKyCuoc(JsonElement data)
    {
        var ky = AccountService.GetString(data, "kyCuoc") ?? throw new ValidationException("Thiếu kỳ cước.");
        if (ky.Length != 7 || ky[4] != '-' ||
            !int.TryParse(ky.AsSpan(0, 4), out var nam) || nam < 2000 ||
            !int.TryParse(ky.AsSpan(5, 2), out var thang) || thang is < 1 or > 12)
            throw new ValidationException("Kỳ cước phải có định dạng yyyy-MM.");
        return ky;
    }
}

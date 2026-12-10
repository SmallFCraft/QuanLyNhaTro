using System.Text.Json;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Services;

/// <summary>
/// M3: nghiệp vụ hợp đồng thuê phòng + QR/PIN nhận phòng (BR-19).
/// ChuTro toàn quyền; QuanLy chỉ trong khu được gán; KhachThue chỉ nhận phòng qua QR/PIN.
/// Hợp đồng chờ nhận phòng đi theo: gửi điều khoản → khách đồng ý → ghi nhận đủ cọc → mới cấp mã.
/// </summary>
public sealed class HopDongService
{
    private readonly HopDongRepository _repo;
    private readonly RoomRepository _rooms;
    private readonly TenantRepository _tenants;
    private readonly TimeProvider _clock;
    private readonly object _nhanPhongLock = new();
    // ponytail: lockout nhận phòng in-memory theo taiKhoanId; Redis/kỷ lục bền khi cần cluster
    private readonly Dictionary<int, (int Count, DateTimeOffset LockUntil)> _nhanPhongFails = new();
    private const int MaxNhanPhongFails = 5;
    private static readonly TimeSpan NhanPhongLockDuration = TimeSpan.FromMinutes(1);

    public HopDongService(HopDongRepository repo, RoomRepository rooms, TenantRepository tenants, TimeProvider? clock = null)
    {
        _repo = repo;
        _rooms = rooms;
        _tenants = tenants;
        _clock = clock ?? TimeProvider.System;
    }

    public async Task<object> CreateAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        var phongId = AccountService.GetInt(data, "phongId");
        var soNguoi = 1;
        if (data.TryGetProperty("soNguoi", out var count) &&
            (count.ValueKind != JsonValueKind.Number || !count.TryGetInt32(out soNguoi)))
            throw new ValidationException("Số người phải là số nguyên.");
        var nguoiDaiDienId = AccountService.GetInt(data, "nguoiDaiDienId");
        var datLichId = AccountService.GetOptionalInt(data, "datLichId");
        var ngayBatDauStr = AccountService.GetString(data, "ngayBatDau") ?? throw new ValidationException("Thiếu ngày bắt đầu.");
        var ngayKetThucStr = AccountService.GetString(data, "ngayKetThuc") ?? throw new ValidationException("Thiếu ngày kết thúc.");
        var giaThue = AccountService.GetInt(data, "giaThue");
        var tienCoc = AccountService.GetOptionalInt(data, "tienCoc") ?? 0;
        var ghiChu = AccountService.GetString(data, "ghiChu");
        var trangThai = AccountService.GetString(data, "trangThai") ?? "ChoNhanPhong";
        if (trangThai is not ("ChoNhanPhong" or "HieuLuc"))
            throw new ValidationException("Trạng thái hợp đồng khi tạo không hợp lệ.");

        if (!DateOnly.TryParse(ngayBatDauStr, out var ngayBatDau))
            throw new ValidationException("Ngày bắt đầu không hợp lệ (định dạng yyyy-MM-dd).");
        if (!DateOnly.TryParse(ngayKetThucStr, out var ngayKetThuc))
            throw new ValidationException("Ngày kết thúc không hợp lệ (định dạng yyyy-MM-dd).");
        if (ngayKetThuc <= ngayBatDau)
            throw new ValidationException("Ngày kết thúc phải sau ngày bắt đầu.");
        if (giaThue <= 0)
            throw new ValidationException("Giá thuê phải lớn hơn 0.");
        if (tienCoc < 0)
            throw new ValidationException("Tiền cọc không được âm.");

        var phong = await _rooms.RoomByIdAsync(phongId) ?? throw new NotFoundOrDeniedException();
        if (session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId != Convert.ToInt32(phong["khu_tro_id"]))
            throw new NotFoundOrDeniedException();
        await RequireDelegationAsync(session, Convert.ToInt32(phong["khu_tro_id"]));
        if (soNguoi < 1 || soNguoi > Convert.ToInt32(phong["so_nguoi_toi_da"]))
            throw new ValidationException("Số người phải từ 1 đến sức chứa phòng.");
        var phongStatus = (string)phong["trang_thai"]!;
        if (phongStatus != "Trong")
        {
            var tenant = trangThai == "HieuLuc" ? await _tenants.ProfileAsync(nguoiDaiDienId) : null;
            var isAssignedToThisRoom = tenant?["phong_id"] is not (null or DBNull) &&
                Convert.ToInt32(tenant["phong_id"]) == phongId;
            if (phongStatus != "DaThue" || !isAssignedToThisRoom ||
                await _rooms.CountResidentsAsync(phongId) > Convert.ToInt32(phong["so_nguoi_toi_da"]))
                throw new BusinessRuleException("Phòng không còn trống, không thể lập hợp đồng mới.");
        }
        // chỉ 1 hợp đồng chưa chấm dứt mỗi phòng (phòng có hợp đồng chờ nhận phòng vẫn là Trong)
        if (await _repo.CoHopDongChuaKetThucAsync(phongId))
            throw new BusinessRuleException("Phòng đang có hợp đồng chưa kết thúc, không thể lập hợp đồng mới.");
        if (trangThai == "ChoNhanPhong" && await _tenants.ProfileAsync(nguoiDaiDienId) is { } representative &&
            representative["phong_id"] is not (null or DBNull))
            throw new BusinessRuleException("Khách đã được gán phòng; chỉ có thể lập hợp đồng khi bàn giao trực tiếp.");

        var dieuKhoan = AccountService.GetString(data, "dieuKhoan")?.Trim();
        if (trangThai == "ChoNhanPhong" && string.IsNullOrWhiteSpace(dieuKhoan))
            dieuKhoan = $"Giá thuê: {giaThue} đồng/tháng. Tiền cọc: {tienCoc} đồng. Thời hạn: {ngayBatDau:yyyy-MM-dd} đến {ngayKetThuc:yyyy-MM-dd}.";
        if (dieuKhoan?.Length > 10000) throw new ValidationException("Điều khoản tối đa 10.000 ký tự.");

        // Hợp đồng chờ nhận phòng KHÔNG phát mã tại đây; mã chỉ cấp sau đồng ý + đủ cọc.
        var hetHanMa = DateOnly.FromDateTime(DateTime.Today).AddDays(7);
        var (hopDongId, _) = await _repo.TaoHopDongAsync(
            phongId, nguoiDaiDienId, ngayBatDau, ngayKetThuc,
            giaThue, tienCoc, trangThai, ghiChu, hetHanMa, session.TaiKhoanId, datLichId, soNguoi);
        if (trangThai == "ChoNhanPhong")
            await _repo.TaoDieuKhoanAsync(hopDongId, dieuKhoan!, session.TaiKhoanId, DateTime.Now.AddDays(7));
        return new { hopDongId, phienBanDieuKhoan = trangThai == "ChoNhanPhong" ? 1 : (int?)null };
    }

    public async Task<object> SinhQrAsync(SessionInfo session, JsonElement data)
    {
        var hopDong = await LayTheoQuyenAsync(session, AccountService.GetInt(data, "hopDongId"));
        await RequireDelegationAsync(session, Convert.ToInt32(hopDong["khu_tro_id"]));
        if ((string)hopDong["trang_thai"]! != "ChoNhanPhong")
            throw new BusinessRuleException("Hợp đồng không còn ở trạng thái chờ nhận phòng, không sinh lại mã được.");
        var hdId = Convert.ToInt32(hopDong["id"]);
        var terms = (await _repo.DieuKhoanAsync(hdId)).SingleOrDefault();
        if (terms is null || terms["phan_hoi"] as string != "DongY" || !await _repo.DaDongYPhienBanAsync(hdId))
            throw new BusinessRuleException("Khách chưa đồng ý phiên bản điều khoản hiện tại hoặc đã hết hạn.");
        if (!await _repo.CocDaDuAsync(hdId, Convert.ToDecimal(hopDong["tien_coc"])))
            throw new BusinessRuleException("Cần ghi nhận đã thu đủ tiền cọc trước khi cấp mã nhận phòng.");
        var soNguoiHopDong = Convert.ToInt32(hopDong["so_nguoi"]);
        var soNguoiOCung = await _repo.DemNguoiOCungAsync(hdId);
        if (soNguoiOCung != soNguoiHopDong - 1)
            throw new BusinessRuleException($"Cần khai báo đủ {soNguoiHopDong - 1} người ở chung trong phụ lục trước khi cấp mã nhận phòng.");
        // mã cũ chưa dùng bị vô hiệu, sinh mã mới thay thế — nguyên tử trong 1 transaction
        var pin = SinhPinMoi();
        var qrData = $"QLT|{hdId}|{pin}";
        var hetHanMa = DateOnly.FromDateTime(DateTime.Today).AddDays(7);
        await _repo.VoHieuVaThemMaAsync(hdId, pin, qrData, hetHanMa);
        return new { hopDongId = hdId, maPin = pin, qrDataString = qrData };
    }

    public async Task<object> NhanPhongQrAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.KhachThue)
            throw new NotFoundOrDeniedException();
        var tokenOrPin = AccountService.GetString(data, "tokenOrPin") ?? throw new ValidationException("Thiếu mã nhận phòng.");
        tokenOrPin = tokenOrPin.Trim();
        if (tokenOrPin.Length == 0 || tokenOrPin.Length > 255)
            throw new ValidationException("Mã nhận phòng không hợp lệ.");

        // lockout đoán mã: 5 sai liên tiếp trong 1 phút → khóa 1 phút (pattern AuthenticationService)
        lock (_nhanPhongLock)
        {
            var now = _clock.GetUtcNow();
            if (_nhanPhongFails.TryGetValue(session.TaiKhoanId, out var f) && f.LockUntil > now)
                throw new BusinessRuleException("Nhập mã sai quá nhiều lần, thử lại sau 1 phút.");
        }

        var info = await _repo.NhanPhongAsync(tokenOrPin, session.TaiKhoanId);
        if (info is null)
        {
            lock (_nhanPhongLock)
            {
                var now = _clock.GetUtcNow();
                if (!_nhanPhongFails.TryGetValue(session.TaiKhoanId, out var prev) || prev.LockUntil <= now)
                {
                    // Sau khi hết hạn khóa (LockUntil != MinValue) phải reset bộ đếm về 1;
                    // chỉ cộng dồn khi đang trong chuỗi sai chưa bị khóa.
                    var count = prev.LockUntil == DateTimeOffset.MinValue && prev.Count > 0
                        ? prev.Count + 1
                        : 1;
                    _nhanPhongFails[session.TaiKhoanId] = count >= MaxNhanPhongFails
                        ? (count, now.Add(NhanPhongLockDuration))
                        : (count, DateTimeOffset.MinValue);
                }
            }
            throw new BusinessRuleException("Mã nhận phòng sai, đã hết hạn hoặc đã được sử dụng.");
        }
        lock (_nhanPhongLock) { _nhanPhongFails.Remove(session.TaiKhoanId); }
        return new
        {
            hopDongId = Convert.ToInt32(info["hop_dong_id"]),
            soPhong = (string)info["so_phong"]!,
            ngayBatDau = Convert.ToDateTime(info["ngay_bat_dau"]).ToString("yyyy-MM-dd"),
        };
    }

    public async Task<object> GiaHanAsync(SessionInfo session, JsonElement data)
    {
        var hopDong = await LayTheoQuyenAsync(session, AccountService.GetInt(data, "hopDongId"));
        await RequireDelegationAsync(session, Convert.ToInt32(hopDong["khu_tro_id"]));
        var newEndStr = AccountService.GetString(data, "newEndDate") ?? throw new ValidationException("Thiếu ngày kết thúc mới.");
        if (!DateOnly.TryParse(newEndStr, out var newEnd))
            throw new ValidationException("Ngày kết thúc mới không hợp lệ (định dạng yyyy-MM-dd).");
        var cur = DateOnly.FromDateTime(Convert.ToDateTime(hopDong["ngay_ket_thuc"]));
        if (newEnd <= cur)
            throw new ValidationException("Ngày kết thúc mới phải sau ngày kết thúc hiện tại.");
        if ((string)hopDong["trang_thai"]! != "HieuLuc")
            throw new BusinessRuleException("Chỉ gia hạn hợp đồng đang hiệu lực.");

        await _repo.GiaHanAsync(Convert.ToInt32(hopDong["id"]), newEnd);
        await _repo.ThemPhuLucAsync(Convert.ToInt32(hopDong["id"]), "GiaHan",
            $"Gia han den {newEnd:yyyy-MM-dd}", newEnd);
        return new { ok = true, ngayKetThuc = newEnd.ToString("yyyy-MM-dd") };
    }

    public async Task<object> ChamDutAsync(SessionInfo session, JsonElement data)
    {
        // MOD-03-03: chỉ ChuTro chấm dứt trực tiếp; QuanLy phải gửi đề xuất (MOD-04-06)
        if (session.VaiTro != VaiTroNguoiDung.ChuTro)
            throw new NotFoundOrDeniedException();
        var hopDongId = AccountService.GetInt(data, "hopDongId");
        var hopDong = await LayTheoQuyenAsync(session, hopDongId);
        if ((string)hopDong["trang_thai"]! is "ChamDut")
            throw new BusinessRuleException("Hợp đồng đã chấm dứt trước đó.");
        var lyDo = AccountService.GetString(data, "lyDo") ?? AccountService.GetString(data, "ly_do")
            ?? AccountService.GetString(data, "ghiChu") ?? AccountService.GetString(data, "ghi_chu");
        if (string.IsNullOrWhiteSpace(lyDo))
            throw new ValidationException("Bắt buộc phải có lý do chấm dứt.");
        lyDo = lyDo.Trim();
        if (lyDo.Length > 255)
            throw new ValidationException("Lý do chấm dứt tối đa 255 ký tự.");
        var ngayBanGiaoStr = AccountService.GetString(data, "ngayBanGiao") ?? AccountService.GetString(data, "ngay_ban_giao")
            ?? throw new ValidationException("Thiếu ngày bàn giao dự kiến.");
        if (!DateOnly.TryParse(ngayBanGiaoStr, out var ngayBanGiao))
            throw new ValidationException("Ngày bàn giao không hợp lệ (định dạng yyyy-MM-dd).");
        // Luật Nhà ở 2023: báo trước tối thiểu 30 ngày
        if (ngayBanGiao < DateOnly.FromDateTime(DateTime.Today).AddDays(30))
            throw new ValidationException("Ngày bàn giao dự kiến phải ít nhất 30 ngày kể từ hôm nay.");
        await _repo.ChamDutAsync(hopDongId, lyDo, ngayBanGiao, session.TaiKhoanId);
        return new { ok = true };
    }

    public async Task<object> GetAllAsync(SessionInfo session, JsonElement data)
    {
        // QuanLy chỉ thấy hợp đồng phòng trong khu của mình — scope từ session, không từ payload
        int? khu = null;
        if (session.VaiTro == VaiTroNguoiDung.QuanLy)
        {
            if (session.KhuTroId is null) throw new NotFoundOrDeniedException();
            khu = session.KhuTroId;
        }
        var rows = await _repo.GetAllAsync(khu);
        if (session.VaiTro == VaiTroNguoiDung.QuanLy &&
            !await new SiteRepository(_repo.Db).HasDelegationAsync(khu!.Value, session.TaiKhoanId))
            return rows.Select(r => new
            {
                id = Convert.ToInt32(r["id"]),
                phongId = Convert.ToInt32(r["phong_id"]),
                nguoiDaiDienId = Convert.ToInt32(r["nguoi_dai_dien_id"]),
                tenNguoiDaiDien = (string)r["ten_nguoi_dai_dien"]!,
                soPhong = (string)r["so_phong"]!,
                ngayBatDau = Convert.ToDateTime(r["ngay_bat_dau"]).ToString("yyyy-MM-dd"),
                ngayKetThuc = Convert.ToDateTime(r["ngay_ket_thuc"]).ToString("yyyy-MM-dd"),
                soNguoi = Convert.ToInt32(r["so_nguoi"]),
                trangThai = (string)r["trang_thai"]!,
            }).ToArray();
        var result = new List<object>();
        foreach (var r in rows)
        {
            var id = Convert.ToInt32(r["id"]);
            var coc = Convert.ToDecimal(r["tien_coc"]);
            var terms = (await _repo.DieuKhoanAsync(id)).SingleOrDefault();
            var response = terms?["phan_hoi"] as string;
            var cocDaThu = await _repo.CocDaDuAsync(id, coc);
            var status = response == "DongY" ? (cocDaThu ? "SanSangCapMa" : "ChoXacNhanCoc") : "ChoKhachDongY";
            result.Add(new
            {
                id,
                phongId = Convert.ToInt32(r["phong_id"]),
                nguoiDaiDienId = Convert.ToInt32(r["nguoi_dai_dien_id"]),
                tenNguoiDaiDien = (string)r["ten_nguoi_dai_dien"]!,
                soPhong = (string)r["so_phong"]!,
                ngayBatDau = Convert.ToDateTime(r["ngay_bat_dau"]).ToString("yyyy-MM-dd"),
                ngayKetThuc = Convert.ToDateTime(r["ngay_ket_thuc"]).ToString("yyyy-MM-dd"),
                giaThue = Convert.ToDecimal(r["gia_thue"]),
                soNguoi = Convert.ToInt32(r["so_nguoi"]),
                tienCoc = coc,
                trangThai = (string)r["trang_thai"]!,
                ghiChu = r["ghi_chu"] as string,
                phienBanDieuKhoan = terms?["phien_ban"],
                phanHoi = response,
                tinhTrangDongThuan = status,
                cocDaThu,
            });
        }
        return result;
    }

    private async Task RequireDelegationAsync(SessionInfo session, int siteId)
    {
        if (session.VaiTro == VaiTroNguoiDung.QuanLy &&
            (session.KhuTroId != siteId || !await new SiteRepository(_repo.Db).HasDelegationAsync(siteId, session.TaiKhoanId)))
            throw new BusinessRuleException("Cần ủy quyền hợp đồng còn hiệu lực của Chủ trọ cho quản lý tại khu này.");
    }

    /// <summary>Hợp đồng phải tồn tại; QuanLy chỉ được chạm hợp đồng trong khu của mình.</summary>
    private async Task<Dictionary<string, object?>> LayTheoQuyenAsync(SessionInfo session, int hopDongId)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        var hopDong = await _repo.ByIdAsync(hopDongId) ?? throw new NotFoundOrDeniedException();
        if (session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId != Convert.ToInt32(hopDong["khu_tro_id"]))
            throw new NotFoundOrDeniedException();
        return hopDong;
    }

    public async Task<object> PhuLucLayAsync(SessionInfo session, JsonElement data)
    {
        var hopDong = await LayTheoQuyenAsync(session, AccountService.GetInt(data, "hopDongId"));
        var hopDongId = Convert.ToInt32(hopDong["id"]);
        var phuLucs = await _repo.PhuLucByHopDongAsync(hopDongId);
        var rows = phuLucs.Where(r => session.VaiTro != VaiTroNguoiDung.QuanLy || (string)r["loai"]! == "ThemNguoi").Select(r => (
            id: Convert.ToInt32(r["id"]),
            loai: (string)r["loai"]!,
            noiDung: (string)r["noi_dung"]!,
            ngayApDung: r["ngay_ap_dung"] is null or DBNull ? null : Convert.ToDateTime(r["ngay_ap_dung"]).ToString("yyyy-MM-dd"),
            trangThai: (string)r["trang_thai"]!
        )).ToArray();

        // client hop_dong.js đọc nguoiOCung (mảng {hoTen,cccd,...}) — parse từ phụ lục ThemNguoi
        var nguoiOCung = rows
            .Where(r => r.loai == "ThemNguoi" && r.trangThai == "HieuLuc")
            .Select(r => ParseNguoiOChung(r.noiDung))
            .OfType<object>()
            .ToArray();

        return new
        {
            hopDongId,
            soPhong = (string)hopDong["so_phong"]!,
            tenNguoiDaiDien = (string)hopDong["ten_nguoi_dai_dien"]!,
            cccdNguoiDaiDien = hopDong["cccd"] is string c ? c : null,
            dsPhuLuc = rows.Select(r => (object)new
            {
                id = r.id, loai = r.loai, noiDung = r.noiDung,
                ngayApDung = r.ngayApDung, trangThai = r.trangThai,
            }).ToArray(),
            nguoiOCung,
        };
    }

    private static object? ParseNguoiOChung(string noiDung)
    {
        var parts = noiDung.Split('|').Select(p => p.Trim()).ToArray();
        if (parts.Length < 6 || !parts[0].StartsWith("Them nguoi o chung: ", StringComparison.Ordinal))
            return null;
        string Val(string prefix) => parts.Skip(1)
            .Select(p => p.StartsWith(prefix, StringComparison.Ordinal) ? p[prefix.Length..].Trim() : null)
            .FirstOrDefault(p => p is not null && p != "-") ?? "";
        var hoTen = parts[0]["Them nguoi o chung: ".Length..].Trim();
        if (string.IsNullOrWhiteSpace(hoTen) || string.IsNullOrWhiteSpace(Val("CCCD: ")) ||
            !DateOnly.TryParse(Val("NS: "), out _))
            return null;
        return new
        {
            hoTen,
            cccd = Val("CCCD: "),
            ngaySinh = Val("NS: "),
            queQuan = Val("QQ: "),
            noiLamViec = Val("NLV: "),
            soDienThoai = Val("SDT: "),
        };
    }

    public async Task<object> PhuLucCapNhatAsync(SessionInfo session, JsonElement data)
    {
        var hopDong = await LayTheoQuyenAsync(session, AccountService.GetInt(data, "hopDongId"));
        var hopDongId = Convert.ToInt32(hopDong["id"]);
        var trangThai = (string)hopDong["trang_thai"]!;
        if (trangThai is not ("ChoNhanPhong" or "HieuLuc"))
            throw new BusinessRuleException("Chỉ cập nhật người ở chung cho hợp đồng đang chờ nhận phòng hoặc còn hiệu lực.");
        if (!data.TryGetProperty("nguoiOCung", out var ds) || ds.ValueKind != JsonValueKind.Array)
            throw new ValidationException("Thiếu danh sách người ở chung (nguoiOCung).");

        var soNguoiHopDong = Convert.ToInt32(hopDong["so_nguoi"]);
        var soNguoiOCungCanKhaiBao = soNguoiHopDong - 1;
        if (ds.GetArrayLength() != soNguoiOCungCanKhaiBao)
            throw new ValidationException($"Hợp đồng ghi {soNguoiHopDong} người; cần khai báo chính xác {soNguoiOCungCanKhaiBao} người ở chung ngoài người đại diện.");

        var cccdDaiDien = hopDong["cccd"] as string;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var noiDungPhuLuc = new List<string>();
        foreach (var n in ds.EnumerateArray())
        {
            var hoTen = n.TryGetProperty("hoTen", out var ht) && ht.ValueKind == JsonValueKind.String ? ht.GetString()?.Trim() : null;
            var cccd = n.TryGetProperty("cccd", out var cc) && cc.ValueKind == JsonValueKind.String ? cc.GetString()?.Trim() : null;
            var ngaySinhStr = n.TryGetProperty("ngaySinh", out var ns) && ns.ValueKind == JsonValueKind.String ? ns.GetString() : null;
            var queQuan = n.TryGetProperty("queQuan", out var qq) && qq.ValueKind == JsonValueKind.String ? qq.GetString()?.Trim() : null;
            var noiLamViec = n.TryGetProperty("noiLamViec", out var nlv) && nlv.ValueKind == JsonValueKind.String ? nlv.GetString()?.Trim() : null;
            var sdt = n.TryGetProperty("soDienThoai", out var sdtEl) && sdtEl.ValueKind == JsonValueKind.String ? sdtEl.GetString()?.Trim() : null;

            if (string.IsNullOrWhiteSpace(hoTen) || hoTen.Length > 100)
                throw new ValidationException("Người ở chung phải có họ tên từ 1 đến 100 ký tự.");
            if (cccd is null || cccd.Length != 12 || !cccd.All(char.IsAsciiDigit))
                throw new ValidationException($"CCCD của {hoTen} phải gồm đúng 12 chữ số.");
            if (cccd == cccdDaiDien || !seen.Add(cccd))
                throw new ValidationException("CCCD người ở chung không được trùng CCCD người đại diện hoặc người ở chung khác.");
            if (ngaySinhStr is null || !DateOnly.TryParse(ngaySinhStr, out var ngaySinh))
                throw new ValidationException($"Ngày sinh của {hoTen} không hợp lệ.");
            if (ngaySinh >= DateOnly.FromDateTime(DateTime.Today))
                throw new ValidationException($"Ngày sinh của {hoTen} phải là ngày trong quá khứ.");
            if (queQuan?.Length > 200 || noiLamViec?.Length > 200 ||
                (sdt is not null && (sdt.Length < 9 || sdt.Length > 15 || !sdt.All(char.IsAsciiDigit))))
                throw new ValidationException($"Thông tin liên hệ của {hoTen} không hợp lệ.");

            noiDungPhuLuc.Add(
                $"Them nguoi o chung: {hoTen} | CCCD: {cccd} | NS: {ngaySinh:yyyy-MM-dd} | QQ: {queQuan ?? "-"} | NLV: {noiLamViec ?? "-"} | SDT: {sdt ?? "-"}");
        }
        await _repo.ThayTheNguoiOCungAsync(hopDongId, noiDungPhuLuc);
        return new { ok = true, soNguoi = soNguoiHopDong, soNguoiOCung = noiDungPhuLuc.Count };
    }

    public async Task<object> DongYDieuKhoanAsync(SessionInfo session, JsonElement data) =>
        await PhanHoiDieuKhoanAsync(session, data, "DongY");

    public async Task<object> TuChoiDieuKhoanAsync(SessionInfo session, JsonElement data) =>
        await PhanHoiDieuKhoanAsync(session, data, "TuChoi");

    public async Task<object> PhanHoiDieuKhoanAsync(SessionInfo session, JsonElement data, string response)
    {
        if (session.VaiTro != VaiTroNguoiDung.KhachThue) throw new NotFoundOrDeniedException();
        var id = AccountService.GetInt(data, "hopDongId");
        var version = AccountService.GetInt(data, "phienBan");
        var contract = await _repo.HopDongCuaKhachAsync(id, session.TaiKhoanId) ?? throw new NotFoundOrDeniedException();
        if (contract["phien_ban"] is null || Convert.ToInt32(contract["phien_ban"]) != version)
            throw new BusinessRuleException("Phiên bản điều khoản đã thay đổi; vui lòng tải lại hợp đồng.");
        if (await _repo.PhanHoiDieuKhoanAsync(id, session.TaiKhoanId, version, response) == 0)
            throw new BusinessRuleException("Điều khoản đã được phản hồi hoặc đã hết hạn.");
        if (response == "TuChoi")
            await _repo.ChamDutAsync(id, "Khách từ chối điều khoản hợp đồng", DateOnly.FromDateTime(DateTime.Today), session.TaiKhoanId);
        return new { ok = true };
    }

    public async Task<object> CapNhatDieuKhoanAsync(SessionInfo session, JsonElement data)
    {
        var h = await LayTheoQuyenAsync(session, AccountService.GetInt(data, "hopDongId"));
        await RequireDelegationAsync(session, Convert.ToInt32(h["khu_tro_id"]));
        if ((string)h["trang_thai"]! != "ChoNhanPhong") throw new BusinessRuleException("Chỉ sửa được điều khoản khi hợp đồng đang chờ nhận phòng.");
        var terms = AccountService.GetString(data, "dieuKhoan")?.Trim();
        if (string.IsNullOrWhiteSpace(terms) || terms.Length > 10000) throw new ValidationException("Điều khoản phải có nội dung, tối đa 10.000 ký tự.");
        await _repo.TaoDieuKhoanAsync(Convert.ToInt32(h["id"]), terms, session.TaiKhoanId, DateTime.Now.AddDays(7));
        return new { ok = true };
    }

    public async Task<object> GhiNhanCocAsync(SessionInfo session, JsonElement data)
    {
        var h = await LayTheoQuyenAsync(session, AccountService.GetInt(data, "hopDongId"));
        await RequireDelegationAsync(session, Convert.ToInt32(h["khu_tro_id"]));
        var required = Convert.ToDecimal(h["tien_coc"]);
        var amount = data.TryGetProperty("soTien", out var value) && value.TryGetDecimal(out var parsed) ? parsed : -1;
        if ((string)h["trang_thai"]! != "ChoNhanPhong" || required <= 0 || amount < required)
            throw new ValidationException("Số tiền ghi nhận phải đủ tiền cọc của hợp đồng đang chờ nhận phòng.");
        await _repo.GhiNhanCocAsync(Convert.ToInt32(h["id"]), amount, session.TaiKhoanId);
        return new { ok = true };
    }

    private static string SinhPinMoi()
    {
        var bytes = System.Security.Cryptography.RandomNumberGenerator.GetBytes(8);
        return new string(bytes.Select(b => (char)('0' + b % 10)).ToArray());
    }
}

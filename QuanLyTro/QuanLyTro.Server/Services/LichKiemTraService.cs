using System.Text.Json;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

public sealed class LichKiemTraService
{
    private readonly LichKiemTraRepository _repo;
    private readonly EmailQueue? _mail;

    public LichKiemTraService(LichKiemTraRepository repo, EmailQueue? mail = null)
    {
        _repo = repo;
        _mail = mail;
    }

    public async Task<object> ListAsync(SessionInfo session)
    {
        RequireCoordinator(session);
        if (session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId is null)
            throw new NotFoundOrDeniedException();
        var khuTroId = session.VaiTro == VaiTroNguoiDung.QuanLy ? session.KhuTroId : null;
        var rows = await _repo.ListAsync(khuTroId);
        return rows.Select(r => MapDto(r, withEmail: true)).ToArray();
    }

    public async Task<object> ApproveAsync(SessionInfo session, JsonElement data)
    {
        RequireCoordinator(session);
        var lichId = AccountService.GetInt(data, "lichId");
        var row = await _repo.FindByIdOrDatLichAsync(lichId) ?? throw new NotFoundOrDeniedException();
        RequireRoomScope(session, row);

        var trangThai = (string)row["trang_thai"]!;
        if (trangThai != "ChoDuyet")
            throw new BusinessRuleException("Chỉ có thể duyệt lịch đang ở trạng thái chờ duyệt.");

        var lktId = Convert.ToInt32(row["id"]);
        var result = await _repo.ApproveWithTransitionAsync(lktId, null);
        if (result.Changed == 0) throw new BusinessRuleException("Không thể duyệt lịch kiểm tra.");
        if (result.PreviousStatus == "ChoDuyet" && result.Booking is not null)
            _mail?.TryEnqueue(EmailTemplates.Approved(result.Booking));

        return new
        {
            id = lktId,
            lichId = lktId,
            trangThai = "DaDuyet",
        };
    }

    public async Task<object> RejectAsync(SessionInfo session, JsonElement data)
    {
        RequireCoordinator(session);
        var lichId = AccountService.GetInt(data, "lichId");
        var lyDo = (AccountService.GetString(data, "lyDoTuChoi") ?? AccountService.GetString(data, "lyDo"))?.Trim();
        if (string.IsNullOrWhiteSpace(lyDo))
            throw new ValidationException("Vui lòng nhập lý do từ chối lịch.");
        if (lyDo.Length > 500)
            throw new ValidationException("Lý do từ chối không được vượt quá 500 ký tự.");

        var row = await _repo.FindByIdOrDatLichAsync(lichId) ?? throw new NotFoundOrDeniedException();
        RequireRoomScope(session, row);

        var trangThai = (string)row["trang_thai"]!;
        if (session.VaiTro == VaiTroNguoiDung.LeTan && trangThai is "DangLam" or "HoanThanh")
            throw new BusinessRuleException("Không thể từ chối lịch đã bắt đầu. Hãy ghi nhận nhu cầu sau buổi xem.");
        if (trangThai is "DangLam" or "HoanThanh")
        {
            // Từ chối khách trong/sau buổi xem: chỉ khi chưa chuyển quản lý và chưa lập hợp đồng.
            if (row["chuyen_thue_luc"] is not (null or DBNull) || row["hop_dong_id"] is not (null or DBNull))
                throw new BusinessRuleException("Yêu cầu đã chuyển quản lý nên không thể từ chối sau buổi xem.");
            var viewedId = Convert.ToInt32(row["id"]);
            var viewed = await _repo.RejectViewingWithTransitionAsync(viewedId, lyDo);
            if (viewed.Changed == 0) throw new BusinessRuleException("Không thể từ chối lịch kiểm tra.");
            if (viewed.Booking is not null)
                _mail?.TryEnqueue(EmailTemplates.Rejected(viewed.Booking, lyDo));
            return new { id = viewedId, lichId = viewedId, trangThai = "TuChoi", lyDoTuChoi = lyDo };
        }
        if (trangThai is not ("ChoDuyet" or "DaDuyet"))
            throw new BusinessRuleException("Không thể từ chối lịch đang làm; hãy ghi nhận kết quả buổi xem trước.");

        var lktId = Convert.ToInt32(row["id"]);
        var result = await _repo.RejectWithTransitionAsync(lktId, null, lyDo);
        if (result.Changed == 0) throw new BusinessRuleException("Không thể từ chối lịch kiểm tra.");
        if (result.Booking is not null)
            _mail?.TryEnqueue(EmailTemplates.Rejected(result.Booking, lyDo));

        return new
        {
            id = lktId,
            lichId = lktId,
            trangThai = "TuChoi",
            lyDoTuChoi = lyDo,
        };
    }

    public async Task<object> ListEmployeesAsync(SessionInfo session)
    {
        RequireManager(session);
        var rows = await _repo.ListEmployeesAsync();
        return rows.Select(r => new
        {
            id = Convert.ToInt32(r["id"]),
            tenDangNhap = (string)r["ten_dang_nhap"]!,
            hoTen = (string)r["ho_ten"]!,
            chuyenMon = r["chuyen_mon"] as string ?? "",
        }).ToArray();
    }

    public async Task<object> AssignEmployeeAsync(SessionInfo session, JsonElement data)
    {
        RequireManager(session);
        var lichId = AccountService.GetInt(data, "lichId");
        var nhanVienId = AccountService.GetInt(data, "nhanVienId");

        var row = await _repo.FindByIdOrDatLichAsync(lichId) ?? throw new NotFoundOrDeniedException();
        RequireRoomScope(session, row);

        var trangThai = (string)row["trang_thai"]!;
        if (trangThai != "DaDuyet")
            throw new BusinessRuleException("Lễ tân cần duyệt lịch trước khi quản lý phân công nhân viên.");

        var nv = await _repo.GetEmployeeByIdAsync(nhanVienId)
            ?? throw new ValidationException("Nhân viên được chọn không hợp lệ.");

        var lktId = Convert.ToInt32(row["id"]);
        var result = await _repo.AssignEmployeeWithTransitionAsync(lktId, null, nhanVienId);
        if (result.Changed == 0) throw new BusinessRuleException("Không thể gán nhân viên cho lịch kiểm tra.");

        return new
        {
            id = lktId,
            lichId = lktId,
            nhanVienId,
            nhanVienTen = (string)nv["ho_ten"]!,
            trangThai = "DaDuyet",
        };
    }

    public async Task<object> ListMineAsync(SessionInfo session)
    {
        if (session.VaiTro != VaiTroNguoiDung.NhanVien)
            throw new NotFoundOrDeniedException();
        var rows = await _repo.ListByEmployeeAsync(session.TaiKhoanId);
        return rows.Select(r => MapDto(r, withEmail: false)).ToArray();
    }

    public async Task<object> AcceptTaskAsync(SessionInfo session, JsonElement data)
    {
        RequirePerformer(session);
        var lichId = AccountService.GetInt(data, "lichId");
        var row = await _repo.FindByIdOrDatLichAsync(lichId) ?? throw new NotFoundOrDeniedException();
        RequireTaskScope(session, row);

        var trangThai = (string)row["trang_thai"]!;
        if (trangThai != "DaDuyet")
            throw new BusinessRuleException("Chỉ có thể nhận lịch đang ở trạng thái đã duyệt.");

        var lktId = Convert.ToInt32(row["id"]);
        var n = await _repo.AcceptTaskAsync(lktId, session.VaiTro == VaiTroNguoiDung.NhanVien ? session.TaiKhoanId : null);
        if (n == 0) throw new BusinessRuleException("Không thể nhận việc.");

        return new
        {
            id = lktId,
            lichId = lktId,
            trangThai = "DangLam",
        };
    }

    public async Task<object> CompleteTaskAsync(SessionInfo session, JsonElement data)
    {
        RequirePerformer(session);
        var lichId = AccountService.GetInt(data, "lichId");
        var ketQua = AccountService.GetString(data, "ketQua")?.Trim()
            ?? throw new ValidationException("Thiếu kết quả kiểm tra.");
        if (string.IsNullOrWhiteSpace(ketQua))
            throw new ValidationException("Kết quả kiểm tra không được để trống.");
        if (ketQua.Length > 1000)
            throw new ValidationException("Kết quả kiểm tra không được vượt quá 1000 ký tự.");

        var row = await _repo.FindByIdOrDatLichAsync(lichId) ?? throw new NotFoundOrDeniedException();
        RequireTaskScope(session, row);

        var trangThai = (string)row["trang_thai"]!;
        if (trangThai != "DangLam")
            throw new BusinessRuleException("Phải nhận việc trước khi hoàn thành.");

        var lktId = Convert.ToInt32(row["id"]);
        var n = await _repo.CompleteTaskAsync(lktId, ketQua, session.VaiTro == VaiTroNguoiDung.NhanVien ? session.TaiKhoanId : null);
        if (n == 0) throw new BusinessRuleException("Không thể hoàn thành công việc.");

        return new
        {
            id = lktId,
            lichId = lktId,
            trangThai = "HoanThanh",
            ketQua,
        };
    }

    private static void RequireManager(SessionInfo session)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy) ||
            session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId is null)
            throw new NotFoundOrDeniedException();
    }

    private static void RequirePerformer(SessionInfo session)
    {
        if (session.VaiTro != VaiTroNguoiDung.NhanVien) RequireManager(session);
    }

    private static void RequireTaskScope(SessionInfo session, Dictionary<string, object?> row)
    {
        RequireRoomScope(session, row);
        if (session.VaiTro == VaiTroNguoiDung.NhanVien &&
            (row["nhan_vien_id"] is null or DBNull || Convert.ToInt32(row["nhan_vien_id"]) != session.TaiKhoanId))
            throw new NotFoundOrDeniedException();
    }

    private static void RequireCoordinator(SessionInfo session)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy or VaiTroNguoiDung.LeTan))
            throw new NotFoundOrDeniedException();
    }

    private static void RequireRoomScope(SessionInfo session, Dictionary<string, object?> row)
    {
        if (session.VaiTro != VaiTroNguoiDung.QuanLy) return;
        var khuTroId = Convert.ToInt32(row["khu_tro_id"]);
        if (session.KhuTroId != khuTroId)
            throw new NotFoundOrDeniedException();
    }

    private static object MapDto(Dictionary<string, object?> r, bool withEmail) => new
    {
        id = Convert.ToInt32(r["id"]),
        phongId = Convert.ToInt32(r["phong_id"]),
        datLichId = r["dat_lich_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["dat_lich_id"]),
        nhuCauThue = withEmail && r.TryGetValue("nhu_cau_thue", out var choice) ? choice : null,
        daChuyenThue = withEmail && r.TryGetValue("chuyen_thue_luc", out var chuyenThue) && chuyenThue is not (null or DBNull),
        daXacNhan = withEmail && r.TryGetValue("xac_nhan_boi", out var confirmed) && confirmed is not (null or DBNull),
        soPhong = (string)r["so_phong"]!,
        tenKhu = r.TryGetValue("ten_khu", out var tk) && tk is string s ? s : "",
        hoTen = r["ho_ten"] as string ?? "",
        soDienThoai = r["so_dien_thoai"] as string ?? "",
        email = withEmail && r.TryGetValue("email", out var em) ? em as string : null,
        thoiGian = Convert.ToDateTime(r["thoi_gian"]!).ToString("yyyy-MM-ddTHH:mm:ss"),
        trangThai = (string)r["trang_thai"]!,
        nhanVienId = r["nhan_vien_id"] is null or DBNull ? (int?)null : Convert.ToInt32(r["nhan_vien_id"]),
        nhanVienTen = r.TryGetValue("nhan_vien_ten", out var nvt) ? nvt as string : null,
        ketQua = r["ket_qua"] as string,
        lyDoTuChoi = r["ly_do_tu_choi"] as string,
    };
}

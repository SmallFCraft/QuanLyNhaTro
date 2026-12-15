using QuanLyTro.Server.Data;
using QuanLyTro.Server.Services.Email;

namespace QuanLyTro.Server.Repositories;

public sealed record LichKiemTraTransition(int Changed, string? PreviousStatus, string? NewStatus,
    string? RejectReason, BookingEmailData? Booking);

public sealed class LichKiemTraRepository
{
    private readonly Database _db;
    public LichKiemTraRepository(Database db) => _db = db;
    public Database Db => _db;

    public Task<List<Dictionary<string, object?>>> ListAsync(int? khuTroId) =>
        khuTroId is null
            ? _db.QueryAsync(
                @"SELECT l.id, l.phong_id, l.dat_lich_id, l.ho_ten, l.so_dien_thoai, d.email, d.chuyen_thue_luc, d.nhu_cau_thue, d.xac_nhan_boi, l.thoi_gian,
                         l.trang_thai, l.nhan_vien_id, l.ket_qua, l.ly_do_tu_choi,
                         p.so_phong, p.khu_tro_id, k.ten_khu_tro AS ten_khu,
                         nv.ho_ten AS nhan_vien_ten, nv.chuyen_mon AS nhan_vien_chuyen_mon
                  FROM lich_kiem_tra l
                  LEFT JOIN dat_lich_xem_phong d ON d.id=l.dat_lich_id
                  JOIN phong p ON p.id = l.phong_id
                  JOIN khu_tro k ON k.id = p.khu_tro_id
                  LEFT JOIN tai_khoan nv ON nv.id = l.nhan_vien_id
                  ORDER BY FIELD(l.trang_thai, 'ChoDuyet', 'DaDuyet', 'DangLam', 'HoanThanh', 'TuChoi'),
                           l.thoi_gian DESC, l.id DESC")
            : _db.QueryAsync(
                @"SELECT l.id, l.phong_id, l.dat_lich_id, l.ho_ten, l.so_dien_thoai, d.email, d.chuyen_thue_luc, d.nhu_cau_thue, d.xac_nhan_boi, l.thoi_gian,
                         l.trang_thai, l.nhan_vien_id, l.ket_qua, l.ly_do_tu_choi,
                         p.so_phong, p.khu_tro_id, k.ten_khu_tro AS ten_khu,
                         nv.ho_ten AS nhan_vien_ten, nv.chuyen_mon AS nhan_vien_chuyen_mon
                  FROM lich_kiem_tra l
                  LEFT JOIN dat_lich_xem_phong d ON d.id=l.dat_lich_id
                  JOIN phong p ON p.id = l.phong_id
                  JOIN khu_tro k ON k.id = p.khu_tro_id
                  LEFT JOIN tai_khoan nv ON nv.id = l.nhan_vien_id
                  WHERE p.khu_tro_id = @k
                  ORDER BY FIELD(l.trang_thai, 'ChoDuyet', 'DaDuyet', 'DangLam', 'HoanThanh', 'TuChoi'),
                           l.thoi_gian DESC, l.id DESC",
                new { k = khuTroId });

    public async Task<Dictionary<string, object?>?> FindByIdOrDatLichAsync(int id)
    {
        var rows = await _db.QueryAsync(
            @"SELECT l.id, l.phong_id, l.dat_lich_id, l.ho_ten, l.so_dien_thoai, l.thoi_gian,
                     l.trang_thai, l.nhan_vien_id, l.ket_qua, l.ly_do_tu_choi,
                     d.chuyen_thue_luc, h.id AS hop_dong_id,
                     p.so_phong, p.khu_tro_id
              FROM lich_kiem_tra l
              JOIN phong p ON p.id = l.phong_id
              LEFT JOIN dat_lich_xem_phong d ON d.id = l.dat_lich_id
              LEFT JOIN hop_dong h ON h.dat_lich_id = l.dat_lich_id
              WHERE l.id = @id OR l.dat_lich_id = @id
              ORDER BY (l.id = @id) DESC
              LIMIT 1",
            new { id });
        if (rows.Count > 0)
            return rows[0];

        return null;
    }

    public async Task<int> ApproveAsync(int lichKiemTraId, int? datLichId) =>
        (await ApproveWithTransitionAsync(lichKiemTraId, datLichId)).Changed;

    public Task<LichKiemTraTransition> ApproveWithTransitionAsync(int lichKiemTraId, int? datLichId) =>
        UpdateStatusAsync(lichKiemTraId, datLichId, "DaDuyet", "ChoDuyet", null, null);

    public async Task<int> RejectAsync(int lichKiemTraId, int? datLichId, string? lyDoTuChoi) =>
        (await RejectWithTransitionAsync(lichKiemTraId, datLichId, lyDoTuChoi)).Changed;

    public Task<LichKiemTraTransition> RejectWithTransitionAsync(int lichKiemTraId, int? datLichId, string? lyDoTuChoi) =>
        UpdateStatusAsync(lichKiemTraId, datLichId, "TuChoi", "ChoDuyet,DaDuyet", lyDoTuChoi, null);

    /// <summary>Bên cho thuê từ chối khách, khác với khách không có nhu cầu thuê.</summary>
    public Task<LichKiemTraTransition> RejectViewingWithTransitionAsync(int lichKiemTraId, string lyDoTuChoi) =>
        UpdateStatusAsync(lichKiemTraId, null, "TuChoi", "DangLam,HoanThanh", lyDoTuChoi, null);

    private async Task<LichKiemTraTransition> UpdateStatusAsync(int id, int? datLichId, string status,
        string allowedStatuses, string? reason, int? employeeId, int? assignedEmployee = null, string? result = null)
    {
        var (conn, tx) = await _db.BeginAsync();
        await using var connection = conn;
        await using var transaction = tx;
        try
        {
            string? previous;
            await using (var locked = conn.CreateCommand())
            {
                locked.Transaction = tx;
                locked.CommandText = "SELECT trang_thai, dat_lich_id FROM lich_kiem_tra WHERE id=@id FOR UPDATE";
                locked.Parameters.AddWithValue("@id", id);
                await using var reader = await locked.ExecuteReaderAsync();
                if (!await reader.ReadAsync())
                    throw new QuanLyTro.Shared.Models.NotFoundOrDeniedException();
                previous = reader.GetString(0);
                datLichId = reader.IsDBNull(1) ? null : reader.GetInt32(1);
            }
            if (status == "TuChoi" && datLichId is not null)
            {
                await using var bookingLock = conn.CreateCommand();
                bookingLock.Transaction = tx;
                bookingLock.CommandText = @"SELECT d.chuyen_thue_luc, h.id, d.nhu_cau_thue FROM dat_lich_xem_phong d
                    LEFT JOIN hop_dong h ON h.dat_lich_id=d.id WHERE d.id=@dl FOR UPDATE";
                bookingLock.Parameters.AddWithValue("@dl", datLichId.Value);
                await using var reader = await bookingLock.ExecuteReaderAsync();
                if (!await reader.ReadAsync() || !reader.IsDBNull(0) || !reader.IsDBNull(1) || !reader.IsDBNull(2))
                    throw new QuanLyTro.Shared.Models.BusinessRuleException("Đã ghi nhận nhu cầu, chuyển quản lý hoặc lập hợp đồng. Không thể từ chối lịch.");
            }
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"UPDATE lich_kiem_tra
                SET trang_thai = @status, ly_do_tu_choi = @reason,
                    nhan_vien_id = COALESCE(@employee, nhan_vien_id),
                    ket_qua = COALESCE(@result, ket_qua)
                WHERE id = @id AND FIND_IN_SET(trang_thai, @allowed) > 0
                  AND (@assigned IS NULL OR nhan_vien_id = @assigned)
                  AND (@status = 'TuChoi' OR EXISTS (
                    SELECT 1 FROM phong p JOIN khu_tro k ON k.id=p.khu_tro_id
                    WHERE p.id=lich_kiem_tra.phong_id AND k.bi_ngung_hoat_dong=0))";
            cmd.Parameters.AddWithValue("@status", status);
            cmd.Parameters.AddWithValue("@reason", (object?)reason ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@employee", (object?)employeeId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@allowed", allowedStatuses);
            cmd.Parameters.AddWithValue("@assigned", (object?)assignedEmployee ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@result", (object?)result ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@id", id);
            var n = await cmd.ExecuteNonQueryAsync();
            if (n > 0 && datLichId is not null)
            {
                cmd.CommandText = "UPDATE dat_lich_xem_phong SET trang_thai = @status WHERE id = @dl";
                cmd.Parameters.AddWithValue("@dl", datLichId.Value);
                await cmd.ExecuteNonQueryAsync();
            }
            // Snapshot read after the UPDATE inside the same transaction: reflects the committed transition.
            BookingEmailData? booking = null;
            if (n > 0 && datLichId is not null)
            {
                await using var snapshot = conn.CreateCommand();
                snapshot.Transaction = tx;
                snapshot.CommandText = @"SELECT d.id, d.email, d.ho_ten, p.so_phong, k.ten_khu_tro,
                    p.gia_thue, l.thoi_gian, k.dia_chi, nv.ho_ten
                    FROM lich_kiem_tra l JOIN dat_lich_xem_phong d ON d.id=l.dat_lich_id
                    JOIN phong p ON p.id=l.phong_id JOIN khu_tro k ON k.id=p.khu_tro_id
                    LEFT JOIN tai_khoan nv ON nv.id=l.nhan_vien_id WHERE l.id=@id";
                snapshot.Parameters.AddWithValue("@id", id);
                await using var reader = await snapshot.ExecuteReaderAsync();
                if (await reader.ReadAsync() && !reader.IsDBNull(1))
                    booking = new(reader.GetInt32(0), reader.GetString(1), reader.GetString(2),
                        reader.GetString(3), reader.GetString(4), reader.GetDecimal(5), reader.GetDateTime(6),
                        reader.GetString(7), reader.IsDBNull(8) ? null : reader.GetString(8));
            }
            await tx.CommitAsync();
            return new(n, previous, status, reason, booking);
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    public Task<List<Dictionary<string, object?>>> ListEmployeesAsync() =>
        _db.QueryAsync(
            @"SELECT id, ten_dang_nhap, ho_ten, chuyen_mon
              FROM tai_khoan
              WHERE vai_tro = 'NhanVien' AND bi_khoa = 0
              ORDER BY id");

    public async Task<Dictionary<string, object?>?> GetEmployeeByIdAsync(int nhanVienId) =>
        (await _db.QueryAsync(
            @"SELECT id, ten_dang_nhap, ho_ten, vai_tro, chuyen_mon, bi_khoa
              FROM tai_khoan
              WHERE id = @id AND vai_tro = 'NhanVien' AND bi_khoa = 0",
            new { id = nhanVienId })).SingleOrDefault();

    public async Task<int> AssignEmployeeAsync(int lichKiemTraId, int? datLichId, int nhanVienId) =>
        (await AssignEmployeeWithTransitionAsync(lichKiemTraId, datLichId, nhanVienId)).Changed;

    public Task<LichKiemTraTransition> AssignEmployeeWithTransitionAsync(int lichKiemTraId, int? datLichId, int nhanVienId) =>
        UpdateStatusAsync(lichKiemTraId, datLichId, "DaDuyet", "DaDuyet", null, nhanVienId);

    public Task<List<Dictionary<string, object?>>> ListByEmployeeAsync(int nhanVienId) =>
        _db.QueryAsync(
            @"SELECT l.id, l.phong_id, l.dat_lich_id, l.ho_ten, l.so_dien_thoai, l.thoi_gian,
                     l.trang_thai, l.nhan_vien_id, l.ket_qua, l.ly_do_tu_choi,
                     p.so_phong, p.khu_tro_id, k.ten_khu_tro AS ten_khu,
                     nv.ho_ten AS nhan_vien_ten
              FROM lich_kiem_tra l
              JOIN phong p ON p.id = l.phong_id
              JOIN khu_tro k ON k.id = p.khu_tro_id
              LEFT JOIN tai_khoan nv ON nv.id = l.nhan_vien_id
              WHERE l.nhan_vien_id = @nv
              ORDER BY FIELD(l.trang_thai, 'DaDuyet', 'DangLam', 'HoanThanh', 'TuChoi'),
                       l.thoi_gian DESC, l.id DESC",
            new { nv = nhanVienId });

    public async Task<int> AcceptTaskAsync(int lichKiemTraId, int? assignedEmployee = null) =>
        (await UpdateStatusAsync(lichKiemTraId, null, "DangLam", "DaDuyet", null, null, assignedEmployee)).Changed;

    public async Task<int> CompleteTaskAsync(int lichKiemTraId, string ketQua, int? assignedEmployee = null) =>
        (await UpdateStatusAsync(lichKiemTraId, null, "HoanThanh", "DangLam", null, null, assignedEmployee, ketQua)).Changed;
}

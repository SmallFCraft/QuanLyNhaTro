using MySqlConnector;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Repositories;

public sealed class DatLichRepository
{
    private readonly Database _db;
    public DatLichRepository(Database db) => _db = db;
    public Database Db => _db;

    public Task<List<Dictionary<string, object?>>> VacantRoomsPublicAsync() =>
        _db.QueryAsync(
            @"SELECT p.id AS phong_id, p.so_phong, k.ten_khu_tro AS ten_khu, p.gia_thue, p.so_nguoi_toi_da
              FROM phong p
              JOIN khu_tro k ON k.id = p.khu_tro_id
              WHERE p.trang_thai = 'Trong' AND k.bi_ngung_hoat_dong = 0
                AND NOT EXISTS (SELECT 1 FROM hop_dong h WHERE h.phong_id=p.id AND h.trang_thai IN ('ChoNhanPhong','HieuLuc'))
                AND NOT EXISTS (SELECT 1 FROM ho_so_khach_thue hs WHERE hs.phong_id=p.id)
              ORDER BY k.id, p.so_phong");

    public Task<int> CountPendingTodayByPhoneAsync(string soDienThoai) =>
        _db.ScalarT<int>(
            @"SELECT COUNT(*)
              FROM dat_lich_xem_phong
              WHERE so_dien_thoai = @sdt
                AND DATE(tao_luc) = CURDATE()
                AND trang_thai = 'ChoDuyet'",
            new { sdt = soDienThoai });

    /// <summary>
    /// Tạo yêu cầu đặt lịch xem phòng và bản ghi lịch kiểm tra chờ duyệt trong 1 transaction.
    /// </summary>
    public async Task<(int DatLichId, int LichKiemTraId, BookingEmailData? Mail)> CreateBookingAsync(
        int phongId, string hoTen, string soDienThoai, DateTime thoiGian, int? taiKhoanId = null, string? receiptHash = null,
        string? email = null, int soNguoi = 1)
    {
        var (conn, tx) = await _db.BeginAsync();
        var phoneLock = "qlt-booking-" + Convert.ToHexString(
            System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(soDienThoai)))[..40];
        var lockNames = new List<string> { phoneLock };
        if (email is not null)
            lockNames.Add("qlt-email-" + Convert.ToHexString(
                System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(email)))[..40]);
        lockNames.Sort(StringComparer.Ordinal);
        var locked = new List<string>(lockNames.Count);
        try
        {
            foreach (var lockName in lockNames)
            {
                await using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = "SELECT GET_LOCK(@name, 10)";
                cmd.Parameters.AddWithValue("@name", lockName);
                if (Convert.ToInt32(await cmd.ExecuteScalarAsync()) != 1)
                    throw new BusinessRuleException("Đang xử lý yêu cầu cùng thông tin liên hệ, vui lòng thử lại.");
                locked.Add(lockName);
            }
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = "SELECT trang_thai, so_nguoi_toi_da FROM phong WHERE id = @p FOR UPDATE";
                cmd.Parameters.AddWithValue("@p", phongId);
                await using var reader = await cmd.ExecuteReaderAsync();
                if (!await reader.ReadAsync()) throw new NotFoundOrDeniedException();
                if (reader.GetString(0) != "Trong")
                    throw new BusinessRuleException("Phòng không còn trống để đặt lịch xem.");
                if (soNguoi < 1 || soNguoi > reader.GetInt32(1))
                    throw new ValidationException("Số người phải từ 1 đến sức chứa phòng.");
            }

            await using (var reserved = conn.CreateCommand())
            {
                reserved.Transaction = tx;
                reserved.CommandText = @"SELECT COUNT(*) FROM hop_dong WHERE phong_id=@p AND trang_thai IN ('ChoNhanPhong','HieuLuc')";
                reserved.Parameters.AddWithValue("@p", phongId);
                if (Convert.ToInt32(await reserved.ExecuteScalarAsync()) > 0)
                    throw new BusinessRuleException("Phòng đã được giữ theo hợp đồng, không thể đặt lịch.");
            }

            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = @"SELECT COUNT(*) FROM dat_lich_xem_phong
                                    WHERE so_dien_thoai = @sdt
                                      AND DATE(tao_luc) = CURDATE()
                                      AND trang_thai = 'ChoDuyet'";
                cmd.Parameters.AddWithValue("@sdt", soDienThoai);
                var pendingCount = Convert.ToInt32(await cmd.ExecuteScalarAsync());
                if (pendingCount >= 3)
                    throw new BusinessRuleException("Mỗi số điện thoại không được quá 3 yêu cầu chờ duyệt trong một ngày.");
            }

            if (email is not null)
            {
                await using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = @"SELECT COUNT(*) FROM dat_lich_xem_phong
                                    WHERE email = @email AND DATE(tao_luc) = CURDATE()";
                cmd.Parameters.AddWithValue("@email", email);
                if (Convert.ToInt32(await cmd.ExecuteScalarAsync()) >= 3)
                    throw new BusinessRuleException("Mỗi email không được quá 3 lịch đặt trong một ngày.");
            }

            int datLichId;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = @"INSERT INTO dat_lich_xem_phong (phong_id, ho_ten, so_dien_thoai, thoi_gian, trang_thai, tai_khoan_id, ma_tra_cuu_hash, email, so_nguoi)
                                    VALUES (@p, @ht, @sdt, @tg, 'ChoDuyet', @owner, @receipt, @email, @count)";
                cmd.Parameters.AddWithValue("@p", phongId);
                cmd.Parameters.AddWithValue("@ht", hoTen);
                cmd.Parameters.AddWithValue("@sdt", soDienThoai);
                cmd.Parameters.AddWithValue("@tg", thoiGian);
                cmd.Parameters.AddWithValue("@owner", (object?)taiKhoanId ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@receipt", (object?)receiptHash ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@email", (object?)email ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@count", soNguoi);
                await cmd.ExecuteNonQueryAsync();
                datLichId = (int)cmd.LastInsertedId;
            }

            int lichKiemTraId;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = @"INSERT INTO lich_kiem_tra (phong_id, dat_lich_id, ho_ten, so_dien_thoai, thoi_gian, trang_thai)
                                    VALUES (@p, @dl, @ht, @sdt, @tg, 'ChoDuyet')";
                cmd.Parameters.AddWithValue("@p", phongId);
                cmd.Parameters.AddWithValue("@dl", datLichId);
                cmd.Parameters.AddWithValue("@ht", hoTen);
                cmd.Parameters.AddWithValue("@sdt", soDienThoai);
                cmd.Parameters.AddWithValue("@tg", thoiGian);
                await cmd.ExecuteNonQueryAsync();
                lichKiemTraId = (int)cmd.LastInsertedId;
            }

            BookingEmailData? mail = null;
            if (email is not null)
            {
                await using var snapshot = conn.CreateCommand();
                snapshot.Transaction = tx;
                snapshot.CommandText = @"SELECT p.so_phong, k.ten_khu_tro, p.gia_thue, k.dia_chi
                    FROM phong p JOIN khu_tro k ON k.id=p.khu_tro_id WHERE p.id=@p";
                snapshot.Parameters.AddWithValue("@p", phongId);
                await using var reader = await snapshot.ExecuteReaderAsync();
                if (await reader.ReadAsync())
                    mail = new(datLichId, email, hoTen, reader.GetString(0), reader.GetString(1),
                        reader.GetDecimal(2), thoiGian, reader.GetString(3));
            }
            await tx.CommitAsync();
            return (datLichId, lichKiemTraId, mail);
        }
        catch (MySqlException ex) when (ex.ErrorCode == MySqlErrorCode.DuplicateKeyEntry)
        {
            await tx.RollbackAsync();
            throw new BusinessRuleException("Lịch hẹn xem phòng này vào cùng khung giờ đã tồn tại.");
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
        finally
        {
            try
            {
                foreach (var lockName in locked.AsEnumerable().Reverse())
                {
                    await using var release = conn.CreateCommand();
                    release.CommandText = "SELECT RELEASE_LOCK(@name)";
                    release.Parameters.AddWithValue("@name", lockName);
                    await release.ExecuteScalarAsync();
                }
            }
            finally
            {
                await conn.DisposeAsync();
            }
        }
    }
}

using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server.Services;

/// <summary>
/// Hồ sơ tạm trú dạng tệp qua TCP: khách sở hữu tệp của mình; chủ trọ xem tất cả;
/// quản lý chỉ xem khách đang thuộc khu được giao.
/// </summary>
public sealed class TamTruFileService
{
    private const int MaxBase64Chars = (TamTruFileRules.MaxFileBytes * 4 / 3) + 16;
    private readonly Database _db;

    public TamTruFileService(Database db) => _db = db;

    public async Task<object> UploadAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.KhachThue) throw new NotFoundOrDeniedException();
        if (AccountService.GetString(data, "tenFile") is not { Length: > 0 } tenFile ||
            AccountService.GetString(data, "noiDungBase64") is not { Length: > 0 } encoded)
            throw new ValidationException("Thiếu tệp cần nộp.");
        if (encoded.Length > MaxBase64Chars) throw new ValidationException("Tệp vượt quá 1,5 MB.");
        byte[] bytes;
        try { bytes = Convert.FromBase64String(encoded); }
        catch (FormatException) { throw new ValidationException("Tệp không hợp lệ."); }
        if (bytes.Length == 0 || bytes.Length > TamTruFileRules.MaxFileBytes)
            throw new ValidationException("Tệp phải có dữ liệu và không vượt quá 1,5 MB.");
        var (loaiFile, duoiFile) = TamTruFileRules.Detect(bytes);
        TamTruFileRules.RequireMatchingExtension(tenFile, duoiFile);
        var safeName = TamTruFileRules.SafeName(tenFile, duoiFile);

        var (conn, tx) = await _db.BeginAsync();
        try
        {
            await using (var profile = conn.CreateCommand())
            {
                profile.Transaction = tx;
                profile.CommandText = "SELECT tai_khoan_id FROM ho_so_khach_thue WHERE tai_khoan_id=@id FOR UPDATE";
                profile.Parameters.AddWithValue("@id", session.TaiKhoanId);
                if (await profile.ExecuteScalarAsync() is null) throw new NotFoundOrDeniedException();
            }
            int count;
            await using (var existing = conn.CreateCommand())
            {
                existing.Transaction = tx;
                existing.CommandText = "SELECT COUNT(*) FROM ho_so_tam_tru_file WHERE tai_khoan_id=@id";
                existing.Parameters.AddWithValue("@id", session.TaiKhoanId);
                count = Convert.ToInt32(await existing.ExecuteScalarAsync());
            }
            if (count >= TamTruFileRules.MaxFilesPerTenant)
                throw new BusinessRuleException($"Chỉ được nộp tối đa {TamTruFileRules.MaxFilesPerTenant} tệp.");
            long id;
            await using (var insert = conn.CreateCommand())
            {
                insert.Transaction = tx;
                insert.CommandText = @"INSERT INTO ho_so_tam_tru_file
                    (tai_khoan_id, ten_file, loai_file, kich_thuoc, noi_dung) VALUES (@id,@ten,@loai,@size,@data)";
                insert.Parameters.AddWithValue("@id", session.TaiKhoanId);
                insert.Parameters.AddWithValue("@ten", safeName);
                insert.Parameters.AddWithValue("@loai", loaiFile);
                insert.Parameters.AddWithValue("@size", bytes.Length);
                insert.Parameters.AddWithValue("@data", bytes);
                await insert.ExecuteNonQueryAsync();
                id = insert.LastInsertedId;
            }
            await using (var flag = conn.CreateCommand())
            {
                flag.Transaction = tx;
                flag.CommandText = "UPDATE ho_so_khach_thue SET da_dang_ky_tam_tru=1, ngay_cap_nhat=NOW() WHERE tai_khoan_id=@id";
                flag.Parameters.AddWithValue("@id", session.TaiKhoanId);
                await flag.ExecuteNonQueryAsync();
            }
            await tx.CommitAsync();
            return new { id, tenFile = safeName, loaiFile, kichThuoc = bytes.Length, soTep = count + 1 };
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
        finally { await conn.CloseAsync(); }
    }

    public async Task<object> ListAsync(SessionInfo session, JsonElement data)
    {
        var target = await TargetAsync(session, data);
        var rows = await _db.QueryAsync(
            @"SELECT id, ten_file, loai_file, kich_thuoc, ngay_tao FROM ho_so_tam_tru_file
              WHERE tai_khoan_id=@id ORDER BY id", new { id = target });
        return rows.Select(row => new
        {
            id = Convert.ToInt64(row["id"]),
            tenFile = (string)row["ten_file"]!,
            loaiFile = (string)row["loai_file"]!,
            kichThuoc = Convert.ToInt32(row["kich_thuoc"]),
            ngayTao = Convert.ToDateTime(row["ngay_tao"]).ToString("yyyy-MM-dd HH:mm:ss"),
        }).ToArray();
    }

    public async Task<object> DownloadAsync(SessionInfo session, JsonElement data)
    {
        var fileId = RequireLong(data, "fileId");
        var rows = await _db.QueryAsync(
            @"SELECT f.id, f.tai_khoan_id, f.ten_file, f.loai_file, f.kich_thuoc, f.noi_dung,
                     p.khu_tro_id
              FROM ho_so_tam_tru_file f
              JOIN ho_so_khach_thue hs ON hs.tai_khoan_id=f.tai_khoan_id
              LEFT JOIN phong p ON p.id=hs.phong_id
              WHERE f.id=@id", new { id = fileId });
        var row = rows.SingleOrDefault() ?? throw new NotFoundOrDeniedException();
        var ownerId = Convert.ToInt32(row["tai_khoan_id"]);
        if (session.VaiTro == VaiTroNguoiDung.KhachThue && ownerId != session.TaiKhoanId)
            throw new NotFoundOrDeniedException();
        if (session.VaiTro == VaiTroNguoiDung.QuanLy &&
            (row["khu_tro_id"] is null or DBNull || Convert.ToInt32(row["khu_tro_id"]) != session.KhuTroId))
            throw new NotFoundOrDeniedException();
        if (session.VaiTro is not (VaiTroNguoiDung.KhachThue or VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        return new
        {
            id = Convert.ToInt64(row["id"]),
            tenFile = (string)row["ten_file"]!,
            loaiFile = (string)row["loai_file"]!,
            kichThuoc = Convert.ToInt32(row["kich_thuoc"]),
            noiDungBase64 = Convert.ToBase64String((byte[])row["noi_dung"]!),
        };
    }

    public async Task<object> DeleteAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.KhachThue) throw new NotFoundOrDeniedException();
        var fileId = RequireLong(data, "fileId");
        var (conn, tx) = await _db.BeginAsync();
        try
        {
            await using (var profile = conn.CreateCommand())
            {
                profile.Transaction = tx;
                profile.CommandText = "SELECT tai_khoan_id FROM ho_so_khach_thue WHERE tai_khoan_id=@id FOR UPDATE";
                profile.Parameters.AddWithValue("@id", session.TaiKhoanId);
                if (await profile.ExecuteScalarAsync() is null) throw new NotFoundOrDeniedException();
            }
            int deleted;
            await using (var delete = conn.CreateCommand())
            {
                delete.Transaction = tx;
                delete.CommandText = "DELETE FROM ho_so_tam_tru_file WHERE id=@fid AND tai_khoan_id=@id";
                delete.Parameters.AddWithValue("@fid", fileId);
                delete.Parameters.AddWithValue("@id", session.TaiKhoanId);
                deleted = await delete.ExecuteNonQueryAsync();
            }
            if (deleted == 0) throw new NotFoundOrDeniedException();
            int remaining;
            await using (var count = conn.CreateCommand())
            {
                count.Transaction = tx;
                count.CommandText = "SELECT COUNT(*) FROM ho_so_tam_tru_file WHERE tai_khoan_id=@id";
                count.Parameters.AddWithValue("@id", session.TaiKhoanId);
                remaining = Convert.ToInt32(await count.ExecuteScalarAsync());
            }
            await using (var flag = conn.CreateCommand())
            {
                flag.Transaction = tx;
                flag.CommandText = "UPDATE ho_so_khach_thue SET da_dang_ky_tam_tru=@v, ngay_cap_nhat=NOW() WHERE tai_khoan_id=@id";
                flag.Parameters.AddWithValue("@v", remaining == 0 ? 0 : 1);
                flag.Parameters.AddWithValue("@id", session.TaiKhoanId);
                await flag.ExecuteNonQueryAsync();
            }
            await tx.CommitAsync();
            return new { ok = true, soTep = remaining, daDangKyTamTru = remaining > 0 };
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
        finally { await conn.CloseAsync(); }
    }

    private async Task<int> TargetAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro == VaiTroNguoiDung.KhachThue) return session.TaiKhoanId;
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy))
            throw new NotFoundOrDeniedException();
        var target = AccountService.GetOptionalInt(data, "taiKhoanId") ?? throw new NotFoundOrDeniedException();
        if (session.VaiTro == VaiTroNguoiDung.QuanLy)
        {
            var rows = await _db.QueryAsync(
                @"SELECT p.khu_tro_id FROM ho_so_khach_thue hs LEFT JOIN phong p ON p.id=hs.phong_id
                  WHERE hs.tai_khoan_id=@id", new { id = target });
            var row = rows.SingleOrDefault() ?? throw new NotFoundOrDeniedException();
            if (row["khu_tro_id"] is null or DBNull || Convert.ToInt32(row["khu_tro_id"]) != session.KhuTroId)
                throw new NotFoundOrDeniedException();
        }
        return target;
    }

    private static long RequireLong(JsonElement data, string name)
    {
        if (!data.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.Number || !value.TryGetInt64(out var number) || number <= 0)
            throw new ValidationException("Thiếu mã tệp.");
        return number;
    }
}

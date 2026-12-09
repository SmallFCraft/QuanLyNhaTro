using MySqlConnector;
using QuanLyTro.Server.Data;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Repositories;

public sealed class SiteRepository
{
    private readonly Database _db;
    public SiteRepository(Database db) => _db = db;

    public Task<List<Dictionary<string, object?>>> ListAsync() =>
        _db.QueryAsync("SELECT * FROM khu_tro ORDER BY id");

    public Task<int> CountRoomsAsync(int khuTroId) =>
        _db.ScalarT<int>("SELECT COUNT(*) FROM phong WHERE khu_tro_id = @k", new { k = khuTroId });

    public Task<int> InsertKhuAsync(string ten, string diaChi, int? qlId) =>
        _db.ExecuteAsync(
            "INSERT INTO khu_tro (ten_khu_tro, dia_chi, quan_ly_tai_khoan_id) VALUES (@t, @d, @q)",
            new { t = ten, d = diaChi, q = qlId });

    public Task<int> UpdateKhuAsync(int id, string ten, string diaChi) =>
        _db.ExecuteAsync(
            "UPDATE khu_tro SET ten_khu_tro = @t, dia_chi = @d, ngay_cap_nhat = NOW() WHERE id = @id",
            new { t = ten, d = diaChi, id });

    public Task<int> SuspendAsync(int id) =>
        _db.ExecuteAsync(
            "UPDATE khu_tro SET bi_ngung_hoat_dong = 1, ngay_cap_nhat = NOW() WHERE id = @id", new { id });

    public Task<int> DeleteKhuAsync(int id) =>
        _db.ExecuteAsync("DELETE FROM khu_tro WHERE id = @id", new { id });

    public async Task AssignManagerAsync(int khuTroId, int quanLyTaiKhoanId)
    {
        var (conn, tx) = await _db.BeginAsync();
        await using (conn)
        await using (tx)
        await using (var cmd = conn.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.Parameters.AddWithValue("@k", khuTroId);
            cmd.Parameters.AddWithValue("@q", quanLyTaiKhoanId);

            cmd.CommandText = "SELECT id FROM tai_khoan WHERE id = @q AND vai_tro = 'QuanLy' FOR UPDATE";
            if (await cmd.ExecuteScalarAsync() is null) throw new NotFoundOrDeniedException();
            if (!await SyncManagerSiteAsync(conn, tx, quanLyTaiKhoanId, khuTroId))
                throw new NotFoundOrDeniedException();

            cmd.CommandText = "UPDATE tai_khoan SET khu_tro_id = @k, ngay_cap_nhat = NOW() WHERE id = @q";
            await cmd.ExecuteNonQueryAsync();
            await tx.CommitAsync();
        }
    }

    // Both callers lock the account before changing either side of its assignment.
    internal static async Task<bool> SyncManagerSiteAsync(MySqlConnection conn, MySqlTransaction tx, int managerId, int? siteId)
    {
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.Parameters.AddWithValue("@q", managerId);
        cmd.Parameters.AddWithValue("@k", (object?)siteId ?? DBNull.Value);
        if (siteId is not null)
        {
            cmd.CommandText = "SELECT id FROM khu_tro WHERE id = @k FOR UPDATE";
            if (await cmd.ExecuteScalarAsync() is null) return false;
            cmd.CommandText = @"UPDATE tai_khoan SET khu_tro_id = NULL, ngay_cap_nhat = NOW()
                                WHERE khu_tro_id = @k AND id <> @q";
            await cmd.ExecuteNonQueryAsync();
        }

        cmd.CommandText = @"UPDATE khu_tro SET quan_ly_tai_khoan_id = NULL, ngay_cap_nhat = NOW()
                            WHERE quan_ly_tai_khoan_id = @q AND (@k IS NULL OR id <> @k)";
        await cmd.ExecuteNonQueryAsync();

        if (siteId is not null)
        {
            cmd.CommandText = "UPDATE khu_tro SET quan_ly_tai_khoan_id = @q, ngay_cap_nhat = NOW() WHERE id = @k";
            await cmd.ExecuteNonQueryAsync();
        }
        return true;
    }

    public Task<int> GrantDelegationAsync(int siteId, int managerId, int ownerId, string reference, DateOnly start, DateOnly end) =>
        _db.ExecuteAsync(@"INSERT INTO khu_tro_uy_quyen
            (khu_tro_id, quan_ly_tai_khoan_id, nguoi_cap_tai_khoan_id, so_van_ban, ngay_bat_dau, ngay_ket_thuc)
            SELECT k.id, q.id, @owner, @reference, @start, @end
            FROM khu_tro k JOIN tai_khoan q ON q.id=k.quan_ly_tai_khoan_id AND q.khu_tro_id=k.id
            WHERE k.id=@site AND q.id=@manager AND q.vai_tro='QuanLy' AND q.bi_khoa=0 AND k.bi_ngung_hoat_dong=0",
            new { site = siteId, manager = managerId, owner = ownerId, reference, start, end });

    public Task<int> RevokeDelegationAsync(int siteId, int managerId) =>
        _db.ExecuteAsync(@"UPDATE khu_tro_uy_quyen SET trang_thai='ThuHoi', ngay_cap_nhat=NOW()
            WHERE khu_tro_id=@site AND quan_ly_tai_khoan_id=@manager AND trang_thai='HieuLuc'",
            new { site = siteId, manager = managerId });

    public async Task<bool> HasDelegationAsync(int siteId, int managerId) =>
        await _db.ScalarT<int>(@"SELECT COUNT(*) FROM khu_tro_uy_quyen u
            JOIN khu_tro k ON k.id=u.khu_tro_id AND k.quan_ly_tai_khoan_id=u.quan_ly_tai_khoan_id
            JOIN tai_khoan q ON q.id=u.quan_ly_tai_khoan_id AND q.khu_tro_id=k.id
            JOIN tai_khoan c ON c.id=u.nguoi_cap_tai_khoan_id AND c.vai_tro='ChuTro' AND c.bi_khoa=0
            WHERE k.id=@site AND q.id=@manager AND q.vai_tro='QuanLy' AND q.bi_khoa=0
              AND k.bi_ngung_hoat_dong=0 AND u.trang_thai='HieuLuc'
              AND CURDATE() BETWEEN u.ngay_bat_dau AND u.ngay_ket_thuc",
            new { site = siteId, manager = managerId }) > 0;

    public Task<int?> TryQuanLyAccountIdByTenDangNhapAsync(string tenDangNhap) =>
        _db.ScalarT<int?>(
            "SELECT id FROM tai_khoan WHERE ten_dang_nhap = @u AND vai_tro = 'QuanLy'",
            new { u = tenDangNhap });
}

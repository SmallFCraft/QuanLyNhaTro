using MySqlConnector;
using QuanLyTro.Server.Data;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Repositories;

public sealed class DienNuocRepository
{
    private readonly Database _db;
    public DienNuocRepository(Database db) => _db = db;
    public Database Db => _db;

    public Task<int> DemHoaDonByKyAsync(int phongId, string kyCuoc) => _db.ScalarT<int>(
        "SELECT COUNT(*) FROM hoa_don WHERE phong_id = @p AND ky_cuoc = @ky", new { p = phongId, ky = kyCuoc });

    // Cả ghi chỉ số lẫn lập hóa đơn khóa cùng phòng, kể cả khi kỳ chưa có bản ghi.
    internal static async Task<Dictionary<string, object?>> LockPhongAsync(MySqlConnection conn, MySqlTransaction tx, int phongId)
    {
        var row = await ReadAsync(conn, tx, "SELECT khu_tro_id, gia_thue FROM phong WHERE id=@p FOR UPDATE", phongId, "");
        return row ?? throw new NotFoundOrDeniedException();
    }

    internal static async Task<bool> CoHoaDonAsync(MySqlConnection conn, MySqlTransaction tx, int phongId, string kyCuoc)
    {
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "SELECT COUNT(*) FROM hoa_don WHERE phong_id=@p AND ky_cuoc=@ky";
        cmd.Parameters.AddWithValue("@p", phongId);
        cmd.Parameters.AddWithValue("@ky", kyCuoc);
        return Convert.ToInt32(await cmd.ExecuteScalarAsync()) > 0;
    }

    public async Task UpsertAsync(int phongId, string kyCuoc, int dienCu, int dienMoi,
        long giaDien, int nuocCu, int nuocMoi, long giaNuoc, string hinhThucNuoc, int? soNguoiNuoc)
    {
        var (conn, tx) = await _db.BeginAsync();
        await using (conn)
        await using (tx)
        {
            await LockPhongAsync(conn, tx, phongId);
            if (await CoHoaDonAsync(conn, tx, phongId, kyCuoc))
                throw new BusinessRuleException("Kỳ này đã có hóa đơn — không thể sửa chỉ số.");
            await UpsertAsync(conn, tx, phongId, kyCuoc, dienCu, dienMoi, giaDien, nuocCu, nuocMoi, giaNuoc, hinhThucNuoc, soNguoiNuoc);
            await tx.CommitAsync();
        }
    }

    internal static async Task UpsertAsync(MySqlConnection conn, MySqlTransaction tx, int phongId, string kyCuoc,
        int dienCu, int dienMoi, long giaDien, int nuocCu, int nuocMoi, long giaNuoc, string hinhThucNuoc, int? soNguoiNuoc)
    {
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = @"INSERT INTO chi_so_dien_nuoc
            (phong_id,ky_cuoc,dien_cu,dien_moi,nuoc_cu,nuoc_moi,gia_dien,gia_nuoc,hinh_thuc_nuoc,so_nguoi_nuoc)
            VALUES (@p,@ky,@dc,@dm,@nc,@nm,@gd,@gn,@htn,@ng)
            ON DUPLICATE KEY UPDATE dien_cu=VALUES(dien_cu),dien_moi=VALUES(dien_moi),
                nuoc_cu=VALUES(nuoc_cu),nuoc_moi=VALUES(nuoc_moi),gia_dien=VALUES(gia_dien),
                gia_nuoc=VALUES(gia_nuoc),hinh_thuc_nuoc=VALUES(hinh_thuc_nuoc),so_nguoi_nuoc=VALUES(so_nguoi_nuoc),ngay_ghi=NOW()";
        cmd.Parameters.AddWithValue("@p", phongId);
        cmd.Parameters.AddWithValue("@ky", kyCuoc);
        cmd.Parameters.AddWithValue("@dc", dienCu);
        cmd.Parameters.AddWithValue("@dm", dienMoi);
        cmd.Parameters.AddWithValue("@nc", nuocCu);
        cmd.Parameters.AddWithValue("@nm", nuocMoi);
        cmd.Parameters.AddWithValue("@gd", giaDien);
        cmd.Parameters.AddWithValue("@gn", giaNuoc);
        cmd.Parameters.AddWithValue("@htn", hinhThucNuoc);
        cmd.Parameters.AddWithValue("@ng", (object?)soNguoiNuoc ?? DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    private const string Columns = "phong_id,ky_cuoc,dien_cu,dien_moi,nuoc_cu,nuoc_moi,gia_dien,gia_nuoc,hinh_thuc_nuoc,so_nguoi_nuoc";
    private const string PreviousSql = "SELECT " + Columns + " FROM chi_so_dien_nuoc WHERE phong_id=@p AND ky_cuoc<@ky ORDER BY ky_cuoc DESC LIMIT 1";
    private const string CurrentSql = "SELECT " + Columns + " FROM chi_so_dien_nuoc WHERE phong_id=@p AND ky_cuoc=@ky";

    public async Task<Dictionary<string, object?>?> LatestBeforeAsync(int phongId, string kyCuoc) =>
        (await _db.QueryAsync(PreviousSql, new { p = phongId, ky = kyCuoc })).SingleOrDefault();
    public async Task<Dictionary<string, object?>?> ByKyAsync(int phongId, string kyCuoc) =>
        (await _db.QueryAsync(CurrentSql, new { p = phongId, ky = kyCuoc })).SingleOrDefault();

    internal static Task<Dictionary<string, object?>?> LatestBeforeAsync(MySqlConnection conn, MySqlTransaction tx, int phongId, string kyCuoc) =>
        ReadAsync(conn, tx, PreviousSql, phongId, kyCuoc);
    internal static Task<Dictionary<string, object?>?> ByKyAsync(MySqlConnection conn, MySqlTransaction tx, int phongId, string kyCuoc) =>
        ReadAsync(conn, tx, CurrentSql, phongId, kyCuoc);

    private static async Task<Dictionary<string, object?>?> ReadAsync(MySqlConnection conn, MySqlTransaction tx, string sql, int phongId, string kyCuoc)
    {
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("@p", phongId);
        cmd.Parameters.AddWithValue("@ky", kyCuoc);
        await using var reader = await cmd.ExecuteReaderAsync();
        if (!await reader.ReadAsync()) return null;
        var row = new Dictionary<string, object?>();
        for (var i = 0; i < reader.FieldCount; i++)
            row[reader.GetName(i)] = reader.IsDBNull(i) ? null : reader.GetValue(i);
        return row;
    }
}

using QuanLyTro.Server.Data;

namespace QuanLyTro.Server.Repositories;

/// <summary>
/// Truy vấn bảng su_co. Sắp xếp: KhanCap trước, rồi theo tao_luc giảm dần.
/// </summary>
public sealed class SuCoRepository
{
    private readonly Database _db;
    public SuCoRepository(Database db) => _db = db;

    private const string OrderBy =
        @"ORDER BY FIELD(sc.muc_do,'KhanCap','Cao','TrungBinh','Thap'), sc.tao_luc DESC, sc.id DESC";

    public Task<int> InsertAsync(int phongId, int nguoiBaoCaoId, string mucDo, string moTa, bool requireAssignment) =>
        _db.ExecuteAsync(
            @"INSERT INTO su_co (phong_id, nguoi_bao_cao_id, muc_do, mo_ta)
              SELECT @p, @nb, @md, @mt
              WHERE @requireAssignment = 0 OR EXISTS (
                  SELECT 1 FROM lich_kiem_tra
                  WHERE phong_id = @p AND nhan_vien_id = @nb
                    AND trang_thai IN ('DaDuyet','DangLam','HoanThanh')
              )",
            new { p = phongId, nb = nguoiBaoCaoId, md = mucDo, mt = moTa, requireAssignment });

    public Task<List<Dictionary<string, object?>>> LayTheoKhuAsync(int? khuTroId, int? nguoiBaoCaoId, int? nhanVienId = null) =>
        _db.QueryAsync(
            $@"SELECT sc.*, p.so_phong, p.khu_tro_id, khu.ten_khu_tro,
                      tk.ho_ten AS ten_nguoi_bao,
                      EXISTS (SELECT 1 FROM lich_kiem_tra l
                              WHERE l.phong_id = sc.phong_id AND l.nhan_vien_id = @nv
                                AND l.trang_thai IN ('DaDuyet','DangLam','HoanThanh')) AS duoc_phan_cong
               FROM su_co sc
               JOIN phong p ON p.id = sc.phong_id
               JOIN khu_tro khu ON khu.id = p.khu_tro_id
               JOIN tai_khoan tk ON tk.id = sc.nguoi_bao_cao_id
               WHERE (@khu IS NULL OR p.khu_tro_id = @khu)
                 AND (@nb IS NULL OR sc.nguoi_bao_cao_id = @nb)
                 AND (@nv IS NULL OR sc.nguoi_bao_cao_id = @nv OR EXISTS (
                     SELECT 1 FROM lich_kiem_tra l
                     WHERE l.phong_id = sc.phong_id AND l.nhan_vien_id = @nv
                       AND l.trang_thai IN ('DaDuyet','DangLam','HoanThanh')))
               {OrderBy}",
            new { khu = khuTroId, nb = nguoiBaoCaoId, nv = nhanVienId });

    public Task<Dictionary<string, object?>?> GetByIdAsync(int id) =>
        _db.QueryAsync(
                @"SELECT sc.*, p.khu_tro_id, p.so_phong
                  FROM su_co sc JOIN phong p ON p.id = sc.phong_id
                  WHERE sc.id = @id",
                new { id })
           .ContinueWith(t => (Dictionary<string, object?>?)t.Result.SingleOrDefault());

    public Task<int> CapNhatTrangThaiAsync(int id, string trangThai, string? ketQua, int? nhanVienId = null)
    {
        return _db.ExecuteAsync(
            @"UPDATE su_co SET trang_thai = @tt, ket_qua = COALESCE(@kq, ket_qua),
               xu_ly_xong_luc = CASE WHEN @tt = 'DaXuLy' THEN NOW() ELSE NULL END
               WHERE id = @id
                 AND ((trang_thai = 'Moi' AND @tt = 'DangXuLy')
                   OR (trang_thai = 'DangXuLy' AND @tt = 'DaXuLy'))
                 AND (@nv IS NULL OR (su_co.muc_do <> 'KhanCap' AND EXISTS (
                   SELECT 1 FROM lich_kiem_tra l
                   WHERE l.phong_id = su_co.phong_id AND l.nhan_vien_id = @nv
                     AND l.trang_thai IN ('DaDuyet','DangLam','HoanThanh'))))",
            new { tt = trangThai, kq = (object?)ketQua ?? DBNull.Value, id, nv = nhanVienId });
    }

    public Task<int?> GetPhongIdAsync(int suCoId) =>
        _db.ScalarT<int?>("SELECT phong_id FROM su_co WHERE id = @id", new { id = suCoId });
}

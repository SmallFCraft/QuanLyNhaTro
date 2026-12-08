using MySqlConnector;
using QuanLyTro.Server.Data;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Repositories;

/// <summary>Truy cập dữ liệu hợp đồng, mã nhận phòng QR/PIN, phụ lục (M3).</summary>
public sealed class HopDongRepository
{
    private readonly Database _db;
    public HopDongRepository(Database db) => _db = db;
    public Database Db => _db;

    public Task<int> ScalarCountAsync(string sql, object param) => _db.ScalarT<int>(sql, param);

    public Task<bool> ExistsInScopeAsync(int hopDongId, int? khuTroId) =>
        _db.ScalarT<int>(@"SELECT COUNT(*) FROM hop_dong h JOIN phong p ON p.id=h.phong_id
                          WHERE h.id=@id AND (@k IS NULL OR p.khu_tro_id=@k)",
            new { id = hopDongId, k = (object?)khuTroId ?? DBNull.Value }).ContinueWith(t => t.Result > 0);

    public Task<Dictionary<string, object?>?> ByIdAsync(int hopDongId) =>
        _db.QueryAsync(
            @"SELECT hd.*, p.so_phong, p.khu_tro_id, tk.ho_ten AS ten_nguoi_dai_dien, hs.cccd
              FROM hop_dong hd
              JOIN phong p ON p.id = hd.phong_id
              JOIN tai_khoan tk ON tk.id = hd.nguoi_dai_dien_id
              LEFT JOIN ho_so_khach_thue hs ON hs.tai_khoan_id = tk.id
              WHERE hd.id = @id", new { id = hopDongId })
            .ContinueWith(t => (Dictionary<string, object?>?)t.Result.SingleOrDefault());

    public Task<List<Dictionary<string, object?>>> GetAllAsync(int? khuTroId) =>
        _db.QueryAsync(
            @"SELECT hd.id, hd.phong_id, hd.nguoi_dai_dien_id, hd.ngay_bat_dau, hd.ngay_ket_thuc,
                     hd.gia_thue, hd.tien_coc, hd.trang_thai, hd.ghi_chu, hd.so_nguoi,
                     p.so_phong, p.khu_tro_id, tk.ho_ten AS ten_nguoi_dai_dien
              FROM hop_dong hd
              JOIN phong p ON p.id = hd.phong_id
              JOIN tai_khoan tk ON tk.id = hd.nguoi_dai_dien_id
              WHERE (@k IS NULL OR p.khu_tro_id = @k)
              ORDER BY hd.id DESC", new { k = khuTroId ?? (object)DBNull.Value });

    public Task<List<Dictionary<string, object?>>> PhuLucByHopDongAsync(int hopDongId) =>
        _db.QueryAsync(
            @"SELECT id, hop_dong_id, loai, noi_dung, ngay_ap_dung, trang_thai
              FROM phu_luc_hop_dong WHERE hop_dong_id = @id ORDER BY id", new { id = hopDongId });

    public Task<int> ThemPhuLucAsync(int hopDongId, string loai, string noiDung, DateOnly? ngayApDung) =>
        _db.ExecuteAsync(
            @"INSERT INTO phu_luc_hop_dong (hop_dong_id, loai, noi_dung, ngay_ap_dung, trang_thai)
              VALUES (@h, @l, @n, @d, 'HieuLuc')",
            new { h = hopDongId, l = loai, n = noiDung, d = ngayApDung });

    public Task<int> DemNguoiOCungAsync(int hopDongId) =>
        _db.ScalarT<int>(@"SELECT COUNT(*) FROM phu_luc_hop_dong
            WHERE hop_dong_id=@h AND loai='ThemNguoi' AND trang_thai='HieuLuc'", new { h = hopDongId });

    public async Task ThayTheNguoiOCungAsync(int hopDongId, IReadOnlyList<string> noiDung)
    {
        var (conn, tx) = await _db.BeginAsync();
        try
        {
            await using (var deactivate = conn.CreateCommand())
            {
                deactivate.Transaction = tx;
                // Schema chỉ cho phép trạng thái Nhap/HieuLuc; chuyển phụ lục cũ về Nhap để giữ lịch sử.
                deactivate.CommandText = @"UPDATE phu_luc_hop_dong SET trang_thai='Nhap'
                    WHERE hop_dong_id=@h AND loai='ThemNguoi' AND trang_thai='HieuLuc'";
                deactivate.Parameters.AddWithValue("@h", hopDongId);
                await deactivate.ExecuteNonQueryAsync();
            }
            foreach (var item in noiDung)
            {
                await using var insert = conn.CreateCommand();
                insert.Transaction = tx;
                insert.CommandText = @"INSERT INTO phu_luc_hop_dong
                    (hop_dong_id, loai, noi_dung, trang_thai)
                    VALUES (@h, 'ThemNguoi', @n, 'HieuLuc')";
                insert.Parameters.AddWithValue("@h", hopDongId);
                insert.Parameters.AddWithValue("@n", item);
                await insert.ExecuteNonQueryAsync();
            }
            await tx.CommitAsync();
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
        finally { await conn.CloseAsync(); }
    }

    public async Task<int> TaoDieuKhoanAsync(int hopDongId, string noiDung, int nguoiGuiId, DateTime hanPhanHoi)
    {
        var (conn, tx) = await _db.BeginAsync();
        await using var connection = conn;
        await using var transaction = tx;
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.Parameters.AddWithValue("@h", hopDongId);
        cmd.CommandText = "SELECT trang_thai FROM hop_dong WHERE id=@h FOR UPDATE";
        if (await cmd.ExecuteScalarAsync() as string != "ChoNhanPhong")
            throw new BusinessRuleException("Chỉ sửa được điều khoản khi hợp đồng đang chờ nhận phòng.");
        cmd.CommandText = "UPDATE ma_nhan_phong SET da_su_dung=1,ma_pin_hash=NULL,ma_qr_token_hash=NULL,het_han=NULL WHERE hop_dong_id=@h AND da_su_dung=0";
        await cmd.ExecuteNonQueryAsync();
        cmd.CommandText = @"INSERT INTO hop_dong_dieu_khoan (hop_dong_id, phien_ban, noi_dung, nguoi_gui_id, han_phan_hoi)
            SELECT @h, COALESCE(MAX(phien_ban),0)+1, @n, @g, @han FROM hop_dong_dieu_khoan WHERE hop_dong_id=@h";
        cmd.Parameters.AddWithValue("@n", noiDung);
        cmd.Parameters.AddWithValue("@g", nguoiGuiId);
        cmd.Parameters.AddWithValue("@han", hanPhanHoi);
        await cmd.ExecuteNonQueryAsync();
        var id = (int)cmd.LastInsertedId;
        await tx.CommitAsync();
        return id;
    }

    public Task<List<Dictionary<string, object?>>> DieuKhoanAsync(int hopDongId) =>
        _db.QueryAsync("SELECT * FROM hop_dong_dieu_khoan WHERE hop_dong_id=@h ORDER BY phien_ban DESC LIMIT 1", new { h = hopDongId });

    public Task<int> PhanHoiDieuKhoanAsync(int hopDongId, int tenantId, int version, string response) =>
        _db.ExecuteAsync(@"UPDATE hop_dong_dieu_khoan d JOIN hop_dong h ON h.id=d.hop_dong_id
            SET d.phan_hoi=@r, d.phan_hoi_boi=@who, d.phan_hoi_luc=NOW()
            WHERE d.hop_dong_id=@h AND d.phien_ban=@v AND d.phan_hoi IS NULL
              AND d.han_phan_hoi>=NOW() AND h.nguoi_dai_dien_id=@who AND h.trang_thai='ChoNhanPhong'",
            new { h = hopDongId, who = tenantId, v = version, r = response });

    public Task<int> VoHieuMaAsync(int hopDongId) =>
        _db.ExecuteAsync("UPDATE ma_nhan_phong SET da_su_dung=1,ma_pin_hash=NULL,ma_qr_token_hash=NULL,het_han=NULL WHERE hop_dong_id=@h AND da_su_dung=0", new { h = hopDongId });

    public Task<int> GhiNhanCocAsync(int hopDongId, decimal amount, int by) =>
        _db.ExecuteAsync(@"INSERT INTO hop_dong_tien_coc (hop_dong_id,so_tien,ghi_nhan_boi) VALUES (@h,@s,@by)
            ON DUPLICATE KEY UPDATE so_tien=VALUES(so_tien),ghi_nhan_boi=VALUES(ghi_nhan_boi),ghi_nhan_luc=NOW()",
            new { h = hopDongId, s = amount, by });

    public Task<Dictionary<string, object?>?> HopDongCuaKhachAsync(int hopDongId, int tenantId) =>
        _db.QueryAsync(@"SELECT h.id, h.tien_coc, d.phien_ban, d.noi_dung, d.han_phan_hoi, d.phan_hoi
            FROM hop_dong h LEFT JOIN hop_dong_dieu_khoan d ON d.hop_dong_id=h.id
            AND d.phien_ban=(SELECT MAX(x.phien_ban) FROM hop_dong_dieu_khoan x WHERE x.hop_dong_id=h.id)
            WHERE h.id=@h AND h.nguoi_dai_dien_id=@who AND h.trang_thai='ChoNhanPhong'", new { h = hopDongId, who = tenantId })
            .ContinueWith(t => t.Result.SingleOrDefault());

    public Task<bool> CocDaDuAsync(int hopDongId, decimal required) => required <= 0 ? Task.FromResult(true) :
        _db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong_tien_coc WHERE hop_dong_id=@h AND so_tien>=@s", new { h = hopDongId, s = required })
            .ContinueWith(t => t.Result > 0);

    public Task<bool> DaDongYPhienBanAsync(int hopDongId) =>
        _db.ScalarT<int>(@"SELECT COUNT(*) FROM hop_dong_dieu_khoan
            WHERE hop_dong_id=@h AND phan_hoi='DongY' AND phien_ban=(SELECT MAX(x.phien_ban) FROM hop_dong_dieu_khoan x WHERE x.hop_dong_id=@h)
              AND han_phan_hoi>=NOW()", new { h = hopDongId }).ContinueWith(t => t.Result > 0);

    /// <summary>Tạo hợp đồng + mã nhận phòng PIN trong 1 transaction, nguyên tử.</summary>
    public async Task<(int HopDongId, string? Pin)> TaoHopDongAsync(
        int phongId, int nguoiDaiDienId, DateOnly ngayBatDau, DateOnly ngayKetThuc,
        decimal giaThue, decimal tienCoc, string trangThai, string? ghiChu, DateOnly hetHanMa, int nguoiThucHienId, int? datLichId = null, int soNguoi = 1)
    {
        var (conn, tx) = await _db.BeginAsync();
        try
        {
            string roomStatus;
            int capacity;
            int? currentRoom;
            await using (var room = conn.CreateCommand())
            {
                room.Transaction = tx;
                room.CommandText = "SELECT trang_thai, so_nguoi_toi_da FROM phong WHERE id=@p FOR UPDATE";
                room.Parameters.AddWithValue("@p", phongId);
                await using var reader = await room.ExecuteReaderAsync();
                if (!await reader.ReadAsync()) throw new NotFoundOrDeniedException();
                roomStatus = reader.GetString(0);
                capacity = reader.GetInt32(1);
                await reader.CloseAsync();
            }
            if (soNguoi < 1 || soNguoi > capacity)
                throw new ValidationException("Số người phải từ 1 đến sức chứa phòng.");
            await using (var open = conn.CreateCommand())
            {
                open.Transaction = tx;
                open.CommandText = "SELECT COUNT(*) FROM hop_dong WHERE phong_id=@p AND trang_thai IN ('ChoNhanPhong','HieuLuc')";
                open.Parameters.AddWithValue("@p", phongId);
                if (Convert.ToInt32(await open.ExecuteScalarAsync()) > 0)
                    throw new BusinessRuleException("Phòng đang có hợp đồng chưa kết thúc, không thể lập hợp đồng mới.");
            }
            await using (var tenant = conn.CreateCommand())
            {
                tenant.Transaction = tx;
                tenant.CommandText = "SELECT phong_id FROM ho_so_khach_thue WHERE tai_khoan_id=@t FOR UPDATE";
                tenant.Parameters.AddWithValue("@t", nguoiDaiDienId);
                var raw = await tenant.ExecuteScalarAsync();
                currentRoom = raw is null or DBNull ? null : Convert.ToInt32(raw);
                if (raw is null) throw new NotFoundOrDeniedException();
            }
            if (trangThai == "ChoNhanPhong")
            {
                if (roomStatus != "Trong" || currentRoom is not null)
                    throw new BusinessRuleException("Khách phải chưa có phòng và phòng phải còn trống.");
                await using var booking = conn.CreateCommand();
                booking.Transaction = tx;
                booking.CommandText = @"SELECT d.id, d.so_nguoi FROM dat_lich_xem_phong d
                    JOIN lich_kiem_tra l ON l.dat_lich_id=d.id
                    JOIN tai_khoan t ON t.id=d.tai_khoan_id
                    WHERE d.id=@id AND d.phong_id=@p AND d.tai_khoan_id=@who
                      AND d.xac_nhan_boi IS NOT NULL AND d.chuyen_thue_luc IS NOT NULL
                      AND l.trang_thai IN ('DaDuyet','DangLam','HoanThanh')
                      AND t.bi_khoa=0 AND t.vai_tro='KhachThue' FOR UPDATE";
                booking.Parameters.AddWithValue("@id", (object?)datLichId ?? DBNull.Value);
                booking.Parameters.AddWithValue("@p", phongId);
                booking.Parameters.AddWithValue("@who", nguoiDaiDienId);
                await using var bookingReader = await booking.ExecuteReaderAsync();
                if (!await bookingReader.ReadAsync())
                    throw new BusinessRuleException("Cần lịch đã chuyển thuê và quản lý xác nhận CCCD đúng tài khoản trước khi lập hợp đồng.");
                var soNguoiDatLich = bookingReader.GetInt32(1);
                await bookingReader.CloseAsync();
                if (soNguoiDatLich != soNguoi)
                    throw new BusinessRuleException($"Số người trong hợp đồng ({soNguoi}) phải khớp số người đã đặt lịch ({soNguoiDatLich}).");
                await using var count = conn.CreateCommand();
                count.Transaction = tx;
                count.CommandText = "SELECT COUNT(*) FROM ho_so_khach_thue WHERE phong_id=@p";
                count.Parameters.AddWithValue("@p", phongId);
                if (Convert.ToInt32(await count.ExecuteScalarAsync()) != 0)
                    throw new BusinessRuleException("Phòng không còn trống.");
            }
            else if (trangThai != "HieuLuc" || currentRoom != phongId || roomStatus != "DaThue")
                throw new BusinessRuleException("Khách mới phải nhận phòng bằng QR/PIN; hợp đồng hiệu lực chỉ dành cho người đã cư trú.");
            int hopDongId;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = @"INSERT INTO hop_dong
                    (phong_id, nguoi_dai_dien_id, ngay_bat_dau, ngay_ket_thuc, gia_thue, tien_coc, trang_thai, ghi_chu, dat_lich_id, so_nguoi)
                    VALUES (@p, @n, @bd, @kt, @g, @c, @t, @gc, @booking, @count)";
                cmd.Parameters.AddWithValue("@p", phongId);
                cmd.Parameters.AddWithValue("@n", nguoiDaiDienId);
                cmd.Parameters.AddWithValue("@bd", ngayBatDau.ToDateTime(TimeOnly.MinValue));
                cmd.Parameters.AddWithValue("@kt", ngayKetThuc.ToDateTime(TimeOnly.MinValue));
                cmd.Parameters.AddWithValue("@g", giaThue);
                cmd.Parameters.AddWithValue("@c", tienCoc);
                cmd.Parameters.AddWithValue("@t", trangThai);
                cmd.Parameters.AddWithValue("@gc", (object?)ghiChu ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@booking", (object?)datLichId ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@count", soNguoi);
                await cmd.ExecuteNonQueryAsync();
                hopDongId = (int)cmd.LastInsertedId;
            }
            await tx.CommitAsync();
            return (hopDongId, null);
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
        finally
        {
            await conn.CloseAsync();
        }
    }

    /// <summary>Nhận phòng (BR-19): khóa mã FOR UPDATE, đánh dấu đã dùng, hợp đồng HieuLuc, phòng DaThue,
    /// gán phong_id cho khách đại diện, ghi lich_su_cu_tru — tất cả trong 1 transaction. Trả về null khi mã sai/hết hạn/đã dùng.</summary>
    public async Task<Dictionary<string, object?>?> NhanPhongAsync(string tokenOrPin, int nguoiThucHienId)
    {
        var (conn, tx) = await _db.BeginAsync();
        try
        {
            int hopDongId, phongId, soNguoi;
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = @"SELECT m.hop_dong_id, hd.phong_id
                                    FROM ma_nhan_phong m
                                    JOIN hop_dong hd ON hd.id = m.hop_dong_id
                                    WHERE ((m.ma_qr_token_hash = @hash AND @isQr = 1)
                                           OR (m.ma_pin_hash = @hash AND @isQr = 0))
                                      AND m.da_su_dung = 0
                                      AND m.het_han >= @today
                                      AND hd.nguoi_dai_dien_id = @who
                                    LIMIT 1";
                cmd.Parameters.AddWithValue("@hash", HashMa(tokenOrPin));
                cmd.Parameters.AddWithValue("@isQr", tokenOrPin.StartsWith("QLT|", StringComparison.Ordinal) ? 1 : 0);
                cmd.Parameters.AddWithValue("@today", DateOnly.FromDateTime(DateTime.Today).ToDateTime(TimeOnly.MinValue));
                cmd.Parameters.AddWithValue("@who", nguoiThucHienId);
                await using var reader = await cmd.ExecuteReaderAsync();
                if (!await reader.ReadAsync())
                {
                    await reader.CloseAsync();
                    await tx.RollbackAsync(); // không có dòng khớp — chưa ghi gì, rollback sạch
                    await conn.CloseAsync();
                    return null;
                }
                hopDongId = reader.GetInt32(0);
                phongId = reader.GetInt32(1);
                await reader.CloseAsync();
            }

            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = "SELECT so_nguoi FROM hop_dong WHERE id=@h FOR UPDATE";
                cmd.Parameters.AddWithValue("@h", hopDongId);
                soNguoi = Convert.ToInt32(await cmd.ExecuteScalarAsync());
                cmd.CommandText = @"SELECT COUNT(*) FROM phu_luc_hop_dong
                    WHERE hop_dong_id=@h AND loai='ThemNguoi' AND trang_thai='HieuLuc'";
                var soNguoiOCung = Convert.ToInt32(await cmd.ExecuteScalarAsync());
                if (soNguoiOCung != soNguoi - 1)
                    throw new BusinessRuleException($"Hợp đồng ghi {soNguoi} người nhưng phụ lục mới khai báo {soNguoiOCung} người ở chung.");
                cmd.CommandText = @"SELECT id FROM ma_nhan_phong
                    WHERE hop_dong_id=@h AND da_su_dung=0 AND het_han>=@today
                      AND ((ma_qr_token_hash=@hash AND @isQr=1) OR (ma_pin_hash=@hash AND @isQr=0)) FOR UPDATE";
                cmd.Parameters.AddWithValue("@today", DateTime.Today);
                cmd.Parameters.AddWithValue("@hash", HashMa(tokenOrPin));
                cmd.Parameters.AddWithValue("@isQr", tokenOrPin.StartsWith("QLT|", StringComparison.Ordinal) ? 1 : 0);
                if (await cmd.ExecuteScalarAsync() is null)
                {
                    await tx.RollbackAsync();
                    return null;
                }
            }
            await RequireCheckinReadyAsync(conn, tx, hopDongId);

            await using (var room = conn.CreateCommand())
            {
                room.Transaction = tx;
                room.CommandText = "SELECT so_nguoi_toi_da FROM phong WHERE id=@p AND trang_thai='Trong' FOR UPDATE";
                room.Parameters.AddWithValue("@p", phongId);
                var capacity = await room.ExecuteScalarAsync();
                if (capacity is null) throw new BusinessRuleException("Phòng không còn sẵn sàng bàn giao.");
                if (soNguoi > Convert.ToInt32(capacity))
                    throw new BusinessRuleException("Sức chứa phòng đã giảm so với số người trong hợp đồng.");
                await using var count = conn.CreateCommand();
                count.Transaction = tx;
                count.CommandText = "SELECT COUNT(*) FROM ho_so_khach_thue WHERE phong_id=@p";
                count.Parameters.AddWithValue("@p", phongId);
                if (Convert.ToInt32(await count.ExecuteScalarAsync()) >= Convert.ToInt32(capacity))
                    throw new BusinessRuleException("Phòng đã đầy, không thể nhận phòng.");
                await using var tenant = conn.CreateCommand();
                tenant.Transaction = tx;
                tenant.CommandText = @"SELECT hs.tai_khoan_id FROM ho_so_khach_thue hs
                    JOIN tai_khoan t ON t.id=hs.tai_khoan_id
                    WHERE hs.tai_khoan_id=@who AND hs.phong_id IS NULL AND t.bi_khoa=0 AND t.vai_tro='KhachThue' FOR UPDATE";
                tenant.Parameters.AddWithValue("@who", nguoiThucHienId);
                if (await tenant.ExecuteScalarAsync() is null) throw new BusinessRuleException("Tài khoản không đủ điều kiện nhận phòng.");
            }

            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                // xóa sạch bản băm/hạn sau kích hoạt → quét lại không còn dòng để khớp
                cmd.CommandText = @"UPDATE ma_nhan_phong SET da_su_dung = 1, ma_pin_hash = NULL,
                                    ma_qr_token_hash = NULL, het_han = NULL WHERE hop_dong_id = @h";
                cmd.Parameters.AddWithValue("@h", hopDongId);
                await cmd.ExecuteNonQueryAsync();
            }
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = "UPDATE hop_dong SET trang_thai = 'HieuLuc' WHERE id = @h";
                cmd.Parameters.AddWithValue("@h", hopDongId);
                await cmd.ExecuteNonQueryAsync();
            }
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = "UPDATE phong SET trang_thai = 'DaThue' WHERE id = @p";
                cmd.Parameters.AddWithValue("@p", phongId);
                await cmd.ExecuteNonQueryAsync();
            }
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = "UPDATE ho_so_khach_thue SET phong_id = @p WHERE tai_khoan_id = @t";
                cmd.Parameters.AddWithValue("@p", phongId);
                cmd.Parameters.AddWithValue("@t", nguoiThucHienId);
                await cmd.ExecuteNonQueryAsync();
            }
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = @"INSERT INTO lich_su_cu_tru (tai_khoan_khach_id, phong_id, khu_tro_id, loai_bien_dong, nguoi_thuc_hien_id)
                                    SELECT @t, p.id, p.khu_tro_id, 'NhanPhong', @n FROM phong p WHERE p.id = @p";
                cmd.Parameters.AddWithValue("@t", nguoiThucHienId);
                cmd.Parameters.AddWithValue("@p", phongId);
                cmd.Parameters.AddWithValue("@n", nguoiThucHienId);
                await cmd.ExecuteNonQueryAsync();
            }

            var info = await _db.QueryAsync(
                @"SELECT hd.id AS hop_dong_id, hd.ngay_bat_dau, p.so_phong
                  FROM hop_dong hd JOIN phong p ON p.id = hd.phong_id WHERE hd.id = @h", new { h = hopDongId });
            await tx.CommitAsync();
            return info.SingleOrDefault();
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
        finally
        {
            await conn.CloseAsync();
        }
    }

    /// <summary>Chấm dứt: hợp đồng ChamDut; chỉ khi khách đã bàn giao (không còn ở phòng) mới trả phòng
    /// + ghi lịch sử TraPhong — 1 transaction. Đặc tả MOD-03-03: chấm dứt không tự đẩy người ở ra.</summary>
    public Task ChamDutAsync(int hopDongId, string lyDo, DateOnly ngayBanGiao, int? nguoiThucHienId = null) =>
        ChamDutTrongTxAsync(null, null, hopDongId, lyDo, ngayBanGiao, nguoiThucHienId);

    /// <summary>Chấm dứt dùng chung kết nối/transaction (đặc tả MOD-04-07: duyệt đề xuất gọi
    /// hàm gốc trong cùng transaction). Truyền conn/tx khi đang giữ transaction bên ngoài.</summary>
    public async Task ChamDutTrongTxAsync(MySqlConnection? conn, MySqlTransaction? tx,
        int hopDongId, string lyDo, DateOnly ngayBanGiao, int? nguoiThucHienId = null)
    {
        var ownsTx = conn is null;
        if (ownsTx) (conn, tx) = await _db.BeginAsync();
        var c = conn!;
        var t = tx!;
        try
        {
            int phongId, nguoiDaiDienId;
            string trangThai;
            await using (var cmd = c.CreateCommand())
            {
                cmd.Transaction = t;
                cmd.CommandText = "SELECT phong_id, nguoi_dai_dien_id, trang_thai FROM hop_dong WHERE id = @h FOR UPDATE";
                cmd.Parameters.AddWithValue("@h", hopDongId);
                await using var reader = await cmd.ExecuteReaderAsync();
                if (!await reader.ReadAsync()) throw new NotFoundOrDeniedException();
                phongId = reader.GetInt32(0);
                nguoiDaiDienId = reader.GetInt32(1);
                trangThai = reader.GetString(2);
                await reader.CloseAsync();
            }
            // kiểm tra lại trong transaction: đề xuất có thể được duyệt sau khi đã chấm dứt
            if (trangThai == "ChamDut") throw new BusinessRuleException("Hợp đồng đã chấm dứt trước đó.");
            var daBanGiao = trangThai == "ChoNhanPhong"; // chưa ai ở; HieuLuc thì còn trước ngày bàn giao
            await using (var cmd = c.CreateCommand())
            {
                cmd.Transaction = t;
                cmd.CommandText = @"UPDATE hop_dong SET trang_thai = 'ChamDut',
                                    ly_do_cham_dut = @ld, ngay_ban_giao_du_kien = @nb WHERE id = @h";
                cmd.Parameters.AddWithValue("@h", hopDongId);
                cmd.Parameters.AddWithValue("@ld", lyDo);
                cmd.Parameters.AddWithValue("@nb", ngayBanGiao.ToString("yyyy-MM-dd"));
                await cmd.ExecuteNonQueryAsync();
            }
            await using (var cmd = c.CreateCommand())
            {
                cmd.Transaction = t;
                cmd.CommandText = "UPDATE ma_nhan_phong SET da_su_dung = 1 WHERE hop_dong_id = @h AND da_su_dung = 0";
                cmd.Parameters.AddWithValue("@h", hopDongId);
                await cmd.ExecuteNonQueryAsync();
            }
            if (daBanGiao)
            {
                await using var cmd = c.CreateCommand();
                cmd.Transaction = t;
                cmd.CommandText = "UPDATE phong SET trang_thai = 'Trong' WHERE id = @p";
                cmd.Parameters.AddWithValue("@p", phongId);
                await cmd.ExecuteNonQueryAsync();
            }
            if (ownsTx) await t.CommitAsync();
        }
        catch
        {
            if (ownsTx) await t.RollbackAsync();
            throw;
        }
        finally
        {
            if (ownsTx) await conn!.CloseAsync();
        }
    }

    public Task<int> GiaHanAsync(int hopDongId, DateOnly ngayKetThucMoi) =>
        _db.ExecuteAsync("UPDATE hop_dong SET ngay_ket_thuc = @d WHERE id = @h",
            new { d = ngayKetThucMoi.ToDateTime(TimeOnly.MinValue), h = hopDongId });

    /// <summary>Phòng đang có hợp đồng chưa chấm dứt (ChoNhanPhong/HieuLuc) — chặn lập trùng.</summary>
    public Task<bool> CoHopDongChuaKetThucAsync(int phongId) =>
        _db.ScalarT<long>(
            "SELECT COUNT(*) FROM hop_dong WHERE phong_id = @p AND trang_thai IN ('ChoNhanPhong','HieuLuc')",
            new { p = phongId })
        .ContinueWith(t => t.Result > 0);

    private static async Task RequireCheckinReadyAsync(MySqlConnection conn, MySqlTransaction tx, int hopDongId)
    {
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.Parameters.AddWithValue("@h", hopDongId);
        cmd.CommandText = "SELECT trang_thai FROM hop_dong WHERE id=@h FOR UPDATE";
        if (await cmd.ExecuteScalarAsync() as string != "ChoNhanPhong")
            throw new BusinessRuleException("Hợp đồng không ở trạng thái chờ nhận phòng.");
        cmd.CommandText = @"SELECT COALESCE(phan_hoi='DongY' AND han_phan_hoi>=NOW(),0)
            FROM hop_dong_dieu_khoan WHERE hop_dong_id=@h
            ORDER BY phien_ban DESC LIMIT 1 FOR UPDATE";
        if (Convert.ToInt32(await cmd.ExecuteScalarAsync()) != 1)
            throw new BusinessRuleException("Khách chưa đồng ý phiên bản điều khoản hiện tại hoặc đã hết hạn.");
        cmd.CommandText = @"SELECT h.tien_coc<=0 OR COALESCE(c.so_tien,0)>=h.tien_coc
            FROM hop_dong h LEFT JOIN hop_dong_tien_coc c ON c.hop_dong_id=h.id
            WHERE h.id=@h FOR UPDATE";
        if (Convert.ToInt32(await cmd.ExecuteScalarAsync()) != 1)
            throw new BusinessRuleException("Cần ghi nhận đã thu đủ tiền cọc trước khi nhận phòng.");
    }

    /// <summary>Vô hiệu mã cũ + thêm mã mới trong 1 transaction (SinhQr nguyên tử).</summary>
    public async Task VoHieuVaThemMaAsync(int hopDongId, string pin, string qrData, DateOnly hetHan)
    {
        var (conn, tx) = await _db.BeginAsync();
        try
        {
            await RequireCheckinReadyAsync(conn, tx, hopDongId);
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = "UPDATE ma_nhan_phong SET da_su_dung = 1 WHERE hop_dong_id = @h AND da_su_dung = 0";
                cmd.Parameters.AddWithValue("@h", hopDongId);
                await cmd.ExecuteNonQueryAsync();
            }
            await using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText = @"INSERT INTO ma_nhan_phong (hop_dong_id, ma_pin_hash, ma_qr_token_hash, het_han)
                                    VALUES (@h, @pinHash, @qrHash, @hh)";
                cmd.Parameters.AddWithValue("@h", hopDongId);
                cmd.Parameters.AddWithValue("@pinHash", HashMa(pin));
                cmd.Parameters.AddWithValue("@qrHash", HashMa(qrData));
                cmd.Parameters.AddWithValue("@hh", hetHan.ToDateTime(TimeOnly.MinValue));
                await cmd.ExecuteNonQueryAsync();
            }
            await tx.CommitAsync();
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
        finally
        {
            await conn.CloseAsync();
        }
    }

    /// <summary>Thêm mã nhận phòng mới cho hợp đồng (sinh lại QR).</summary>
    public Task<int> ThemMaAsync(int hopDongId, string pin, string qrData, DateOnly? hetHan = null) =>
        _db.ExecuteAsync(
            @"INSERT INTO ma_nhan_phong (hop_dong_id, ma_pin_hash, ma_qr_token_hash, het_han)
              VALUES (@h, @pinHash, @qrHash, @hh)",
            new { h = hopDongId, pinHash = HashMa(pin), qrHash = HashMa(qrData),
                  hh = (hetHan ?? DateOnly.FromDateTime(DateTime.Today).AddDays(7)).ToDateTime(TimeOnly.MinValue) });

    private static string SinhPin()
    {
        // RandomNumberGenerator của BCL — cryptographically secure
        return string.Create(8, (object?)null, static (span, _) =>
        {
            var bytes = System.Security.Cryptography.RandomNumberGenerator.GetBytes(8);
            for (var i = 0; i < 8; i++) span[i] = (char)('0' + bytes[i] % 10);
        });
    }

    private static string HashMa(string value) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(value)));
}

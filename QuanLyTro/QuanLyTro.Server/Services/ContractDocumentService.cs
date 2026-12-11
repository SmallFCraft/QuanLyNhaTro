using System.Globalization;
using System.Text.Json;
using QuanLyTro.Server.Data;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

public sealed class ContractDocumentService(Database db)
{
    private const string TemplateColumns = "id,khu_tro_id,ten,phien_ban,noi_dung,thong_tin_chu_tro,ten_file,(tep_goc IS NOT NULL) co_tep_goc,ngay_tao";

    private async Task SiteAsync(SessionInfo session, int site, bool write = false)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy) ||
            session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId != site)
            throw new NotFoundOrDeniedException();
        if (await db.ScalarT<int>("SELECT COUNT(*) FROM khu_tro WHERE id=@site", new { site }) != 1) throw new NotFoundOrDeniedException();
        if (write && session.VaiTro == VaiTroNguoiDung.QuanLy && !await new SiteRepository(db).HasDelegationAsync(site, session.TaiKhoanId))
            throw new BusinessRuleException("Cần ủy quyền hợp đồng còn hiệu lực của Chủ trọ tại khu này.");
    }

    private async Task<Dictionary<string, object?>> ContractAsync(SessionInfo session, int id, bool write = false)
    {
        if (session.VaiTro is not (VaiTroNguoiDung.ChuTro or VaiTroNguoiDung.QuanLy or VaiTroNguoiDung.KhachThue) || write && session.VaiTro == VaiTroNguoiDung.KhachThue)
            throw new NotFoundOrDeniedException();
        var row = (await db.QueryAsync(@"SELECT h.*,p.khu_tro_id,p.so_phong,k.dia_chi,k.ten_khu_tro,
            t.ho_ten,hs.cccd,hs.que_quan,hs.so_dien_thoai
            FROM hop_dong h JOIN phong p ON p.id=h.phong_id JOIN khu_tro k ON k.id=p.khu_tro_id
            JOIN tai_khoan t ON t.id=h.nguoi_dai_dien_id LEFT JOIN ho_so_khach_thue hs ON hs.tai_khoan_id=t.id
            WHERE h.id=@id", new { id })).SingleOrDefault() ?? throw new NotFoundOrDeniedException();
        if (session.VaiTro == VaiTroNguoiDung.KhachThue)
        {
            if (Convert.ToInt32(row["nguoi_dai_dien_id"]) != session.TaiKhoanId)
            {
                var cccd = await db.ScalarT<string>("SELECT cccd FROM ho_so_khach_thue WHERE tai_khoan_id=@id", new { id = session.TaiKhoanId });
                var members = await db.QueryAsync("SELECT noi_dung FROM phu_luc_hop_dong WHERE hop_dong_id=@id AND loai='ThemNguoi' AND trang_thai='HieuLuc'", new { id });
                if (string.IsNullOrEmpty(cccd) || !members.Any(m => ((string)m["noi_dung"]!).Split('|').Any(p => p.Trim() == "CCCD: " + cccd)))
                    throw new NotFoundOrDeniedException();
            }
        }
        else await SiteAsync(session, Convert.ToInt32(row["khu_tro_id"]), write);
        return row;
    }

    private static object Template(Dictionary<string, object?> row) => new
    {
        id = row["id"], khuTroId = row["khu_tro_id"], ten = row["ten"], phienBan = row["phien_ban"], noiDung = row["noi_dung"],
        thongTinChuTro = JsonSerializer.Deserialize<Dictionary<string, string>>((string)row["thong_tin_chu_tro"]!),
        coTepGoc = Convert.ToBoolean(row["co_tep_goc"]), ngayTao = row["ngay_tao"]
    };

    private static (int Offset, int Limit) Page(JsonElement data)
    {
        var offset = AccountService.GetOptionalInt(data, "offset") ?? 0;
        var limit = AccountService.GetOptionalInt(data, "limit") ?? 5;
        if (offset < 0 || limit is < 1 or > 5) throw new ValidationException("Phân trang yêu cầu offset >= 0 và limit từ 1 đến 5.");
        return (offset, limit);
    }

    private async Task<object[]> TemplatesAsync(int site, int offset = 0, int limit = 5) => (await db.QueryAsync($"SELECT {TemplateColumns} FROM hop_dong_mau WHERE khu_tro_id=@site ORDER BY phien_ban DESC LIMIT @limit OFFSET @offset", new { site, limit, offset })).Select(Template).ToArray();

    public async Task<object> ListTemplatesAsync(SessionInfo session, JsonElement data)
    {
        var site = AccountService.GetInt(data, "khuTroId");
        await SiteAsync(session, site);
        var page = Page(data);
        return await TemplatesAsync(site, page.Offset, page.Limit);
    }

    public async Task<object> SaveTemplateAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro != VaiTroNguoiDung.ChuTro) throw new NotFoundOrDeniedException();
        var site = AccountService.GetInt(data, "khuTroId");
        await SiteAsync(session, site, true);
        var name = ContractDocumentRules.PlainText(AccountService.GetString(data, "ten"), 100, true);
        var text = ContractDocumentRules.ValidateTemplate(AccountService.GetString(data, "noiDung"));
        var profile = ContractDocumentRules.Fields(data, "thongTinChuTro");
        if (profile.Keys.Any(k => !k.StartsWith("chuTro", StringComparison.Ordinal) && k != "soUyQuyen")) throw new ValidationException("Hồ sơ Chủ trọ chỉ nhận trường chuTro.");
        var source = AccountService.GetOptionalInt(data, "mauNguonId");
        Dictionary<string, object?>? previous = null;
        if (source.HasValue)
            previous = (await db.QueryAsync("SELECT ten_file,tep_goc FROM hop_dong_mau WHERE id=@source AND khu_tro_id=@site", new { source, site })).SingleOrDefault()
                ?? throw new NotFoundOrDeniedException();
        byte[]? pdf = null;
        var filename = AccountService.GetString(data, "tenFile");
        var encoded = AccountService.GetString(data, "noiDungBase64");
        if (!string.IsNullOrEmpty(encoded))
        {
            pdf = ContractDocumentRules.Pdf(encoded, filename);
            filename = TamTruFileRules.SafeName(filename, "pdf");
        }
        else
        {
            previous ??= (await db.QueryAsync("SELECT ten_file,tep_goc FROM hop_dong_mau WHERE khu_tro_id=@site ORDER BY phien_ban DESC LIMIT 1", new { site })).SingleOrDefault();
            pdf = previous?["tep_goc"] as byte[];
            filename = previous?["ten_file"] as string;
        }
        var id = await InsertVersionAsync("SELECT id FROM khu_tro WHERE id=@parent FOR UPDATE",
            "SELECT COALESCE(MAX(phien_ban),0)+1 FROM hop_dong_mau WHERE khu_tro_id=@parent",
            @"INSERT INTO hop_dong_mau (khu_tro_id,ten,phien_ban,noi_dung,thong_tin_chu_tro,ten_file,tep_goc,nguoi_tao_id)
              VALUES (@parent,@name,@version,@text,@profile,@filename,@pdf,@who)", site,
            new { name, text, profile = JsonSerializer.Serialize(profile), filename, pdf, who = session.TaiKhoanId });
        return Template((await db.QueryAsync($"SELECT {TemplateColumns} FROM hop_dong_mau WHERE id=@id", new { id })).Single());
    }

    private async Task<Dictionary<string, string>> ValuesAsync(Dictionary<string, object?> row, Dictionary<string, string>? profile = null)
    {
        var values = ContractDocumentRules.Tokens.ToDictionary(t => t, _ => "", StringComparer.Ordinal);
        string Value(string key) => Convert.ToString(row[key], CultureInfo.InvariantCulture) ?? "";
        values["soHopDong"] = Value("id");
        values["ngayLap"] = DateTime.Today.ToString("yyyy-MM-dd");
        values["khachHoTen"] = Value("ho_ten"); values["khachCccd"] = Value("cccd");
        values["khachDienThoai"] = Value("so_dien_thoai");
        values["soPhong"] = Value("so_phong"); values["diaChiPhong"] = Value("dia_chi");
        values["giaThue"] = Value("gia_thue"); values["tienCoc"] = Value("tien_coc"); values["soNguoi"] = Value("so_nguoi");
        values["ngayBatDau"] = Convert.ToDateTime(row["ngay_bat_dau"]).ToString("yyyy-MM-dd");
        values["ngayKetThuc"] = Convert.ToDateTime(row["ngay_ket_thuc"]).ToString("yyyy-MM-dd");
        if (row["ngay_ban_giao_du_kien"] is not null) values["ngayBanGiao"] = Convert.ToDateTime(row["ngay_ban_giao_du_kien"]).ToString("yyyy-MM-dd");
        if (profile is null)
        {
            var latest = await db.ScalarT<string>("SELECT thong_tin_chu_tro FROM hop_dong_mau WHERE khu_tro_id=@site ORDER BY phien_ban DESC LIMIT 1", new { site = row["khu_tro_id"] });
            profile = latest is null ? new() : JsonSerializer.Deserialize<Dictionary<string, string>>(latest)!;
        }
        foreach (var pair in profile) if (pair.Key.StartsWith("chuTro", StringComparison.Ordinal) || pair.Key == "soUyQuyen") values[pair.Key] = pair.Value;
        var delegation = await CurrentDelegationAsync(Convert.ToInt32(row["khu_tro_id"]));
        if (delegation is not null) values["soUyQuyen"] = delegation;
        return values;
    }

    private Task<string?> CurrentDelegationAsync(int site) => db.ScalarT<string>(@"SELECT u.so_van_ban FROM khu_tro_uy_quyen u
            JOIN khu_tro k ON k.id=u.khu_tro_id AND k.quan_ly_tai_khoan_id=u.quan_ly_tai_khoan_id
            JOIN tai_khoan q ON q.id=u.quan_ly_tai_khoan_id AND q.khu_tro_id=k.id AND q.bi_khoa=0 AND q.vai_tro='QuanLy'
            JOIN tai_khoan c ON c.id=u.nguoi_cap_tai_khoan_id AND c.vai_tro='ChuTro' AND c.bi_khoa=0
            WHERE k.id=@site AND k.bi_ngung_hoat_dong=0 AND u.trang_thai='HieuLuc'
            AND CURDATE() BETWEEN u.ngay_bat_dau AND u.ngay_ket_thuc ORDER BY u.id DESC LIMIT 1", new { site });

    public async Task<object> DataAsync(SessionInfo session, JsonElement data)
    {
        if (session.VaiTro == VaiTroNguoiDung.KhachThue) throw new NotFoundOrDeniedException();
        var id = AccountService.GetInt(data, "hopDongId");
        var row = await ContractAsync(session, id);
        var site = Convert.ToInt32(row["khu_tro_id"]);
        return new { hopDongId = id, khuTroId = site, duLieu = await ValuesAsync(row), soUyQuyenHienTai = await CurrentDelegationAsync(site) ?? "", mau = await TemplatesAsync(site) };
    }

    public async Task<object> GenerateAsync(SessionInfo session, JsonElement data)
    {
        var contract = AccountService.GetInt(data, "hopDongId");
        var row = await ContractAsync(session, contract, true);
        var templateId = AccountService.GetInt(data, "mauId");
        var template = (await db.QueryAsync("SELECT noi_dung,thong_tin_chu_tro FROM hop_dong_mau WHERE id=@id AND khu_tro_id=@site", new { id = templateId, site = row["khu_tro_id"] })).SingleOrDefault() ?? throw new NotFoundOrDeniedException();
        var values = ContractDocumentRules.Merge(await ValuesAsync(row, JsonSerializer.Deserialize<Dictionary<string, string>>((string)template["thong_tin_chu_tro"]!)), ContractDocumentRules.Fields(data, "boSung"));
        var text = ContractDocumentRules.Render((string)template["noi_dung"]!, values);
        var id = await InsertVersionAsync("SELECT id FROM hop_dong WHERE id=@parent FOR UPDATE",
            "SELECT COALESCE(MAX(phien_ban),0)+1 FROM hop_dong_tai_lieu WHERE hop_dong_id=@parent",
            @"INSERT INTO hop_dong_tai_lieu (hop_dong_id,mau_id,phien_ban,du_lieu,noi_dung,nguoi_tao_id)
              VALUES (@parent,@templateId,@version,@snapshot,@text,@who)", contract,
            new { templateId, snapshot = JsonSerializer.Serialize(values), text, who = session.TaiKhoanId });
        return await DocumentAsync(id);
    }

    private static object FileMetadata(Dictionary<string, object?> row) => new { id = row["id"], tenFile = row["ten_file"], loai = row["loai"], phienBan = row["phien_ban"], ngayTao = row["ngay_tao"] };

    private async Task<object> DocumentAsync(int id)
    {
        var row = (await db.QueryAsync("SELECT * FROM hop_dong_tai_lieu WHERE id=@id", new { id })).Single();
        var files = await db.QueryAsync("SELECT id,ten_file,loai,phien_ban,ngay_tao FROM hop_dong_tai_lieu_tep WHERE tai_lieu_id=@id ORDER BY id DESC", new { id });
        return new { id = row["id"], hopDongId = row["hop_dong_id"], mauId = row["mau_id"], phienBan = row["phien_ban"], noiDung = row["noi_dung"], duLieu = JsonSerializer.Deserialize<Dictionary<string, string>>((string)row["du_lieu"]!), ngayTao = row["ngay_tao"], tep = files.Select(FileMetadata).ToArray() };
    }

    public async Task<object> ListDocumentsAsync(SessionInfo session, JsonElement data)
    {
        var id = AccountService.GetInt(data, "hopDongId");
        await ContractAsync(session, id);
        var page = Page(data);
        var rows = await db.QueryAsync("SELECT id FROM hop_dong_tai_lieu WHERE hop_dong_id=@id ORDER BY phien_ban DESC LIMIT @limit OFFSET @offset", new { id, limit = page.Limit, offset = page.Offset });
        var result = new List<object>();
        foreach (var row in rows) result.Add(await DocumentAsync(Convert.ToInt32(row["id"])));
        return result;
    }

    public async Task<object> SaveFileAsync(SessionInfo session, JsonElement data)
    {
        var contract = AccountService.GetInt(data, "hopDongId");
        await ContractAsync(session, contract, true);
        var document = AccountService.GetInt(data, "taiLieuId");
        if (await db.ScalarT<int>("SELECT COUNT(*) FROM hop_dong_tai_lieu WHERE id=@document AND hop_dong_id=@contract", new { document, contract }) != 1) throw new NotFoundOrDeniedException();
        var kind = AccountService.GetString(data, "loai");
        if (kind is not ("BanPdf" or "BanDaKyTaiLen")) throw new ValidationException("Loại tệp không hợp lệ.");
        var name = AccountService.GetString(data, "tenFile");
        var pdf = ContractDocumentRules.Pdf(AccountService.GetString(data, "noiDungBase64"), name);
        name = TamTruFileRules.SafeName(name, "pdf");
        var id = await InsertVersionAsync("SELECT id FROM hop_dong_tai_lieu WHERE id=@parent FOR UPDATE",
            "SELECT COALESCE(MAX(phien_ban),0)+1 FROM hop_dong_tai_lieu_tep WHERE tai_lieu_id=@parent AND loai=@kind",
            @"INSERT INTO hop_dong_tai_lieu_tep (tai_lieu_id,loai,phien_ban,ten_file,noi_dung,nguoi_tao_id)
              VALUES (@parent,@kind,@version,@name,@pdf,@who)", document, new { kind, name, pdf, who = session.TaiKhoanId });
        return FileMetadata((await db.QueryAsync("SELECT id,ten_file,loai,phien_ban,ngay_tao FROM hop_dong_tai_lieu_tep WHERE id=@id", new { id })).Single());
    }

    public async Task<object> DownloadAsync(SessionInfo session, JsonElement data)
    {
        Dictionary<string, object?> row;
        if (AccountService.GetOptionalInt(data, "mauId") is { } template)
        {
            row = (await db.QueryAsync("SELECT khu_tro_id,ten_file,tep_goc noi_dung FROM hop_dong_mau WHERE id=@template", new { template })).SingleOrDefault() ?? throw new NotFoundOrDeniedException();
            await SiteAsync(session, Convert.ToInt32(row["khu_tro_id"]));
            if (AccountService.GetInt(data, "khuTroId") != Convert.ToInt32(row["khu_tro_id"])) throw new NotFoundOrDeniedException();
        }
        else
        {
            var contract = AccountService.GetInt(data, "hopDongId");
            await ContractAsync(session, contract);
            var file = AccountService.GetInt(data, "tepId");
            row = (await db.QueryAsync(@"SELECT f.ten_file,f.noi_dung FROM hop_dong_tai_lieu_tep f
                JOIN hop_dong_tai_lieu d ON d.id=f.tai_lieu_id WHERE f.id=@file AND d.hop_dong_id=@contract", new { file, contract })).SingleOrDefault() ?? throw new NotFoundOrDeniedException();
        }
        if (row["noi_dung"] is not byte[] bytes) throw new NotFoundOrDeniedException();
        return new { noiDungBase64 = Convert.ToBase64String(bytes), tenFile = row["ten_file"], loaiFile = "application/pdf" };
    }

    private async Task<int> InsertVersionAsync(string lockSql, string versionSql, string insertSql, int parent, object parameters)
    {
        var (conn, tx) = await db.BeginAsync();
        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.Parameters.AddWithValue("@parent", parent);
            foreach (var prop in parameters.GetType().GetProperties()) cmd.Parameters.AddWithValue("@" + prop.Name, prop.GetValue(parameters) ?? DBNull.Value);
            cmd.CommandText = lockSql;
            if (await cmd.ExecuteScalarAsync() is null) throw new NotFoundOrDeniedException();
            cmd.CommandText = versionSql;
            cmd.Parameters.AddWithValue("@version", Convert.ToInt32(await cmd.ExecuteScalarAsync()));
            cmd.CommandText = insertSql;
            await cmd.ExecuteNonQueryAsync();
            var id = checked((int)cmd.LastInsertedId);
            await tx.CommitAsync();
            return id;
        }
        catch { await tx.RollbackAsync(); throw; }
        finally { await conn.CloseAsync(); }
    }
}

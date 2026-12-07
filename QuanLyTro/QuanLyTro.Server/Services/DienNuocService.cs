using System.Text.Json;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Repositories;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

/// <summary>
/// M4a: chốt chỉ số điện nước theo kỳ (BR-07). QuanLy chỉ thao tác phòng thuộc khu được gán;
/// ChuTro toàn quyền. Chỉ số mới < chỉ số cũ bị chặn ở service và CHECK constraint.
/// </summary>
public sealed class DienNuocService
{
    private readonly DienNuocRepository _repo;
    private readonly RoomRepository _rooms;

    public DienNuocService(DienNuocRepository repo, RoomRepository rooms)
    {
        _repo = repo;
        _rooms = rooms;
    }

    private static readonly System.Text.RegularExpressions.Regex KyCuocRegex =
        new(@"^\d{4}-\d{2}$", System.Text.RegularExpressions.RegexOptions.Compiled);

    public async Task<object> LayKyTruocAsync(SessionInfo session, JsonElement data)
    {
        var phongId = AccountService.GetInt(data, "phongId");
        var kyCuoc = LayKyCuoc(data);
        await RequirePhongScopeAsync(session, phongId);
        var prev = await _repo.LatestBeforeAsync(phongId, kyCuoc);
        var cur = await _repo.ByKyAsync(phongId, kyCuoc);
        var daCoHoaDon = cur is not null && await _repo.DemHoaDonByKyAsync(phongId, kyCuoc) > 0;
        object? kyNay = cur is null ? null : new
        {
            dienCu = Convert.ToInt32(cur["dien_cu"]),
            dienMoi = Convert.ToInt32(cur["dien_moi"]),
            nuocCu = Convert.ToInt32(cur["nuoc_cu"]),
            nuocMoi = Convert.ToInt32(cur["nuoc_moi"]),
            giaDien = Convert.ToInt64(cur["gia_dien"]),
            giaNuoc = Convert.ToInt64(cur["gia_nuoc"]),
            hinhThucNuoc = (string)cur["hinh_thuc_nuoc"]!,
            soNguoiNuoc = cur["so_nguoi_nuoc"] is null or DBNull ? 0 : Convert.ToInt32(cur["so_nguoi_nuoc"]),
        };
        return new
        {
            phongId, kyCuoc,
            coKyTruoc = prev is not null,
            kyTruoc = prev?["ky_cuoc"] as string,
            daChot = cur is not null,
            daCoHoaDon,
            kyNay,
            dienCu = prev is null ? 0 : Convert.ToInt32(prev["dien_cu"]),
            dienMoi = prev is null ? 0 : Convert.ToInt32(prev["dien_moi"]),
            nuocCu = prev is null ? 0 : Convert.ToInt32(prev["nuoc_cu"]),
            nuocMoi = prev is null ? 0 : Convert.ToInt32(prev["nuoc_moi"]),
            giaDien = prev is null ? 0L : Convert.ToInt64(prev["gia_dien"]),
            giaNuoc = prev is null ? 0L : Convert.ToInt64(prev["gia_nuoc"]),
            hinhThucNuoc = prev?["hinh_thuc_nuoc"] as string ?? "Khoi",
            soNguoiNuoc = prev?["so_nguoi_nuoc"] is null or DBNull ? 0 : Convert.ToInt32(prev!["so_nguoi_nuoc"]),
        };
    }

    public async Task<object> GhiSoAsync(SessionInfo session, JsonElement data)
    {
        var phongId = AccountService.GetInt(data, "phongId");
        var kyCuoc = LayKyCuoc(data);
        await RequirePhongScopeAsync(session, phongId);
        var (conn, tx) = await _repo.Db.BeginAsync();
        await using (conn)
        await using (tx)
        {
            var phong = await DienNuocRepository.LockPhongAsync(conn, tx, phongId);
            if (session.VaiTro == VaiTroNguoiDung.QuanLy && session.KhuTroId != Convert.ToInt32(phong["khu_tro_id"]))
                throw new NotFoundOrDeniedException();
            if (await DienNuocRepository.CoHoaDonAsync(conn, tx, phongId, kyCuoc))
                throw new BusinessRuleException("Kỳ này đã có hóa đơn — không thể sửa chỉ số.");
            var prev = await DienNuocRepository.LatestBeforeAsync(conn, tx, phongId, kyCuoc);
            // Bản ghi cùng kỳ (nếu đã chốt) là sàn: ghi lại chỉ được tăng, không được hạ
            // chỉ số đã ghi — trước đây ghi đè nên hạ được và làm sai tiền hóa đơn (BR-07).
            var cur = await DienNuocRepository.ByKyAsync(conn, tx, phongId, kyCuoc);
            var reading = ChuanBiChiSo(data, prev, cur);
            await DienNuocRepository.UpsertAsync(conn, tx, phongId, kyCuoc,
                reading.DienCu, reading.DienMoi, reading.GiaDien, reading.NuocCu, reading.NuocMoi,
                reading.GiaNuoc, reading.HinhThucNuoc, reading.SoNguoiNuoc);
            await tx.CommitAsync();
        }
        return new { ok = true };
    }

    internal sealed record ChiSoInput(int DienCu, int DienMoi, long GiaDien, int NuocCu, int NuocMoi,
        long GiaNuoc, string HinhThucNuoc, int? SoNguoiNuoc);

    internal static ChiSoInput ChuanBiChiSo(JsonElement data, Dictionary<string, object?>? prev,
        Dictionary<string, object?>? cur = null)
    {
        if (data.ValueKind != JsonValueKind.Object)
            throw new ValidationException("Chỉ số điện nước không hợp lệ.");
        var dienCu = prev is null ? AccountService.GetOptionalInt(data, "dienCu") ?? 0 : Convert.ToInt32(prev["dien_moi"]);
        var nuocCu = prev is null ? AccountService.GetOptionalInt(data, "nuocCu") ?? 0 : Convert.ToInt32(prev["nuoc_moi"]);
        var dienMoi = AccountService.GetInt(data, "dienMoi");
        // Bỏ trống khi sửa lần ghi cùng kỳ: giữ chỉ số nước đã chốt thay vì tụt về đầu kỳ.
        var nuocMoi = AccountService.GetOptionalInt(data, "nuocMoi")
            ?? (cur is null ? nuocCu : Convert.ToInt32(cur["nuoc_moi"]));
        var giaDien = GetOptionalLong(data, "giaDien")
            ?? (prev is null ? 0L : Convert.ToInt64(prev["gia_dien"]));
        var giaNuoc = GetOptionalLong(data, "giaNuoc")
            ?? (prev is null ? 0L : Convert.ToInt64(prev["gia_nuoc"]));
        var hinhThucNuoc = AccountService.GetString(data, "hinhThucNuoc") ?? "Khoi";
        if (hinhThucNuoc is not ("Khoi" or "Nguoi" or "DauNguoi"))
            throw new ValidationException("Hình thức nước phải là Khoi, Nguoi hoặc DauNguoi.");
        var soNguoiNuoc = AccountService.GetOptionalInt(data, "soNguoiNuoc");

        if (dienMoi < dienCu)
            throw new ValidationException("Chỉ số điện mới phải lớn hơn hoặc bằng chỉ số cũ (BR-07).");
        if (nuocMoi < nuocCu)
            throw new ValidationException("Chỉ số nước mới phải lớn hơn hoặc bằng chỉ số cũ (BR-07).");
        // Ghi lại cùng kỳ: không được hạ chỉ số đã chốt.
        if (cur is not null && dienMoi < Convert.ToInt32(cur["dien_moi"]))
            throw new ValidationException("Chỉ số điện mới không được nhỏ hơn chỉ số đã chốt trong kỳ.");
        if (cur is not null && nuocMoi < Convert.ToInt32(cur["nuoc_moi"]))
            throw new ValidationException("Chỉ số nước mới không được nhỏ hơn chỉ số đã chốt trong kỳ.");
        if (hinhThucNuoc != "Khoi" && (soNguoiNuoc is null || soNguoiNuoc <= 0))
            throw new ValidationException("Nước theo đầu người cần số người > 0.");
        if (giaDien < 0 || giaNuoc < 0)
            throw new ValidationException("Giá điện/nước không được âm.");

        return new ChiSoInput(dienCu, dienMoi, giaDien, nuocCu, nuocMoi, giaNuoc, hinhThucNuoc, soNguoiNuoc);
    }

    /// <summary>QuanLy chỉ được chốt chỉ số phòng thuộc khu của mình.</summary>
    private async Task RequirePhongScopeAsync(SessionInfo session, int phongId)
    {
        if (session.VaiTro != VaiTroNguoiDung.QuanLy) return;
        var phong = await _rooms.RoomByIdAsync(phongId) ?? throw new NotFoundOrDeniedException();
        if (session.KhuTroId != Convert.ToInt32(phong["khu_tro_id"]))
            throw new NotFoundOrDeniedException();
    }

    private static string LayKyCuoc(JsonElement data)
    {
        var ky = AccountService.GetString(data, "kyCuoc") ?? throw new ValidationException("Thiếu kỳ cước.");
        if (!KyCuocRegex.IsMatch(ky))
            throw new ValidationException("Kỳ cước phải có định dạng yyyy-MM.");
        if (!int.TryParse(ky.AsSpan(5, 2), out var thang) || thang is < 1 or > 12)
            throw new ValidationException("Kỳ cước phải có định dạng yyyy-MM.");
        return ky;
    }

    // M4a: tiền VND nguyên đồng (BIGINT) — GetOptionalInt tràn với giá lớn.
    private static long? GetOptionalLong(JsonElement data, string name)
    {
        if (data.ValueKind != JsonValueKind.Object || !data.TryGetProperty(name, out var el))
            return null;
        if (el.ValueKind != JsonValueKind.Number || !el.TryGetInt64(out var value))
            throw new ValidationException($"Trường {name} phải là số nguyên hợp lệ.");
        return value;
    }
}

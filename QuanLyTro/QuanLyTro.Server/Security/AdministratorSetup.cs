using QuanLyTro.Server.Data;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Security;

public sealed class AdministratorSetup(Database db)
{
    public async Task<bool> RequiredAsync() =>
        await db.ScalarT<int>("SELECT COUNT(*) FROM tai_khoan WHERE vai_tro='Administrator'") == 0;

    public async Task CreateAsync(string username, string password, string confirmation)
    {
        username = username.Trim();
        if (username.Length is < 1 or > 50 || password.Length is < 12 or > 200 || string.IsNullOrWhiteSpace(password))
            throw new ValidationException("Tên đăng nhập 1–50 ký tự; mật khẩu quản trị 12–200 ký tự.");
        if (password != confirmation) throw new ValidationException("Nhập lại mật khẩu không khớp.");
        var (conn, tx) = await db.BeginAsync();
        await using var connection = conn;
        await using var transaction = tx;
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        // Khóa bản ghi cấu hình cố định để hai cửa sổ không cùng khởi tạo admin đầu tiên.
        cmd.CommandText = "INSERT IGNORE INTO cau_hinh_he_thong (id) VALUES (1)";
        await cmd.ExecuteNonQueryAsync();
        cmd.CommandText = "SELECT id FROM cau_hinh_he_thong WHERE id=1 FOR UPDATE";
        await cmd.ExecuteScalarAsync();
        cmd.CommandText = "SELECT COUNT(*) FROM tai_khoan WHERE vai_tro='Administrator'";
        if (Convert.ToInt32(await cmd.ExecuteScalarAsync()) != 0)
            throw new BusinessRuleException("Đã có tài khoản Administrator. Hãy đăng nhập.");
        cmd.CommandText = "INSERT INTO tai_khoan (ten_dang_nhap, mat_khau_hash, ho_ten, vai_tro) VALUES (@u,@h,'Quản trị hệ thống','Administrator')";
        cmd.Parameters.AddWithValue("@u", username);
        cmd.Parameters.AddWithValue("@h", PasswordHasher.Hash(password));
        try { await cmd.ExecuteNonQueryAsync(); }
        catch (MySqlConnector.MySqlException ex) when (ex.Number == 1062)
        { throw new ValidationException("Tên đăng nhập đã được sử dụng."); }
        await tx.CommitAsync();
    }
}

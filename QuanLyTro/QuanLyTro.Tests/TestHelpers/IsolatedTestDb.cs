using MySqlConnector;
using QuanLyTro.Server.Data;

namespace QuanLyTro.Tests.TestHelpers;

internal sealed class IsolatedTestDb : IAsyncDisposable
{
    private readonly string _name = "quanly_nhatro_test_flow_" + Guid.NewGuid().ToString("N");
    public Database Db { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        var cs = new MySqlConnectionStringBuilder(TestDb.ConnectionString) { Database = "" };
        await using var conn = new MySqlConnection(cs.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"CREATE DATABASE `{_name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci";
        await cmd.ExecuteNonQueryAsync();
        cs.Database = _name;
        // Mỗi test một schema riêng nên chuỗi kết nối cũng riêng: tắt pool, nếu không pool rỗng
        // vẫn giữ kết nối mở tới schema đã drop và cả bộ test chạm max_connections.
        cs.Pooling = false;
        Db = new Database(cs.ConnectionString);
    }

    public async ValueTask DisposeAsync()
    {
        var cs = new MySqlConnectionStringBuilder(TestDb.ConnectionString) { Database = "" };
        await using var conn = new MySqlConnection(cs.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = $"DROP DATABASE IF EXISTS `{_name}`";
        await cmd.ExecuteNonQueryAsync();
    }
}

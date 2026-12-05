namespace QuanLyTro.Server.Config;

public sealed class ServerOptions
{
    public int TcpPort { get; init; } = 8888;
    public int MaxPacketBytes { get; init; } = 3145728;
    public string ConnectionString { get; init; } =
        "Server=localhost;Port=3306;Database=quanly_nhatro;Uid=root;CharSet=utf8mb4;AllowUserVariables=True;";

    public static ServerOptions FromEnvironment() =>
        new()
        {
            TcpPort = int.TryParse(Environment.GetEnvironmentVariable("QUANLYTRO_PORT"), out var p) && p is > 0 and <= 65535 ? p : 8888,
            MaxPacketBytes = int.TryParse(Environment.GetEnvironmentVariable("QUANLYTRO_MAX_PACKET"), out var m) && m is >= 1024 and <= 3145728 ? m : 3145728,
            ConnectionString = Environment.GetEnvironmentVariable("QUANLYTRO_CONN") ??
                "Server=localhost;Port=3306;Database=quanly_nhatro;Uid=root;CharSet=utf8mb4;AllowUserVariables=True;",
        };

    public string DisplayEndpoint => $"0.0.0.0:{TcpPort}";
}

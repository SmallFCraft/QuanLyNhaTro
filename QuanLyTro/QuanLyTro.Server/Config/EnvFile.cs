namespace QuanLyTro.Server.Config;

public static class EnvFile
{
    internal static readonly string[] Keys =
    [
        "QUANLYTRO_SMTP_HOST", "QUANLYTRO_SMTP_PORT", "QUANLYTRO_SMTP_USER",
        "QUANLYTRO_SMTP_PASS", "QUANLYTRO_SMTP_FROM", "QUANLYTRO_SMTP_FROM_NAME"
    ];

    public static IReadOnlyDictionary<string, string> Load(string serverDirectory)
    {
        var start = new DirectoryInfo(Path.GetFullPath(serverDirectory));
        var selected = start;
        DirectoryInfo? directory = start;
        for (var level = 0; directory is not null && level <= 6; directory = directory.Parent, level++)
        {
            if ((Directory.Exists(Path.Combine(directory.FullName, ".git")) || File.Exists(Path.Combine(directory.FullName, ".git")))
                && File.Exists(Path.Combine(directory.FullName, "QuanLyTro", "QuanLyTro.slnx")))
            {
                selected = directory;
                break;
            }
        }
        var values = new Dictionary<string, string>(StringComparer.Ordinal);
        var path = Path.Combine(selected.FullName, ".env");
        if (!File.Exists(path)) return values;
        foreach (var line in File.ReadLines(path))
        {
            var text = line.Trim();
            if (text.Length == 0 || text.StartsWith('#')) continue;
            var equals = text.IndexOf('=');
            if (equals <= 0) continue;
            var key = text[..equals].Trim();
            if (!Keys.Contains(key, StringComparer.Ordinal)) continue;
            var value = text[(equals + 1)..].Trim();
            if (value.Length >= 2 && (value[0] == '"' && value[^1] == '"' || value[0] == '\'' && value[^1] == '\''))
                value = value[1..^1];
            values[key] = value;
        }
        return values;
    }
}

namespace QuanLyTro.Client;

internal static class ExternalLinkPolicy
{
    public static bool CanOpen(string url, bool userInitiated)
    {
        if (!userInitiated || !Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            uri.Scheme != Uri.UriSchemeHttps || !string.IsNullOrEmpty(uri.UserInfo) ||
            string.Equals(uri.Host, "app.quanlytro.local", StringComparison.OrdinalIgnoreCase)) return false;
        return true;
    }
}

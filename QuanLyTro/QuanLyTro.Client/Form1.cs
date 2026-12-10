using Microsoft.Web.WebView2.Core;
using QuanLyTro.Client.Network;
using QuanLyTro.Shared.Protocol;
using System.Text;
using System.Text.Json;

namespace QuanLyTro.Client;

public sealed partial class Form1 : Form
{
    private readonly TcpClientTransport _transport = new();
    private Microsoft.Web.WebView2.WinForms.WebView2 _web = null!;
    private string? _token;
    private string? _vaiTro;

    public Form1()
    {
        Text = "Quản lý nhà trọ — Ngũ Hành Sơn";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Width = 1280;
        Height = 800;
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;

        _web = new Microsoft.Web.WebView2.WinForms.WebView2 { Dock = DockStyle.Fill };
        Controls.Add(_web);
        _transport.SessionReplaced += token =>
        {
            if (IsDisposed || !IsHandleCreated) return;
            try { BeginInvoke(new Action(() => InvalidateSession(token))); }
            catch (InvalidOperationException) { }
        };
        FormClosed += (_, _) => _transport.Dispose();
        Load += async (_, _) => await InitAsync();
    }

    private async Task InitAsync()
    {
        var userData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "QuanLyTro", "WebView2");
        Directory.CreateDirectory(userData);
        _web.CreationProperties = new Microsoft.Web.WebView2.WinForms.CoreWebView2CreationProperties { Language = "vi-VN" };
        await _web.EnsureCoreWebView2Async();

        var wwwroot = FindWwwroot();
        // WebView2 ở đây chỉ là khung hiển thị giao diện: dòng dưới ánh xạ tên
        // "app.quanlytro.local" tới thư mục wwwroot trên ổ đĩa — KHÔNG có máy chủ
        // web, KHÔNG mở socket HTTP/HTTPS, KHÔNG có lưu lượng mạng. Mọi dữ liệu
        // client <-> server đều đi qua TCP thuần (Bridge/TcpClient, cổng 8888).
        // NavigationStarting bên dưới chặn mọi điều hướng ra ngoài tên miền local này.
        _web.CoreWebView2.SetVirtualHostNameToFolderMapping(
            "app.quanlytro.local", wwwroot, CoreWebView2HostResourceAccessKind.Allow);
        _web.CoreWebView2.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);

        // Chặn điều hướng ngoài origin nội bộ
        _web.CoreWebView2.NavigationStarting += (_, e) =>
        {
            if (!e.Uri.StartsWith("https://app.quanlytro.local", StringComparison.OrdinalIgnoreCase))
                e.Cancel = true;
        };
        _web.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;

        _web.CoreWebView2.WebMessageReceived += OnWebMessage;
        _web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
        _web.CoreWebView2.Settings.AreDevToolsEnabled = false;

        _web.CoreWebView2.Navigate("https://app.quanlytro.local/datlich.html");
    }

    private static string FindWwwroot()
    {
        // chạy từ bin/Debug/net8.0-windows → đi lên 4 cấp tới repo/QuanLyTro
        var dir = AppContext.BaseDirectory;
        for (var i = 0; i < 8; i++)
        {
            var candidate = Path.GetFullPath(Path.Combine(dir, "Assets", "wwwroot"));
            if (Directory.Exists(candidate)) return candidate;
            dir = Path.GetDirectoryName(dir)!;
        }
        throw new DirectoryNotFoundException("Không tìm thấy Assets/wwwroot");
    }

    private void InvalidateSession(string token)
    {
        if (IsDisposed || token != _token) return;
        _token = null;
        _vaiTro = null;
        _web.CoreWebView2.Navigate("https://app.quanlytro.local/auth/index.html");
    }

    private async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        var requestId = "";
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            requestId = doc.RootElement.GetProperty("requestId").GetString()!;
            var action = doc.RootElement.GetProperty("action").GetString()!;
            JsonElement data = doc.RootElement.TryGetProperty("data", out var d)
                ? d.Clone() : JsonSerializer.Deserialize<JsonElement>("{}");

            // Gói tin tới server và trả response về đúng requestId
            var requestToken = _token;
            var resp = await _transport.SendAsync(action, requestToken, JsonSerializer.Deserialize<object>(data.GetRawText()));

            if (resp.SessionInvalid && requestToken is not null)
            {
                InvalidateSession(requestToken);
                return;
            }
            if (action == "DANG_NHAP" && resp.Success)
            {
                var session = JsonSerializer.SerializeToElement(resp.Data, JsonDefaults.Options);
                _token = session.GetProperty("token").GetString();
                _vaiTro = session.GetProperty("vaiTro").GetString();
                // The push can arrive before this login continuation resumes on the UI thread.
                if (_token is not null && _transport.IsSessionReplaced(_token))
                {
                    InvalidateSession(_token);
                    return;
                }
            }
            else if (action == "DANG_XUAT" && resp.Success && requestToken == _token)
            {
                _token = null;
                _vaiTro = null;
            }

            var payload = JsonSerializer.Serialize(new
            {
                requestId,
                resp.Success,
                resp.Message,
                Data = resp.Data is null
                    ? (JsonElement?)null
                    : JsonSerializer.Deserialize<JsonElement>(JsonSerializer.Serialize(resp.Data, JsonDefaults.Options)),
                vaiTro = _vaiTro,
            }, JsonDefaults.Options);
            _web.CoreWebView2.PostWebMessageAsJson(payload);
        }
        catch (Exception ex)
        {
            System.Diagnostics.Debug.WriteLine($"WebView request failed: {ex.GetType().Name}");
            _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new
            { requestId, Success = false, Message = "Không thể hoàn tất thao tác. Vui lòng thử lại sau hoặc liên hệ người quản lý.", Data = (object?)null },
            JsonDefaults.Options));
        }
    }

    private static string ShellFolder(string vaiTro) => vaiTro switch
    {
        "ChuTro" => "chutro",
        "QuanLy" => "quanly",
        "LeTan" => "letan",
        "NhanVien" => "nhanvien",
        "KhachThue" => "khachthue",
        "CongAn" => "congan",
        _ => throw new ArgumentOutOfRangeException(nameof(vaiTro)),
    };
}

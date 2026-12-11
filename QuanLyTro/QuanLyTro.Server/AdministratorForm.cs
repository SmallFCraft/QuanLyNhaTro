using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using QuanLyTro.Server.Network;
using QuanLyTro.Server.Security;
using QuanLyTro.Shared.Protocol;

namespace QuanLyTro.Server;

public sealed class AdministratorForm : Form
{
    private const string Origin = "https://admin.quanlytro.local";
    private readonly WebView2 _web = new() { Dock = DockStyle.Fill };
    private readonly CancellationTokenSource _stop = new();
    private readonly TaskCompletionSource<bool> _ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private Task<int>? _server;
    private RequestRouter? _router;
    private AdministratorSetup? _setup;
    private string? _token;
    private bool _closing;
    private bool _shutdownComplete;

    public AdministratorForm()
    {
        Text = "Quản trị server — Quản lý nhà trọ";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Width = 1280;
        Height = 800;
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        Controls.Add(_web);
        Load += async (_, _) => await StartAsync();
        FormClosing += CloseAsync;
    }

    private static string PrepareBrowserProfileDirectory(string preferred)
    {
        try
        {
            Directory.CreateDirectory(preferred);
            return preferred;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            var fallback = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "QuanLyTro", "ServerWebView2");
            Directory.CreateDirectory(fallback);
            return fallback;
        }
    }

    private async Task StartAsync()
    {
        try
        {
            if (_closing) return;
            var environment = await CoreWebView2Environment.CreateAsync(null,
                PrepareBrowserProfileDirectory(@"E:\Apps\Browsers\QuanLyTro\ServerWebView2"));
            if (_closing) return;
            await _web.EnsureCoreWebView2Async(environment);
            if (_closing) return;
            var root = Path.Combine(AppContext.BaseDirectory, "Assets", "wwwroot");
            _web.CoreWebView2.SetVirtualHostNameToFolderMapping("admin.quanlytro.local", root, CoreWebView2HostResourceAccessKind.DenyCors);
            _web.CoreWebView2.NavigationStarting += (_, e) =>
            {
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri) || uri.GetLeftPart(UriPartial.Authority) != Origin || !uri.AbsolutePath.StartsWith("/administrator/", StringComparison.Ordinal)) e.Cancel = true;
            };
            _web.CoreWebView2.NewWindowRequested += (_, e) => e.Handled = true;
            _web.CoreWebView2.WebMessageReceived += ReceiveAsync;
            _web.CoreWebView2.Navigate(Origin + "/administrator/index.html");
            _server = QuanLyTro.Server.Program.RunAsync(_stop.Token, (db, router) =>
            {
                _router = router;
                router.DataChanged += OnDataChanged;
                _setup = new AdministratorSetup(db);
                _ready.TrySetResult(true);
            });
            var result = await _server;
            _ready.TrySetResult(false);
            if (!_closing) MessageBox.Show(this, result == 0 ? "Server đã dừng." : $"Server chưa khởi động được. Kiểm tra MySQL, QUANLYTRO_CONN và nhật ký tại {ServerLog.LogDirectory}.", Text);
        }
        catch (Exception)
        {
            _ready.TrySetResult(false);
            if (!_closing) MessageBox.Show(this, $"Không khởi động được server hoặc giao diện quản trị. Kiểm tra WebView2 Runtime, cổng TCP và nhật ký tại {ServerLog.LogDirectory}.", Text);
        }
        finally
        {
            if (_router is not null) _router.DataChanged -= OnDataChanged;
            _ready.TrySetResult(false);
        }
    }

    private void OnDataChanged(RequestRouter.TableChange change)
    {
        var token = Volatile.Read(ref _token);
        if (token is not null && !_closing && IsHandleCreated)
            _ = ForwardChangeAsync(token, change);
    }

    private async Task ForwardChangeAsync(string token, RequestRouter.TableChange change)
    {
        try
        {
            var payload = await _router!.ChangeForAsync(token, change, true);
            if (payload is null || _closing || IsDisposed || !IsHandleCreated) return;
            BeginInvoke(new Action(() =>
            {
                if (_closing || IsDisposed || token != _token || _web.CoreWebView2 is null ||
                    _web.Source?.AbsoluteUri != Origin + "/administrator/index.html") return;
                _web.CoreWebView2.PostWebMessageAsJson(payload);
            }));
        }
        catch (Exception) { /* The visible-table fallback revalidates after shutdown or database failure. */ }
    }

    private async void ReceiveAsync(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var source) || source.GetLeftPart(UriPartial.Authority) != Origin || source.AbsolutePath != "/administrator/index.html") return;
        string requestId = "";
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            requestId = doc.RootElement.GetProperty("requestId").GetString() ?? "";
            var action = doc.RootElement.GetProperty("action").GetString() ?? "";
            var data = doc.RootElement.GetProperty("data").Clone();
            object? result;
            if (action == "ADMIN_SETUP_STATUS")
            {
                var started = await _ready.Task.WaitAsync(TimeSpan.FromSeconds(10), _stop.Token);
                var available = started && _server is { IsCompleted: false } && _router is not null && _setup is not null;
                result = new
                {
                    ready = available,
                    required = available && await _setup!.RequiredAsync(),
                    message = available ? "" : $"Server chưa khởi động được. Kiểm tra MySQL, QUANLYTRO_CONN và nhật ký tại {ServerLog.LogDirectory}."
                };
            }
            else
            {
                if (_router is null || _setup is null || _server is not { IsCompleted: false } || _stop.IsCancellationRequested)
                    throw new InvalidOperationException("Server chưa sẵn sàng. Kiểm tra trạng thái kết nối trước khi tiếp tục.");
                if (action == "ADMIN_SETUP")
                {
                    await _setup.CreateAsync(data.GetProperty("username").GetString() ?? "", data.GetProperty("password").GetString() ?? "", data.GetProperty("confirmation").GetString() ?? "");
                    result = new { ok = true };
                }
                else
                {
                    var response = await _router.HandleConsoleAsync(RequestPacket.Create(action, _token, data));
                    if (response.SessionInvalid) _token = null;
                    if (!response.Success) throw new InvalidOperationException(response.Message);
                    result = response.Data;
                    if (action == ActionNames.DANG_NHAP)
                        _token = JsonSerializer.SerializeToElement(result, JsonDefaults.Options).GetProperty("token").GetString();
                    if (action == ActionNames.DANG_XUAT) _token = null;
                }
            }
            if (_closing) return;
            _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { requestId, success = true, data = result }, JsonDefaults.Options));
        }
        catch (Exception ex)
        {
            if (_closing) return;
            var message = ex is TimeoutException ? "Server khởi động chậm. Chờ một lát rồi mở lại cửa sổ quản trị."
                : ex is QuanLyTro.Shared.Models.ValidationException or QuanLyTro.Shared.Models.BusinessRuleException or InvalidOperationException
                    ? ex.Message : "Không thể hoàn tất thao tác. Kiểm tra dữ liệu và thử lại.";
            _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { requestId, success = false, message }, JsonDefaults.Options));
        }
    }

    private async void CloseAsync(object? sender, FormClosingEventArgs e)
    {
        if (_shutdownComplete) return;
        e.Cancel = true;
        if (_closing) return;
        if (MessageBox.Show(this, "Thoát sẽ dừng server và ngắt các client đang kết nối. Tiếp tục?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
        _closing = true;
        _stop.Cancel();
        try { if (_server is not null) await _server; }
        catch { /* Lỗi khởi động đã được hiển thị ở cửa sổ chính. */ }
        _shutdownComplete = true;
        Close();
    }
}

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
    private bool _exportingPdf;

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
        _transport.DataChanged += json =>
        {
            var token = Volatile.Read(ref _token);
            if (token is null || IsDisposed || !IsHandleCreated) return;
            try
            {
                BeginInvoke(new Action(() =>
                {
                    if (IsDisposed || token != _token || _vaiTro is null || _web.CoreWebView2 is null ||
                        _web.Source is not { } source || !source.AbsoluteUri.StartsWith("https://app.quanlytro.local/", StringComparison.OrdinalIgnoreCase)) return;
                    _web.CoreWebView2.PostWebMessageAsJson(json);
                }));
            }
            catch (InvalidOperationException) { }
        };
        _transport.SessionReplaced += token =>
        {
            if (IsDisposed || !IsHandleCreated) return;
            try { BeginInvoke(new Action(() => InvalidateSession(token))); }
            catch (InvalidOperationException) { }
        };
        FormClosed += (_, _) => _transport.Dispose();
        Load += async (_, _) =>
        {
            try { await InitAsync(); }
            catch (Exception ex)
            {
                if (IsDisposed || Disposing) return;
                MessageBox.Show(this,
                    $"Không thể khởi tạo giao diện WebView2 (0x{ex.HResult:X8}). Vui lòng đóng các cửa sổ ứng dụng rồi mở lại. Nếu vẫn lỗi, kiểm tra Microsoft Edge WebView2 Runtime và quyền ghi thư mục dữ liệu trình duyệt.",
                    Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        };
    }

    private async Task InitAsync()
    {
        var userData = @"E:\Apps\Browsers\QuanLyTro\ClientWebView2";
        try
        {
            Directory.CreateDirectory(userData);
            using var probe = new FileStream(Path.Combine(userData, Path.GetRandomFileName()),
                FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            userData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "QuanLyTro", "WebView2");
            Directory.CreateDirectory(userData);
        }
        _web.CreationProperties = new Microsoft.Web.WebView2.WinForms.CoreWebView2CreationProperties
        {
            Language = "vi-VN", UserDataFolder = userData
        };
        await _web.EnsureCoreWebView2Async();
        if (IsDisposed || Disposing) return;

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
        _web.CoreWebView2.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            if (!ExternalLinkPolicy.CanOpen(e.Uri, e.IsUserInitiated)) return;
            try
            {
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(e.Uri) { UseShellExecute = true });
            }
            catch (System.ComponentModel.Win32Exception)
            {
                MessageBox.Show(this, "Không mở được liên kết trong trình duyệt mặc định.",
                    Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        };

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

            // Capture event values before awaiting: WebView2 event args are callback-scoped.
            var source = e.Source;
            var requestToken = _token;
            var resp = action == "HOP_DONG_XUAT_PDF"
                ? await ExportContractPdfAsync(requestId, data, source, requestToken)
                : await _transport.SendAsync(action, requestToken, JsonSerializer.Deserialize<object>(data.GetRawText()));
            if (action == "HOP_DONG_XUAT_PDF" &&
                (requestToken != _token || !string.Equals(source, _web.Source?.AbsoluteUri, StringComparison.Ordinal)))
                return;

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

    private async Task<ResponsePacket> ExportContractPdfAsync(string requestId, JsonElement data, string source, string? token)
    {
        if (string.IsNullOrEmpty(token) || _vaiTro is not ("ChuTro" or "QuanLy" or "KhachThue") ||
            !Uri.TryCreate(source, UriKind.Absolute, out var origin) ||
            origin.Scheme != "https" || origin.Host != "app.quanlytro.local" || !origin.IsDefaultPort)
            return ResponsePacket.Fail(requestId, "Bạn không có quyền xuất hợp đồng PDF.");
        if (data.ValueKind != JsonValueKind.Object ||
            !data.TryGetProperty("noiDung", out var content) || content.ValueKind != JsonValueKind.String ||
            !data.TryGetProperty("tenFile", out var name) || name.ValueKind != JsonValueKind.String)
            return ResponsePacket.Fail(requestId, "Cần nội dung văn bản và tên tệp PDF.");
        var text = content.GetString()!;
        var fileName = name.GetString()!.Trim();
        if (string.IsNullOrWhiteSpace(text) || text.Length > 300_000 || Encoding.UTF8.GetByteCount(text) > 300_000 ||
            fileName.Length is 0 or > 120 || fileName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
            fileName.Any(char.IsControl) || fileName.EndsWith('.') ||
            !fileName.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase))
            return ResponsePacket.Fail(requestId, "Nội dung tối đa 300.000 byte; tên tệp phải hợp lệ và có đuôi .pdf.");
        if (_exportingPdf)
            return ResponsePacket.Fail(requestId, "Đang xuất PDF. Vui lòng đợi hoàn tất.");

        _exportingPdf = true;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(45));
            using var renderer = new Microsoft.Web.WebView2.WinForms.WebView2
            {
                Location = new Point(-10000, -10000), Size = new Size(794, 1123), TabStop = false
            };
            Controls.Add(renderer);
            renderer.CreateControl();
            _ = renderer.Handle;
            await renderer.EnsureCoreWebView2Async(_web.CoreWebView2.Environment).WaitAsync(timeout.Token);
            var core = renderer.CoreWebView2;
            core.Settings.IsScriptEnabled = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultScriptDialogsEnabled = false;
            core.NewWindowRequested += (_, args) => args.Handled = true;
            core.PermissionRequested += (_, args) => args.State = CoreWebView2PermissionState.Deny;
            core.DownloadStarting += (_, args) => args.Cancel = true;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (_, args) => args.Response =
                core.Environment.CreateWebResourceResponse(null, 403, "Forbidden", "");
            var loaded = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            ulong? navigationId = null;
            string? documentUri = null;
            core.NavigationStarting += (_, args) =>
            {
                if ((args.Uri != "about:blank" && args.Uri != documentUri) || navigationId.HasValue)
                    args.Cancel = true;
                else
                    navigationId = args.NavigationId;
            };
            core.NavigationCompleted += (_, args) =>
            {
                if (args.NavigationId == navigationId) loaded.TrySetResult(args.IsSuccess);
            };
            var html = """
                <!doctype html><html lang="vi"><head><meta charset="utf-8">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
                <style>@page{size:A4}body{font:12pt 'Times New Roman',serif;line-height:1.5;color:#000}
                h1{text-align:center;font-size:16pt}main{white-space:pre-wrap;overflow-wrap:anywhere}</style>
                </head><body><h1>HỢP ĐỒNG THUÊ NHÀ TRỌ</h1><main>
                """ + System.Net.WebUtility.HtmlEncode(text) + "</main></body></html>";
            documentUri = "data:text/html;charset=utf-8;base64," + Convert.ToBase64String(Encoding.UTF8.GetBytes(html));
            core.NavigateToString(html);
            if (!await loaded.Task.WaitAsync(timeout.Token))
                throw new InvalidOperationException("PDF document navigation failed.");
            var settings = core.Environment.CreatePrintSettings();
            settings.PageWidth = 210 / 25.4;
            settings.PageHeight = 297 / 25.4;
            settings.MarginTop = settings.MarginBottom = settings.MarginLeft = settings.MarginRight = 20 / 25.4;
            settings.ShouldPrintHeaderAndFooter = false;
            var printing = core.PrintToPdfStreamAsync(settings);
            Stream pdf;
            try { pdf = await printing.WaitAsync(timeout.Token); }
            catch
            {
                // A timed-out native print can finish later; its stream still needs disposal.
                _ = printing.ContinueWith(task =>
                {
                    if (task.Status == TaskStatus.RanToCompletion) task.Result?.Dispose();
                    else _ = task.Exception;
                }, TaskScheduler.Default);
                throw;
            }
            using (pdf)
            using (var bytes = new MemoryStream())
            {
                await pdf.CopyToAsync(bytes, timeout.Token);
                if (bytes.Length < 5 || !bytes.GetBuffer().AsSpan(0, 5).SequenceEqual("%PDF-"u8))
                    throw new InvalidDataException("WebView2 did not return a PDF.");
                return ResponsePacket.Ok(requestId, new
                {
                    noiDungBase64 = Convert.ToBase64String(bytes.GetBuffer(), 0, checked((int)bytes.Length)),
                    tenFile = fileName,
                    loaiFile = "application/pdf"
                });
            }
        }
        finally { _exportingPdf = false; }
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

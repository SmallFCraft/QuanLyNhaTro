using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services;

/// <summary>Giao dịch tiền vào lấy từ SePay API v2.</summary>
public sealed record SePayGiaoDich(string Ma, string NoiDung, long SoTien, DateTime Ngay, string SoTaiKhoan = "", string NganHang = "");

/// <summary>
/// Đọc giao dịch ngân hàng qua SePay API v2 bằng API token lưu ở cau_hinh_he_thong.
/// Token chỉ đi từ server ra SePay, không lộ xuống client.
/// ponytail: chỉ quét tiền vào 90 ngày gần nhất, tối đa 10 trang × 100 giao dịch;
/// nếu cơ sở có lượng giao dịch lớn hơn thì nâng giới hạn hoặc lọc theo ngày khi gọi.
/// </summary>
public class SePayClient
{
    private const string BaseUrl = "https://userapi.sepay.vn/v2/transactions";
    private readonly HttpClient _http;

    public SePayClient(HttpClient? http = null) => _http = http ?? new HttpClient { Timeout = TimeSpan.FromSeconds(10) };

    /// <summary>
    /// Lấy giao dịch tiền vào; locNoiDung (nếu có) gửi qua q để giảm dữ liệu trả về.
    /// Payload hỏng, phân trang không đọc hết hoặc lỗi mạng đều ném BusinessRuleException —
    /// không bao giờ trả danh sách rỗng giả để UI báo "không có giao dịch" sai sự thật.
    /// </summary>
    public virtual async Task<List<SePayGiaoDich>> LayGiaoDichVaoAsync(string token, string? locNoiDung)
    {
        var ketQua = new List<SePayGiaoDich>();
        var tuNgay = DateTime.Now.AddDays(-90).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var conTrang = false;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        for (var page = 1; page <= 10; page++)
        {
            var url = new StringBuilder(BaseUrl)
                .Append("?transfer_type=in&per_page=100&transaction_date_from=").Append(tuNgay);
            if (!string.IsNullOrWhiteSpace(locNoiDung))
                url.Append("&q=").Append(Uri.EscapeDataString(locNoiDung));
            if (page > 1) url.Append("&page=").Append(page);

            JsonDocument doc;
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, url.ToString());
                req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
                using var res = await _http.SendAsync(req, timeout.Token);
                if (!res.IsSuccessStatusCode) throw LoiHttp(res.StatusCode);
                doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(timeout.Token));
            }
            catch (BusinessRuleException) { throw; }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
            {
                throw new BusinessRuleException("Không kết nối được SePay. Kiểm tra mạng rồi thử lại.");
            }
            catch (JsonException)
            {
                throw new BusinessRuleException("SePay trả dữ liệu không đọc được. Vui lòng thử lại sau.");
            }

            using (doc)
            {
                var root = doc.RootElement;
                if (!root.TryGetProperty("status", out var status) || status.GetString() != "success")
                    throw new BusinessRuleException("SePay trả phản hồi không hợp lệ. Vui lòng thử lại sau.");
                if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array)
                    throw new BusinessRuleException("SePay trả phản hồi không hợp lệ. Vui lòng thử lại sau.");

                foreach (var t in data.EnumerateArray())
                {
                    if (t.TryGetProperty("transfer_type", out var tt) && tt.GetString() != "in") continue;
                    var soTien = t.TryGetProperty("amount_in", out var ai) && ai.TryGetInt64(out var v) ? v : 0;
                    if (soTien <= 0) continue;
                    var ma = t.TryGetProperty("id", out var idEl) ? idEl.GetString() : null;
                    if (string.IsNullOrWhiteSpace(ma) || ma.Length > 64)
                        throw new BusinessRuleException("SePay trả giao dịch thiếu mã không hợp lệ. Vui lòng thử lại sau.");
                    var ngayText = t.TryGetProperty("transaction_date", out var td) ? td.GetString() : null;
                    if (!DateTime.TryParseExact(ngayText, "yyyy-MM-dd HH:mm:ss",
                            CultureInfo.InvariantCulture, DateTimeStyles.None, out var ngay))
                        throw new BusinessRuleException("SePay trả giao dịch thiếu ngày hợp lệ. Vui lòng thử lại sau.");
                    var noiDung = t.TryGetProperty("transaction_content", out var nd) ? nd.GetString() ?? "" : "";
                    ketQua.Add(new SePayGiaoDich(ma!, noiDung, soTien, ngay,
                        t.TryGetProperty("account_number", out var acc) ? acc.GetString() ?? "" : "",
                        t.TryGetProperty("bank_brand_name", out var bank) ? bank.GetString() ?? "" : ""));
                }

                if (!root.TryGetProperty("meta", out var meta) || !meta.TryGetProperty("pagination", out var pg)
                    || !pg.TryGetProperty("has_more", out var hm) || hm.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                    throw new BusinessRuleException("SePay trả phân trang không hợp lệ. Vui lòng thử lại sau.");
                conTrang = hm.GetBoolean();
            }
            if (!conTrang) break;
        }
        if (conTrang)
            throw new BusinessRuleException("SePay có quá nhiều giao dịch để đối soát một lượt. Hãy thử lại sau.");
        return ketQua;
    }

    private static BusinessRuleException LoiHttp(HttpStatusCode code) => code switch
    {
        HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden =>
            new BusinessRuleException("API token SePay không hợp lệ hoặc đã bị thu hồi. Kiểm tra lại ở tab Cài đặt."),
        HttpStatusCode.TooManyRequests =>
            new BusinessRuleException("SePay đang giới hạn tần suất gọi. Vui lòng thử lại sau ít giây."),
        _ => new BusinessRuleException($"SePay trả lỗi {(int)code}. Vui lòng thử lại sau.")
    };

    /// <summary>
    /// Chuẩn hóa nội dung để so khớp: bỏ dấu tiếng Việt, chữ hoa, mọi dấu phân cách thành khoảng trắng.
    /// Ảnh VietQR dùng boDauMemo() phía client nên nội dung thật có thể là "P01 2026 11" thay vì "P01 2026-11".
    /// </summary>
    public static string ChuanHoa(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return "";
        var sb = new StringBuilder(text.Length);
        foreach (var c in text.Normalize(NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark) continue;
            sb.Append(c is 'đ' or 'Đ' ? 'd' : c);
        }
        var parts = sb.ToString().ToUpperInvariant()
            .Split(new[] { ' ', '-', '_', '.', ',', '/', ':', ';', '\t', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
        return string.Join(' ', parts);
    }

    /// <summary>Nội dung giao dịch có chứa "&lt;phòng&gt; &lt;kỳ&gt;" không, kể cả khi ngân hàng bỏ hết dấu phân cách.</summary>
    public static bool KhopNoiDung(string? noiDungGiaoDich, string soPhong, string kyCuoc)
    {
        var memo = ChuanHoa($"{soPhong} {kyCuoc}");
        if (memo.Length == 0) return false;
        var noiDung = ChuanHoa(noiDungGiaoDich);
        if (noiDung.Length == 0) return false;
        return $" {noiDung} ".Contains($" {memo} ", StringComparison.Ordinal)
            || $" {noiDung} ".Contains($" {memo.Replace(" ", "")} ", StringComparison.Ordinal);
    }
}

using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.RegularExpressions;
using System.Text.Unicode;

namespace QuanLyTro.Server.Services.Email;

public record BookingEmailData(int DatLichId, string Email, string HoTen, string SoPhong, string TenKhu,
    decimal GiaThue, DateTime ThoiGian, string DiaChi, string? NhanVienTen = null);

public static class EmailTemplates
{
    private static readonly CultureInfo Vietnamese = CultureInfo.GetCultureInfo("vi-VN");
    private static readonly HtmlEncoder Encoder = HtmlEncoder.Create(UnicodeRanges.All);
    private static string Escape(string value) => Encoder.Encode(value);
    private static string Time(BookingEmailData b) => b.ThoiGian.ToString("HH:mm, dddd dd/MM/yyyy", Vietnamese);
    private static string Details(BookingEmailData b) => $"Phòng {b.SoPhong}, {b.TenKhu} · {b.GiaThue.ToString("N0", Vietnamese)} đ/tháng\nHẹn xem: {Time(b)}\nĐịa chỉ: {b.DiaChi}";
    private static Dictionary<string, string> Fields(BookingEmailData b) => new()
    {
        ["NAME"] = b.HoTen, ["ROOM"] = b.SoPhong, ["TIME"] = Time(b), ["ADDRESS"] = b.DiaChi,
        ["AREA_LINE"] = $"{b.TenKhu} · {b.GiaThue.ToString("N0", Vietnamese)} đ/tháng"
    };

    private static string Render(string template, Dictionary<string, string> values, string? rowKey = null, string? row = null)
    {
        using var stream = typeof(EmailTemplates).Assembly.GetManifestResourceStream($"QuanLyTro.Server.Services.Email.Templates.{template}.html")
            ?? throw new InvalidOperationException("Thiếu mẫu email.");
        using var reader = new StreamReader(stream);
        // One pass: user text containing template markers must never be interpreted again.
        return Regex.Replace(reader.ReadToEnd(), @"\{\{([A-Z_]+)\}\}", match =>
            match.Groups[1].Value == rowKey ? row ?? "" : Escape(values[match.Groups[1].Value]));
    }

    public static EmailMessage Verification(string email, string code)
    {
        if (code.Length != 6 || code.Any(c => !char.IsAsciiDigit(c))) throw new ArgumentException("Mã phải có 6 chữ số.", nameof(code));
        return new(email, "Xác minh email của bạn", Render("verification", new()
        {
            ["PREHEADER"] = "Hoàn tất xác minh email để tạo tài khoản.", ["CODE"] = code
        }), $"Xác minh email của bạn\nMã xác minh: {code}\nCó hiệu lực 10 phút. Nếu bạn không yêu cầu, hãy bỏ qua thư này.", "verification");
    }

    public static EmailMessage Received(BookingEmailData booking, string receipt)
    {
        var fields = Fields(booking);
        fields["PREHEADER"] = "Lịch hẹn đang chờ duyệt. Hãy lưu mã tra cứu trong thư.";
        fields["RECEIPT"] = receipt;
        return new(booking.Email, "Đã nhận yêu cầu xem phòng", Render("received", fields),
            $"Chào {booking.HoTen},\nYêu cầu đang chờ duyệt.\n{Details(booking)}\nMã tra cứu: {receipt}\nMở ứng dụng để tra cứu. Đăng ký và xác minh đúng email này để tự gắn lịch vào tài khoản.", "received", booking.DatLichId);
    }

    public static EmailMessage Approved(BookingEmailData booking)
    {
        var fields = Fields(booking);
        fields["PREHEADER"] = "Lịch xem phòng đã được duyệt. Hãy kiểm tra giờ hẹn và địa chỉ.";
        var pickup = string.IsNullOrWhiteSpace(booking.NhanVienTen) ? "" : $"Nhân viên {booking.NhanVienTen} sẽ đón bạn tại phòng";
        var row = pickup.Length == 0 ? "" : $"<tr><td class=\"label\" style=\"font:12px Arial;color:#5b6b7c;\">Đón tiếp</td><td class=\"text\" style=\"font:14px/1.6 Arial;color:#334155;\">{Escape(pickup)}</td></tr>";
        return new(booking.Email, "Lịch xem phòng đã được duyệt", Render("approved", fields, "PICKUP_ROW", row),
            $"Chào {booking.HoTen},\nLịch hẹn đã được duyệt.\n{Details(booking)}\n{pickup}\nMang CCCD bản gốc nếu bạn định thuê. Mở ứng dụng để xem lịch.", "approved", booking.DatLichId);
    }

    public static EmailMessage Rejected(BookingEmailData booking, string reason)
    {
        var fields = Fields(booking);
        fields["PREHEADER"] = "Lịch hẹn không còn diễn ra. Xem lý do trong thư.";
        fields["REASON"] = reason;
        return new(booking.Email, "Lịch xem phòng bị từ chối", Render("rejected", fields),
            $"Chào {booking.HoTen},\nLịch hẹn không còn diễn ra.\n{Details(booking)}\nLý do: {reason}\nMở ứng dụng để xem phòng khác và đặt lịch mới.", "rejected", booking.DatLichId);
    }

    public static EmailMessage AccountReady(string email, int boundCount, BookingEmailData? singleBooking = null)
    {
        if (boundCount < 1) throw new ArgumentOutOfRangeException(nameof(boundCount));
        var detail = boundCount == 1 && singleBooking is not null ? $"{singleBooking.SoPhong} · {Time(singleBooking)}" : "";
        var row = detail.Length == 0 ? "" : $"<tr><td class=\"label\" style=\"font:12px Arial;color:#5b6b7c;\">Lịch đã gắn</td><td class=\"text\" style=\"font:16px/1.4 Arial;color:#0f172a;\">{Escape(detail)}</td></tr>";
        return new(email, "Tài khoản đã sẵn sàng", Render("account-ready", new()
        {
            ["PREHEADER"] = "Đăng nhập bằng CCCD để theo dõi trạng thái lịch trong ứng dụng.",
            ["NAME"] = singleBooking?.HoTen ?? "bạn", ["BOUND_COUNT"] = boundCount.ToString(Vietnamese)
        }, "BOUND_ROW", row), $"Tài khoản đã sẵn sàng. {boundCount} lịch hẹn đã được gắn vào tài khoản.\n{detail}\nĐăng nhập bằng CCCD và mật khẩu bạn vừa tạo. Mở ứng dụng để xem trạng thái hiện tại của lịch.", "account-ready", singleBooking?.DatLichId);
    }
}

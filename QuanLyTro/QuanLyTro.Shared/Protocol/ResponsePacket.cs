namespace QuanLyTro.Shared.Protocol;

public sealed record ResponsePacket(string RequestId, bool Success, string Message, object? Data)
{
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public bool SessionInvalid { get; init; }

    public static ResponsePacket InvalidSession(string requestId) =>
        Fail(requestId, "Phiên đăng nhập không còn hiệu lực. Vui lòng đăng nhập lại.") with { SessionInvalid = true };

    public static ResponsePacket Ok(string requestId, object? data = null, string message = "") =>
        new(requestId, true, message, data);

    public static ResponsePacket Fail(string requestId, string message) =>
        new(requestId, false, message, null);
}

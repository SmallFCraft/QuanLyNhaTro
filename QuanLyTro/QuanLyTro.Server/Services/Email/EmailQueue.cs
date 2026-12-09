using System.Threading.Channels;
using QuanLyTro.Server.Network;

namespace QuanLyTro.Server.Services.Email;

public sealed class EmailQueue : IAsyncDisposable
{
    private readonly Channel<EmailMessage> _messages;
    private readonly CancellationTokenSource _stop = new();
    private readonly Task _worker;
    private int _disposed;

    public EmailQueue(IEmailSender sender, int capacity = 100)
    {
        ArgumentNullException.ThrowIfNull(sender);
        ArgumentOutOfRangeException.ThrowIfLessThan(capacity, 1);
        _messages = Channel.CreateBounded<EmailMessage>(new BoundedChannelOptions(capacity)
        {
            SingleReader = true, FullMode = BoundedChannelFullMode.Wait
        });
        _worker = Task.Run(async () =>
        {
            try
            {
                await foreach (var message in _messages.Reader.ReadAllAsync(_stop.Token))
                {
                    try { await sender.SendAsync(message, _stop.Token); }
                    catch (OperationCanceledException) when (_stop.IsCancellationRequested) { break; }
                    catch (Exception) { Log(message, "send-failed"); }
                }
            }
            catch (OperationCanceledException) when (_stop.IsCancellationRequested) { }
        });
    }

    public bool TryEnqueue(EmailMessage message)
    {
        if (_messages.Writer.TryWrite(message)) return true;
        Log(message, "queue-unavailable");
        return false;
    }

    private static void Log(EmailMessage message, string kind)
    {
        var type = message.Type is "received" or "approved" or "rejected" or "account-ready" or "verification" ? message.Type : "unknown";
        ServerLog.Write("ERROR", $"Email type={type} businessId={message.BusinessId?.ToString() ?? "-"} error={kind}");
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0) return;
        _messages.Writer.TryComplete();
        _stop.Cancel();
        await _worker;
        _stop.Dispose();
    }
}

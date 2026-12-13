using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Server.Services.Email;

public record EmailChallenge(string YeuCauId, int HetHanSauGiay, int GuiLaiSauGiay);

public sealed class EmailVerification(IEmailSender sender, TimeProvider? clock = null)
{
    private readonly TimeProvider _clock = clock ?? TimeProvider.System;
    // ponytail: one short state lock; shard by email only if contention becomes measurable.
    private readonly object _gate = new();
    private readonly Dictionary<string, Challenge> _challenges = new(StringComparer.Ordinal);
    private readonly Dictionary<string, Queue<DateTimeOffset>> _attempts = new(StringComparer.Ordinal);
    private readonly Queue<DateTimeOffset> _processAttempts = new();
    private readonly HashSet<string> _sending = new(StringComparer.Ordinal);

    public async Task<EmailChallenge> RequestCodeAsync(string email)
    {
        email = EmailAddress.NormalizePublicEmail(email);
        lock (_gate)
        {
            var now = _clock.GetUtcNow();
            Prune(now);
            _attempts.TryGetValue(email, out var attempts);
            if (_sending.Contains(email) || _processAttempts.Count >= 60 || attempts is { Count: >= 5 }
                || (attempts is { Count: > 0 } && now - attempts.Last() < TimeSpan.FromSeconds(60)))
                throw new BusinessRuleException("Bạn đã yêu cầu mã quá nhiều lần. Vui lòng thử lại sau.");
            if (attempts == null) _attempts[email] = attempts = new();
            attempts.Enqueue(now);
            _processAttempts.Enqueue(now);
            _sending.Add(email);
        }

        try
        {
            var id = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
            var code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);
            using var budget = new CancellationTokenSource(TimeSpan.FromSeconds(8), _clock);
            await sender.SendAsync(EmailTemplates.Verification(email, code), budget.Token).WaitAsync(budget.Token);
            lock (_gate)
            {
                _challenges[email] = new Challenge(id, Hash(id, code), _clock.GetUtcNow().AddMinutes(10));
            }
            return new EmailChallenge(id, 600, 60);
        }
        catch (Exception)
        {
            throw new BusinessRuleException("Không thể gửi email xác minh lúc này. Vui lòng thử lại sau.");
        }
        finally
        {
            lock (_gate) _sending.Remove(email);
        }
    }

    public Task<string> ConsumeAsync(string? email, string? yeuCauId, string? maXacMinh)
    {
        email = EmailAddress.Normalize(email);
        lock (_gate)
        {
            Prune(_clock.GetUtcNow());
            if (!_challenges.TryGetValue(email, out var challenge) || challenge.Id != yeuCauId)
                throw InvalidCode();
            var code = maXacMinh?.Trim();
            var valid = code is { Length: 6 } && code.All(c => c is >= '0' and <= '9')
                && CryptographicOperations.FixedTimeEquals(challenge.Hash, Hash(challenge.Id, code));
            if (!valid)
            {
                if (++challenge.Errors >= 5) _challenges.Remove(email);
                throw InvalidCode();
            }
            _challenges.Remove(email);
            return Task.FromResult(email);
        }
    }

    /// <summary>Đăng ký khi tắt xác thực email: ghi một mốc vào cùng trần tiến trình 60/giờ với xin mã; false nếu trần đã đầy.</summary>
    public bool TryAdmitRegistration()
    {
        lock (_gate)
        {
            var now = _clock.GetUtcNow();
            Prune(now);
            if (_processAttempts.Count >= 60) return false;
            _processAttempts.Enqueue(now);
            return true;
        }
    }

    private void Prune(DateTimeOffset now)
    {
        foreach (var email in _challenges.Where(x => x.Value.Expires <= now).Select(x => x.Key).ToArray())
            _challenges.Remove(email);
        var cutoff = now.AddHours(-1);
        foreach (var pair in _attempts.ToArray())
        {
            while (pair.Value.TryPeek(out var time) && time <= cutoff) pair.Value.Dequeue();
            if (pair.Value.Count == 0) _attempts.Remove(pair.Key);
        }
        while (_processAttempts.TryPeek(out var time) && time <= cutoff) _processAttempts.Dequeue();
    }

    private static byte[] Hash(string id, string code) => SHA256.HashData(Encoding.UTF8.GetBytes(id + code));
    private static ValidationException InvalidCode() => new("Mã xác minh không hợp lệ hoặc đã hết hạn. Vui lòng xin mã mới.");

    private sealed class Challenge(string id, byte[] hash, DateTimeOffset expires)
    {
        public string Id { get; } = id;
        public byte[] Hash { get; } = hash;
        public DateTimeOffset Expires { get; } = expires;
        public int Errors { get; set; }
    }
}

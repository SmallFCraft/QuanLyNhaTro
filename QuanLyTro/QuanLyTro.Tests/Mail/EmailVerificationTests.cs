using System.Text.RegularExpressions;
using QuanLyTro.Server.Services.Email;
using QuanLyTro.Shared.Models;

namespace QuanLyTro.Tests.Mail;

[TestClass]
public class EmailVerificationTests
{
    private const string Email = "Name@example.com";

    [TestMethod]
    public async Task Challenge_NormalizesEmail_TrimsCode_AndCannotReplay()
    {
        var sender = new FakeSender();
        var service = new EmailVerification(sender);
        var challenge = await service.RequestCodeAsync(" Name@EXAMPLE.COM ");
        Assert.AreEqual(600, challenge.HetHanSauGiay);
        Assert.AreEqual(60, challenge.GuiLaiSauGiay);
        Assert.IsTrue(challenge.YeuCauId.Length >= 32);
        StringAssert.Matches(sender.Code, new Regex("^[0-9]{6}$"));
        Assert.AreEqual(Email, await service.ConsumeAsync(Email, challenge.YeuCauId, " \t" + sender.Code + "\r\n"));
        await Invalid(service, Email, challenge.YeuCauId, sender.Code);
    }

    [TestMethod]
    public async Task FailedResend_PreservesPreviousCode_AndCountsAgainstCooldown()
    {
        var clock = new FakeClock();
        var sender = new FakeSender();
        var service = new EmailVerification(sender, clock);
        var original = await service.RequestCodeAsync(Email);
        var oldCode = sender.Code;
        clock.Advance(TimeSpan.FromMinutes(1));
        sender.Fail = true;
        var error = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => service.RequestCodeAsync(Email));
        Assert.IsFalse(error.Message.Contains("SMTP-secret"));
        sender.Fail = false;
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => service.RequestCodeAsync(Email));
        Assert.AreEqual(Email, await service.ConsumeAsync(Email, original.YeuCauId, oldCode));
    }

    [TestMethod]
    public async Task SuccessfulResend_ReplacesOnlyPreviousChallenge()
    {
        var clock = new FakeClock();
        var sender = new FakeSender();
        var service = new EmailVerification(sender, clock);
        var original = await service.RequestCodeAsync(Email);
        var oldCode = sender.Code;
        clock.Advance(TimeSpan.FromMinutes(1));
        var replacement = await service.RequestCodeAsync(Email);
        Assert.AreNotEqual(original.YeuCauId, replacement.YeuCauId);
        await Invalid(service, Email, original.YeuCauId, oldCode);
        Assert.AreEqual(Email, await service.ConsumeAsync(Email, replacement.YeuCauId, sender.Code));
    }

    [TestMethod]
    public async Task WrongEmailOrId_DoesNotUseUpMatchingChallengeAttempts()
    {
        var sender = new FakeSender();
        var service = new EmailVerification(sender);
        var challenge = await service.RequestCodeAsync(Email);
        for (var i = 0; i < 6; i++)
        {
            await Invalid(service, "other@example.com", challenge.YeuCauId, sender.Code);
            await Invalid(service, Email, "wrong-id", sender.Code);
        }
        Assert.AreEqual(Email, await service.ConsumeAsync(Email, challenge.YeuCauId, sender.Code));
    }

    [TestMethod]
    public async Task FifthWrongCode_RemovesChallenge_IncludingMalformedCodes()
    {
        var sender = new FakeSender();
        var service = new EmailVerification(sender);
        var challenge = await service.RequestCodeAsync(Email);
        foreach (var bad in new string?[] { null, "", "１２３４５６", "123 45", "12345x" })
            await Invalid(service, Email, challenge.YeuCauId, bad);
        await Invalid(service, Email, challenge.YeuCauId, sender.Code);
    }

    [TestMethod]
    public async Task Expiry_RejectsAtTenMinutes()
    {
        var clock = new FakeClock();
        var sender = new FakeSender();
        var service = new EmailVerification(sender, clock);
        var challenge = await service.RequestCodeAsync(Email);
        clock.Advance(TimeSpan.FromMinutes(10));
        await Invalid(service, Email, challenge.YeuCauId, sender.Code);
    }

    [TestMethod]
    public async Task ConcurrentConsume_HasExactlyOneSuccess()
    {
        var sender = new FakeSender();
        var service = new EmailVerification(sender);
        var challenge = await service.RequestCodeAsync(Email);
        var results = await Task.WhenAll(Enumerable.Range(0, 24).Select(_ => Task.Run(async () =>
        {
            try { return await service.ConsumeAsync(Email, challenge.YeuCauId, sender.Code) == Email; }
            catch (ValidationException) { return false; }
        })));
        Assert.AreEqual(1, results.Count(x => x));
    }

    [TestMethod]
    public async Task PerEmailRates_CountFailedSends_AndResetAfterHour()
    {
        var clock = new FakeClock();
        var sender = new FakeSender { Fail = true };
        var service = new EmailVerification(sender, clock);
        for (var i = 0; i < 5; i++)
        {
            await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => service.RequestCodeAsync(Email));
            await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => service.RequestCodeAsync(Email));
            clock.Advance(TimeSpan.FromMinutes(1));
        }
        Assert.AreEqual(5, sender.Calls);
        sender.Fail = false;
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => service.RequestCodeAsync(Email));
        await service.RequestCodeAsync("other@example.com");
        clock.Advance(TimeSpan.FromMinutes(55));
        await service.RequestCodeAsync(Email);
    }

    [TestMethod]
    public async Task ProcessRate_CountsFailedSendsAcrossEmails_AndResetsAfterHour()
    {
        var clock = new FakeClock();
        var sender = new FakeSender { Fail = true };
        var service = new EmailVerification(sender, clock);
        for (var i = 0; i < 60; i++)
            await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => service.RequestCodeAsync($"user{i}@example.com"));
        sender.Fail = false;
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => service.RequestCodeAsync("last@example.com"));
        Assert.AreEqual(60, sender.Calls);
        clock.Advance(TimeSpan.FromHours(1));
        await service.RequestCodeAsync("last@example.com");
    }

    [TestMethod]
    public void Admission_CapsAtSixtyPerHour_AndResetsAfterHour()
    {
        var clock = new FakeClock();
        var service = new EmailVerification(new FakeSender(), clock);
        for (var i = 0; i < 60; i++) Assert.IsTrue(service.TryAdmitRegistration());
        Assert.IsFalse(service.TryAdmitRegistration());
        clock.Advance(TimeSpan.FromHours(1));
        Assert.IsTrue(service.TryAdmitRegistration());
    }

    [TestMethod]
    public async Task Admission_SharesProcessBudgetWithCodeRequests()
    {
        var codeFirst = new EmailVerification(new FakeSender { Fail = true }, new FakeClock());
        for (var i = 0; i < 60; i++)
            await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => codeFirst.RequestCodeAsync($"user{i}@example.com"));
        Assert.IsFalse(codeFirst.TryAdmitRegistration());

        var admissionFirst = new EmailVerification(new FakeSender(), new FakeClock());
        for (var i = 0; i < 60; i++) Assert.IsTrue(admissionFirst.TryAdmitRegistration());
        var denied = await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => admissionFirst.RequestCodeAsync("last@example.com"));
        Assert.AreEqual("Bạn đã yêu cầu mã quá nhiều lần. Vui lòng thử lại sau.", denied.Message);
    }

    [TestMethod]
    public async Task PendingSend_DoesNotActivateCodeOrBlockOtherEmails_AndReservesCooldown()
    {
        var sender = new FakeSender { Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously) };
        var clock = new FakeClock();
        var service = new EmailVerification(sender, clock);
        var pending = service.RequestCodeAsync(Email);
        await Invalid(service, Email, "any-id", sender.Code);
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => service.RequestCodeAsync(Email));
        var gate = sender.Gate;
        sender.Gate = null;
        await service.RequestCodeAsync("other@example.com").WaitAsync(TimeSpan.FromSeconds(2));
        gate.SetResult();
        await pending;
        Assert.AreEqual(2, sender.Calls);
    }

    [TestMethod]
    public async Task GeneratedLeadingZero_IsPreserved()
    {
        var clock = new FakeClock();
        var sender = new FakeSender();
        var service = new EmailVerification(sender, clock);
        for (var i = 0; i < 300; i++)
        {
            var challenge = await service.RequestCodeAsync(Email);
            if (sender.Code[0] == '0')
            {
                Assert.AreEqual(Email, await service.ConsumeAsync(Email, challenge.YeuCauId, sender.Code));
                return;
            }
            clock.Advance(TimeSpan.FromHours(1));
        }
        Assert.Fail("No leading zero in 300 cryptographically random codes.");
    }

    [TestMethod]
    public async Task HangingSender_TimesOutOnInjectedClock_WithoutActivatingChallenge()
    {
        var clock = new FakeClock();
        var sender = new FakeSender { FailOnCancel = true };
        var service = new EmailVerification(sender, clock);
        var pending = service.RequestCodeAsync(Email);
        clock.Advance(TimeSpan.FromSeconds(8));
        await Assert.ThrowsExceptionAsync<BusinessRuleException>(() => pending);
        Assert.AreEqual(1, sender.Calls);
        await Invalid(service, Email, "any-id", sender.Code);
    }

    [TestMethod]
    public async Task MalformedEmail_IsRejectedWithoutSending()
    {
        var sender = new FakeSender();
        var service = new EmailVerification(sender);
        await Assert.ThrowsExceptionAsync<ValidationException>(() => service.RequestCodeAsync("not-an-email"));
        await Assert.ThrowsExceptionAsync<ValidationException>(() => service.ConsumeAsync(null, "any-id", "123456"));
        Assert.AreEqual(0, sender.Calls);
    }

    private static Task Invalid(EmailVerification service, string? email, string? id, string? code) =>
        Assert.ThrowsExceptionAsync<ValidationException>(() => service.ConsumeAsync(email, id, code));

    private sealed class FakeClock : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 12, 5, 0, 0, 0, TimeSpan.Zero);
        private readonly List<FakeTimer> _timers = new();
        public override DateTimeOffset GetUtcNow() => _now;
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = new FakeTimer(this, callback, state, dueTime, period);
            _timers.Add(timer);
            return timer;
        }
        public void Advance(TimeSpan by)
        {
            _now += by;
            foreach (var timer in _timers.ToArray()) timer.FireIfDue(_now);
        }

        private sealed class FakeTimer(FakeClock clock, TimerCallback callback, object? state,
            TimeSpan dueTime, TimeSpan period) : ITimer
        {
            private DateTimeOffset _due = dueTime == Timeout.InfiniteTimeSpan ? DateTimeOffset.MaxValue : clock._now + dueTime;
            private TimeSpan _period = period;
            public bool Change(TimeSpan nextDue, TimeSpan nextPeriod)
            {
                _period = nextPeriod;
                _due = nextDue == Timeout.InfiniteTimeSpan ? DateTimeOffset.MaxValue : clock._now + nextDue;
                return true;
            }
            public void Dispose() => _due = DateTimeOffset.MaxValue;
            public ValueTask DisposeAsync() { Dispose(); return ValueTask.CompletedTask; }
            public void FireIfDue(DateTimeOffset now)
            {
                if (_due > now) return;
                _due = _period == Timeout.InfiniteTimeSpan ? DateTimeOffset.MaxValue : now + _period;
                callback(state);
            }
        }
    }

    private sealed class FakeSender : IEmailSender
    {
        public bool Fail { get; set; }
        public bool FailOnCancel { get; set; }
        public int Calls { get; private set; }
        public string Code { get; private set; } = "";
        public TaskCompletionSource? Gate { get; set; }
        public async Task SendAsync(EmailMessage message, CancellationToken cancellationToken = default)
        {
            Calls++;
            Code = Regex.Match(message.TextBody, @"(?<![0-9])[0-9]{6}(?![0-9])").Value;
            if (Fail) throw new InvalidOperationException("SMTP-secret");
            if (FailOnCancel) await Task.Delay(Timeout.Infinite, cancellationToken);
            if (Gate != null) await Gate.Task;
        }
    }
}

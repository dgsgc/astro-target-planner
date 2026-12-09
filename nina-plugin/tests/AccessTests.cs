using MosaicPlannerBridge;
using Xunit;

// Profiles A and B, each with its own on/off switch and its own paired tokens, like the plugin's per-profile settings.
class FakeStore : IAccessStore {
    public string ActiveProfileId { get; set; } = "A";
    public Dictionary<string, bool> On = new() { ["A"] = true, ["B"] = false };
    public Dictionary<string, IReadOnlyList<string>> Tokens = new();
    public bool Enabled => On.GetValueOrDefault(ActiveProfileId);
    public IReadOnlyList<string> TokenHashes {
        get => Tokens.GetValueOrDefault(ActiveProfileId) ?? Array.Empty<string>();
        set => Tokens[ActiveProfileId] = value;
    }
}

public class AccessTests {
    readonly FakeStore store = new();
    DateTime clock = new(2026, 12, 9, 20, 0, 0, DateTimeKind.Utc);
    readonly Access access;

    public AccessTests() { access = new Access(store, () => clock); }

    string PairedToken() {
        var (token, refused) = access.Pair(access.NewCode());
        Assert.Null(refused);
        return token!;
    }

    static string Bearer(string token) => $"Bearer {token}";

    [Fact]
    public void Unpaired_client_is_refused_and_told_to_pair() {
        var (profile, refused) = access.Authorize(null, null);
        Assert.Null(profile);
        Assert.Equal(401, refused!.Code);
        Assert.True(refused.Pair);
        Assert.Equal(401, access.Authorize("Bearer ", null).Refused!.Code);
        Assert.Equal(401, access.Authorize("Basic abc", null).Refused!.Code);
    }

    [Fact]
    public void Made_up_token_is_refused() {
        PairedToken();
        Assert.Equal(401, access.Authorize(Bearer("not-a-real-token"), null).Refused!.Code);
    }

    [Fact]
    public void Paired_client_gets_the_loaded_profile() {
        var token = PairedToken();
        var (profile, refused) = access.Authorize(Bearer(token), null);
        Assert.Null(refused);
        Assert.Equal("A", profile);
        Assert.Equal("A", access.Authorize(Bearer(token), "a").ProfileId);   // ids compare without case
    }

    [Fact]
    public void Other_profile_is_refused_even_when_paired() {
        var token = PairedToken();
        var refused = access.Authorize(Bearer(token), "B").Refused;
        Assert.Equal(403, refused!.Code);
        Assert.False(refused.Pair);
    }

    [Fact]
    public void Switched_off_profile_refuses_everything() {
        var token = PairedToken();
        store.On["A"] = false;
        Assert.Equal(403, access.Authorize(Bearer(token), null).Refused!.Code);
        var code = access.NewCode();
        Assert.Null(access.Pair(code).Token);
    }

    [Fact]
    public void Token_from_one_profile_does_not_work_in_another() {
        var token = PairedToken();
        store.On["B"] = true;
        store.ActiveProfileId = "B";
        Assert.Equal(401, access.Authorize(Bearer(token), null).Refused!.Code);
        Assert.Equal(401, access.Authorize(Bearer(token), "A").Refused!.Code);
    }

    [Fact]
    public void Code_made_in_one_profile_cannot_pair_another() {
        var code = access.NewCode();
        store.On["B"] = true;
        store.ActiveProfileId = "B";
        Assert.Null(access.Pair(code).Token);
        Assert.Empty(store.TokenHashes);
    }

    [Fact]
    public void Pairing_needs_a_code_from_NINA() {
        var (token, refused) = access.Pair("ABC123");
        Assert.Null(token);
        Assert.True(refused!.Pair);
        Assert.Empty(store.TokenHashes);
    }

    [Fact]
    public void Code_works_once() {
        var code = access.NewCode();
        Assert.NotNull(access.Pair(code).Token);
        Assert.Null(access.Pair(code).Token);
        Assert.Single(store.TokenHashes);
    }

    [Fact]
    public void Code_runs_out_after_ten_minutes() {
        var code = access.NewCode();
        clock += Access.CodeLife;
        Assert.Null(access.PendingCode);
        Assert.Null(access.Pair(code).Token);
    }

    [Fact]
    public void Five_wrong_codes_cancel_the_code() {
        var code = access.NewCode();
        for (int i = 0; i < Access.MaxTries; i++) Assert.Null(access.Pair("WRONG1").Token);
        Assert.Null(access.PendingCode);
        Assert.Null(access.Pair(code).Token);   // even the right one, now
        Assert.Empty(store.TokenHashes);
    }

    [Fact]
    public void Code_can_be_typed_in_lower_case_with_spaces() {
        var code = access.NewCode();
        var typed = $" {code[..3].ToLowerInvariant()} {code[3..].ToLowerInvariant()} ";
        Assert.NotNull(access.Pair(typed).Token);
    }

    [Fact]
    public void Forget_removes_every_pairing() {
        var t1 = PairedToken();
        var t2 = PairedToken();
        Assert.Equal(2, access.PairedCount);
        access.ForgetAll();
        Assert.Equal(401, access.Authorize(Bearer(t1), null).Refused!.Code);
        Assert.Equal(401, access.Authorize(Bearer(t2), null).Refused!.Code);
    }

    [Fact]
    public void Only_hashes_are_kept() {
        var token = PairedToken();
        Assert.DoesNotContain(token, store.TokenHashes);
        Assert.Contains(Access.Hash(token), store.TokenHashes);
    }

    [Fact]
    public void Oldest_pairing_drops_out_past_the_limit() {
        var first = PairedToken();
        for (int i = 0; i < Access.MaxTokens; i++) PairedToken();
        Assert.Equal(Access.MaxTokens, access.PairedCount);
        Assert.NotNull(access.Authorize(Bearer(first), null).Refused);
    }

    [Fact]
    public void Codes_use_an_easy_to_read_alphabet() {
        for (int i = 0; i < 200; i++) {
            var code = access.NewCode();
            Assert.Equal(Access.CodeLength, code.Length);
            Assert.DoesNotContain(code, c => "01ILO".Contains(c));
        }
    }
}

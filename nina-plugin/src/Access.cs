// Who may use the bridge: pairing, tokens and the profile rule. No N.I.N.A. types
// here, so the tests can run it on any computer.
//
// - Nothing answers until the bridge is switched on in the loaded N.I.N.A. profile.
// - Every API call except /pair needs a token, sent as "Authorization: Bearer <token>".
// - A browser gets a token by pairing: someone presses Pair a browser on the plugin's
//   page in N.I.N.A., which shows a one-off code for 10 minutes, and types that code on
//   the Add page. Five wrong codes cancel it.
// - Tokens belong to the profile that was loaded when they were made (they're kept in
//   that profile's plugin settings, as SHA-256 hashes), and requests can only read or
//   write the loaded profile. Forget paired browsers removes them all.

using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;

namespace MosaicPlannerBridge {

    /// <summary>The loaded profile's bridge settings (in N.I.N.A., its plugin settings).</summary>
    public interface IAccessStore {
        string ActiveProfileId { get; }
        /// <summary>Whether the bridge is switched on in the loaded profile.</summary>
        bool Enabled { get; }
        /// <summary>SHA-256 hashes (hex) of the tokens paired with the loaded profile.</summary>
        IReadOnlyList<string> TokenHashes { get; set; }
    }

    /// <summary>A refusal: the HTTP status and the message for the Add page.</summary>
    public record Refusal(int Code, string Error, bool Pair = false);

    public class Access {
        public const int CodeLength = 6;
        public const int MaxTries = 5;
        public const int MaxTokens = 20;
        public static readonly TimeSpan CodeLife = TimeSpan.FromMinutes(10);
        // No 0/O, 1/I/L, so a code reads back easily.
        const string Alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

        readonly IAccessStore store;
        readonly Func<DateTime> now;
        readonly object gate = new();
        string? code;
        string? codeProfile;
        DateTime codeUntil;
        int wrongTries;

        /// <summary>A browser was paired, or the code ran out of tries (for the plugin page to refresh).</summary>
        public event Action? Changed;

        public Access(IAccessStore store, Func<DateTime>? now = null) {
            this.store = store;
            this.now = now ?? (() => DateTime.UtcNow);
        }

        /// <summary>Makes a new pairing code for the loaded profile (replacing any earlier one).</summary>
        public string NewCode() {
            var chars = new char[CodeLength];
            for (int i = 0; i < CodeLength; i++) chars[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)];
            lock (gate) {
                code = new string(chars);
                codeProfile = store.ActiveProfileId;
                codeUntil = now() + CodeLife;
                wrongTries = 0;
                return code;
            }
        }

        /// <summary>The code waiting to be typed, if any, and until when (UTC).</summary>
        public (string Code, DateTime Until)? PendingCode {
            get {
                lock (gate) {
                    if (code == null || now() >= codeUntil || codeProfile != store.ActiveProfileId) return null;
                    return (code, codeUntil);
                }
            }
        }

        public void CancelCode() {
            lock (gate) { code = null; }
        }

        public int PairedCount => store.TokenHashes.Count;

        public void ForgetAll() {
            store.TokenHashes = Array.Empty<string>();
            CancelCode();
        }

        /// <summary>Swaps a pairing code for a token. Returns the token, or a refusal.</summary>
        public (string? Token, Refusal? Refused) Pair(string? typed) {
            if (!store.Enabled) return (null, Off);
            string token;
            lock (gate) {
                if (code == null || now() >= codeUntil || codeProfile != store.ActiveProfileId) {
                    code = null;
                    return (null, new Refusal(403, "There's no pairing code waiting. In N.I.N.A., open Plugins → Mosaic Planner Bridge, press Pair a browser and type the code it shows.", true));
                }
                var clean = new string((typed ?? "").ToUpperInvariant().Where(char.IsLetterOrDigit).ToArray());
                if (!CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(clean), Encoding.ASCII.GetBytes(code))) {
                    wrongTries++;
                    if (wrongTries >= MaxTries) {
                        code = null;
                        Changed?.Invoke();
                        return (null, new Refusal(403, "That code is wrong, and that was the last try. Press Pair a browser in N.I.N.A. again for a new code.", true));
                    }
                    return (null, new Refusal(403, $"That code is wrong. Check it on the plugin's page in N.I.N.A. ({MaxTries - wrongTries} {(MaxTries - wrongTries == 1 ? "try" : "tries")} left).", true));
                }
                code = null;   // used: one code pairs one browser
                token = Base64Url(RandomNumberGenerator.GetBytes(32));
                var hashes = store.TokenHashes.ToList();
                hashes.Add(Hash(token));
                store.TokenHashes = hashes.Skip(Math.Max(0, hashes.Count - MaxTokens)).ToList();
            }
            Changed?.Invoke();
            return (token, null);
        }

        static readonly Refusal Off = new(403, "The bridge is switched off in this N.I.N.A. profile. Switch it on in Plugins → Mosaic Planner Bridge.");

        /// <summary>
        /// Checks a call to the API (anything but /pair) and the profile it asks for. Returns the profile id to use
        /// (always the loaded one), or a refusal.
        /// </summary>
        public (string? ProfileId, Refusal? Refused) Authorize(string? authorization, string? requestedProfile) {
            if (!store.Enabled) return (null, Off);
            const string bearer = "Bearer ";
            var token = authorization != null && authorization.StartsWith(bearer, StringComparison.OrdinalIgnoreCase)
                ? authorization[bearer.Length..].Trim() : "";
            if (token.Length == 0 || token.Length > 200 || !store.TokenHashes.Any(h => SameHash(h, Hash(token)))) {
                return (null, new Refusal(401, token.Length == 0
                    ? "This browser isn't paired with this N.I.N.A. profile yet."
                    : "This browser's pairing was removed in N.I.N.A., or was made for another profile. Pair it again.", true));
            }
            var active = store.ActiveProfileId;
            if (!string.IsNullOrWhiteSpace(requestedProfile) && !requestedProfile.Equals(active, StringComparison.OrdinalIgnoreCase)) {
                return (null, new Refusal(403, "The bridge only works with the N.I.N.A. profile that's loaded now."));
            }
            return (active, null);
        }

        public static string Hash(string token) =>
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();

        static bool SameHash(string a, string b) =>
            CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(a.ToLowerInvariant()), Encoding.ASCII.GetBytes(b));

        static string Base64Url(byte[] bytes) =>
            Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }
}

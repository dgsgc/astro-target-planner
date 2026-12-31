// Direct send to an ASIAIR over its own JSON-RPC port 4700: the same as the Plan Sender's AirRPC.swift /
// DirectSend.swift / PlanRead.swift (helper/Sources/Core) and the Windows Plan Sender's sendwin/core.py.
//
// Guards are the Plan Sender's: plans are created, never selected ("enable": false) or started; a rig with a plan
// running is refused; Read and Check only read. The user's own key signs the ASIAIR's challenge; this file never
// contains or extracts a key.

using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace AstroTargetPlanner
{
    class RpcError : Exception { public RpcError(string m) : base(m) { } }

    static class Json
    {
        static readonly JavaScriptSerializer S = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 256 };
        public static object Parse(string s) => S.DeserializeObject(s);
        public static string Write(object o) => S.Serialize(o);
        public static Dictionary<string, object> Obj(object o) => o as Dictionary<string, object>;
        public static object[] Arr(object o) => o as object[] ?? (o as System.Collections.ArrayList)?.ToArray();
        public static object Get(object o, string k) => Obj(o) != null && Obj(o).TryGetValue(k, out var v) ? v : null;
        public static string Str(object o, string k) => Get(o, k) as string;
        public static double? Num(object v)
        {
            switch (v)
            {
                case int i: return i;
                case long l: return l;
                case decimal d: return (double)d;
                case double x: return x;
                default: return null;
            }
        }
        public static int? Int(object v) { var n = Num(v); return n.HasValue && n.Value == Math.Floor(n.Value) ? (int?)(int)n.Value : null; }
        public static bool? Bool(object v) => v as bool?;
    }

    // ---- the user's RSA key (PKCS#8 "PRIVATE KEY" or PKCS#1 "RSA PRIVATE KEY" PEM) ----

    static class PemKey
    {
        public static RSA Load(string pem)
        {
            var body = Regex.Replace(pem, "-----(BEGIN|END) [A-Z ]+-----", "");
            body = Regex.Replace(body, @"\s+", "");
            byte[] der;
            try { der = Convert.FromBase64String(body); } catch { throw new RpcError("That file isn't a PEM private key."); }
            var pkcs1 = pem.Contains("RSA PRIVATE KEY") ? der : InnerPkcs1(der);
            var r = new Der(pkcs1);
            r.Enter(0x30);
            r.Read(0x02); // version
            var n = r.Read(0x02); var e = r.Read(0x02); var d = r.Read(0x02);
            var p = r.Read(0x02); var q = r.Read(0x02);
            var dp = r.Read(0x02); var dq = r.Read(0x02); var qi = r.Read(0x02);
            n = Trim(n);
            int k = n.Length, h = (k + 1) / 2;
            var rsa = new RSACng();
            rsa.ImportParameters(new RSAParameters
            {
                Modulus = n, Exponent = Trim(e), D = Pad(d, k),
                P = Pad(p, h), Q = Pad(q, h), DP = Pad(dp, h), DQ = Pad(dq, h), InverseQ = Pad(qi, h),
            });
            return rsa;
        }

        // PrivateKeyInfo: SEQUENCE { INTEGER 0, SEQUENCE { OID, NULL }, OCTET STRING <pkcs1> }
        static byte[] InnerPkcs1(byte[] der)
        {
            var r = new Der(der);
            r.Enter(0x30); r.Read(0x02); r.Read(0x30);
            return r.Read(0x04);
        }

        static byte[] Trim(byte[] b) { int i = 0; while (i < b.Length - 1 && b[i] == 0) i++; return b.Skip(i).ToArray(); }
        static byte[] Pad(byte[] b, int len)
        {
            b = Trim(b);
            if (b.Length >= len) return b.Skip(b.Length - len).ToArray();
            var o = new byte[len]; Buffer.BlockCopy(b, 0, o, len - b.Length, b.Length); return o;
        }

        class Der
        {
            readonly byte[] b; int i;
            public Der(byte[] d) { b = d; }
            int TagLen(byte tag)
            {
                if (i >= b.Length || b[i] != tag) throw new RpcError("Unexpected key format.");
                i++;
                if (i >= b.Length) throw new RpcError("Truncated key.");
                int len = b[i++];
                if ((len & 0x80) != 0)
                {
                    int n = len & 0x7f; len = 0;
                    for (int j = 0; j < n; j++) { if (i >= b.Length) throw new RpcError("Truncated key."); len = (len << 8) | b[i++]; }
                }
                if (i + len > b.Length) throw new RpcError("Truncated key.");
                return len;
            }
            public void Enter(byte tag) => TagLen(tag);
            public byte[] Read(byte tag) { int n = TagLen(tag); var o = new byte[n]; Buffer.BlockCopy(b, i, o, 0, n); i += n; return o; }
        }
    }

    // ---- the 4700 client ----

    sealed class Air : IDisposable
    {
        public const string TooManyDevices = "The ASIAIR already has as many devices connected as it allows (two: usually the ASIAIR app and one other). Close the ASIAIR app on another phone or tablet, or send from the computer running Astro Rig Monitor, then try again.";

        readonly string host; readonly int port;
        TcpClient client; NetworkStream stream;
        readonly List<byte> buf = new List<byte>();
        int rid;

        public Air(string host, int port = 4700) { this.host = host; this.port = port; }

        public void Connect(int timeoutMs = 10000)
        {
            client = new TcpClient(AddressFamily.InterNetwork);
            try
            {
                var t = client.ConnectAsync(host, port);
                if (!t.Wait(timeoutMs) || !client.Connected) throw new Exception();
            }
            catch
            {
                Dispose();
                throw new RpcError($"Couldn't reach {host} on port {port}. Is the ASIAIR on and on the network?");
            }
            stream = client.GetStream();
        }

        public void Dispose() { try { stream?.Dispose(); client?.Close(); } catch { } stream = null; client = null; }

        /// One call; the reply object, or null on timeout or a dropped connection.
        public Dictionary<string, object> Call(string method, object parameters = null, int timeoutMs = 12000)
        {
            int id = ++rid;
            var req = new Dictionary<string, object> { ["id"] = id, ["method"] = method };
            if (parameters != null) req["params"] = parameters;
            var line = Encoding.UTF8.GetBytes(Json.Write(req) + "\r\n");
            try { stream.Write(line, 0, line.Length); } catch { throw new RpcError("Lost the connection to the ASIAIR."); }

            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            var chunk = new byte[65536];
            while (DateTime.UtcNow < deadline)
            {
                int nl;
                while ((nl = buf.IndexOf(0x0a)) >= 0)
                {
                    var raw = Encoding.UTF8.GetString(buf.GetRange(0, nl).ToArray()).Trim();
                    buf.RemoveRange(0, nl + 1);
                    if (raw.Length == 0) continue;
                    Dictionary<string, object> obj;
                    try { obj = Json.Obj(Json.Parse(raw)); } catch { continue; }
                    if (obj == null) continue;
                    if (Json.Str(obj, "Event") == "Alert" && (Json.Str(obj, "Msg") ?? "").ToLowerInvariant().Contains("maximum number of connections"))
                        throw new RpcError(TooManyDevices);
                    if (Json.Int(Json.Get(obj, "id")) == id) return obj;
                }
                int left = (int)(deadline - DateTime.UtcNow).TotalMilliseconds;
                if (left <= 0) break;
                stream.ReadTimeout = Math.Max(100, left);
                int n;
                try { n = stream.Read(chunk, 0, chunk.Length); } catch { return null; }
                if (n <= 0) return null;
                buf.AddRange(chunk.Take(n));
            }
            return null;
        }

        public static object Result(Dictionary<string, object> reply) =>
            reply != null && reply.TryGetValue("result", out var r) ? r : reply;

        public void Verify(string keyPem)
        {
            RSA key;
            try { key = PemKey.Load(keyPem); }
            catch (RpcError) { throw; }
            catch (Exception e) { throw new RpcError($"Couldn't read the RSA key: {e.Message}"); }
            Call("test_connection");
            var vs = Result(Call("get_verify_str"));
            var challenge = Json.Str(vs, "str") ?? vs as string;
            if (challenge == null) throw new RpcError("The ASIAIR didn't send a verification challenge.");
            var sig = key.SignData(Encoding.UTF8.GetBytes(challenge), HashAlgorithmName.SHA1, RSASignaturePadding.Pkcs1);
            Call("verify_client", new object[] { Convert.ToBase64String(sig), challenge });
            if (Json.Bool(Result(Call("pi_is_verified"))) != true)
                throw new RpcError("The ASIAIR rejected the key. Is it the right key for this firmware?");
        }

        public object[] ListPlans() => Json.Arr(Result(Call("list_plan"))) ?? new object[0];

        public List<string> WheelNames()
        {
            var names = Json.Arr(Json.Get(Result(Call("get_wheel_setting")), "names"));
            return names?.Select(x => x as string ?? "").ToList() ?? new List<string>();
        }

        public object[] Plans() => Json.Arr(Result(Call("get_plan", new object[] { new Dictionary<string, object> { ["id"] = 1 } }))) ?? new object[0];

        public bool AnyPlanRunning() => Plans().Any(PlanRunning);

        /// is_plan_started stays true on a plan run once, even when it has finished. So only the selected
        /// ("enable") plan counts, and only while it still has frames to take.
        internal static bool PlanRunning(object p) =>
            Json.Bool(Json.Get(p, "is_plan_started")) == true && Json.Bool(Json.Get(p, "enable")) == true && !AllFramesTaken(p);

        /// True when every line that's switched on has all its frames (lapsed = taken, repeat = asked for).
        /// False when that can't be told, so a plan is then still treated as running.
        internal static bool AllFramesTaken(object p)
        {
            int lines = 0;
            foreach (var t in Json.Arr(Json.Get(p, "targets")) ?? new object[0])
            {
                if (Json.Bool(Json.Get(t, "enable")) == false) continue;
                var seqs = Json.Arr(Json.Get(t, "seqs"));
                if (seqs == null) return false;
                foreach (var q in seqs)
                {
                    if (Json.Bool(Json.Get(q, "enable")) == false) continue;
                    int? want = Json.Int(Json.Get(q, "repeat")), got = Json.Int(Json.Get(q, "lapsed"));
                    if (want == null || got == null || want <= 0 || got < want) return false;
                    lines++;
                }
            }
            return lines > 0;
        }

        public int NextFreeId()
        {
            var used = new HashSet<int>(ListPlans().Select(p => Json.Int(Json.Get(p, "id")) ?? 0));
            int i = 1; while (used.Contains(i)) i++; return i;
        }
    }

    // ---- the planner's send file ----

    class Exposure
    {
        public string Type; public double Seconds; public int? Gain; public int Count; public int Bin; public string Filter;
        public string FilterName => string.IsNullOrWhiteSpace(Filter) || Type == "Dark" || Type == "Bias" ? null : Filter.Trim();
    }

    class Target { public string Name; public double Ra, Dec; }

    class Plan
    {
        public string Name; public List<Target> Targets = new List<Target>(); public List<Exposure> Exposures = new List<Exposure>();
        public List<string> Filters => Exposures.Select(e => e.FilterName).Where(f => f != null).Distinct().ToList();

        public static List<Plan> ParseFile(string json)
        {
            var f = Json.Parse(json);
            if (Json.Str(f, "format") != "asiair-plan-sender") throw new RpcError("That isn't an Astro Plan Sender file.");
            if (Json.Int(Json.Get(f, "version")) != 1) throw new RpcError("The plans were made by a newer planner.");
            var plans = new List<Plan>();
            foreach (var p in Json.Arr(Json.Get(f, "plans")) ?? new object[0])
            {
                var plan = new Plan { Name = Json.Str(p, "name") ?? "Plan" };
                foreach (var t in Json.Arr(Json.Get(p, "targets")) ?? new object[0])
                    plan.Targets.Add(new Target { Name = Json.Str(t, "name") ?? plan.Name, Ra = Json.Num(Json.Get(t, "ra")) ?? 0, Dec = Json.Num(Json.Get(t, "dec")) ?? 0 });
                if (plan.Targets.Count == 0) throw new RpcError($"Plan {plan.Name} has no targets.");
                foreach (var e in Json.Arr(Json.Get(p, "exposures")) ?? new object[0])
                {
                    var x = new Exposure
                    {
                        Type = Json.Str(e, "type") ?? "Light", Seconds = Json.Num(Json.Get(e, "exposure")) ?? 0,
                        Count = Json.Int(Json.Get(e, "count")) ?? 0, Bin = Json.Int(Json.Get(e, "bin")) ?? 1,
                        Gain = Json.Int(Json.Get(e, "gain")), Filter = Json.Str(e, "filter"),
                    };
                    if (!new[] { "Light", "Dark", "Flat", "Bias" }.Contains(x.Type) || x.Bin < 1 || x.Bin > 4 || x.Seconds <= 0 || x.Count <= 0)
                        throw new RpcError($"Plan {plan.Name} has an exposure line the ASIAIR can't take.");
                    plan.Exposures.Add(x);
                }
                plans.Add(plan);
            }
            return plans;
        }
    }

    // ---- matching the planner's filters to the wheel's slot names (FilterMatch.swift) ----

    static class FilterMatch
    {
        static readonly Dictionary<string, string[]> Aliases = new Dictionary<string, string[]>
        {
            ["l"] = new[] { "l", "lum", "luminance", "lumi", "lu" },
            ["r"] = new[] { "r", "red" },
            ["g"] = new[] { "g", "green", "grn", "gr", "gree" },
            ["b"] = new[] { "b", "blue", "blu", "bl" },
            ["ha"] = new[] { "ha", "h", "halpha", "hα", "hydrogenalpha", "h_alpha", "hal", "halp" },
            ["oiii"] = new[] { "oiii", "o", "o3", "oxygen", "oxygeniii", "oxy" },
            ["sii"] = new[] { "sii", "s", "s2", "sulfur", "sulphur", "sulfurii", "sulphurii", "sul", "sulf" },
        };

        static string Key(string name)
        {
            var s = name.ToLowerInvariant();
            s = Regex.Replace(s, @"^\s*(slot\s*)?#?\d+\s*[:.)\-–]?\s*", "");
            s = Regex.Replace(s, @"\s*\(\s*\d+\s*\)\s*$", "");
            s = s.Replace("filter", "");
            return Regex.Replace(s, @"[\s\-\.]", "");
        }

        public static string Pick(string wanted, List<string> options)
        {
            var w = Key(wanted);
            if (w.Length == 0) return null;
            var same = options.Where(o => Key(o) == w).ToList();
            if (same.Count == 1) return same[0];
            if (same.Count > 1) return null;
            var group = Aliases.FirstOrDefault(a => a.Key == w || a.Value.Contains(w)).Value;
            if (group == null) return null;
            var hits = options.Where(o => group.Contains(Key(o))).ToList();
            return hits.Count == 1 ? hits[0] : null;
        }
    }

    static class DirectSend
    {
        /// "computer:14701" (or "computer", port 14700) → host and port; null when blank.
        public static Tuple<string, int> ParseRelay(string relay)
        {
            var r = (relay ?? "").Trim();
            if (r.Length == 0) return null;
            int i = r.LastIndexOf(':');
            if (i > 0 && int.TryParse(r.Substring(i + 1), out var p) && !r.Substring(0, i).EndsWith(":"))
                return Tuple.Create(r.Substring(0, i).Trim('[', ']'), p);
            return Tuple.Create(r.Trim('[', ']'), 14700);
        }

        /// Through Astro Rig Monitor's relay when set (and answering), else straight to the ASIAIR.
        public static Air Open(string host, string relay, out string route)
        {
            var r = ParseRelay(relay);
            if (r != null)
            {
                var air = new Air(r.Item1, r.Item2);
                try
                {
                    air.Connect(6000);
                    if (air.Call("test_connection", null, 6000) != null) { route = $"through Astro Rig Monitor at {r.Item1}:{r.Item2}"; return air; }
                }
                catch (RpcError e) when (e.Message == Air.TooManyDevices) { air.Dispose(); throw; }
                catch { }
                air.Dispose();
                var direct = new Air(host); direct.Connect();
                route = $"straight to the ASIAIR (Astro Rig Monitor at {r.Item1}:{r.Item2} didn't answer)";
                return direct;
            }
            var a = new Air(host); a.Connect();
            route = "straight to the ASIAIR";
            return a;
        }

        static Dictionary<string, object> D(params object[] kv)
        {
            var d = new Dictionary<string, object>();
            for (int i = 0; i < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
            return d;
        }

        /// The import_plan calls that create the plan as planId, not selected and not started.
        public static List<Tuple<string, object>> Calls(Plan plan, int planId, List<string> wheel)
        {
            var slotOf = new Dictionary<string, int>();
            var unmatched = new List<string>();
            foreach (var f in plan.Filters)
            {
                var pick = FilterMatch.Pick(f, wheel);
                if (pick != null) slotOf[f] = wheel.IndexOf(pick); else unmatched.Add(f);
            }
            if (unmatched.Count > 0)
                throw new RpcError($"The wheel has no slot matching {string.Join(", ", unmatched)}. " +
                    (wheel.Count == 0 ? "No filter wheel was found on the rig." : $"Its slots are: {string.Join(", ", wheel)}. Rename to match, or set filters on the rig."));

            var o = new List<Tuple<string, object>>();
            o.Add(Tuple.Create("import_plan", (object)new object[] { D(
                "id", planId, "plan_name", plan.Name, "enable", false, "merid_flip", true, "start_guide", true,
                "close_cooler", true, "wait_cooling", false, "shutdown_pi", false, "mount_end_action", "home",
                "start_time", D("type", "none"), "end_time", D("type", "none")) }));
            var targets = plan.Targets.Select((t, i) => (object)D(
                "id", i + 1, "target_name", t.Name, "target_original_name", t.Name,
                "target_coord", new object[] { t.Ra / 15.0, t.Dec }, "obj_type", "", "capture_index", 1, "enable", true)).ToArray();
            o.Add(Tuple.Create("import_plan", (object)new object[] { D("id", planId, "targets", targets) }));
            var seqs = plan.Exposures.Select((e, j) => (object)D(
                "id", j + 1, "type", e.Type.ToLowerInvariant(),
                "filter", e.FilterName != null && slotOf.TryGetValue(e.FilterName, out var s) ? s : 0,
                "suffix", "", "exp", e.Seconds, "gain", e.Gain ?? -10000, "bin", e.Bin, "repeat", e.Count,
                "enable", true, "autoexp", false, "capture_index", j + 1)).ToArray();
            for (int i = 0; i < plan.Targets.Count; i++)
                o.Add(Tuple.Create("import_plan", (object)new object[] { D("id", planId, "targets", new object[] { D("id", i + 1, "seqs", seqs) }) }));
            return o;
        }

        public static Dictionary<string, object> Send(Plan plan, string host, string keyPem, string relay)
        {
            using (var air = Open(host, relay, out var route))
            {
                air.Verify(keyPem);
                if (air.AnyPlanRunning()) throw new RpcError("A plan is running on the rig. Direct send is refused while it's busy.");
                var wheel = plan.Filters.Count == 0 ? new List<string>() : air.WheelNames();
                int planId = air.NextFreeId();
                foreach (var c in Calls(plan, planId, wheel))
                {
                    var reply = air.Call(c.Item1, c.Item2);
                    var code = Json.Int(Json.Get(reply, "code"));
                    if (code.HasValue && code.Value != 0)
                        throw new RpcError($"The ASIAIR rejected the plan ({c.Item1}: {Json.Str(reply, "error") ?? "code " + code}).");
                }
                return D("name", plan.Name, "planId", planId, "targets", plan.Targets.Count, "route", route);
            }
        }

        /// ASIAIR plans in the planner's import shape (PlanRead.projects).
        public static List<object> Projects(object[] plans, List<string> wheel)
        {
            var o = new List<object>();
            foreach (var p in plans)
            {
                var targets = new List<object>();
                foreach (var t in Json.Arr(Json.Get(p, "targets")) ?? new object[0])
                {
                    var c = Json.Arr(Json.Get(t, "target_coord"));
                    if (c == null || c.Length < 2) continue;
                    var raH = Json.Num(c[0]); var dec = Json.Num(c[1]);
                    if (raH == null || dec == null || double.IsNaN(raH.Value) || Math.Abs(dec.Value) > 90) continue;
                    var lines = new List<object>();
                    foreach (var q in Json.Arr(Json.Get(t, "seqs")) ?? new object[0])
                    {
                        if ((Json.Str(q, "type") ?? "light").ToLowerInvariant() != "light") continue;
                        var exp = Json.Num(Json.Get(q, "exp"));
                        if (exp == null || exp <= 0) continue;
                        int slot = Json.Int(Json.Get(q, "filter")) ?? 0;
                        var line = D("filter", slot >= 0 && slot < wheel.Count ? wheel[slot] : "", "exposure", exp.Value,
                            "bin", Json.Int(Json.Get(q, "bin")) ?? 1,
                            "desired", Math.Max(0, Json.Int(Json.Get(q, "repeat")) ?? 0),
                            "accepted", Math.Max(0, Json.Int(Json.Get(q, "lapsed")) ?? 0),
                            "enabled", Json.Bool(Json.Get(q, "enable")) ?? true);
                        var g = Json.Int(Json.Get(q, "gain"));
                        if (g.HasValue && g.Value != -10000) line["gain"] = g.Value;
                        lines.Add(line);
                    }
                    var name = (Json.Str(t, "target_name") ?? "").Trim();
                    targets.Add(D("name", name.Length == 0 ? $"Target {targets.Count + 1}" : name,
                        "ra", (raH.Value * 15) % 360, "dec", dec.Value, "enabled", Json.Bool(Json.Get(t, "enable")) ?? true, "plans", lines));
                }
                if (targets.Count == 0) continue;
                var planName = (Json.Str(p, "plan_name") ?? "").Trim();
                var first = (string)Json.Get(targets[0], "name");
                var pname = targets.Count == 1 ? first : (planName.Length == 0 ? $"Plan {Json.Int(Json.Get(p, "id")) ?? 0}" : planName);
                o.Add(D("name", pname, "plan", planName, "isMosaic", targets.Count > 1,
                    "selected", Json.Bool(Json.Get(p, "enable")) ?? false, "targets", targets));
            }
            return o;
        }
    }
}

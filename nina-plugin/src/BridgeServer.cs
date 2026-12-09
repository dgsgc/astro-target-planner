// The bridge's small web server, inside N.I.N.A.
//
//   POST     /mpb/v1/pair     {"code": "..."} → {"token": "..."}: swaps the code shown
//                             on the plugin's page in N.I.N.A. for a token
//   GET|POST /mpb/v1/status   the loaded profile, its filters, and its Target
//                             Scheduler projects and exposure templates
//   POST     /mpb/v1/add      add targets (see AddRequest in TsDatabase.cs)
//   POST     /mpb/v1/angle    the camera's angle: the rotator's, or {"solve": true} solves
//                             the newest light frame (see CameraAngle.cs)
//   POST     /mpb/v1/targets  every project with its targets and exposure plans, for
//                             the planner's import (only reads)
// All but pair need "Authorization: Bearer <token>" and only work with the
// profile that's loaded (see Access.cs).
//   GET      /import          the Import page: lists the projects and hands the ticked
//                             ones to the planner tab that opened it
//   GET      /add             the Add page: the online planner opens it in a new
//                             tab with the plan in the link (after #), and you
//                             press Add there. A web page served over https can't
//                             call this http server itself, but it can open a tab.
//
// Answers only computers on the local network, Tailscale, or this PC. The API
// takes calls from its own Add page or a script, never from another web page
// (Origin and Sec-Fetch-Site are checked, and there are no CORS headers), and
// only under a local address or name (against DNS rebinding).
// A plain TcpListener (not HttpListener), so it needs no admin rights or URL
// reservation. Each connection gets 10 seconds to send its request, and at most
// 16 are handled at once.

using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;
using NINA.Core.Utility;
using NINA.Core.Utility.Notification;
using NINA.Profile.Interfaces;
using System;
using System.Collections.Generic;
using System.Data.SQLite;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace MosaicPlannerBridge {

    public class BridgeServer {
        public const int DefaultPort = 1891;
        const int MaxBody = 1 << 20;
        const int KeepBackups = 10;
        /// <summary>Free space kept on top of the safety copy, so a send never fills the drive.</summary>
        const long SpareBytes = 500L * 1024 * 1024;
        const int MaxConnections = 16;
        static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(10);

        readonly IProfileService profiles;
        readonly Access access;
        readonly CameraAngle? angle;
        readonly SemaphoreSlim writeLock = new(1, 1);
        readonly SemaphoreSlim connections = new(MaxConnections, MaxConnections);
        readonly object runLock = new();
        CancellationTokenSource? stop;
        TcpListener? listener;
        public int Port { get; private set; }
        public bool Running => listener != null;
        // Sends already done, by the Add page's send id: a repeat gets the same answer.
        readonly Dictionary<string, object> sent = new();
        readonly Queue<string> sentOrder = new();

        static readonly JsonSerializerSettings Json = new() {
            ContractResolver = new CamelCasePropertyNamesContractResolver(),
            NullValueHandling = NullValueHandling.Ignore,
        };

        public BridgeServer(IProfileService profiles, Access access, CameraAngle? angle = null) {
            this.profiles = profiles;
            this.access = access;
            this.angle = angle;
        }

        /// <summary>The pages' files, built into the plugin.</summary>
        static readonly Dictionary<string, string> Pages = new() {
            ["/add"] = "add.html", ["/import"] = "import.html",
            ["/add.js"] = "add.js", ["/import.js"] = "import.js", ["/common.js"] = "common.js",
        };

        static string Version => Assembly.GetExecutingAssembly().GetName().Version?.ToString() ?? "?";

        static string DatabasePath => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NINA", "SchedulerPlugin", "schedulerdb.sqlite");

        /// <summary>Starts listening on the port (stopping first if it's already running).</summary>
        public void Start(int port) {
            lock (runLock) {
                Stop();
                try {
                    var l = Listen(port);
                    listener = l;
                    Port = port;
                    stop = new CancellationTokenSource();
                    var token = stop.Token;
                    Logger.Info($"Mosaic Planner Bridge {Version} listening on port {port}");
                    _ = Task.Run(() => AcceptLoop(l, token));
                } catch (Exception e) {
                    listener = null;
                    Logger.Error($"Mosaic Planner Bridge couldn't listen on port {port}: {e.Message}");
                    Notification.ShowError($"Mosaic Planner Bridge couldn't start on port {port}: {e.Message}");
                }
            }
        }

        /// <summary>
        /// One listener for IPv4 and IPv6 (dual mode), so a Tailscale IPv6 address (fd7a:…) answers too; IPv4
        /// callers arrive as IPv4-mapped addresses, which Allowed maps back. Plain IPv4 if this PC has no IPv6.
        /// </summary>
        static TcpListener Listen(int port) {
            if (Socket.OSSupportsIPv6) {
                var dual = new TcpListener(IPAddress.IPv6Any, port);
                try {
                    dual.Server.DualMode = true;
                    dual.Start();
                    return dual;
                } catch (SocketException e) {
                    dual.Server.Dispose();
                    Logger.Warning($"Mosaic Planner Bridge: IPv6 not available ({e.Message}); listening on IPv4 only");
                }
            }
            var v4 = new TcpListener(IPAddress.Any, port);
            v4.Start();
            return v4;
        }

        public void Stop() {
            lock (runLock) {
                if (listener == null) return;
                stop?.Cancel();
                try { listener.Stop(); } catch { }
                listener = null;
                Logger.Info("Mosaic Planner Bridge stopped listening");
            }
        }

        async Task AcceptLoop(TcpListener l, CancellationToken token) {
            while (!token.IsCancellationRequested) {
                TcpClient client;
                try {
                    client = await l.AcceptTcpClientAsync(token);
                } catch (Exception e) {
                    if (token.IsCancellationRequested) break;
                    // A failed accept (a reset connection, say) mustn't stop the server.
                    Logger.Warning($"Mosaic Planner Bridge: accept failed: {e.Message}");
                    try { await Task.Delay(1000, token); } catch { break; }
                    continue;
                }
                if (!connections.Wait(0)) {             // too many at once: drop this one
                    client.Dispose();
                    continue;
                }
                _ = Task.Run(async () => {
                    try { await Handle(client, token); } finally { connections.Release(); }
                });
            }
        }

        /// <summary>
        /// Local network (RFC 1918, or an IPv6 address on this PC's own network prefix), link-local, this PC, and Tailscale. Tailscale's 100.64.0.0/10 is also the range
        /// internet providers use for shared addresses (CGNAT, Starlink...), so a 100.x caller is only let in when
        /// the connection arrived on this PC's Tailscale adapter.
        /// </summary>
        static bool Allowed(IPAddress remote, IPAddress? local) {
            if (remote.IsIPv4MappedToIPv6) remote = remote.MapToIPv4();
            if (IPAddress.IsLoopback(remote)) return true;
            if (remote.AddressFamily == AddressFamily.InterNetworkV6) {
                if (remote.IsIPv6LinkLocal) return true;
                // A global address is local when it's on the same network prefix (usually /64) as the address
                // the connection arrived on: home routers hand those out, and nothing outside can have one.
                if (!remote.IsIPv6UniqueLocal) return OnSamePrefix(remote, local);
                // Tailscale's IPv6 range is fd7a:115c:a1e0::/48; any other unique-local address is a local network.
                var r6 = remote.GetAddressBytes();
                bool tailscale6 = r6[0] == 0xfd && r6[1] == 0x7a && r6[2] == 0x11 && r6[3] == 0x5c && r6[4] == 0xa1 && r6[5] == 0xe0;
                return !tailscale6 || OnTailscaleAdapter(local);
            }
            var b = remote.GetAddressBytes();
            if (b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254)) return true;
            if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return OnTailscaleAdapter(local);
            return false;
        }

        /// <summary>
        /// True when remote is inside a network prefix of the network adapter the connection arrived on. Windows
        /// lists its temporary (privacy) addresses as /128, so the adapter's other addresses give the prefix.
        /// </summary>
        static bool OnSamePrefix(IPAddress remote, IPAddress? local) {
            if (local == null || local.AddressFamily != AddressFamily.InterNetworkV6 || local.IsIPv4MappedToIPv6) return false;
            try {
                var nic = NetworkInterface.GetAllNetworkInterfaces()
                    .Where(n => n.OperationalStatus == OperationalStatus.Up)
                    .FirstOrDefault(n => n.GetIPProperties().UnicastAddresses.Any(a => a.Address.Equals(local)));
                if (nic == null) return false;
                return nic.GetIPProperties().UnicastAddresses.Any(a =>
                    a.Address.AddressFamily == AddressFamily.InterNetworkV6 && !a.Address.IsIPv6LinkLocal
                    // A very wide "local" prefix isn't trusted; a /128 says nothing about the network.
                    && a.PrefixLength >= 48 && a.PrefixLength < 128
                    && SamePrefix(remote, a.Address, a.PrefixLength));
            } catch {
                return false;
            }
        }

        static bool SamePrefix(IPAddress x, IPAddress y, int bits) {
            byte[] a = x.GetAddressBytes(), b = y.GetAddressBytes();
            for (int i = 0; i < bits; i++) {
                int mask = 0x80 >> (i % 8);
                if ((a[i / 8] & mask) != (b[i / 8] & mask)) return false;
            }
            return true;
        }

        /// <summary>True when this PC's end of the connection is an address of its Tailscale adapter.</summary>
        static bool OnTailscaleAdapter(IPAddress? local) {
            if (local == null) return false;
            if (local.IsIPv4MappedToIPv6) local = local.MapToIPv4();
            try {
                return NetworkInterface.GetAllNetworkInterfaces()
                    .Where(n => n.OperationalStatus == OperationalStatus.Up
                        && (n.Name.Contains("Tailscale", StringComparison.OrdinalIgnoreCase) || n.Description.Contains("Tailscale", StringComparison.OrdinalIgnoreCase)))
                    .SelectMany(n => n.GetIPProperties().UnicastAddresses)
                    .Any(a => a.Address.Equals(local));
            } catch {
                return false;
            }
        }

        /// <summary>The Host header must be a local address or name, so a web site can't rebind its own name to this PC.</summary>
        static bool LocalHost(string host) {
            if (string.IsNullOrEmpty(host)) return true;              // HTTP/1.0, or a script
            string h = host;
            if (h.StartsWith("[")) {                                  // [IPv6]:port
                int end = h.IndexOf(']');
                return end > 0 && IPAddress.TryParse(h[1..end], out _);
            }
            int colon = h.LastIndexOf(':');
            if (colon >= 0) h = h[..colon];
            h = h.TrimEnd('.').ToLowerInvariant();
            if (IPAddress.TryParse(h, out _)) return true;
            if (h == "localhost" || !h.Contains('.')) return true;    // this PC, or a bare PC name
            string[] local = { ".local", ".lan", ".home", ".home.arpa", ".internal", ".localdomain", ".localhost", ".ts.net" };
            return local.Any(sfx => h.EndsWith(sfx));
        }

        /// <summary>Another web page may not call the API: only the Add page (same origin), the app or a script.</summary>
        static bool FromOwnPageOrApp(Dictionary<string, string> headers, string host) {
            if (headers.TryGetValue("sec-fetch-site", out var site) && site != "same-origin" && site != "none") return false;
            if (headers.TryGetValue("origin", out var origin)) {
                return origin.Equals($"http://{host}", StringComparison.OrdinalIgnoreCase);
            }
            return true;
        }

        async Task Handle(TcpClient client, CancellationToken serverStop) {
            using (client) {
                client.SendTimeout = 10000;
                var remote = (client.Client.RemoteEndPoint as IPEndPoint)?.Address;
                var local = (client.Client.LocalEndPoint as IPEndPoint)?.Address;
                if (remote == null || !Allowed(remote, local)) {
                    // Nothing is read from a computer that isn't allowed; it just gets closed.
                    return;
                }
                var stream = client.GetStream();
                try {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(serverStop);
                    timeout.CancelAfter(RequestTimeout);
                    var (method, path, headers, body) = await ReadRequest(stream, timeout.Token);
                    headers.TryGetValue("host", out var host);
                    host ??= "";
                    if (!LocalHost(host)) {
                        await Reply(stream, 403, new { ok = false, error = "Use the PC's address or name, not a web site's." });
                        return;
                    }
                    path = path.Split('?')[0].TrimEnd('/');
                    if (path == "") path = "/add";
                    if (Pages.TryGetValue(path, out var file)) {
                        if (method != "GET" && method != "HEAD") { await Reply(stream, 404, new { ok = false, error = "Not found." }); return; }
                        await Page(stream, file, method == "HEAD");
                        return;
                    }
                    if (!path.StartsWith("/mpb/v1/")) { await Reply(stream, 404, new { ok = false, error = "Not found." }); return; }
                    if (!FromOwnPageOrApp(headers, host)) {
                        await Reply(stream, 403, new { ok = false, error = "Other web pages can't use the bridge. Open its Add page instead." });
                        return;
                    }
                    if (path == "/mpb/v1/pair" && method == "POST") {
                        var typed = string.IsNullOrWhiteSpace(body) ? null : JsonConvert.DeserializeAnonymousType(body, new { code = (string?)null })?.code;
                        var (token, refusedPair) = access.Pair(typed);
                        if (refusedPair != null) await Refuse(stream, refusedPair);
                        else {
                            Logger.Info($"Mosaic Planner Bridge: a browser at {remote} was paired");
                            Notification.ShowInformation("Mosaic Planner Bridge: a browser was paired. It can now add targets to Target Scheduler.");
                            await Reply(stream, 200, new { ok = true, token });
                        }
                        return;
                    }
                    bool isStatus = path == "/mpb/v1/status" && (method == "GET" || method == "POST");
                    bool isAdd = path == "/mpb/v1/add" && method == "POST";
                    bool isAngle = path == "/mpb/v1/angle" && method == "POST";
                    bool isTargets = path == "/mpb/v1/targets" && method == "POST";
                    if (!isStatus && !isAdd && !isAngle && !isTargets) { await Reply(stream, 404, new { ok = false, error = "Not found." }); return; }
                    // The token is checked before the body is read as JSON.
                    headers.TryGetValue("authorization", out var authorization);
                    var (_, refused) = access.Authorize(authorization, null);
                    if (refused != null) { await Refuse(stream, refused); return; }
                    if (isAngle || isTargets) {
                        var ask = string.IsNullOrWhiteSpace(body) ? null : JsonConvert.DeserializeAnonymousType(body, new { profileId = (string?)null, solve = (bool?)null });
                        var (profileId, wrongProfile) = access.Authorize(authorization, ask?.profileId);
                        if (wrongProfile != null) { await Refuse(stream, wrongProfile); return; }
                        if (isTargets) { await Reply(stream, 200, Targets(profileId!)); return; }
                        if (angle == null) throw new TsException("The camera angle isn't available in this N.I.N.A.");
                        await Reply(stream, 200, ask?.solve == true ? new { ok = true, solve = await angle.Solve(serverStop) } : angle.Info());
                        return;
                    }
                    if (isStatus) {
                        string? requested = string.IsNullOrWhiteSpace(body) ? null : JsonConvert.DeserializeAnonymousType(body, new { profileId = (string?)null })?.profileId;
                        var (profileId, wrongProfile) = access.Authorize(authorization, requested);
                        if (wrongProfile != null) { await Refuse(stream, wrongProfile); return; }
                        await Reply(stream, 200, Status(profileId!));
                    } else {
                        var req = JsonConvert.DeserializeObject<AddRequest>(body) ?? throw new TsException("Empty request.");
                        var (profileId, wrongProfile) = access.Authorize(authorization, req.ProfileId);
                        if (wrongProfile != null) { await Refuse(stream, wrongProfile); return; }
                        req.ProfileId = profileId!;
                        await Reply(stream, 200, await Add(req));
                    }
                } catch (TsException e) {
                    await TryReply(stream, 200, new { ok = false, error = e.Message });
                } catch (JsonException) {
                    await TryReply(stream, 200, new { ok = false, error = "That isn't a request the bridge understands." });
                } catch (OperationCanceledException) {
                    // Too slow to send its request, or N.I.N.A. is closing: just close the connection.
                } catch (IOException) {
                    // The other end went away.
                } catch (Exception e) {
                    // The details go to N.I.N.A.'s log only, not over the network.
                    Logger.Error($"Mosaic Planner Bridge: {e}");
                    await TryReply(stream, 500, new { ok = false, error = "Something went wrong in the bridge. N.I.N.A.'s log has the details." });
                }
            }
        }

        static async Task<(string Method, string Path, Dictionary<string, string> Headers, string Body)> ReadRequest(NetworkStream stream, CancellationToken token) {
            var buf = new List<byte>();
            var one = new byte[1];
            // Request line and headers, up to the blank line.
            while (true) {
                int n = await stream.ReadAsync(one.AsMemory(0, 1), token);
                if (n == 0) throw new IOException("closed");
                buf.Add(one[0]);
                int c = buf.Count;
                if (c >= 4 && buf[c - 4] == '\r' && buf[c - 3] == '\n' && buf[c - 2] == '\r' && buf[c - 1] == '\n') break;
                if (c > 16384) throw new IOException("headers too long");
            }
            var head = Encoding.ASCII.GetString(buf.ToArray()).Split("\r\n");
            var first = head[0].Split(' ');
            int length = 0;
            var headers = new Dictionary<string, string>();
            foreach (var line in head.Skip(1)) {
                int i = line.IndexOf(':');
                if (i <= 0) continue;
                headers[line[..i].Trim().ToLowerInvariant()] = line[(i + 1)..].Trim();
            }
            if (headers.TryGetValue("content-length", out var cl)) int.TryParse(cl, out length);
            if (length < 0) length = 0;
            if (length > MaxBody) throw new TsException("Request too large.");
            var body = new byte[length];
            int read = 0;
            while (read < length) {
                int n = await stream.ReadAsync(body.AsMemory(read, length - read), token);
                if (n == 0) break;
                read += n;
            }
            return (first[0].ToUpperInvariant(), first.Length > 1 ? first[1] : "/", headers, Encoding.UTF8.GetString(body, 0, read));
        }

        /// <summary>A refusal from Access. "pair" tells the Add page to ask for a pairing code.</summary>
        static Task Refuse(Stream s, Refusal r) =>
            Reply(s, r.Code, new { ok = false, error = r.Error, pair = r.Pair ? true : (bool?)null, app = "mosaic-planner-bridge", version = Version });

        static async Task TryReply(Stream s, int code, object? data) {
            try { await Reply(s, code, data); } catch { }
        }

        static async Task Reply(Stream s, int code, object? data) {
            var json = data == null ? "" : JsonConvert.SerializeObject(data, Json);
            var bytes = Encoding.UTF8.GetBytes(json);
            await Send(s, code, "application/json; charset=utf-8", bytes, false);
        }

        static async Task Send(Stream s, int code, string type, byte[] bytes, bool headOnly, string extra = "") {
            var reason = code switch { 200 => "OK", 401 => "Unauthorized", 403 => "Forbidden", 404 => "Not Found", _ => "Error" };
            // No CORS headers: other web pages can't read the answers.
            var head = $"HTTP/1.1 {code} {reason}\r\n" +
                $"Content-Type: {type}\r\n" +
                $"Content-Length: {bytes.Length}\r\n" +
                "Cache-Control: no-store\r\n" +
                "X-Content-Type-Options: nosniff\r\n" +
                "Referrer-Policy: no-referrer\r\n" +
                extra +
                "Connection: close\r\n\r\n";
            await s.WriteAsync(Encoding.ASCII.GetBytes(head));
            if (bytes.Length > 0 && !headOnly) await s.WriteAsync(bytes);
        }

        /// <summary>The Add page's files, built into the plugin. It can't be shown inside another site's frame.</summary>
        static async Task Page(Stream s, string name, bool headOnly) {
            using var res = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
            if (res == null) { await Reply(s, 404, new { ok = false, error = "Not found." }); return; }
            using var ms = new MemoryStream();
            await res.CopyToAsync(ms);
            var bytes = ms.ToArray();
            if (name.EndsWith(".html")) bytes = Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(bytes).Replace("{{version}}", Version));
            var type = name.EndsWith(".js") ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8";
            await Send(s, 200, type, bytes, headOnly,
                "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'none'; base-uri 'none'\r\n" +
                "X-Frame-Options: DENY\r\n");
        }

        SQLiteConnection Open() {
            if (!File.Exists(DatabasePath)) throw new TsException("Target Scheduler's database wasn't found. Is the Target Scheduler plugin installed, and has N.I.N.A. run with it once?");
            var db = new SQLiteConnection($"Data Source={DatabasePath};Version=3;");
            db.Open();
            using (var cmd = new SQLiteCommand("PRAGMA busy_timeout = 5000", db)) cmd.ExecuteNonQuery();
            return db;
        }

        /// <summary>The loaded profile only (Access has checked the request asks for no other).</summary>
        object Status(string profileId) {
            var active = profiles.ActiveProfile;
            if (!active.Id.ToString().Equals(profileId, StringComparison.OrdinalIgnoreCase)) throw new TsException("The N.I.N.A. profile changed. Reload this page.");
            using var db = Open();
            int schema = TsDatabase.SchemaVersion(db);
            return new {
                ok = true,
                app = "mosaic-planner-bridge",
                version = Version,
                schema,
                schemaOk = TsDatabase.KnownSchemaVersions.Contains(schema),
                activeProfileId = active.Id.ToString(),
                profileId,
                // Only the loaded profile: the others aren't shown or written to.
                profiles = new[] { new { id = active.Id.ToString(), name = active.Name, active = true } },
                filters = active.FilterWheelSettings.FilterWheelFilters.Select(f => f.Name).ToList(),
                projects = TsDatabase.Projects(db, profileId),
                templates = TsDatabase.Templates(db, profileId),
                disk = Disk(),
            };
        }

        /// <summary>The loaded profile's projects for the planner's import, positions in J2000. Only reads.</summary>
        object Targets(string profileId) {
            if (!profiles.ActiveProfile.Id.ToString().Equals(profileId, StringComparison.OrdinalIgnoreCase)) throw new TsException("The N.I.N.A. profile changed. Reload this page.");
            using var db = Open();
            var list = TsDatabase.Export(db, profileId);
            foreach (var t in list.SelectMany(p => p.Targets)) {
                if (t.EpochCode == (int)NINA.Astrometry.Epoch.J2000) continue;
                var c = new NINA.Astrometry.Coordinates(NINA.Astrometry.Angle.ByDegree(t.Ra), NINA.Astrometry.Angle.ByDegree(t.Dec), (NINA.Astrometry.Epoch)t.EpochCode)
                    .Transform(NINA.Astrometry.Epoch.J2000);
                t.Ra = c.RADegrees;
                t.Dec = c.Dec;
                t.EpochCode = (int)NINA.Astrometry.Epoch.J2000;
            }
            var active = profiles.ActiveProfile;
            return new {
                ok = true, app = "mosaic-planner-bridge", version = Version,
                profile = new { id = active.Id.ToString(), name = active.Name },
                filters = active.FilterWheelSettings.FilterWheelFilters.Select(f => f.Name).ToList(),
                camera = new { pixelSize = Finite(active.CameraSettings.PixelSize), focalLength = Finite(active.TelescopeSettings.FocalLength) },
                projects = list,
            };
        }

        static double? Finite(double v) => double.IsFinite(v) && v > 0 ? v : null;

        async Task<object> Add(AddRequest req) {
            if (!profiles.ActiveProfile.Id.ToString().Equals(req.ProfileId, StringComparison.OrdinalIgnoreCase)) throw new TsException("The N.I.N.A. profile changed. Reload this page.");
            await writeLock.WaitAsync();
            try {
                if (!string.IsNullOrEmpty(req.SendId) && sent.TryGetValue(req.SendId, out var earlier)) return earlier;
                using var db = Open();
                TsDatabase.CheckSchema(db);
                CheckSpace();
                string backup = MakeBackup(db);
                var result = TsDatabase.Add(db, req, (int)NINA.Astrometry.Epoch.J2000, DateTime.Now);
                Logger.Info($"Mosaic Planner Bridge: added {result.TargetNames.Count} target(s) to '{result.ProjectName}' (backup {backup})");
                Notification.ShowSuccess($"Target Planner: added {result.TargetNames.Count} target{(result.TargetNames.Count == 1 ? "" : "s")} to Target Scheduler project \"{result.ProjectName}\".");
                object reply = new { ok = true, result, backup };
                if (!string.IsNullOrEmpty(req.SendId)) {
                    sent[req.SendId] = new { ok = true, result, backup, repeat = true };
                    sentOrder.Enqueue(req.SendId);
                    while (sentOrder.Count > 500) sent.Remove(sentOrder.Dequeue());
                }
                return reply;
            } finally {
                writeLock.Release();
            }
        }

        static string BackupDir => Path.Combine(Path.GetDirectoryName(DatabasePath)!, "mosaic-planner-backups");

        /// <summary>Database file size, including its write-ahead log if there is one.</summary>
        static long DatabaseBytes() {
            long n = new FileInfo(DatabasePath).Length;
            var wal = DatabasePath + "-wal";
            if (File.Exists(wal)) n += new FileInfo(wal).Length;
            return n;
        }

        /// <summary>Free space on the database's drive, or -1 if it can't be read.</summary>
        static long FreeBytes() {
            try { return new DriveInfo(Path.GetPathRoot(Path.GetFullPath(DatabasePath))!).AvailableFreeSpace; } catch { return -1; }
        }

        static object Disk() {
            long backups = 0;
            try { if (Directory.Exists(BackupDir)) backups = new DirectoryInfo(BackupDir).GetFiles("schedulerdb-*.sqlite").Sum(f => f.Length); } catch { }
            long db = DatabaseBytes();
            return new { dbBytes = db, backupsBytes = backups, freeBytes = FreeBytes(), neededBytes = db + SpareBytes, keepBackups = KeepBackups, backupDir = BackupDir };
        }

        /// <summary>Refuses a send when the safety copy wouldn't fit with room to spare. Nothing has been written yet.</summary>
        static void CheckSpace() {
            long free = FreeBytes();
            if (free < 0) return;
            long db = DatabaseBytes();
            if (free >= db + SpareBytes) return;
            var drive = Path.GetPathRoot(Path.GetFullPath(DatabasePath))?.TrimEnd('\\') ?? "the drive";
            throw new TsException($"Not enough free disk space for the safety copy, so nothing was added. Target Scheduler's database is {Size(db)} and {drive} has {Size(free)} free; it needs at least {Size(db + SpareBytes)}. Free up some space (old copies are in {BackupDir}) and try again.");
        }

        static string Size(long bytes) =>
            bytes >= 1L << 30 ? $"{bytes / (double)(1L << 30):0.0} GB" : $"{Math.Max(1, (bytes + (1L << 19)) >> 20)} MB";

        /// <summary>Copies the database before a write; keeps the newest few copies.</summary>
        static string MakeBackup(SQLiteConnection db) {
            var dir = BackupDir;
            Directory.CreateDirectory(dir);
            var path = Path.Combine(dir, $"schedulerdb-{DateTime.Now:yyyy-MM-dd-HH-mm-ss}.sqlite");
            if (File.Exists(path)) File.Delete(path);
            TsDatabase.Backup(db, path);
            foreach (var old in new DirectoryInfo(dir).GetFiles("schedulerdb-*.sqlite").OrderByDescending(f => f.Name).Skip(KeepBackups)) {
                try { old.Delete(); } catch { }
            }
            return path;
        }
    }
}

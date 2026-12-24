// Finding Astro Rig Monitor's relay for an ASIAIR on the home network (RelayFinder.swift). The monitor announces
// itself by Bonjour (_arm._tcp, TXT relay=1 when it relays) and lists its relays at GET /api/relay:
// [{"rig", "asiair", "4400", "4700"}]. One mDNS question, asked from an ordinary port so the answers come straight
// back to it (RFC 6762 §6.7); nothing listens on 5353 and nothing is sent to a rig.

using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace AstroTargetPlanner
{
    static class RelayFinder
    {
        public static HashSet<string> Ips(string host)
        {
            var h = host.Trim('[', ']', ' ');
            try { return new HashSet<string>(Dns.GetHostAddresses(h).Select(a => a.ToString())) { h }; }
            catch { return new HashSet<string> { h }; }
        }

        /// (host, web port) of each monitor on the network that says it relays (or of every monitor).
        public static List<Tuple<string, int>> Monitors(int timeoutMs = 3000, bool relayingOnly = true)
        {
            var found = new List<Tuple<string, int>>();
            var srv = new Dictionary<string, Tuple<string, int>>(StringComparer.OrdinalIgnoreCase);
            var relays = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var addr = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            using (var udp = new UdpClient(AddressFamily.InterNetwork))
            {
                udp.Client.Bind(new IPEndPoint(IPAddress.Any, 0));
                var q = Query("_arm._tcp.local");
                try { udp.Send(q, q.Length, new IPEndPoint(IPAddress.Parse("224.0.0.251"), 5353)); } catch { return found; }
                var end = DateTime.UtcNow.AddMilliseconds(timeoutMs);
                while (DateTime.UtcNow < end)
                {
                    udp.Client.ReceiveTimeout = Math.Max(50, (int)(end - DateTime.UtcNow).TotalMilliseconds);
                    byte[] b; var from = new IPEndPoint(IPAddress.Any, 0);
                    try { b = udp.Receive(ref from); } catch { break; }
                    try { Parse(b, srv, relays, addr); } catch { /* a damaged answer */ }
                }
            }
            foreach (var kv in srv)
            {
                if (relayingOnly && !relays.Contains(kv.Key)) continue;
                var host = addr.TryGetValue(kv.Value.Item1, out var ip) ? ip : kv.Value.Item1;
                if (!found.Any(f => f.Item1 == host)) found.Add(Tuple.Create(host, kv.Value.Item2));
            }
            return found;
        }

        static byte[] Query(string name)
        {
            var b = new List<byte> { 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 };
            foreach (var label in name.Split('.')) { var l = Encoding.UTF8.GetBytes(label); b.Add((byte)l.Length); b.AddRange(l); }
            b.Add(0);
            b.AddRange(new byte[] { 0, 12, 0, 1 }); // PTR, IN
            return b.ToArray();
        }

        static string Name(byte[] b, ref int i)
        {
            var parts = new List<string>();
            int jumps = 0, end = -1;
            while (true)
            {
                int len = b[i];
                if (len == 0) { i++; break; }
                if ((len & 0xc0) == 0xc0)
                {
                    int ptr = ((len & 0x3f) << 8) | b[i + 1];
                    if (end < 0) end = i + 2;
                    if (++jumps > 20) throw new Exception("loop");
                    i = ptr; continue;
                }
                parts.Add(Encoding.UTF8.GetString(b, i + 1, len));
                i += len + 1;
            }
            if (end >= 0) i = end;
            return string.Join(".", parts);
        }

        static int U16(byte[] b, int i) => (b[i] << 8) | b[i + 1];

        static void Parse(byte[] b, Dictionary<string, Tuple<string, int>> srv, HashSet<string> relays, Dictionary<string, string> addr)
        {
            int qd = U16(b, 4), an = U16(b, 6) + U16(b, 8) + U16(b, 10);
            int i = 12;
            for (int k = 0; k < qd; k++) { Name(b, ref i); i += 4; }
            for (int k = 0; k < an; k++)
            {
                var name = Name(b, ref i);
                int type = U16(b, i), rdlen = U16(b, i + 8);
                int rd = i + 10;
                i = rd + rdlen;
                if (type == 33) // SRV: priority, weight, port, target
                {
                    int p = rd + 6;
                    srv[name] = Tuple.Create(Name(b, ref p), U16(b, rd + 4));
                }
                else if (type == 16) // TXT
                {
                    int p = rd;
                    while (p < rd + rdlen)
                    {
                        int l = b[p];
                        if (Encoding.UTF8.GetString(b, p + 1, l) == "relay=1") relays.Add(name);
                        p += l + 1;
                    }
                }
                else if (type == 1 && rdlen == 4)
                {
                    addr[name] = $"{b[rd]}.{b[rd + 1]}.{b[rd + 2]}.{b[rd + 3]}";
                }
            }
        }

        static object[] RelaysAt(string host, int port)
        {
            try
            {
                var h = host.Contains(":") ? $"[{host}]" : host;
                var req = (HttpWebRequest)WebRequest.Create($"http://{h}:{port}/api/relay");
                req.Timeout = 3000; req.ReadWriteTimeout = 3000;
                using (var res = req.GetResponse())
                using (var r = new System.IO.StreamReader(res.GetResponseStream()))
                    return Json.Arr(Json.Parse(r.ReadToEnd())) ?? new object[0];
            }
            catch { return new object[0]; }
        }

        /// "monitor:port" for this ASIAIR's port 4700 relay, or null.
        public static string Find(string asiair)
        {
            var want = Ips(asiair);
            foreach (var m in Monitors())
                foreach (var e in RelaysAt(m.Item1, m.Item2))
                {
                    var p = Json.Int(Json.Get(e, "4700")) ?? (int.TryParse(Json.Get(e, "4700")?.ToString(), out var x) ? x : 0);
                    var a = Json.Str(e, "asiair");
                    if (p > 0 && a != null && Ips(a).Overlaps(want)) return $"{m.Item1}:{p}";
                }
            return null;
        }
    }
}

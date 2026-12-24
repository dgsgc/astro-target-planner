// The camera's angle for a rig's settings ("Read from the rig"), read over the home network. Nothing moves and
// nothing is changed on a rig. The same as apple/App/AngleRead.swift, which says how.

using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;

namespace AstroTargetPlanner
{
    static class AngleRead
    {
        static Dictionary<string, object> D(params object[] kv)
        {
            var d = new Dictionary<string, object>();
            for (int i = 0; i < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
            return d;
        }

        /// {angle, fov} from a plate solve: the reply itself, or its "result". Null unless it's a finished solve.
        public static Dictionary<string, object> Solve(object reply)
        {
            var state = Json.Str(reply, "state");
            if (state != null && state != "complete") return null;
            var r = Json.Obj(Json.Get(reply, "result")) ?? Json.Obj(reply);
            var raw = Json.Get(r, "angle");
            var a = raw is bool || raw is string ? null : Json.Num(raw);
            if (a == null) return null;
            var o = D("angle", a.Value);
            var fov = Json.Arr(Json.Get(r, "fov"))?.Select(Json.Num).ToArray();
            if (fov != null && fov.Length == 2 && fov[0] > 0 && fov[1] > 0) o["fov"] = new object[] { fov[0].Value, fov[1].Value };
            return o;
        }

        /// The ASIAIR's own last solve. Throws when it can't be asked; null when it has none.
        public static Dictionary<string, object> FromAsiair(string host, string pem, string relay)
        {
            using (var air = DirectSend.Open(host, relay, out _))
            {
                air.Verify(pem);
                var o = Solve(Air.Result(air.Call("get_last_solve_result")));
                if (o != null) o["source"] = "asiair";
                return o;
            }
        }

        /// The last solve Astro Rig Monitor has for this ASIAIR: its rig at the same address, else of the same name.
        public static Dictionary<string, object> FromMonitor(string host, string name)
        {
            foreach (var m in RelayFinder.Monitors(relayingOnly: false))
            {
                try
                {
                    var h = m.Item1.Contains(":") ? "[" + m.Item1 + "]" : m.Item1;
                    var d = Json.Parse(Http("http://" + h + ":" + m.Item2 + "/progress.json", null, null, 15000, out _));
                    var solves = Json.Obj(Json.Get(d, "solves"));
                    if (solves == null) continue;
                    var want = host.Length == 0 ? new HashSet<string>() : RelayFinder.Ips(host);
                    string key = null;
                    foreach (var r in Json.Arr(Json.Get(d, "rigs")) ?? new object[0])
                    {
                        var v = Json.Arr(r);
                        if (key == null && v != null && v.Length > 2 && v[2] is string a && a.Length > 0 && RelayFinder.Ips(a).Overlaps(want)) key = v[0] as string;
                    }
                    key = key ?? solves.Keys.FirstOrDefault(k => string.Equals(k, name, StringComparison.OrdinalIgnoreCase));
                    if (key == null || !solves.TryGetValue(key, out var found)) continue;
                    var o = Solve(found);
                    if (o == null) continue;
                    o["source"] = "monitor";
                    o["t"] = Json.Get(found, "t");
                    return o;
                }
                catch { /* the next monitor */ }
            }
            return null;
        }

        /// GET, or POST with a JSON body. Refusals (4xx) come back as their text.
        static string Http(string url, string body, string token, int timeoutMs, out int status)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Timeout = timeoutMs; req.ReadWriteTimeout = timeoutMs;
            req.Proxy = null;
            if (token != null) req.Headers["Authorization"] = "Bearer " + token;
            if (body != null)
            {
                req.Method = "POST"; req.ContentType = "application/json";
                var b = Encoding.UTF8.GetBytes(body);
                using (var s = req.GetRequestStream()) s.Write(b, 0, b.Length);
            }
            HttpWebResponse res;
            try { res = (HttpWebResponse)req.GetResponse(); }
            catch (WebException e) when (e.Response is HttpWebResponse r) { res = r; }
            using (res)
            using (var rd = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
            {
                status = (int)res.StatusCode;
                return rd.ReadToEnd();
            }
        }

        static object Nina(string url, string path, object body, string token, int timeoutMs, out int status)
        {
            if (!Uri.TryCreate(url + path, UriKind.Absolute, out var u) || (u.Scheme != "http" && u.Scheme != "https")) throw new Exception("Give the rig its N.I.N.A. PC’s address first.");
            string text;
            try { text = Http(u.ToString(), Json.Write(body), token, timeoutMs, out status); }
            catch (Exception) { throw new Exception("No answer from " + url + ". Is N.I.N.A. running there with the Mosaic Planner Bridge plugin switched on, on the same network?"); }
            object o = null;
            try { o = Json.Obj(Json.Parse(text)); } catch { }
            return o ?? throw new Exception(url + " answered, but not as the Mosaic Planner Bridge. Is the address right?");
        }

        /// {ok, angle, source: "rotator" | "solve", t} · {needCode, error} when it must be paired first · {error}.
        /// save keeps a new token (or drops one that's no longer accepted).
        public static Dictionary<string, object> FromNina(string url, string code, string token, Action<string> save)
        {
            try
            {
                int status;
                if (!string.IsNullOrEmpty(code))
                {
                    var p = Nina(url, "/mpb/v1/pair", D("code", code), null, 8000, out status);
                    token = Json.Str(p, "token");
                    if (token == null) return D("needCode", Json.Bool(Json.Get(p, "pair")) == true, "error", Json.Str(p, "error") ?? "Pairing didn’t work.");
                    save(token);
                }
                if (token == null) return D("needCode", true);
                var info = Nina(url, "/mpb/v1/angle", D(), token, 8000, out status);
                if (status == 401) { save(null); return D("needCode", true); }
                if (Json.Bool(Json.Get(info, "ok")) != true) return D("error", Json.Str(info, "error") ?? "N.I.N.A. couldn’t give the angle.");
                var a = Json.Num(Json.Get(Json.Get(info, "rotator"), "angle"));
                if (a != null) return D("ok", true, "angle", a.Value, "source", "rotator");
                // No rotator: N.I.N.A. solves its newest light frame (or gives that solve again).
                var r = Nina(url, "/mpb/v1/angle", D("solve", true), token, 130000, out status);
                a = Json.Num(Json.Get(Json.Get(r, "solve"), "angle"));
                if (a == null) return D("error", Json.Str(r, "error") ?? "N.I.N.A. couldn’t give the angle.");
                return D("ok", true, "angle", a.Value, "source", "solve", "t", Json.Get(Json.Get(r, "solve"), "frameAt"));
            }
            catch (Exception e) { return D("error", e.Message); }
        }
    }
}

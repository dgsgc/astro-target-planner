// The page's messages (the same as the Apple app's Bridge in apple/App/PlannerWebView.swift):
//   info, read, backup                      the app's own copy of the rigs and targets
//   asiairSetup, asiairKey, asiairForgetKey,
//   asiairSetRelay, asiairFindRelay,
//   asiairCheck, asiairSend, asiairRead     direct send to an ASIAIR (Asiair.cs)
//   asiairAngle, ninaAngle                  the camera's angle (AngleRead.cs)
// The user's ASIAIR key is kept in the app's folder, encrypted for this Windows user (DPAPI); it never goes to
// the page.

using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace AstroTargetPlanner
{
    sealed class Bridge
    {
        readonly Form owner;
        static string BackupFile => Path.Combine(Program.DataDir, "planner-backup.json");
        static string KeyFile => Path.Combine(Program.DataDir, "asiair-key.bin");
        static string SettingsFile => Path.Combine(Program.DataDir, "settings.json");

        public Bridge(Form owner) { this.owner = owner; }

        static Dictionary<string, object> D(params object[] kv)
        {
            var d = new Dictionary<string, object>();
            for (int i = 0; i < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
            return d;
        }

        public async Task<object> Handle(Dictionary<string, object> m)
        {
            var op = Json.Str(m, "op") ?? "";
            var host = (Json.Str(m, "host") ?? "").Trim();
            switch (op)
            {
                case "info":
                    // asiair: direct send is built in (version of the asiair… messages).
                    return D("platform", "windows", "version", Program.Version, "place", "device", "menu", false, "folders", false, "asiair", 2);
                case "read":
                    return D("text", File.Exists(BackupFile) ? File.ReadAllText(BackupFile, Encoding.UTF8) : null, "place", "device");
                case "backup":
                    {
                        var text = Json.Str(m, "text");
                        if (text == null) throw new Exception("No text");
                        var tmp = BackupFile + ".tmp";
                        File.WriteAllText(tmp, text, new UTF8Encoding(false));
                        if (File.Exists(BackupFile)) File.Replace(tmp, BackupFile, null); else File.Move(tmp, BackupFile);
                        return D("ok", true, "place", "device");
                    }
                case "asiairSetup":
                    return D("key", File.Exists(KeyFile), "keyName", Setting("keyName") ?? "", "relay", RelayFor(host) ?? "");
                case "asiairKey":
                    return PickKey();
                case "asiairForgetKey":
                    try { File.Delete(KeyFile); } catch { }
                    SetSetting("keyName", null);
                    return D("ok", true);
                case "asiairSetRelay":
                    SetRelay(host, Json.Str(m, "relay"));
                    return D("ok", true);
                case "asiairFindRelay":
                    {
                        if (host.Length == 0) return D("relay", "");
                        var found = await Task.Run(() => RelayFinder.Find(host));
                        if (found != null) SetRelay(host, found);
                        return D("relay", found ?? "");
                    }
                case "asiairCheck":
                    return await Rig(host, (pem, relay) =>
                    {
                        using (var air = DirectSend.Open(host, relay, out var route))
                        {
                            air.Verify(pem);
                            List<string> wheel; try { wheel = air.WheelNames(); } catch { wheel = new List<string>(); }
                            bool busy; try { busy = air.AnyPlanRunning(); } catch { busy = false; }
                            return D("ok", true, "route", route, "wheel", wheel, "busy", busy);
                        }
                    });
                case "asiairSend":
                    {
                        var file = Json.Str(m, "file") ?? "";
                        return await Rig(host, (pem, relay) =>
                        {
                            // Stops at the first problem and says which plans were written.
                            var sent = new List<object>();
                            try
                            {
                                foreach (var p in Plan.ParseFile(file)) sent.Add(DirectSend.Send(p, host, pem, relay));
                                return D("ok", true, "sent", sent);
                            }
                            catch (Exception e) { return D("error", e.Message, "sent", sent); }
                        });
                    }
                case "asiairRead":
                    {
                        var rig = Json.Obj(Json.Get(m, "rig")) ?? new Dictionary<string, object>();
                        return await Rig(host, (pem, relay) =>
                        {
                            using (var air = DirectSend.Open(host, relay, out var route))
                            {
                                air.Verify(pem);
                                var plans = air.Plans();
                                List<string> wheel; try { wheel = air.WheelNames(); } catch { wheel = new List<string>(); }
                                return D("ok", true, "route", route, "payload", D(
                                    "v", 1, "app", "astro-plan-sender", "id", "app",
                                    "rig", D("id", Json.Get(rig, "id") ?? "", "name", Json.Get(rig, "name") ?? ""),
                                    "at", (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalSeconds,
                                    "projects", DirectSend.Projects(plans, wheel)));
                            }
                        });
                    }
                case "asiairAngle":
                    {
                        var name = Json.Str(m, "name") ?? "";
                        var pem = ReadKey();
                        var relay = RelayFor(host);
                        return await Task.Run(() =>
                        {
                            var why = "No plate solve found for this rig yet. Solve a frame in the ASIAIR app, then read again.";
                            Dictionary<string, object> found = null;
                            if (host.Length == 0) why = "No plate solve for a rig of this name in Astro Rig Monitor. To ask the ASIAIR itself, give the rig its address first.";
                            else if (pem == null) why = "To read it from the ASIAIR, choose your ASIAIR key first: Send → Key. No plate solve was found in Astro Rig Monitor either.";
                            else try { found = AngleRead.FromAsiair(host, pem, relay); } catch (Exception e) { why = e.Message; }
                            found = found ?? AngleRead.FromMonitor(host, name);
                            if (found == null) return D("error", why);
                            found["ok"] = true;
                            return found;
                        });
                    }
                case "ninaAngle":
                    {
                        var at = Json.Str(m, "base") ?? "";
                        var code = Json.Str(m, "code");
                        var token = NinaToken(at);
                        return await Task.Run(() => AngleRead.FromNina(at, code, token, t => SetNinaToken(at, t)));
                    }
                default:
                    throw new Exception("Unknown op " + op);
            }
        }

        /// Runs a talk with the rig off the window's thread. Problems come back as {error} (and what was sent so far).
        async Task<object> Rig(string host, Func<string, string, Dictionary<string, object>> talk)
        {
            var pem = ReadKey();
            if (pem == null) return D("error", "Choose your ASIAIR key file first (Direct send setup in Send).");
            if (host.Length == 0) return D("error", "Give the rig its ASIAIR address first (the cog beside the rig → ASIAIR IP).");
            var relay = RelayFor(host);
            try { return await Task.Run(() => talk(pem, relay)); }
            catch (Exception e) { return D("error", e.Message); }
        }

        // ---- the key ----

        object PickKey()
        {
            using (var d = new OpenFileDialog { Title = "Choose your ASIAIR key, or the ASIAIR app download", Filter = "Key or ASIAIR app (*.pem;*.key;*.txt;*.apk;*.xapk)|*.pem;*.key;*.txt;*.apk;*.xapk|All files (*.*)|*.*" })
            {
                if (d.ShowDialog(owner) != DialogResult.OK) return D("cancelled", true);
                // A small file is the key itself; a big one is ZWO's ASIAIR app package (.apk/.xapk) — read the
                // key out of it (only the one library is read, not the whole gigabyte).
                string pem = null, name = Path.GetFileName(d.FileName);
                try
                {
                    if (new FileInfo(d.FileName).Length < 200000) pem = File.ReadAllText(d.FileName);
                    else { pem = AsiairPackage.ExtractKey(d.FileName); if (pem != null) name = "asiair-key.pem"; }
                    using (PemKey.Load(pem)) { }
                }
                catch { return D("error", "No ASIAIR key was found in " + Path.GetFileName(d.FileName) + ". Pick asiair-key.pem, or ZWO’s ASIAIR app download (a .apk file). See the how-to."); }
                File.WriteAllBytes(KeyFile, ProtectedData.Protect(Encoding.UTF8.GetBytes(pem), null, DataProtectionScope.CurrentUser));
                SetSetting("keyName", name);
                return D("ok", true, "keyName", name);
            }
        }

        static string ReadKey()
        {
            try { return File.Exists(KeyFile) ? Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(KeyFile), null, DataProtectionScope.CurrentUser)) : null; }
            catch { return null; }
        }

        // The N.I.N.A. plugin's token for each PC, encrypted for this Windows user like the key.
        static string NinaToken(string at)
        {
            var kept = Json.Str(Json.Get(Settings(), "nina"), at);
            try { return kept == null ? null : Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(kept), null, DataProtectionScope.CurrentUser)); }
            catch { return null; }
        }

        static void SetNinaToken(string at, string token)
        {
            var s = Settings();
            var all = Json.Obj(Json.Get(s, "nina")) ?? new Dictionary<string, object>();
            if (token == null) all.Remove(at);
            else all[at] = Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(token), null, DataProtectionScope.CurrentUser));
            s["nina"] = all;
            Save(s);
        }

        // ---- settings: the key's name, and Astro Rig Monitor's relay for each ASIAIR address ----

        static Dictionary<string, object> Settings()
        {
            try { return Json.Obj(Json.Parse(File.ReadAllText(SettingsFile))) ?? new Dictionary<string, object>(); }
            catch { return new Dictionary<string, object>(); }
        }

        static void Save(Dictionary<string, object> s) => File.WriteAllText(SettingsFile, Json.Write(s), new UTF8Encoding(false));

        static string Setting(string k) => Json.Str(Settings(), k);

        static void SetSetting(string k, string v)
        {
            var s = Settings();
            if (v == null) s.Remove(k); else s[k] = v;
            Save(s);
        }

        static string RelayFor(string host)
        {
            var r = Json.Str(Json.Get(Settings(), "relays"), host.ToLowerInvariant());
            return string.IsNullOrWhiteSpace(r) ? null : r;
        }

        static void SetRelay(string host, string relay)
        {
            if (host.Length == 0) return;
            var s = Settings();
            var all = Json.Obj(Json.Get(s, "relays")) ?? new Dictionary<string, object>();
            var r = (relay ?? "").Trim();
            if (r.Length == 0) all.Remove(host.ToLowerInvariant()); else all[host.ToLowerInvariant()] = r;
            s["relays"] = all;
            Save(s);
        }
    }
}

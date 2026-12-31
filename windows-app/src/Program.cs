// Astro Target Planner for Windows: the live planner page (https://astroimagingtools.com/astro-target-planner/app/)
// in a WebView2 window, like the Apple app (apple/). The page asks the app for what a browser can't do through
// window.webkit.messageHandlers.plannerApp (the same messages as the Apple app, so the page needs no Windows code):
// a backup file kept by the app, and direct send to an ASIAIR on the home network.
//
// For testing your own copy of the page: set ATP_PLANNER_URL (e.g. http://localhost:8765/) before starting it.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AstroTargetPlanner
{
    static class Program
    {
        public static readonly string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Astro Target Planner");
        public static string Version => Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
        public static Uri PlannerUrl
        {
            get
            {
                var test = Environment.GetEnvironmentVariable("ATP_PLANNER_URL");
                return Uri.TryCreate(string.IsNullOrWhiteSpace(test) ? "https://astroimagingtools.com/astro-target-planner/app/" : test, UriKind.Absolute, out var u)
                    ? u : new Uri("https://astroimagingtools.com/astro-target-planner/app/");
            }
        }

        [STAThread]
        static void Main(string[] args)
        {
            // A check of the ASIAIR code with no window, for testing against a fake ASIAIR:
            //   AstroTargetPlanner.exe --test <host> <relay or -> <key.pem> <send file> <result.json>
            if (args.Length == 6 && args[0] == "--test") { SelfTest(args); return; }
            // The camera's angle (AngleRead.cs), with no window:
            //   AstroTargetPlanner.exe --test-angle <asiair> <key.pem> <http://nina-pc:1891> <pairing code> <out.json>
            if (args.Length == 6 && args[0] == "--test-angle")
            {
                var log = new List<object>();
                try { log.Add(AngleRead.FromAsiair(args[1], File.ReadAllText(args[2]), null)); } catch (Exception e) { log.Add("error: " + e.Message); }
                string token = null;
                log.Add(AngleRead.FromNina(args[3], null, token, t => token = t));
                log.Add(AngleRead.FromNina(args[3], args[4], token, t => token = t));
                log.Add(AngleRead.FromNina(args[3], null, token, t => token = t));
                log.Add(AngleRead.FromMonitor(args[1], ""));
                File.WriteAllText(args[5], Json.Write(log));
                return;
            }
            // Which plans count as running, with no window (exit code: how many cases came out wrong):
            //   AstroTargetPlanner.exe --check-running <cases.json>
            if (args.Length == 2 && args[0] == "--check-running")
            {
                var cases = Json.Arr(Json.Parse(File.ReadAllText(args[1])));
                Environment.ExitCode = cases == null || cases.Length == 0 ? 99
                    : cases.Count(c => Air.PlanRunning(Json.Get(c, "plan")) != (Json.Bool(Json.Get(c, "running")) == true));
                return;
            }
            // Pull the key out of an ASIAIR app package, with no window:
            //   AstroTargetPlanner.exe --extract-key <package.apk/.xapk> <out.pem>
            if (args.Length == 3 && args[0] == "--extract-key")
            {
                var pem = AsiairPackage.ExtractKey(args[1]);
                if (pem == null) { Console.WriteLine("NOT FOUND"); return; }
                using (PemKey.Load(pem)) { }
                File.WriteAllText(args[2], pem);
                Console.WriteLine("FOUND len=" + pem.Length);
                return;
            }
            Directory.CreateDirectory(DataDir);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }

        static void SelfTest(string[] a)
        {
            var log = new List<object>();
            try
            {
                string host = a[1], relay = a[2] == "-" ? null : a[2], pem = File.ReadAllText(a[3]);
                using (var air = DirectSend.Open(host, relay, out var route))
                {
                    air.Verify(pem);
                    log.Add("check: " + route + "; wheel " + string.Join(",", air.WheelNames()) + "; busy " + air.AnyPlanRunning());
                }
                foreach (var p in Plan.ParseFile(File.ReadAllText(a[4])))
                    log.Add(DirectSend.Send(p, host, pem, relay));
                using (var air = DirectSend.Open(host, relay, out _))
                {
                    air.Verify(pem);
                    log.Add(DirectSend.Projects(air.Plans(), air.WheelNames()));
                }
                log.Add("relay found: " + (RelayFinder.Find(host) ?? "none"));
            }
            catch (Exception e) { log.Add("error: " + e.Message); }
            File.WriteAllText(a[5], Json.Write(log));
        }
    }

    sealed class MainForm : Form
    {
        readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(15, 18, 22) };
        readonly Bridge bridge;

        // window.webkit.messageHandlers.plannerApp.postMessage(msg) → a promise of the app's reply, as in WKWebView.
        const string Shim = @"(() => {
  const wv = window.chrome && window.chrome.webview;
  if (!wv) return;
  let n = 0;
  const waiting = new Map();
  wv.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || typeof m.id !== 'number' || !waiting.has(m.id)) return;
    const [ok, no] = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error != null) no(new Error(m.error)); else ok(m.result);
  });
  const plannerApp = { postMessage: (msg) => new Promise((ok, no) => { const id = ++n; waiting.set(id, [ok, no]); wv.postMessage({ id, msg }); }) };
  window.webkit = window.webkit || {};
  window.webkit.messageHandlers = Object.assign(window.webkit.messageHandlers || {}, { plannerApp });
})();";

        public MainForm()
        {
            Text = "Astro Target Planner";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Color.FromArgb(15, 18, 22);
            var area = Screen.PrimaryScreen.WorkingArea;
            Size = new Size(Math.Min(1500, area.Width - 40), Math.Min(980, area.Height - 40));
            StartPosition = FormStartPosition.CenterScreen;
            Controls.Add(web);
            bridge = new Bridge(this);
            Load += async (s, e) => await Start();
        }

        async Task Start()
        {
            try
            {
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "WebView2"));
                await web.EnsureCoreWebView2Async(env);
            }
            catch (Exception e)
            {
                MessageBox.Show(this, "The planner needs Microsoft Edge WebView2, which comes with Windows 10 and 11. Install it from Microsoft (search for \"WebView2 Runtime\"), then open the planner again.\n\n" + e.Message,
                    "Astro Target Planner", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                Close();
                return;
            }
            var core = web.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("ATP_PLANNER_URL") != null;
            await core.AddScriptToExecuteOnDocumentCreatedAsync(Shim);
            core.WebMessageReceived += async (s, e) =>
            {
                if (!IsPlanner(e.Source)) return;
                object id = null;
                try
                {
                    var m = Json.Obj(Json.Parse(e.WebMessageAsJson));
                    id = Json.Get(m, "id");
                    var reply = await bridge.Handle(Json.Obj(Json.Get(m, "msg")) ?? new Dictionary<string, object>());
                    core.PostWebMessageAsJson(Json.Write(new Dictionary<string, object> { ["id"] = id, ["result"] = reply }));
                }
                catch (Exception x)
                {
                    core.PostWebMessageAsJson(Json.Write(new Dictionary<string, object> { ["id"] = id, ["error"] = x.Message }));
                }
            };
            // Other sites and links (the how-to, GitHub, asiairplan:) open outside, in the browser or their own app.
            core.NavigationStarting += (s, e) =>
            {
                if (IsPlanner(e.Uri) || e.Uri.StartsWith("about:") || e.Uri.StartsWith("data:")) return;
                e.Cancel = true;
                OpenOutside(e.Uri);
            };
            core.NewWindowRequested += (s, e) => { e.Handled = true; OpenOutside(e.Uri); };
            core.DocumentTitleChanged += (s, e) => Text = string.IsNullOrWhiteSpace(core.DocumentTitle) ? "Astro Target Planner" : core.DocumentTitle;
            Activated += (s, e) => { try { _ = core.ExecuteScriptAsync("window.plannerAppActive && window.plannerAppActive()"); } catch { } };
            core.Navigate(Program.PlannerUrl.ToString());
        }

        static bool IsPlanner(string uri) =>
            Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.Scheme == Program.PlannerUrl.Scheme && u.Authority == Program.PlannerUrl.Authority;

        static void OpenOutside(string uri)
        {
            if (!Uri.TryCreate(uri, UriKind.Absolute, out var u) || !new[] { "http", "https", "mailto", "asiairplan", "microsoft-edge" }.Contains(u.Scheme)) return;
            // Only the planner itself is opened in Edge by name (its plans from the earlier app are there).
            if (u.Scheme == "microsoft-edge" && !uri.StartsWith("microsoft-edge:https://astroimagingtools.com/")) return;
            try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch { }
        }
    }
}

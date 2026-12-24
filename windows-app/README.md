# Astro Target Planner for Windows

The Windows app shows the live planner page (<https://astroimagingtools.com/astro-target-planner/app/>) in its own
window, so it's always the current version, and adds what a web page can't do, like the
[Apple app](../apple/README.md):

- **Sends plans straight to an ASIAIR** (direct send) from Send, and reads its plans in Import targets. The first
  time, choose your own ASIAIR key file (the [how-to](https://astroimagingtools.com/astro-target-planner/send/#direct));
  it's kept in the app's folder, encrypted for your Windows user. It finds Astro Rig Monitor's relay on the home
  network by itself. Plans are created, never selected or started, and a rig with a plan running is refused.
- **Keeps a copy of your rigs and targets** in its own folder after every change (`planner-backup.json` in
  `%LOCALAPPDATA%\Astro Target Planner`), as well as in the page's own storage.
- Links to other sites open in your browser.

It's a small C# program (WinForms and Microsoft Edge WebView2) for .NET Framework 4.7.2, which comes with Windows 10
and 11, as does the WebView2 runtime: nothing else to install. The page talks to it through
`window.webkit.messageHandlers.plannerApp`, the same messages as the Apple app (`src/Bridge.cs`); the ASIAIR code
(`src/Asiair.cs`, `src/RelayFinder.cs`) is the Plan Sender's, ported from `helper/Sources/Core`.

Astro Plan Sender stays for people who use the planner in a browser.

## Building

On Windows with the .NET SDK and the Windows SDK, or by GitHub Actions (`.github/workflows/windows-planner.yml`,
on every change here):

```powershell
powershell -ExecutionPolicy Bypass -File windows-app\build.ps1 -TestSign
```

Results in `windows-app\build\`: `Astro-Target-Planner-<version>-win-x64.zip` (unzip and run
`AstroTargetPlanner.exe`, no install), `Astro-Target-Planner-Store.msixbundle` (unsigned, for Partner Center, which signs
it; the listing takes bundles only) and the `.msix` inside it and, with `-TestSign`, `Astro-Target-Planner-test.msix` with its throwaway `.cer`.

To show your own copy of the page, set `ATP_PLANNER_URL=http://localhost:8765/` before starting it (developer tools
are on then).

## The Store listing

The package has the Store listing's identity (`AstroImagingTools.AstroTargetPlanner`, publisher
`CN=12002DEA-96D2-4923-89C1-DE1926B30977`), so it replaces the earlier package as an update. The version is in
`VERSION` (1.1.0; the earlier package was 1.0.0).

The earlier package (1.0.0) was the web app packaged with [PWABuilder](https://www.pwabuilder.com/) from
[`pwabuilder-request.json`](pwabuilder-request.json): Edge's app host with no code of its own. Its rigs and
targets live in Edge's storage for the page (shared with the planner opened in Microsoft Edge itself), which this
app can't read: people moving from it open the planner in Microsoft Edge, use Back up to a file, and open that file
in this app. The page tells them so while the app has no plans yet (`renderMovedTip` in `src/app.js`).

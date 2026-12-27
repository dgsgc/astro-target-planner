# Astro Target Planner for iPhone, iPad and Mac

The App Store version of the planner. It shows the live planner page
(https://astroimagingtools.com/astro-target-planner/app/), so it's always the current version, and adds
what a web page can't do:

- **Backs up by itself to iCloud Drive** (`Planner backup.json` in the Astro Target Planner folder in
  Files), a second or two after each change. Without iCloud the file stays on the device.
- **Brings plans to your other devices:** when the app opens or comes back to the front, it checks the
  iCloud copy. Newer plans load by themselves on a device with no targets; otherwise it asks first.
- Files the planner makes (backups, plan files) go to the share sheet (a Save panel on the Mac); links to
  other sites open in the browser; links to other apps (the Plan Sender's `asiairplan:`) open those apps.
- **Sends plans straight to an ASIAIR** (direct send) from Send, and reads its plans in Import targets, with
  the user's own key kept in iCloud Keychain, so it reaches their other Apple devices (never in the backup). The ASIAIR code is the Plan Sender's own
  (`helper/Sources/Core`, linked into `App/ASIAIR/`); the Accessibility route (typing plans into ZWO's app on a
  Mac) stays in Astro Plan Sender. Guards as in the Plan Sender: plans are created, never selected or started,
  and a rig with a plan running is refused.
- **Traces the site's horizon with the camera** (iPhone and iPad): rig settings → Trace with the camera. The page
  shows the back camera behind a crosshair; mark a point wherever the skyline bends (or hold Sweep), using the
  compass and tilt. The app lets the planner's own page use the camera and motion sensors (`trace: true` in `info`).

The Mac version is the same app built with Mac Catalyst and the Mac look, so it runs on Intel and Apple
Silicon Macs (macOS 14 or later). It has the same bundle id, so it's one App Store app on iPhone, iPad
and Mac.

## Building

Needs Xcode 26 or later. Open `TargetPlanner.xcodeproj`. Your own settings go in `Local.xcconfig` (not in
git); see `Config.xcconfig`. To test against a copy of the planner on your Mac:

    PLANNER_URL = http:/$()/localhost:8765/

The icon is drawn by `python3 ../tools/make_icons.py`, with the Android, Windows and web ones.

## Releasing

Most changes need no app release. The apps show the live planner page, so a change pushed to `main`
(published by GitHub Pages) reaches the browser, the iPhone, iPad and Mac apps, and the Windows app at
the same time. The apps check for a newer page each time they open.

Only a change to the app around the page needs a new build. Then:

    tools/release.sh 1.1      # or no version to keep it and only raise the build number

This builds the iPhone/iPad and Mac apps with one version and build number and uploads both to App Store
Connect for TestFlight. Submitting for review and releasing are done afterwards in App Store Connect.

If the page starts using something only a newer app can do, check the app's version first (the `info`
reply's `version`), so people on an older app aren't left with a broken button.

## How the page and the app talk

The page finds `window.webkit.messageHandlers.plannerApp` and sends `{op: 'info'}`, `{op: 'read'}` and
`{op: 'backup', text}`; see `App/PlannerWebView.swift` and "inside the Astro Target Planner app" in
`src/app.js`. Direct send adds `asiairSetup`, `asiairKey`, `asiairForgetKey`, `asiairSetRelay`, `asiairFindRelay`,
`asiairCheck`, `asiairSend` and `asiairRead` (`App/DirectSendBridge.swift`; "Direct send built into the app" in
`src/app.js`); `info` says `asiair: 1` when they're there. The Windows app (`windows-app/`) answers the same
messages.

Testing direct send in the simulator: its Files picker can hang, so a debug build reads the key from
`SIMCTL_CHILD_ATP_TEST_KEY=/path/to/key.pem` when launched with `xcrun simctl launch`. Test against a fake ASIAIR
or with plans named "Sender test …" only.

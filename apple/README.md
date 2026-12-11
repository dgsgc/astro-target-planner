# Astro Target Planner for iPhone, iPad and Mac

The App Store version of the planner. It shows the live planner page
(https://astroimagingtools.com/astro-target-planner/app/), so it's always the current version, and adds
what a web page can't do:

- **Backs up by itself to iCloud Drive** (`Planner backup.json` in the Astro Target Planner folder in
  Files), a second or two after each change. Without iCloud the file stays on the device.
- **Brings plans to your other devices:** when the app opens or comes back to the front, it checks the
  iCloud copy. Newer plans load by themselves on a device with no targets; otherwise it asks first.
- Files the planner makes (backups, plan files) go to the share sheet; links to other sites open in the
  browser; links to other apps (the Plan Sender's `asiairplan:`) open those apps.

Apple Silicon Macs run the iPad app as it is (Designed for iPad).

## Building

Needs Xcode 26 or later. Open `TargetPlanner.xcodeproj`. Your own settings go in `Local.xcconfig` (not in
git); see `Config.xcconfig`. To test against a copy of the planner on your Mac:

    PLANNER_URL = http:/$()/localhost:8765/

The icon is drawn by `swift tools/make_icon.swift`.

## How the page and the app talk

The page finds `window.webkit.messageHandlers.plannerApp` and sends `{op: 'info'}`, `{op: 'read'}` and
`{op: 'backup', text}`; see `App/PlannerWebView.swift` and "inside the Astro Target Planner app" in
`src/app.js`.

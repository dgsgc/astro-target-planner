# Astro Plan Sender for Windows

The Windows version of the [Astro Plan Sender](../README.md). It sends plans from the
[Astro Target Planner](../../README.md) **straight to your ASIAIR** over the ASIAIR's own connection: every mosaic
panel as a target, every exposure line with its filter, gain, count and binning. Each planner target becomes its own
ASIAIR plan, in a few seconds. **Nothing is ever started.**

Unofficial. Not made or supported by ZWO.

<img src="../../docs/screenshots/send/win-sender.jpg" width="420" alt="The Windows Plan Sender ready to send a plan to its ASIAIR">

**Full step-by-step instructions, with screenshots: [Send plans straight to your ASIAIR](../docs/direct-send.md).**

## What you need

- Windows 10 or 11 (x64), with Microsoft Edge (every Windows 10 and 11 PC has it; the window uses it).
- The [planner](https://astroimagingtools.com/astro-target-planner/app/) on the same PC: in a browser, or the
  [Target Planner app](https://apps.microsoft.com/detail/9MT1B82XTBS6) from the Microsoft Store.
- Your own ASIAIR key file, taken once from your own copy of the ASIAIR app:
  [step 1 of the guide](../docs/direct-send.md#step-1-get-your-key-once).
- The ASIAIR switched on and on the same network (or Tailscale).

## In short

1. Install **Astro Plan Sender** from the [Microsoft Store](https://apps.microsoft.com/detail/9N6F9ZGMDSDR).
   Or download `Astro-Plan-Sender-Setup.exe` from
   [the latest release](https://github.com/dgsgc/astro-target-planner/releases/tag/sender-win-v1.2.0) and run it
   (it installs for your user only; no administrator needed). It isn't code-signed, so Windows may warn the first
   time: **More info → Run anyway**. The Store version is signed by Microsoft and updates itself.
2. In the planner, give the rig its ASIAIR address (the cog beside the rig → **ASIAIR**).
3. Press **Send…**, tick the targets and press **Send to ASIAIR**. The browser asks to open the Plan Sender the
   first time; allow it. (Or use **Save as a file** and open the `.asiairplan` file.)
4. The first time, the Plan Sender asks for the ASIAIR's address and your key file, and looks for Astro Rig Monitor
   (all remembered; change them under the gear). Then press **Send N plans to** your rig.
5. Open the plan in the ASIAIR app, check it, and start it when you're ready.

The window is a small local program shown in Microsoft Edge's app mode. It talks only to your ASIAIR, never to the
internet; the key and the plans stay on your PC (the window is served from 127.0.0.1 only).

## Building

Runs on Windows; needs [Inno Setup 6](https://jrsoftware.org/isinfo.php) (the
build installs it with Chocolatey if it's missing). It downloads a pinned
standalone Python and bundles it with `cryptography` and the `sendwin` package.

```powershell
powershell -ExecutionPolicy Bypass -File windows\build.ps1
```

Result: `windows\build\Astro-Plan-Sender-Setup.exe`.

## How it works

- `sendwin\core.py` — the ASIAIR 4700 client (RSA handshake, `import_plan`), the
  planner-file parser, and the filter→slot matching. The same logic as the Mac
  app's `AirRPC.swift` / `DirectSend.swift`.
- `sendwin\server.py` — a tiny localhost web server (127.0.0.1 only, one-time
  token) that serves the send page and its JSON API.
- `sendwin\page.html` — the window's page.
- `sendwin\__main__.py` — decodes the `asiairplan://` link or file, starts the
  server, opens the Edge window, and exits when the window closes.

The installer registers the `asiairplan://` link and the `.asiairplan` file type
for the current user, and adds a Start-menu shortcut (which opens an empty
window). Settings live in `%LOCALAPPDATA%\ASIAIR Plan Sender` (the app's name
before the rename, so earlier settings carry over) and are kept on uninstall. The Microsoft Store version keeps
its settings in its own app folder instead, and uninstalling removes them.

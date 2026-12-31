# Astro Plan Sender

A small, free app for Mac (and [Windows](windows/README.md)) that puts complete plans from the
[Astro Target Planner](../README.md) onto your ASIAIR: every mosaic panel as a target, with its exposure lines and
filters. Each planner target becomes its own ASIAIR plan. You can do it in daylight with the ASIAIR on a desk;
**nothing is ever started**.

You don't need to handle any files: in the planner (in your browser), **Send to ASIAIR** opens the Plan Sender with
the plans already loaded.

Unofficial. Not made or supported by ZWO.

## Two ways to send

| | **Direct send** (recommended) | **Through the ASIAIR app** |
|---|---|---|
| How | Writes the plan straight to the ASIAIR over its own connection | Works the ASIAIR app for Mac the way you would, through macOS Accessibility |
| Speed | A few seconds | About a minute per plan; leave the mouse alone while it works |
| Needs | Your own ASIAIR key, taken once from your copy of the ASIAIR app | The ASIAIR app for Mac, open and connected, and the Accessibility permission |
| Filters and gain | Every line, matched to the wheel's slots by name | Every line, when the wheel is connected in the ASIAIR app |
| Windows | Yes: the [Windows Plan Sender](windows/README.md) is direct send | No (Mac only) |

**Direct send** (the default): the first time, the Plan Sender asks for the ASIAIR's address and your key file, and
looks for Astro Rig Monitor on your home network. After that it opens straight on the plans. Full step-by-step
instructions, with screenshots: **[Send plans straight to your ASIAIR](docs/direct-send.md)**.

![The Plan Sender ready to send a plan to its ASIAIR](../docs/screenshots/send/mac-direct-sender.jpg)

**Through the ASIAIR app:** press **Use the ASIAIR app for Mac instead** in the first-time check, or choose
**Through the ASIAIR app** later under the gear (Settings) → **How to send**. The rest of this page is about this way.

## Reading plans back for the planner

In the planner, **Import → From the ASIAIR → Read plans with Astro Plan Sender** opens the Plan Sender
(1.1 or later) with a **Read plans** button. It reads every plan on the ASIAIR through direct send (the same address,
key and Astro Rig Monitor relay) and opens the planner again with them, where you tick the ones to import. A mosaic
comes back as one target you can extend, with its exposure lines and the frames already taken as progress. Reading
only asks the ASIAIR for its plans and the filter wheel's names: nothing on the ASIAIR is created, changed or
started.

## What you need

- A Mac with Apple Silicon (M1 or later), macOS 13 or later. On an Intel Mac, use the
  [Target Planner app for Mac](https://astroimagingtools.com/astro-target-planner/send/#mac-app) (macOS 14 or later), which sends by itself, or the
  planner's QR code route ([By hand](../README.md#asiair)).
- The planner on the same Mac: in a browser, or the Target Planner app.
- For direct send: your ASIAIR key ([how to get it](docs/direct-send.md#step-1-get-your-key-once)).
- For sending through the ASIAIR app: the ASIAIR app for Mac, from the App Store, connected to your ASIAIR.
  It works with ASIAIR app 3.0.0 and ASIAIR firmware 14.39.

## Install

1. Download `Astro-Plan-Sender.zip` from [its release](https://github.com/dgsgc/astro-target-planner/releases/tag/sender-v1.2.2), unzip it, and move **Astro Plan Sender** to Applications.
2. **First opening:** macOS asks whether to open an app downloaded from the internet: press **Open**. The app is signed with a Developer ID and notarised by Apple. (Coming from 0.1.12 or earlier? See step 3 for Accessibility.)
3. **For sending through the ASIAIR app only, allow it to operate other apps:** the first time, Plan Sender shows a button to open the right settings page. In System Settings → Privacy & Security → **Accessibility**, turn on **Astro Plan Sender**. Updates keep this permission. If Plan Sender ever asks while it is switched on there, the setting belongs to an older copy: remove it with **−**, add the app again with **+** and switch it on. Direct send doesn't need this.

Prefer to build it yourself? See [Building](#building) below.

## Sending through the ASIAIR app

1. Open the ASIAIR app and connect it to the ASIAIR the plans are for. Go into the device, so the app shows its main screen (not the list of devices).
2. In the planner, open **Send**, tick the targets and press **Send to ASIAIR**. Plan Sender opens with the plans (the first time, your browser asks whether to open it). Untick any you don't want; **How to send** in Settings should be **Through the ASIAIR app**.

   ![The Plan Sender with a plan, ready to send through the ASIAIR app](../docs/screenshots/send/mac-app-sender.jpg)

3. Press **Send to ASIAIR** in Plan Sender and confirm. Plan Sender brings the ASIAIR app to the front and works through each plan, about a minute per plan.
   - **Don't use the mouse or keyboard until it says it's done.** A few of the app's buttons only respond to a real click, so Plan Sender moves the pointer.
   - Keep the Mac unlocked. Plan Sender keeps the screen awake while it works.
4. Check the plans in the ASIAIR app, then start one when you're ready, as usual.

Nothing opens? Check Plan Sender is in Applications and has been opened once, then press **Send to ASIAIR** in the planner again. You can also use the planner's **Save as a file** and open the `.asiairplan` file in Plan Sender (double-click it, drop it on the window, or use **Open…**).

If the ASIAIR app is on its main screen in another mode (Preview, Live…), Plan Sender switches it to Plan mode and opens the plan page first. If it's still on the list of devices, Plan Sender stops and says it couldn't find the app's main screen: go into the device in the ASIAIR app and send again.

<img src="../docs/screenshots/send/mac-app-error-main-screen.jpg" width="600" alt="Plan Sender saying it couldn't find the ASIAIR app's main screen">

## Through the ASIAIR app: what it does and doesn't do

For each plan in the file it:

1. refuses to start if the ASIAIR already has a plan with that name
2. creates a new plan with that name (plan options are left at the app's defaults)
3. imports the panels with the app's **Import**
4. adds each exposure line (type, exposure, gain, count, binning) to the first panel, and checks each line on screen
5. gives every panel the same lines. When every line uses the camera's default gain, it answers the app's “Apply current sequence and settings to all importing targets” with **Apply**. When a line has its own gain, it uses the panel's **Copy Schedule to All** instead, because Apply drops the gain (the other panels get “Default Gain”) while Copy Schedule to All keeps it, then opens the second and last panels to check their lines. If nothing was copied, it adds the lines to each panel itself (slower, about 10–15 seconds per line per panel), and ticks the panels again

It never starts a plan, never presses the shutter or any mount, guiding, focus or camera control, and never changes or deletes your existing plans. It stops at the first thing it doesn't expect and says what happened. When it stops, it saves a description of the screen to your Desktop (`plan-sender-debug-….txt`), which helps if you report a problem.

## Through the ASIAIR app: known limits

- **Filters:** each line's filter is picked from the wheel's slot names (L, R, G, B, Ha, OIII and SII also match Lum, Red, Grn, Blu, H, O, S, Sul and the like, in any case). A filter that matches no slot, or more than one, is left as the app had it and listed at the end; set it in the ASIAIR app. The wheel must be connected in the ASIAIR app, so its slots show.
- **Plan options** (auto guiding, meridian flip, cooling, start and end times, end-of-plan actions) are left at the app's defaults. Set them in the app afterwards.
- **Pop-ups:** if the ASIAIR app shows a message while Plan Sender works (for example “Device Changed”), Plan Sender stops. Close the message, delete the half-made plan in the app, and send again.
- **Updates to the ASIAIR app** can move or rename its controls. If Plan Sender stops working after an update, please report it.
- The ASIAIR app's window should stay its normal size.

## Building

You need Apple's command line tools (`xcode-select --install`).

**Signing:** by default the apps get an ad-hoc signature, so macOS treats every new build as a new app and asks for Accessibility again. Run `tools/make-signing-cert.sh` once to make a free code-signing certificate of your own (kept in its own keychain in `~/.asiair-signing`, not your login keychain); `build.sh` then signs with it, and permissions survive new builds. `SIGN_IDENTITY="…" ./build.sh` uses another certificate, such as an Apple Developer ID; add `NOTARY_PROFILE=<notarytool keychain profile>` to have it notarised and the ticket stapled (the released app is built this way).

**Icons:** `swift tools/make_icon.swift` draws the app icons into `Resources/AppIcon.icns` (Astro Plan Sender: the Target Planner’s two frames in teal on a dark tile, with a send badge; the planner’s own icons come from `../tools/make_icons.py`) and `Resources/PlannerIcon.icns` (the retired Mac planner). `windows/make_icons.py` then makes the Windows `icon.ico` and Store pictures from the same drawing.

```bash
./build.sh
```

This builds `build/Astro Plan Sender.app` and its zip for releases, and a command-line version, `build/asiair-send`:

```bash
build/asiair-send check my-plans.asiairplan   # show what would be sent
build/asiair-send send my-plans.asiairplan    # send it (add --verbose for detail)
build/asiair-send plans                       # list the plans on the ASIAIR
build/asiair-send dump                        # list the ASIAIR app's controls (read-only)
```

The command-line version needs the same Accessibility permission, given to the Terminal app you run it from.

Direct send (see [docs/direct-send.md](docs/direct-send.md)) has its own commands; these don't need the ASIAIR app or Accessibility, but they do need your own key:

```bash
build/asiair-send rpc-read  --host 192.168.1.10 --key ~/.asiair-key.pem                 # list plans on the rig
build/asiair-send rpc-send  my-plans.asiairplan --host 192.168.1.10 --key ~/.asiair-key.pem   # write them (created off)
build/asiair-send rpc-delete --host 192.168.1.10 --key ~/.asiair-key.pem --plan-id 3    # delete a test plan
```

**Links:** Plan Sender opens `asiairplan://send#p=<base64url send file>` links; that's how the planner hands it plans (`Sources/App/App.swift`). The plan stays after the `#`, so nothing goes over the network.

**The retired planner app** (a Mac app with the planner page bundled, last release `app-v0.1.7`) is no longer built; its code is in the `app-v0.1.7` tag.

## How it finds things

- **Named controls:** most of the ASIAIR app's controls have accessibility names (“Import”, “Confirm”, “Bin2”, “plan copy”…), and Plan Sender only presses those.
- **Unnamed buttons:** the two that have no name (the plan-page button and the plan-list button) are found by their exact place next to named ones. After each press, Plan Sender checks that the expected screen appeared.
- **Pop-ups:** the app's pop-ups are invisible to accessibility, so their buttons are tapped at their measured spot, only while the page underneath shows that the pop-up should be there.

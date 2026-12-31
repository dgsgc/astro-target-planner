# Send plans straight to your ASIAIR (direct send)

**Direct send** is the quickest way to get plans from the [Astro Target Planner](../../README.md) onto an ASIAIR,
and the one we recommend on a Mac or a Windows PC. The free **Astro Plan Sender** writes each plan straight to the
ASIAIR over the ASIAIR's own connection: every mosaic panel as a target, and every exposure line with its filter,
gain, count and binning. It takes a few seconds, and it doesn't need the ASIAIR app or the mouse.

It needs a one-time setup: a key you take from your own copy of the ASIAIR app (step 1 below, about five minutes).

**Nothing is ever started.** The Plan Sender creates the plans and stops there. It never starts a plan, never moves
the mount and never touches the camera. You open the plan in the ASIAIR app, check it, and start it yourself.

Unofficial. Not made or supported by ZWO.

- [What you need](#what-you-need)
- [Step 1: get your key (once)](#step-1-get-your-key-once)
- [Step 2: install the Plan Sender](#step-2-install-the-plan-sender)
- [Step 3: give the rig its address in the planner](#step-3-give-the-rig-its-address-in-the-planner)
- [Step 4: send from a Mac](#step-4-send-from-a-mac)
- [Step 4: send from Windows](#step-4-send-from-windows)
- [Step 5: check the plan on the ASIAIR and start it](#step-5-check-the-plan-on-the-asiair-and-start-it)
- [Sending through Astro Rig Monitor](#sending-through-astro-rig-monitor)
- [What gets sent](#what-gets-sent)
- [Troubleshooting](#troubleshooting)
- [Why there's a key](#why-theres-a-key)
- [Other ways to send to an ASIAIR](#other-ways-to-send-to-an-asiair)

## What you need

- An **ASIAIR**, switched on and on the same network as your computer (or reachable over Tailscale).
- A **Mac** (Apple Silicon, macOS 13 or later) or a **Windows 10 or 11** PC. Intel Mac? The Plan Sender needs Apple
  Silicon: use the
  [Target Planner app for Mac](https://astroimagingtools.com/astro-target-planner/send/#mac-app) (macOS 14 or later), which sends by itself, or the
  [QR code route](#other-ways-to-send-to-an-asiair).
- The **planner** on that computer: in a browser (<https://astroimagingtools.com/astro-target-planner/app/>) or the
  Target Planner app.
- Your **ASIAIR key** file (step 1).

## Step 1: get your key (once)

The ASIAIR only accepts a connection that is signed with a key ZWO ships inside their own app. The planner
doesn't include that key (it isn't ours to hand out), so you give it **your own** copy, from the ASIAIR app you
already use. You do this once, and every ASIAIR you own accepts it.

### The easy way: let the app do it

The planner apps (iPhone, iPad, Mac and Windows) can take the key out of ZWO's app download for you — no Terminal.
**Do this once on a Mac or PC**, where the download is quick and there's room for it; on Apple devices the key then
reaches your iPhone and iPad on its own (through iCloud Keychain).

1. **Download the ASIAIR Android app** from ZWO's own page: <https://www.zwoastro.com/software/asiair/>. Under
   **Android**, use the **Google Driver Download** button (the file is about 1 GB, so use Wi-Fi; ignore the Google
   Play button — it can't give you a file). Google Drive may say it can't scan such a big file: choose **Download
   anyway**.
2. In the planner, open a rig's **Send** window and, under **Send straight to the ASIAIR**, press
   **Choose the ASIAIR app, or your key…**. Pick the file you just downloaded (`ASIAIR_v…apk`).
3. That's it: the app finds the key inside and keeps it (on Apple devices in iCloud Keychain; on Windows, on that
   PC for your Windows account). You can delete the download afterwards. The key is never put in your backup file.

If ZWO's download ever fails ("too many downloads today"), try again later, or use the older version on the same
page.

### The manual way (optional)

If you'd rather get the key out yourself, or the app can't read a newer package, the key is a short block of text
inside the download. An `.apk` or `.xapk` is a zip: open it (rename it to `.zip` if your computer won't), find
`lib/<some folder>/libopenssllib.so` (in an `.xapk` it's inside the inner `.apk`), and copy the key out into a file
called `asiair-key.pem`:

```bash
strings libopenssllib.so | \
  awk '/-----BEGIN .*PRIVATE KEY-----/{f=1} f{print} /-----END .*PRIVATE KEY-----/{f=0}' \
  > asiair-key.pem
```

On **Windows** (PowerShell):

```powershell
$t = [IO.File]::ReadAllText("$PWD\libopenssllib.so", [Text.Encoding]::ASCII)
if ($t -match '(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----') {
  $Matches[0] | Set-Content asiair-key.pem -NoNewline
}
```

It should start with `-----BEGIN PRIVATE KEY-----` and end with `-----END PRIVATE KEY-----`. Then pick that file
with the same **Choose…** button. Don't share or publish it: it's ZWO's key, and there's no reason to pass it
around. (Community tools such as `air-control`'s `extract_key.py` or `seestar_alp` do the same.)

## Step 2: install the Plan Sender

**Mac:** download `Astro-Plan-Sender.zip` from
[the latest Mac release](https://github.com/dgsgc/astro-target-planner/releases/tag/sender-v1.2.2), unzip it and
move **Astro Plan Sender** to Applications. The first time, macOS asks whether to open an app downloaded
from the internet: press **Open** (it's signed and notarised by Apple). Direct send doesn't need the Accessibility permission the Sender asks about; that's only
for sending through the ASIAIR app.

**Windows:** install **Astro Plan Sender** from the
[Microsoft Store](https://apps.microsoft.com/detail/9N6F9ZGMDSDR) (Windows 10 version 2004 or later, or Windows 11). The Store
keeps it up to date.

Or download `Astro-Plan-Sender-Setup.exe` from
[the latest Windows release](https://github.com/dgsgc/astro-target-planner/releases/tag/sender-win-v1.2.2) and run it.
It installs for your user only (no administrator needed). If Windows SmartScreen says it protected your PC, press
**More info** and **Run anyway**.

## Step 3: give the rig its address in the planner

In the planner, open the rig's settings (the cog beside it in **Rigs**), check **Sends to** is **ASIAIR app**, and
type the ASIAIR's network address into **ASIAIR**, for example `192.168.1.10`. The planner hands it to the Plan
Sender with every send, so each rig goes to the right ASIAIR. (You can also type the address in the Plan Sender
itself; it remembers the last few.)

To find the address, look in your router's list of connected devices for the ASIAIR. If the address changes now
and then, give the ASIAIR a fixed one in your router (a “DHCP reservation”).

## Step 4: send from a Mac

1. **Plan the target** and add its exposure lines (with a filter on each line for a mono camera).
2. **Press Send…** in the target's settings (or **Send these targets to your rig** under the target list), tick the
   targets and press **Send to ASIAIR**. The first time, your browser asks whether to open Astro Plan Sender: allow
   it.

   ![The planner's Send window on a Mac, with Send to ASIAIR](../../docs/screenshots/send/mac-planner-send.jpg)

3. **The first time, the Plan Sender asks three things, one screen each:** the **ASIAIR address** (filled in from the
   planner when the rig has one), your **key file** (press **Choose…** and pick your `asiair-key.pem`), and
   **Use Astro Rig Monitor?** (it looks for the monitor by itself; see
   [Sending through Astro Rig Monitor](#sending-through-astro-rig-monitor)). It remembers them all; change them
   later under the gear (Settings). From then on it opens straight on the plans, showing where they'll go.

   ![The Plan Sender ready to send: where the plans go, the plans ticked, and one Send button](../../docs/screenshots/send/mac-direct-sender.jpg)

4. **Press Send** (it says how many plans and to which rig). In a few seconds it says **Sent to** the rig: the plan is
   in the ASIAIR's plan list, not started. The first time, macOS asks whether the Plan Sender may find devices on your local network: allow it,
   then press Send again if the first try said it couldn't reach the ASIAIR.

## Step 4: send from Windows

1. **Plan the target** and add its exposure lines, as on a Mac.
2. **Press Send…**, tick the targets and press **Send to ASIAIR**.

   ![The planner's Send window on Windows: Send direct to the ASIAIR](../../docs/screenshots/send/win-planner-send.jpg)

3. **Let the browser open the Plan Sender.** The first time, it asks; tick “Always allow” if you'd rather not be
   asked again.

   ![Chrome asking to open the Astro Plan Sender](../../docs/screenshots/send/win-open-sender-prompt.jpg)

4. **The first time, answer three questions, one screen each:** the **ASIAIR address** (filled in from the planner
   when the rig has one), your **key file** (press **Choose…** and pick your `asiair-key.pem`), and
   **Use Astro Rig Monitor?** (it looks for the monitor by itself; see
   [Sending through Astro Rig Monitor](#sending-through-astro-rig-monitor)). It remembers them all; change them later
   under the gear (Settings). From then on it opens straight on the plans, showing where they'll go. If Windows
   Firewall asks, allow it on private networks.

   <img src="../../docs/screenshots/send/win-sender.jpg" width="420" alt="The Windows Plan Sender ready to send: where the plans go, the plans ticked, and one Send button">

5. **Press Send** (it says how many plans and to which rig). In a few seconds it says **Sent to** the rig. Press
   **Done** to close the window.

   <img src="../../docs/screenshots/send/win-sender-sent.jpg" width="420" alt="The Windows Plan Sender after sending: Sent to the rig, nothing started">

## Step 5: check the plan on the ASIAIR and start it

Open the ASIAIR app (on a phone, tablet or Mac) and go to **Plan**. The new plan is in the plan list, named after
the target, with a target for each panel (`M33_1-1`, `M33_1-2`…). Pick it, look it over, set anything you want
different, and start it when you're ready.

![The sent plan in the ASIAIR app: four panels of a 2×2 mosaic, waiting to start](../../docs/screenshots/send/asiair-app-plan.jpg)

Open a panel to see its exposure lines: every panel has the lines you planned, each on its filter slot (here Hα
and OIII at 300 s, on the wheel's slots H and O).

<img src="../../docs/screenshots/send/asiair-app-panel.jpg" width="560" alt="One panel opened in the ASIAIR app: two Light lines of 300 s, on filter slots H and O">

## Sending through Astro Rig Monitor

An ASIAIR lets only two devices connect at once. If the ASIAIR app on your phone or tablet and
[Astro Rig Monitor](https://astroimagingtools.com/astro-rig-monitor/) are both connected, a third computer is turned
away. Astro Rig Monitor (0.3.25 or later) can pass other computers' connections through to the rig, so they don't count as another device. Needs Astro Plan Sender 0.2.0 or later (0.1.15 on a Mac or 0.1.4 on Windows without Find).

1. On Astro Rig Monitor's setup page, open the rig's **More** and tick **Let other tools reach this ASIAIR through
   this computer**. The Plan Sender needs the port that passes on the ASIAIR's port 4700: 14700 for the first rig,
   then 14701 and so on (`relay_app_port`; see
   [Other tools through the monitor](https://github.com/dgsgc/astro-rig-monitor/blob/main/docs/configuration.md#other-tools-through-the-monitor-optional-relay_port)).
2. The Plan Sender's first-time check looks for the monitor on your home network and fills in the
   monitor's computer and this rig's port. If it isn't found, it says how to turn the relay on, with **Look again**
   and a box to type it, for example `studio.local:14700`. Later, change it under the gear (Settings) →
   **Through Astro Rig Monitor** (with **Find**). Windows works the same way. Each rig has its own port, and the Plan Sender remembers it for each ASIAIR address.

The Plan Sender tries the monitor first. If it doesn't answer, it sends straight to the ASIAIR instead, and **Show details** after
sending says which way each plan went. Leave the relay empty on the computer that runs the monitor itself: it already counts as the connected device.

## What gets sent

- **One ASIAIR plan per planner target**, named after the target. A mosaic's panels are its targets, in the
  planner's panel order, named `_<row>-<col>` the way the ASIAIR app names its own mosaics.
- **Every exposure line on every panel**: type (Light, Dark, Flat, Bias), exposure, count, binning, gain (or the
  camera's default gain when the planner line has none) and filter.
- **Filters by name:** each line's filter is matched to a slot on the ASIAIR's filter wheel by name, so Hα finds a
  slot called H or Ha, OIII finds O, SII finds S, L finds Lum, and so on, in any case. If a filter matches no slot,
  nothing is sent and the Plan Sender names the filter and lists the wheel's slots: rename the filter in the planner
  (or the slot on the ASIAIR) and send again.
- **Plan options** are the ASIAIR app's usual defaults: auto guiding and meridian flip on, cooler off and mount home
  at the end, no start or end time. Change them in the ASIAIR app if you want something else.
- **It only adds.** Plans already on the ASIAIR are left alone. Sending the same target twice makes a second plan
  with the same name.
- **Not while imaging:** if a plan is running on the ASIAIR, the Plan Sender refuses to write and says so.

## Troubleshooting

- **“Couldn't reach … on port 4700”:** the ASIAIR is off, has a different address, or isn't on your network. Check
  the address (step 3). On a Mac, the very first send can fail while macOS asks about local network access: allow
  it and send again. On Windows, allow the Plan Sender through the firewall if asked.
- **“The ASIAIR rejected the key”:** the key file isn't right. Check it starts with `-----BEGIN PRIVATE KEY-----`
  and ends with `-----END PRIVATE KEY-----`, with nothing missing (step 1).
- **“The ASIAIR already has as many devices connected as it allows”:** an ASIAIR lets only two devices connect at
  once, usually the ASIAIR app on a phone or tablet and one other, such as a computer running Astro Rig Monitor. A
  third is turned away. Close the ASIAIR app on another phone or tablet (or disconnect it from the rig), or send from
  the computer that's already connected, or [send through Astro Rig Monitor](#sending-through-astro-rig-monitor),
  then send again. Sending through the ASIAIR app for Mac counts as a device too.
- **“A plan is running on the rig”:** stop the running plan on the ASIAIR first, or send later. Up to version 1.2.1 this also
  appears when the selected plan has already finished: select another plan in the ASIAIR app, then send again.
- **“The wheel has no slot matching …”:** see *Filters by name* above. “No filter wheel was found” means the ASIAIR
  doesn't see a wheel: connect it in the ASIAIR app, or leave the filters off the lines.
- **Nothing opens when you press Send to ASIAIR in the planner:** check the Plan Sender is installed and (on a Mac)
  has been opened once from Applications, then press it again. You can also press **Save as a file** in the planner
  and open the `.asiairplan` file in the Plan Sender.
- **The plan doesn't show in the ASIAIR app:** go back to the plan list, or reconnect the app to the ASIAIR, to
  refresh it.
- **It stopped working after an ASIAIR update:** ZWO can change this connection at any time. Please
  [report it](https://github.com/dgsgc/astro-target-planner/issues). Until it's fixed, a Mac can still send through
  the ASIAIR app (Settings → How to send → Through the ASIAIR app), and anywhere else the planner's copy page works.

## Why there's a key

ZWO doesn't publish the ASIAIR's plan connection (port 4700), and the ASIAIR only accepts it after a
challenge-and-signature handshake signed with a key that ships inside ZWO's own app. The Plan Sender doesn't contain
that key and never will: it's ZWO's file, not ours to distribute. Instead, you use **your own** copy of the key, from
**your own** copy of the ASIAIR app, to talk to **your own** ASIAIR. In the United States that kind of personal
interoperability is what the DMCA's §1201(f) reverse-engineering exemption covers; other countries have their own
rules. This is unofficial and unsupported by ZWO, it can stop working after a firmware or app update, and you use
it **at your own risk**. Other community projects (for example `seestar_alp`) work the same way, each user supplying
a key from the app they already own.

## Other ways to send to an ASIAIR

- **Through the ASIAIR app for Mac (no key):** untick **Direct send** in the Mac Plan Sender and it enters the plan
  into the ASIAIR app for Mac the way you would, through macOS Accessibility. It takes about a minute per plan and
  you leave the mouse alone while it works. See [the Plan Sender guide](../README.md).
- **By hand, from any device:** in the planner's Send window, open **Paste into the ASIAIR app by hand**. A QR code
  opens a copy page on the phone or tablet that runs the ASIAIR app: one tap copies the panels to paste with
  **Import**, and it lists the exposure lines to add. See the
  [main guide](../../README.md#asiair).

## For developers

The command-line `asiair-send` (built with the Mac app, see [the Plan Sender guide](../README.md#building)) has the
same direct send:

```bash
build/asiair-send rpc-read  --host 192.168.1.10 --key ~/.asiair-key.pem                       # list plans on the ASIAIR
build/asiair-send rpc-send  my-plans.asiairplan --host 192.168.1.10 --key ~/.asiair-key.pem   # write them (not started)
build/asiair-send rpc-delete --host 192.168.1.10 --key ~/.asiair-key.pem --plan-id 3          # delete a test plan
```

`rpc-send` only writes plans named like a test (“Sender test …”) unless you add `--yes`, and `rpc-delete` only
deletes those. The Windows Plan Sender's client is `helper/windows/sendwin/core.py`; the Mac's is
`Sources/Core/AirRPC.swift` and `DirectSend.swift`.

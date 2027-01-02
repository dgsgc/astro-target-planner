# Astro Target Planner

**Plan your targets and mosaics on real sky images during the day, then send them to your rig, exposures
included.** It works with the ZWO ASIAIR, N.I.N.A.'s Target Scheduler and a Star Tracker Controller, and you
can plan every rig side by side.

**[Open the planner](https://astroimagingtools.com/astro-target-planner/app/)** in any modern browser (Mac, Windows,
Linux, a Chromebook or an iPad). Free and open source (MIT), with no account, ads or in-app purchases: your rigs and
targets stay on your own device. ([Project page](https://astroimagingtools.com/astro-target-planner/))

**Apps:** the same planner as an app for iPhone, iPad and Mac from the
[App Store](https://apps.apple.com/app/id6846090572) (iOS and iPadOS 17 or macOS 14 or later; one listing for all
three) and for Windows 10 or 11 from the
[Microsoft Store](https://apps.microsoft.com/detail/9MT1B82XTBS6). The apps keep a backup of your rigs and
targets by themselves: in iCloud Drive on Apple devices, and on the PC itself on Windows. The browser is all you need; the apps are optional.
Formerly **Astro Mosaic Planner** (renamed 2 Dec 2026): old links forward here, and rigs, targets and pictures saved
in your browser carry on as they were.

![A 2×2 mosaic of the North America and Pelican nebulae planned on DSS colour images, with NGC, IC and Sharpless labels](docs/screenshots/plan-a-mosaic.jpg)

## Quick tour

**1. Add your rig.** Press **Add rig** and pick your telescope (or lens), reducer and camera from the lists; the
focal length and sensor size fill in by themselves. Set **Sends to** to how the rig is run: ASIAIR app, N.I.N.A.
Target Scheduler or Star Tracker Controller. Each rig gets its own colour.

**2. Find a target.** Press **Find a target**, type a name or catalogue number (Soul Nebula, M31, Sh2-155, NGC 7000) and press **Find**,
or click a labelled object on the sky. Your rig's frame is drawn on it. The card under it gives the object's type,
brightness, size, distance and other names, with links to Wikipedia (when it has a page), **AstroBin images** (other
people's pictures of it, to see what it looks like with real kit), SIMBAD, NED for galaxies and the Legacy Survey
viewer for faint SDSS galaxies. A target's editor has an AstroBin link too, by its catalogue name (or the object a
“Field” target is centred on). Pick the size and press **Add as target** or **Add as 2×2 mosaic** (or whatever
size you chose).

**3. Frame it.** The target's settings open beside the sky. Drag the sky underneath to frame the shot, set the
camera angle, the number of panels and the overlap, or press **Fit to object** to cover the whole object with the
fewest panels. **Save** locks the target where it is: open it again and dragging the sky just looks around, until
you press **Tap to unlock and reframe**. Plan as many rigs as you like side by side: here a 1370 mm RC needs six panels for the Soul Nebula.

![A 3×2 mosaic of the Soul Nebula for a second rig](docs/screenshots/another-rig.jpg)

**4. Add the exposures.** Each exposure line has a type, exposure time, gain, count and binning, plus a filter on a
mono camera. The planner adds up the time per panel and for the whole mosaic. Give the rig a site and the **When**
chart shows when the target is up tonight, with darkness, the moon and the meridian, and how many nights the
exposures need. For a mosaic it draws a thin line for each panel (the low ones drop first) and says whether the
meridian would pass part-way through a panel, shooting them in order from the sky time (or from when the target is
first high enough in the dark), so you can avoid a flip mid-panel. **Panel order** can be row by row, back and forth
in Dec, or **West first** (the order they set: the most westerly column first, back and forth along each).

![A target's settings: exposure lines with filters, and when it's up tonight](docs/screenshots/target-settings.jpg)

**5. Send it.** Press **Send these targets to your rig** (under the target list) or **Send…** in a target's panel,
tick the targets and send them: see [Sending to your rig](#sending-to-your-rig). For an ASIAIR, the iPhone,
iPad, Mac and Windows apps write the plans straight to it. From the browser, the free Plan Sender opens with the
plans and does the same.

![The Astro Plan Sender ready to send a plan to its ASIAIR](docs/screenshots/send/mac-direct-sender.jpg)

The screenshots use example rigs and targets.

## Sending to your rig

| Your rig | What you need | Press |
|---|---|---|
| **ASIAIR** (iPhone, iPad, Mac or Windows app, 1.1 or later) | Your ASIAIR key (set up once) | **Send to ASIAIR**: the app writes the plans itself. [Step by step](https://astroimagingtools.com/astro-target-planner/send/#apps) |
| **ASIAIR** (browser on an Apple Silicon Mac or Windows) | The free Astro Plan Sender for [Mac](https://github.com/dgsgc/astro-target-planner/releases/tag/sender-v1.2.2) or [Windows](https://apps.microsoft.com/detail/9N6F9ZGMDSDR) (Microsoft Store), and your ASIAIR key (set up once) | **Send to ASIAIR**: the Plan Sender opens with your plans (the first time it asks for your key); press **Send** there. [Step by step](helper/docs/direct-send.md) |
| **ASIAIR** (browser on an iPad, phone, Intel Mac, Linux or Chromebook) | Nothing extra | **Paste into the ASIAIR app by hand**: scan the QR code with the phone or tablet running the ASIAIR app, tap **Copy** there and paste with **Import** |
| **N.I.N.A. Target Scheduler** | The free [Mosaic Planner Bridge](nina-plugin/) plugin on the N.I.N.A. PC | **Send to N.I.N.A.**: a new tab opens in your browser to confirm; press **Add** |
| **Star Tracker Controller** | Nothing extra | **Send**: a new tab opens on the controller's page to confirm; press **Save plan** |

Your device needs to be on the same network as the rig (or on Tailscale), and the rig switched on. Planning ahead?
**Send later** keeps the targets under **Waiting to send**, the planner reminds you when you next open it, and
**Send now** sends them once the rig is on.

### ASIAIR

**Direct send (recommended, Apple Silicon Mac and Windows).** The free **Astro Plan Sender** writes each plan straight to the
ASIAIR over its own connection, in a few seconds: each target becomes its own ASIAIR plan, every panel with its
exposure lines, gain and filters (matched to your wheel's names, so Hα also finds a slot called H or Ha). Nothing is
started. It needs a one-time setup: a key you copy from your own copy of the ASIAIR app (ZWO doesn't publish this
connection, so it's unofficial). Give the rig its ASIAIR address in its settings, then **Send to ASIAIR** opens the
Plan Sender with the plans and the address; the first time it asks for your key and looks for Astro Rig Monitor,
then press **Send** there.
**[Step-by-step guide with screenshots](helper/docs/direct-send.md)** (key, install, sending from a Mac or Windows,
troubleshooting).

<img src="docs/screenshots/send/win-sender-sent.jpg" width="380" alt="The Windows Plan Sender after sending a plan direct to the ASIAIR">

**Through the ASIAIR app for Mac (no key).** Untick **Direct send** in the Mac Plan Sender and it enters the plans
into the ASIAIR app for Mac the way you would, through macOS Accessibility: about a minute per plan, with the app
open and connected and the mouse left alone while it works. A mosaic's lines go on one panel and the app's own
**Copy Schedule to All** gives them to the others. See [the Plan Sender guide](helper/README.md).

**By hand, from any device.** On an iPad, a phone, Linux or a Chromebook, or in a browser on an Intel Mac, open **Paste into the ASIAIR app by hand** in the Send
window. On a computer it shows a QR code: scan it with the phone or tablet that runs the ASIAIR app, and a page
opens there with a **Copy** button for each plan's panels and the exposure lines (filters, exposures, gain) to add.
In the ASIAIR app, make a plan, tap **Import** and paste, add the lines to one panel, then tap its copy button,
**Copy Schedule to All** and **OK** (every panel gets the lines, gain and filters included). On an iPad the same
page opens with **Open the copy page**; on a Mac with an iPhone, **Copy** and Universal Clipboard work too. The plan
travels in the link itself, not through any server.

<img src="docs/screenshots/copy-page.jpg" width="260" alt="The copy page on a phone: a Copy 6 panels button, then the exposure lines to add in the ASIAIR app">

**Installing the Plan Sender:** on a Mac (Apple Silicon, macOS 13 or later), download it, unzip it and move it to Applications; the first time,
macOS asks whether to open an app downloaded from the internet: press **Open** (it's signed and notarised by Apple). On Windows, install it from the
[Microsoft Store](https://apps.microsoft.com/detail/9N6F9ZGMDSDR), which keeps it up to date (or run the installer from
[the latest release](https://github.com/dgsgc/astro-target-planner/releases/tag/sender-win-v1.2.2); no administrator
needed). The Microsoft Store copy is signed; only the installer from GitHub isn't, so Windows may warn the first
time you run that one: **More info → Run anyway**. You only need the
Plan Sender to send to an ASIAIR from the browser: the iPhone, iPad, Mac and Windows apps send by themselves from
version 1.1. More: [helper/README.md](helper/README.md) (Mac) and
[helper/windows/README.md](helper/windows/README.md) (Windows).

### N.I.N.A. Target Scheduler

Install the [Mosaic Planner Bridge](nina-plugin/) plugin (a couple of minutes; step-by-step instructions there) and
set the rig's **N.I.N.A. PC** to that PC's address. Switch it on in N.I.N.A. and pair your browser once with a code
the plugin shows there. Each target becomes a Target Scheduler project (a mosaic project
for a mosaic, one target per panel) with its exposure plans by filter. Your N.I.N.A. filter names don't have to match
the planner's: Ha finds H or H-Alpha, OIII finds O3 and so on, and you choose any it can't match. It only adds, and
backs up Target Scheduler's database first.

The plugin's Add page also checks the camera's angle against the plan's (the rotator's angle, or a plate solve of
N.I.N.A.'s latest frame) and can set the rig's angle from it. **Import → From N.I.N.A.** (under the target
list) brings Target Scheduler's projects into the planner: a mosaic comes back as one mosaic target you can extend,
with the frames already taken shown as progress.

**No plugin?** **Save file** writes a CSV for Target Scheduler's own bulk import (one row per panel; the exposure
plans come from a template target you pick when importing).

### Star Tracker Controller

For the [Star Tracker Controller](https://github.com/dgsgc/star-tracker-controller): set the rig's **Address** (for
example `http://tracker.local`). **Send** opens the controller's page in a new tab with the plan; press **Save plan**
there. It stores the panels and the first Light line; nothing moves until you start it on the controller.

## More features

- **Equipment lists:** over 300 telescopes and lenses and about 130 cameras, by make then model. Anything can still be
  typed by hand. In the apps, **Read from the rig** in a rig's settings fills in the camera's rotation from the
  ASIAIR's last plate solve or from N.I.N.A. (its rotator, or a solve of its newest frame); nothing moves.
- **Sky view:** DSS, Pan-STARRS, SDSS and other surveys, plus a narrowband (OIII, Hα, SII) survey and a whole-sky
  hydrogen-alpha map for faint nebulae. For the southern sky: Hα of the southern Milky Way (SHS, sharp; not the
  Magellanic Clouds), Hα of the whole south (SHASSA, coarse, for wide fields such as the Gum Nebula), and two mixes
  made in the browser, since there's no southern OIII or SII survey: Hα in red with the DSS blue plates in cyan
  (HOO-like; the blue plates' band takes in OIII but also the stars' blue light), and DSS colour with Hα added in red. **Plain** shows no survey at all, just a dark sky, so your own pictures and your frames stand out. **Show** adds a coordinate grid and constellations; **Objects** labels
  Messier, NGC, IC, Sharpless, LBN, LDN, Barnard and other catalogues. Zoomed in, each labelled object is
  outlined at its catalogue size (galaxies as ellipses at their angle), so you can see how much of the frame it
  fills; **Outlines** turns them off. **PGC** labels the smaller galaxies too (HyperLEDA's PGC catalogue, about a
  million galaxies), looked up online for the part of the sky in view once you're zoomed in to about 1.5°. It comes
  on with the DESI Legacy sky, made for faint galaxies, and goes off when you leave it. **SDSS** goes fainter
  still, with galaxies from the Sloan Digital Sky Survey (northern sky, away from the Milky Way): small marks to
  magnitude 19 once the view is about 30′ across, labelled with their magnitude to magnitude 20 under about 15′.
  It comes on with DESI Legacy too. Click any mark to see its name.
- **Favourites, notes and sorting:** star a target in the list (☆/★), and keep notes in its settings (filters still
  to do, framing ideas); a ✎ in the list shows it has some. With two or more targets, **Sort** orders the list as
  added, by name, favourites first, by **transit time** in the night of the sky time, or **highest now** (at the sky
  time), showing the transit time or altitude beside each. Stars and notes go into the backup file.
- **Sky time:** the clock button at the top right of the sky shows the time everything is drawn for: **Now**
  (moving on by itself), or any date and time you pick. Its bar has the date and time (in the rig's own time), steps
  of an hour or a day, and a slider across the night from sunset to sunrise, shaded by how dark it is. **Play** runs
  the night on like a time-lapse (15 min, 1 h or 3 h of sky time a second) until an hour after sunrise, with the view
  staying on the same stars so you can watch targets rise and set past the horizon. Under the
  slider, **Lock view to** chooses what stays still: **Target** keeps the view on the same stars, and **Horizon** keeps
  it on one place in the rig's sky (best with As seen from the rig), so the sky drifts past as it would a fixed camera. While another
  time is picked the button turns amber, with **Now** beside it to go back. The solar system, the horizon views
  and every target's When chart follow it; a When chart's ‹ › step the sky time by a night (**Tonight** beside them
  goes straight back), hovering it previews a time on the sky, and clicking it picks that time. The planner always opens on now.
- **The solar system** on the sky for the sky time (its own section under Sky view: **Sun**, **Moon**, **Planets**,
  **Glow** and **Keep-away ring**, each on or off). The Moon is drawn at its
  size with its lit part, inside a soft glow as strong as it is bright, so you can see at a glance whether it sits
  next to a target. Click one for its phase, brightness, size and distance. Positions come from JPL's approximate
  orbital elements and agree with JPL Horizons to a few arcminutes. A dashed, lightly shaded **keep-away ring** shows how far to keep
  targets from the Moon, by the classic moon-avoidance rule N.I.N.A.'s Target Scheduler and ACP use: the distance you
  set in that section (120° by default) at full Moon, half of it the number of days you set (14) before or after. A target's When chart says whether the target is inside or outside it.
- **Sun, daylight and twilight** (**Sun** under Solar system, off at first): the Sun at its size, with the sky over
  the rig's site coloured for the sky time, from blue day through the glow after sunset to full night, when the Sun is
  18° down. Press Play to watch it fade. The colours are an impression, not a measurement. It needs the rig's latitude
  and longitude, and goes well with As seen from the rig.
- **Horizon, meridian and alt-az grid** for the rig's site (**Horizon**, **Meridian** and **Alt-az grid** under
  Show; they need the rig's latitude and longitude). The horizon has N, E, S and W marked and the rig's lowest
  altitude dashed; the meridian runs from north through the overhead point to south, where targets are highest
  and mounts flip; the grid has altitude every 15° and azimuth every 30°. They follow the sky time, as the Moon and
  planets do.
- **As seen from the rig** (under Show) turns the sky the way it looks from the rig's site: the point overhead up,
  the horizon level, and the sky below the horizon darkened. Dragging with the mouse then moves like a planetarium:
  left and right swing round in azimuth, up and down change altitude, and the horizon stays level as you go. One-finger
  drags on a phone or tablet move the same way; pinching to zoom levels the view when you let go. Off, north is up as on a star chart, which suits framing.
- **Your own horizon:** trees and houses, per site. On a phone or tablet, **Trace with the camera…** in a rig's
  settings: line up on the Sun or Moon if one is up, put the crosshair on each bend in the skyline and tap
  **Mark point**, all the way round. **Save as a file** takes it to another device (or N.I.N.A.).
  On any device, **Load horizon file…** takes a Stellarium
  landscape's horizon list (`horizon.txt` in the landscape's folder; pick `landscape.ini` with it if its list is
  altitude first or turned) or a N.I.N.A. horizon file (`.hrz`): lines of azimuth and altitude in degrees. Rigs at
  the same site without one get it too. The When chart's dashed line then follows it in the target's direction, a
  target only counts as usable above both it and the lowest altitude, and **Horizon** draws it on the sky (darkened
  below it with **As seen from the rig**). It's kept with the rig and in the backup file.
- **Nights to finish:** under the When chart, how long the exposures take (less what the monitor says is captured)
  and the soonest they could be done using every clear night from the night shown: nights with under half an hour
  usable are passed over, and with the Moon keep-away on, so are nights with the Moon up and too close for most of it.
- **Best months:** a strip of the year under the When chart, shaded by the usable hours on the 15th of each month
  (above the lowest altitude and your horizon), with the best run of months in words. Click a month to see that night.
- **Compare rigs:** in a target's Mosaic section, shows every rig's frame on the target at its angle, and how many
  panels each would need to cover the same patch of sky.
- **Share:** copies a link that opens the planner with the target added: its name, place, mosaic, angle and the
  frame size it was planned with. If the person's rig has a different frame, the panels are worked out again to
  cover the same sky. Rigs, exposures and notes don't go with it.
- **Each rig's own time:** a rig's When chart reads in its own time zone (Time zone in the rig's settings).
  Automatic picks the zone of the nearest main city in the IANA time zone list; near a border that can be the
  neighbouring country's, so it can be chosen by hand.
- **Search:** over 10,000 objects in 14 catalogues (Messier; NGC and IC to magnitude 14; Sharpless, LBN, LDN,
  Barnard, Cederblad, RCW, van den Bergh, supernova remnants, planetary nebulae, Collinder and van den
  Bergh–Hagen), 113 common names such as Pacman, Elephant's Trunk and Horsehead, catalogue numbers written any way
  (Sh2-155, sh2 155, ngc7000), anything else through SIMBAD, NED and VizieR, or coordinates such as
  “05 35 17, -05 23 28”.
- **Your images** (in Sky view): add your own pictures and they're laid over the sky in place, to plan the next
  panels of a mosaic or see what you've covered. A FITS or XISF file with its plate solution in the header (Siril,
  PixInsight's ImageSolver and ASTAP can write one), or a JPEG or PNG with AVM sky coordinates, is read on your
  computer and never leaves it. Linear data is stretched automatically and big files are shrunk to 2048 pixels across.
  Where pictures overlap, smaller ones sit on top, so a close-up isn't hidden under a big mosaic of the same sky.
  **Manage** opens the list, where each picture can be shown or hidden, made fainter, gone to or removed, and the
  plate-solving settings; the panel itself keeps one line however many pictures you add. **Your images** under Sky
  view → Show shows or hides them all at once, with their names (each keeps its own setting in Manage). Pictures are
  kept in this browser, not in the backup file.
- **Import an ASIAIR's plans:** **Import → From the ASIAIR** reads the plans on the ASIAIR, and you tick the ones to
  import. The iPhone, iPad and Windows apps (1.1 or later) read them by themselves; from the browser, Astro Plan
  Sender (1.1 or later, with direct send set up) reads them and hands them back. A mosaic
  comes back as one target with its exposure lines and the frames already taken as progress.
  Reading changes nothing on the ASIAIR.
- **Rebuild a mosaic from its pictures:** **Import → From pictures** takes one picture per panel of a
  mosaic (a sub from each panel, or each finished panel). They're added to Your images (plate-solved if
  they have no plate solution of their own), and the planner works out the grid (centre, angle, columns, rows, overlap) and adds
  it as a new target, ready to extend with more columns or rows. Pictures that don't make an even grid can be added
  as a target each instead.
- **Plate solving:** a picture without a plate solution (a finished JPEG, or an unsolved stack) is solved for you,
  with no account or key:
  - **On this device**, once you've downloaded the star catalogue under Your images → Manage (356 MB, kept in the
    browser). It's [astrometry.net](https://astrometry.net)'s solver running in the page, so nothing is sent
    anywhere and it works offline afterwards; most pictures take a few seconds. Fields under about 0.6° across
    need the small-field part as well (987 MB); Manage offers it only if one of your rigs needs it.
  - **Online** when this device can't place it (or without the catalogue): a copy at most 2048 pixels across goes to
    [Steersman](https://solve.steersman.com), then [SkySolver](https://skysolver.app), free solvers that both say
    they keep nothing. Steersman doesn't let web pages call it, so it's reached through a small relay (`relay/`, a
    Cloudflare Worker) that passes on only the planner's requests and keeps nothing.
  - **ASTAP:** if you solve pictures yourself in [ASTAP](https://www.hnsky.org/astap.htm), pick each picture
    together with the .wcs file ASTAP wrote beside it, and it goes on the sky without being solved again.

  The picture's tooltip in Manage says which solver placed it.
- **Hard pictures:** dense Milky Way mosaics of 20 panels or so, deep narrowband with the stars reduced, and
  batches of many pictures at once all solve this way. What helps:
  - **A smaller copy of a huge file:** the browser can't open a picture of hundreds of MB, and only a 2048-pixel copy
    is kept anyway. Save a JPEG about 4000–6000 pixels across (quality about 90) from the full file.
  - **Stars left in:** star-reduced pictures solve, starless ones can't (the solver goes by the stars).
  - **The rig that took it in your rig list** (or its name in the file name), so the scale is known.
- **Browse:** with no target open, drag around the sky with your rig's frame in the middle and press **Add this
  target** to start one there.
- **Mosaics worked out on the sky:** panel centres and each panel's angle are computed on the sphere, not a flat
  grid. Panels are numbered in shooting order: row by row, or back and forth in Dec.
- **Camera angle** is the number the ASIAIR shows after a plate solve (N.I.N.A. rigs show N.I.N.A.'s position
  angle instead).
- **Progress from the [Astro Rig Monitor](https://github.com/dgsgc/astro-rig-monitor):** its **Show in Target
  Planner** link ticks off the panels each ASIAIR plan has shot, with the time still to go.
- **Night view** (on the Sky view card; in the apps, in Settings) turns the page red for use at the scope.
- **Tour:** the first time the planner opens in a browser, a short tour points out the rigs, search, the sky, the time
  bar, Sky view, sending and saving. Skip it at any point; **Tour** beside the title shows it again.

## Questions

**Where are my rigs and targets kept?** On your own device: in the browser you plan in (for that web address), or
in the app. Nothing is uploaded. The iPhone, iPad and Mac app also backs up to your iCloud Drive by itself, and the
Windows app keeps a copy on the PC. In the browser, press **Back up to a file** now and then to keep them safe (the planner shows when you last did), and
**Restore from a file** to bring them back or move them to another device or browser. In Chrome and Edge on a
computer, **Back up automatically** keeps one file of your choice up to date after every change (put it in OneDrive,
iCloud Drive or Dropbox for a copy off the computer). Safari, and every browser on an iPad or iPhone, clears a
site's data if it isn't used for a while: add the planner to your Dock or Home Screen to keep yours.

**Do I need to install anything?** Not to plan: it runs in any modern browser, and the apps are optional. To send
plans to an ASIAIR: the iPhone, iPad, Mac or Windows app, or from the browser, the free Plan Sender on an Apple
Silicon Mac or a Windows PC, or the QR code with nothing installed; for N.I.N.A., the free Mosaic Planner Bridge
plugin. A Star Tracker Controller needs nothing.

**Can it be an app in my Dock or on my Home Screen?** Yes: get the app from the App Store or the Microsoft Store
or add the browser version. Safari on a Mac: **File → Add to Dock**. iPad or iPhone:
**Share → Add to Home Screen**. Chrome or Edge: the install button at the end of the address bar. It then opens in
its own window. An installed copy keeps its own rigs and targets, so move them across with **Back up to a file**
and **Restore from a file**.

**Can I use it on Windows or an iPad?** Yes, in the browser or the app for each. Both apps send
to an ASIAIR by themselves. In the browser on Windows, the Windows Plan Sender does it, as on a Mac; on an iPad, the
copy page (see **By hand** above) gets the panels into the ASIAIR app with one tap and lists the lines to add. N.I.N.A.
and the Star Tracker Controller work the same everywhere.

**What about the old Mac app?** The planner used to come as a Mac app downloaded from GitHub (last version 0.1.7).
It's retired: use the browser or the new App Store app instead. To move your rigs and targets, press **Save rigs &
targets** in the old app and **Restore from a file** in the browser or the new app.

**Is it made by ZWO?** No. It's an unofficial, free tool. ASIAIR is a ZWO trademark.

## Pasting into the ASIAIR app

**Copy** puts the panels on the clipboard in the ASIAIR app's own plan format (the one its Share button writes),
named the way the app names its own mosaics, for example `NGC 7000_1-2`. Checked with ASIAIR app 3.0.0:

- **Paste adds targets to the open plan,** so make or open the plan first.
- **Exposures can't be pasted.** Add the exposure lines to one panel in the app (the copy page lists them), then tap
  that panel's copy button, **Copy Schedule to All** and **OK**. It copies every line with its gain, filter and
  binning. When you go back, the app may ask to “apply current sequence and settings to all importing targets”:
  either answer is fine after Copy Schedule to All. (Apply on its own, without it, leaves the other panels at the
  default gain.)
- **Coordinates are J2000.** The app shows them precessed to today's date, so they look a little different.
- **No camera angle is stored** for pasted targets: plate-solve one frame before the first night and set the camera
  angle to match the planner.
- **Angles:** every angle in the planner is the number the ASIAIR shows after a plate solve (or as “Rotation” in its
  sky atlas). The frame's top points to 180° − angle, east of north.
- **Panel names** are `_<row>-<col>`, with row 1 along the frame's top and column 1 on its left.

## Development

```bash
npm test
```

runs the geometry, search and filter tests (Node 20 or later, no packages needed). One test checks the output against
a real Telescopius export.

To run the planner from your own computer, serve this folder with any web server (browsers don't load its modules
from `file://`), for example `python3 -m http.server 8077 --bind 127.0.0.1`, then go to <http://localhost:8077>. On a
Mac, **Open Planner.command** does that for you. It can also be hosted as-is on any static web host; the online copy is
published by `.github/workflows/pages.yml` (the project page from `site/` at the top, the planner under `app/`).

- `src/mosaic.js`: the geometry and file formats, with no browser code.
- `hand.html`, `src/hand.js`, `src/handoff.js`: the copy page for a phone or tablet, and its link format (the plans,
  compressed, after the `#`).
- `src/equipment.js`: the equipment lists (add a line to add a camera or telescope).
- `src/app.js`: the page: rigs, targets, the sky view, copying and sending.
- `src/search.js`: finding targets: common names, catalogue numbers, then Sesame.
- `src/info.js`: the facts and links on a found object's card (SIMBAD, SDSS, Wikipedia).
- `src/filters.js`: matching the planner's filter names to a rig's own.
- `src/layers.js`: the sky overlays. `src/sky.js`: sun and moon positions for the altitude chart.
  `src/planets.js`: the Sun, Moon and planets on the sky. `src/daylight.js`: daylight and twilight. `src/zone.js`: rigs' time zones (`data/zones.json`, made by
  `tools/build_zones.py` from the IANA time zone database's zone.tab).
- `helper/`: the Astro Plan Sender for Mac, the command-line `asiair-send` and the Plan Sender for Windows
  (`helper/windows/`). See [helper/README.md](helper/README.md).
- `nina-plugin/`: the Mosaic Planner Bridge plugin for N.I.N.A.
- `windows-app/`: how the Windows planner app in the Microsoft Store is packaged. See
  [windows-app/README.md](windows-app/README.md).
- `data/`: the planner's data files and their sources and licences. See [data/README.md](data/README.md).
- `apple/`: the iPhone, iPad and Mac app (it shows the live planner page and adds the iCloud backup). See
  [apple/README.md](apple/README.md).

## Credits

- Sky view: [Aladin Lite](https://aladin.cds.unistra.fr/AladinLite/) 3.8.2 from jsDelivr. Survey images come from CDS
  HiPS servers and their mirrors at ESA and IRSA; the page uses the first copy that answers. Pan-STARRS, Mellinger
  and DESI Legacy only come from CDS.
- Names: common names in `data/names.json` (made by `tools/build_names.py`, positions from Sesame); other names are
  looked up with the CDS Sesame service.
- Constellations and the Messier, NGC, IC and other deep-sky lists: [d3-celestial](https://github.com/ofrohn/d3-celestial)
  (BSD-3-Clause), from jsDelivr.
- Sharpless, LBN, LDN and Barnard catalogues in `data/nebulae.json`, made from VizieR (CDS) by
  `tools/build_catalogues.py`: Sharpless 1959 (VII/20), Lynds 1965 (VII/9), Lynds 1962 (VII/7A), Barnard 1927
  (VII/220A).
- Object sizes for Fit to object and the outlines in `data/sizes.json`, from [OpenNGC](https://github.com/mattiaverga/OpenNGC) by
  Mattia Verga (`tools/build_sizes.py`), under OpenNGC's licence, CC BY-SA 4.0.
- PGC galaxies: HyperLEDA (Paturel et al. 2003, VizieR VII/237), asked for the view from VizieR at Harvard, or
  CDS when Harvard doesn't answer. SDSS galaxies: SDSS DR16 (Ahumada et al. 2020, VizieR V/154), the same way.
- Object facts on the card: [SIMBAD](https://simbad.cds.unistra.fr/) (Wenger et al. 2000), asked at Harvard or CDS;
  whether a [Wikipedia](https://en.wikipedia.org/) page exists, from its page summaries.
- What each target glows in (Hα, OIII, SII) and the filter advice in its window:
  - about 160 popular targets checked by hand in `data/gases.json` (`tools/build_gases.py`), with corrected sizes for
    nebulae the catalogues get wrong;
  - other nebulae north of about −17°: Hα, OIII and SII read in your browser from the Northern Sky Narrowband Survey
    by Stefan Ziegenbalg (CC BY-NC-SA 4.0, through CDS hips2fits); nothing from it is stored here;
  - further south: Hα from Finkbeiner's (2003) whole-sky Hα map, and OIII predicted from the hottest star lighting the
    nebula, from `data/hotstars.json` (`tools/build_hotstars.py`: O, Wolf-Rayet and B0 stars from NASA HEASARC's copies
    of the Galactic O Stars catalogue (Maíz Apellániz et al. 2004), the VIIth Wolf-Rayet catalogue (van der Hucht
    2001), Garmany et al. 1982 and Reed's Galactic OB stars (2003));
  - RGB (the object's own light without a narrowband filter): galaxies and clusters from their catalogue magnitude
    and size; dark nebulae and faint dust (IFN) from the SFD dust map (Schlegel, Finkbeiner & Davis 1998, CDS HiPS
    `ov-gso/P/EBV/SFD98`), read in your browser;
  - everything else: what its kind of object usually shows.
  `tools/check_gases.py` checks the measured and predicted levels against each other.
- Narrowband sky: the Northern Sky Narrowband Survey by Stefan Ziegenbalg (CC BY-NC-SA 4.0). Hydrogen-alpha:
  Finkbeiner's (2003) whole-sky composite. Both as CDS HiPS.
- Dust sky: Planck's 857 GHz map (Planck Collaboration 2020, ESA) and AKARI's 140 µm map (Doi et al. 2015,
  ISAS/JAXA), both as CDS HiPS.
- Southern hydrogen-alpha: the SuperCOSMOS H-alpha Survey (Parker et al. 2005; courtesy of WFAU, AAO/UKST and STFC)
  and SHASSA (Gaustad et al. 2001; courtesy of Swarthmore College), both as CDS HiPS.

## Support

It's free. If it helps your imaging, you can [buy me a coffee](https://buymeacoffee.com/ggkl5sddcp).

## Licence

MIT: see [LICENSE](LICENSE). The planner, the Plan Senders and the N.I.N.A. plugin are all under it. Data and services
from others keep their own licences: see Credits, [data/README.md](data/README.md) and
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) (the software the Windows Plan Sender ships with).

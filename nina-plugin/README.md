# Mosaic Planner Bridge (N.I.N.A. plugin)

**Plan your targets and mosaics in the [Astro Target Planner](https://astroimagingtools.com/astro-target-planner/)
during the day, then send them straight into N.I.N.A.'s Target Scheduler when the rig is on.**

This small N.I.N.A. plugin receives what you send from the planner. Each target becomes a Target Scheduler
project: a mosaic becomes a mosaic project with one target per panel, and your exposure lines become its exposure
plans, by filter. No retyping coordinates, no Framing Assistant, no bulk-import files.

**Download:** [Mosaic Planner Bridge 0.2.11](https://github.com/dgsgc/astro-target-planner/releases/tag/nina-v0.2.11)
(free and open source, MIT licence)

## What you need

- **N.I.N.A. 3.2 or later** on Windows, with the **Target Scheduler** plugin (tested with Target Scheduler 5.9;
  5.10 and 5.11 use the same database). Since 0.2.10 it also accepts database versions 24 to 28: Target Scheduler
  keeps one database for every N.I.N.A. version, so running a N.I.N.A. 3.3 build once leaves it newer, and those
  versions only add columns the plugin leaves at their defaults.
- **The planner** in any browser (online, nothing to install) or the Target Planner app, on a computer, tablet or phone on the
  **same network** as the N.I.N.A. PC (or on Tailscale). It can be the N.I.N.A. PC itself.

## Install

It's in N.I.N.A.'s own plugin list.

1. **Install it from N.I.N.A.:** open **Plugins → Available**, choose **Mosaic Planner Bridge** and press
   **Install**.
2. **Restart N.I.N.A.** If Windows asks whether N.I.N.A. may use the network, tick **Private networks** and allow it.
3. **Switch it on:** in N.I.N.A., open **Plugins → Mosaic Planner Bridge** and turn on **Let the planner add
   targets**. It's off until you do, and the switch is per N.I.N.A. profile (see [Settings](#settings)).
4. **Check it's running:** on the N.I.N.A. PC, open <http://localhost:1891/> in a browser. It asks you to pair that
   browser (see [Pair a browser](#pair-a-browser)); once paired, it says the bridge is running and shows your
   profile and filters.

   ![Mosaic Planner Bridge in N.I.N.A.'s plugin list](../docs/screenshots/send/nina-plugin.jpg)

**Or by hand** (without N.I.N.A.'s plugin list): download `MosaicPlannerBridge-0.2.11.zip` from
[the release page](https://github.com/dgsgc/astro-target-planner/releases/tag/nina-v0.2.11) (under **Assets**),
right-click it → **Properties** → tick **Unblock** if it's there → **OK**, close N.I.N.A., and extract it into
`%LOCALAPPDATA%\NINA\Plugins\3.0.0\` (paste that into File Explorer's address bar), so you have
`…\3.0.0\Mosaic Planner Bridge\MosaicPlannerBridge.dll`. Then start N.I.N.A. and carry on from step 3.

## Send your first target

1. **Find the N.I.N.A. PC's address.** On that PC, open a Command Prompt and type `ipconfig`: use the **IPv4
   Address**, for example `192.168.1.20`. (A Tailscale address works too.)
2. **In the planner, set up the rig:** press **Add rig** (or the cog of an existing rig), set **Sends to** to
   **N.I.N.A. Target Scheduler**, and type the address into **N.I.N.A. PC**.
3. **Plan a target** for that rig and add its exposure lines. On a mono camera, pick a filter for each line
   (L, R, G, B, Ha, SII or OIII). Your N.I.N.A. filters don't need the same names: the plugin matches them up
   (Ha to H, H-Alpha or Halpha, OIII to O or O3, L to Lum, and so on) and asks you to choose any it can't match.
4. **Send it:** press **Send these targets to your rig** (under the target list), tick the targets and press
   **Send to N.I.N.A.** The planner says what it's about to add and offers **Open N.I.N.A.'s Add page**.

   <img src="../docs/screenshots/send/nina-planner-ready.jpg" width="480" alt="The planner's Send window for a N.I.N.A. rig: Send to N.I.N.A., ready to add, and Open N.I.N.A.'s Add page">

5. **Confirm on the Add page.** A new tab opens in your browser (on the device you're planning on) with the
   plugin's Add page, showing what will be added. The first time, it asks you to
   [pair the browser](#pair-a-browser). Check the **Filters** (which of your N.I.N.A. filters each planner
   filter becomes), pick a project (or leave “New project”), then press **Add to Target Scheduler**. Your filter
   choices are remembered, so you only set them once.

   <img src="../docs/screenshots/send/nina-add-page.jpg" width="520" alt="The plugin's Add page: filters matched, a 6-panel mosaic going into a new project">

   It says **Added to Target Scheduler** when it's done.

   <img src="../docs/screenshots/send/nina-added.jpg" width="520" alt="The Add page after adding: 6 panels into a new project">

6. **Look in Target Scheduler:** in N.I.N.A., **Plugins → Target Scheduler → Target Management**. The new project
   is there, with a target per panel and an exposure plan per filter. Target Scheduler picks it up the next time it
   plans.

   ![The new project in Target Scheduler with its six panels](../docs/screenshots/send/nina-ts-project.jpg)

## Check the camera angle

The Add page also shows the **camera angle** (the position angle N.I.N.A. shows after a plate solve) next to the
plan's, and warns when they're more than 3° apart, so the frames would land turned from the plan:

- **With a rotator** connected, it reads the rotator's angle.
- **Without one,** N.I.N.A. doesn't keep the camera's angle, so the page offers **Read camera angle**: the plugin
  plate solves the newest light frame or snapshot N.I.N.A. has taken since it started, with your own plate solver
  and settings (Options → Plate Solving). Only the picture is read: nothing moves.

**Use … for the rig in the planner** sends the camera's angle back to the planner tab, which sets it as the rig's
angle; send the targets again so Target Scheduler gets it. Frames half a turn apart (after a meridian flip) cover
the same sky, so they count as matching.

## Import targets into the planner

The planner's **Import → From N.I.N.A.** opens the plugin's Import page
(`http://<N.I.N.A. PC>:1891/import`), which lists the loaded profile's Target Scheduler projects. Active projects
are ticked; projects the planner already has are marked and left unticked (the planner never overwrites a
target). The ticked ones go back to the planner tab: a mosaic whose panels form a regular grid comes back as one
mosaic target (centre, angle, columns, rows and overlap worked out from the panels), anything else as a target per
panel, with the exposure plans as exposure lines and the frames already accepted shown as progress. Importing only
reads Target Scheduler.

## Pair a browser

Only browsers you've paired can see your Target Scheduler projects or add targets. You pair each browser once
(each device, and each address you use for the PC, such as its IP address and its Tailscale address):

1. Open the Add page in that browser (send a target from the planner, or open `http://<N.I.N.A. PC>:1891/`). It
   says **Pair this browser** and asks for a code.
2. In N.I.N.A., open **Plugins → Mosaic Planner Bridge** and press **Pair a browser**. It shows a 6-character
   code, for example `K7Q 4MP`.
3. Type the code on the Add page and press **Pair**. The page carries on where it was.

A code works once, for 10 minutes, and five wrong tries cancel it. Pairings belong to the N.I.N.A. profile that was
loaded when you made them. **Forget paired browsers** on the plugin's page removes them all; each browser then
needs a new code. At a remote observatory, pair from a Remote Desktop session once; after that, sending needs no
Remote Desktop.

**Planning ahead?** N.I.N.A. has to be running to receive a send. In the planner's Send window, press **Send later**
during the day; when you open the planner at dusk it reminds you, and **Send now** sends them.

## Is it safe for my Target Scheduler data?

- **It only adds.** Nothing already in Target Scheduler is changed or deleted, and it never touches your sequences
  or equipment.
- **It backs up first.** Before every send, the Target Scheduler database is copied to
  `%LOCALAPPDATA%\NINA\SchedulerPlugin\mosaic-planner-backups\` (the newest 10 are kept). If there isn't room
  for the copy, with 500 MB to spare, it adds nothing and says so.
- **All or nothing.** Each send is saved in one go, so a failed send leaves nothing half-added.
- **It knows its limits.** If Target Scheduler's database is a version it hasn't been checked against, it refuses
  to write and says so.
- **Only browsers you've paired.** It's off until you switch it on in N.I.N.A., and then it only answers browsers
  you've [paired](#pair-a-browser) with a code shown in N.I.N.A. Other computers on the network can't read your
  projects or add targets. In the planner, targets go in only when you press **Add** on the plugin's own page.
- **Only the loaded profile.** It reads and adds only in the N.I.N.A. profile that's loaded, and only while the
  bridge is switched on in that profile. Other profiles are never shown or written to.
- **Only your network.** Other web sites can't use it, and it only answers computers on your own network,
  Tailscale or the PC itself (port 1891). Tailscale addresses (100.64–100.127…) are only accepted when they arrive
  through this PC's Tailscale connection, because some internet providers, Starlink among them, use the same range
  for their customers.
- **Keep it at home:** don't forward port 1891 to the internet. Pairing keeps other computers out, but the
  connection isn't encrypted, so use Tailscale to send from outside your network.
- **When an exposure template is ambiguous:** if you have more than one template for a filter (say Ha at two
  gains), it uses the one whose default exposure matches the line, otherwise the oldest, and the Add page says
  which it used.

## If something doesn't work

- **The Add tab says it can't reach the page:** check N.I.N.A. is running, that <http://localhost:1891/> works on
  the N.I.N.A. PC, and that the address in the planner is that PC's current address. Your device must be on the
  same network (or Tailscale).
- **“This browser isn't paired”:** [pair it](#pair-a-browser). You need to pair again after **Forget paired
  browsers**, in another browser or private window, after clearing the browser's site data, or when you use another
  address for the PC (its Tailscale address instead of its home one, say).
- **“There's no pairing code waiting” or “That code is wrong”:** press **Pair a browser** in N.I.N.A. again and type
  the new code within 10 minutes. Check you're pairing with the PC you think: the code is only for that PC.
- **“The bridge is switched off in this N.I.N.A. profile”:** turn on **Let the planner add targets** in
  **Plugins → Mosaic Planner Bridge**, with the profile you image with loaded.
- **It works on the N.I.N.A. PC but not from other devices:** Windows Firewall is probably blocking it. Open
  **Windows Security → Firewall & network protection → Allow an app through firewall**, and make sure
  **N.I.N.A.** is ticked for **Private**. Your home network also needs to be set as a **Private** network in
  Windows.
- **localhost:1891 doesn't open on the N.I.N.A. PC either:** look at the plugin's page in N.I.N.A. (**Plugins**):
  it says whether it's on, and on which port. If it isn't listed there, the plugin didn't load. Check the folder is
  `…\Plugins\3.0.0\Mosaic Planner Bridge\MosaicPlannerBridge.dll` (not a folder inside a folder), that the zip was
  unblocked before extracting, and restart N.I.N.A.
- **“Target Scheduler's database is a version this plugin doesn't know”:** Target Scheduler has changed. Nothing
  was written. Check for a newer version of this plugin.
- **“Target Scheduler's database is large”:** each backup is a full copy, so 10 of them take about 10 times the
  database's size. The Add page shows this once the database passes 250 MB. Delete old copies from
  `mosaic-planner-backups` if you need the space; Target Scheduler doesn't use them.
- **“Not enough free disk space”:** the drive can't hold another copy of the database with 500 MB to spare.
  Nothing was added. Free up some space (old copies in `mosaic-planner-backups` can go), then press **Add** again.
- **“Choose a filter for …”:** the plugin couldn't tell which of your N.I.N.A. filters to use (none matched, or
  two did, such as “Ha 3nm” and “Ha 7nm”). Pick it in the Filters list; it's remembered next time. If the list is
  empty, the N.I.N.A. profile has no filters set up yet (Options → Equipment → Filter Wheel).
- **The address changes:** if the N.I.N.A. PC gets a new address from your router now and then, give it a fixed
  one (a “DHCP reservation” in the router), or use its Tailscale address.

## Settings

On the plugin's page in N.I.N.A. (**Plugins**, then **Mosaic Planner Bridge**):

- **Let the planner add targets:** off until you turn it on. Off, the plugin doesn't listen on the network at all.
- **Pair a browser** and **Forget paired browsers:** see [Pair a browser](#pair-a-browser). The page says how many
  browsers are paired with the profile.
- **Port:** 1891 by default. If you change it, type the PC's address as `address:port` (for example
  `192.168.1.20:1900`) in the planner's **N.I.N.A. PC** setting.

Settings and pairings are kept per N.I.N.A. profile, like N.I.N.A.'s own.

<img src="../docs/screenshots/send/nina-settings.jpg" width="560" alt="The plugin's page in N.I.N.A.: Let the planner add targets on, port 1891, listening, Pair a browser showing a pairing code">

## Update or remove

- **Update:** N.I.N.A. lists new versions under **Plugins → Installed**; press **Update** and restart N.I.N.A. (If
  you installed by hand, close N.I.N.A. and extract the new zip over the old one.) Coming from 0.2.8
  or earlier: the bridge now starts switched off and only answers paired browsers, so switch it on and
  [pair your browsers](#pair-a-browser) once.
- **Remove:** in **Plugins → Installed**, choose it and press **Uninstall** (or close N.I.N.A. and delete the
  `Mosaic Planner Bridge` folder). Projects it added stay in Target
  Scheduler.

## How it works

- The online planner can't talk to a PC on your network directly (browsers block an https page
  from calling a local http address). So **Send to N.I.N.A.** opens the plugin's own page,
  `http://<N.I.N.A. PC>:1891/add`, in a new tab, with the plan in the link after `#` (that part never leaves your
  device). The page shows each target, its panels and exposures, and adds them when you press **Add**. Reloading
  it or pressing Add twice doesn't add the targets twice. Afterwards it tells the planner tab that opened it, so
  the planner can tick them off its Waiting to send list.
- **Import** works the same way the other way round: the planner opens `http://<N.I.N.A. PC>:1891/import`, and the
  page hands the projects you tick to the planner tab that opened it (only to the planner's own addresses), in
  the browser. Nothing is sent anywhere else.
- **Camera angle:** `POST /mpb/v1/angle` gives the rotator's sky angle, or with `{"solve": true}` plate solves the
  newest light frame N.I.N.A. has shown (kept in memory from N.I.N.A.'s image events), one solve at a time, at most
  two minutes.
- **Pairing:** the code from N.I.N.A. is swapped for a random token, kept in the browser's storage for the PC's
  address and sent with each request. The plugin keeps only a hash of each token, in the profile's settings.
- **Filters:** each planner filter is matched to one of the profile's filters by name (Ha ↔ H, H-Alpha, Halpha;
  OIII ↔ O, O3, Oxy; SII ↔ S, S2, Sul; L ↔ Lum, Luminance; R, G, B ↔ Red, Green/Grn, Blue/Blu; any case), and you
  confirm or change it. The
  exposure plans then use your filter's existing Target Scheduler exposure template, or a new one named after your
  filter (with Target Scheduler's defaults) if there's none yet.

## For developers

- `src/` is the plugin (net8.0-windows, built against the `NINA.Plugin` 3.2.0.9001 package; it uses the
  System.Data.SQLite and Newtonsoft.Json that N.I.N.A. ships). It builds on macOS or Linux too:
  `dotnet build -c Release src` gives `src/bin/Release/net8.0-windows/MosaicPlannerBridge.dll`.
- `tests/` checks who may use the bridge (pairing, tokens, switched-off and other profiles), on any OS:
  `dotnet test tests`.
- `coretest/` runs the database code against a **copy** of a Target Scheduler database, on any OS:
  `dotnet run --project coretest -- <copy of schedulerdb.sqlite> <profile id>`.
- `src/web/` is the Add page (built into the DLL).
- **API** (JSON), for the Add page (same origin) or a script. Requests with another site's `Origin`
  or a cross-site `Sec-Fetch-Site` are refused, and so are host names that aren't local. Nothing answers while the
  bridge is switched off in the loaded profile.
  - `POST /mpb/v1/pair`: `{code}` → `{token}`, the code shown by **Pair a browser** in N.I.N.A.
  - `status` and `add` need `Authorization: Bearer <token>`; without a valid one they answer 401 with
    `pair: true`. They only work with the loaded profile: asking for another is refused (403).
  - `GET|POST /mpb/v1/status`: the loaded profile, its filters, Target Scheduler projects and exposure templates.
  - `POST /mpb/v1/add`: `{profileId?, projectId? | projectName, mosaic, minimumAltitude?, description,
    targets: [{name, ra, dec, rotation}], exposures: [{filter, exposure, count}], sendId?}`. RA and Dec are J2000
    in degrees, rotation is the position angle. A repeated `sendId` gets the first answer back instead of adding
    again.
- **Add page link:** `/add#p=<base64url JSON {v: 1, id, rig, items: [{label, request}]}>`, each `request` an add
  body without `profileId`.
- Licence: MIT, see [LICENSE](../LICENSE).

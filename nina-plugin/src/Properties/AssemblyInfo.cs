using System.Reflection;
using System.Runtime.InteropServices;

[assembly: Guid("4f0f3c1e-6a0b-4b1c-9b8e-2d7c5e1a9f31")]
[assembly: AssemblyTitle("Mosaic Planner Bridge")]
[assembly: AssemblyDescription("Lets the Astro Target Planner add targets and mosaics to Target Scheduler over your network.")]
[assembly: AssemblyCompany("dgsgc")]
[assembly: AssemblyProduct("Mosaic Planner Bridge")]
[assembly: AssemblyCopyright("Copyright (c) 2026 The Astro Target Planner contributors. MIT licence.")]
[assembly: ComVisible(false)]
[assembly: AssemblyVersion("0.2.11.0")]
[assembly: AssemblyFileVersion("0.2.11.0")]

[assembly: AssemblyMetadata("MinimumApplicationVersion", "3.2.0.9001")]
[assembly: AssemblyMetadata("License", "MIT")]
[assembly: AssemblyMetadata("LicenseURL", "https://github.com/dgsgc/astro-target-planner/blob/main/LICENSE")]
[assembly: AssemblyMetadata("Repository", "https://github.com/dgsgc/astro-target-planner")]
[assembly: AssemblyMetadata("Homepage", "https://astroimagingtools.com/astro-target-planner/")]
[assembly: AssemblyMetadata("Tags", "Target Scheduler,Mosaic,Planner")]
[assembly: AssemblyMetadata("LongDescription", "Plan targets and mosaics in the free [Astro Target Planner](https://astroimagingtools.com/astro-target-planner/) during the day, then send them straight into Target Scheduler when the rig is on: no retyping coordinates, no Framing Assistant, no import files.\n\nEach planned target becomes a Target Scheduler project. A mosaic becomes a mosaic project with one target per panel, at the panel's position and angle, and the planner's exposure lines become exposure plans by filter.\n\nIt also works the other way: the planner can import your Target Scheduler projects (a mosaic comes back as one mosaic, with the frames already taken as progress), and the Add page checks the camera's angle against the plan's (the rotator's, or a plate solve of N.I.N.A.'s latest frame).\n\n## How it works\n* From a browser, the planner opens this plugin's own Add page on the N.I.N.A. PC (http://<PC>:1891/add) with the plan in the link. The first time, you pair that browser with a code from the plugin's page in N.I.N.A. You check the targets, the project and the filters there, then press Add. A clear result shows when the targets are in.\n* Filter names don't have to match: the planner's L, R, G, B, Ha, SII and OIII are matched to your filters (H, H-Alpha, O3, Lum, Grn...) and you confirm or choose them. Choices are remembered.\n\n## Safe for your data\n* It only adds: nothing already in Target Scheduler is changed or deleted, and sequences and equipment are never touched.\n* The Target Scheduler database is backed up before every send (newest 10 kept; nothing is added if the drive has no room for the copy), and each send is one transaction.\n* It refuses to write to a Target Scheduler database version it hasn't been checked against.\n* It's off until you switch it on, on its page in N.I.N.A.'s plugin list. Then only browsers you've paired with a one-off code shown there can read or add, and only in the profile that's loaded.\n* It answers only computers on the local network, Tailscale or the PC itself (port 1891) and refuses requests from other web sites: don't forward the port to the internet.\n\nNeeds the Target Scheduler plugin (tested with 5.9 on N.I.N.A. 3.2; the N.I.N.A. 3.3 builds of Target Scheduler work too).\n\nInstructions and troubleshooting: [README](https://github.com/dgsgc/astro-target-planner/tree/main/nina-plugin). Source: [GitHub](https://github.com/dgsgc/astro-target-planner). MIT licence.")]
[assembly: AssemblyMetadata("ChangelogURL", "https://github.com/dgsgc/astro-target-planner/releases/tag/nina-v0.2.11")]
[assembly: AssemblyMetadata("FeaturedImageURL", "https://raw.githubusercontent.com/dgsgc/astro-target-planner/main/src/icon-512.png")]
[assembly: AssemblyMetadata("ScreenshotURL", "https://raw.githubusercontent.com/dgsgc/astro-target-planner/main/docs/screenshots/send/nina-add-page.jpg")]
[assembly: AssemblyMetadata("AltScreenshotURL", "https://raw.githubusercontent.com/dgsgc/astro-target-planner/main/docs/screenshots/plan-a-mosaic.jpg")]

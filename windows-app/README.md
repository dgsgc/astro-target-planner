# Astro Target Planner for Windows (Microsoft Store)

The Windows app in the [Microsoft Store](https://apps.microsoft.com/detail/9MT1B82XTBS6) is the live planner page
(<https://astroimagingtools.com/astro-target-planner/app/>) packaged as an installable web app. It has no code of its
own: every change pushed to the planner reaches it the next time it opens, as it does the browser. It runs on
Microsoft Edge's app host (Windows 10 or 11).

What makes the page installable lives with the planner: the web app manifest (`src/app.webmanifest`), the icons and
the network-first service worker (`sw.js`, so the app can open without a connection from its last copy).

## How the package is made

With [PWABuilder](https://www.pwabuilder.com/) (Microsoft's free packaging service): its Windows packaging API
(`https://pwabuilder-windows-docker.azurewebsites.net/msix/generatezip`), sent the settings in
[`pwabuilder-request.json`](pwabuilder-request.json). That gives a zip with:

- an `.msixbundle` for Partner Center (the Store signs it);
- an unsigned `.sideload.msix` for testing (`Add-AppxPackage -AllowUnsigned`, run in the signed-in session).

The settings: package `AstroImagingTools.AstroTargetPlanner`, publisher `CN=12002DEA-96D2-4923-89C1-DE1926B30977`
("Astro Imaging Tools", the Store's reserved identity), the modern Edge package only, desktop devices, the planner's
own manifest. Store 1.0 is version 1.0.0 of this package.

A new package is only needed to change the identity, icons or Windows settings: raise `version` in the request,
make it again and upload the `.msixbundle` as a new Partner Center submission.

The package declares `runFullTrust`, as every PWABuilder package does: it's how the Edge host runs the app, and the
app has no other native code.

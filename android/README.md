# Astro Target Planner for Android

The Google Play version of the planner. Like the iPhone and iPad app (`../apple/`), it shows the live planner
page (https://astroimagingtools.com/astro-target-planner/app/), so it's always the current version, and adds
what a web page can't do:

- **Backs up by itself:** a second or two after each change, to the app's own `planner-backup.json`. Android's
  backup copies that file to the person's Google account and brings it back on a new phone.
- **Files the planner makes** (backups, plan files) go to the share sheet (Drive, Files, Gmail…); links to other
  sites open in the browser; links to other apps open those apps.
- **The camera's field of view** for the AR view, from the back camera's focal length and sensor size.
- The camera and an approximate location (never the precise one) for horizon tracing, **Use my location** and pointing
  at the sky, asked for the first time they're used.

## Building

Needs JDK 17 and the Android SDK (Android Studio, or the command-line tools with `platforms;android-35`,
`build-tools;35.0.0` and `platform-tools`), with `sdk.dir` in `local.properties` (not in git).

    ./gradlew assembleDebug                                     # app/build/outputs/apk/debug/
    ./gradlew installDebug                                      # onto a phone plugged in with USB debugging
    ./gradlew installDebug -PplannerUrl=http://your-mac.local:8770/   # against a copy of the planner on a Mac

Debug builds can be inspected from Chrome on the computer (`chrome://inspect`).

## Releasing

Most changes need no app release: a change pushed to the planner reaches the browser and every app at the same
time. Only a change to the app around the page needs a new build. Raise `versionCode` (and `versionName`) in
`app/build.gradle.kts`, then:

    ./gradlew bundleRelease                                     # app/build/outputs/bundle/release/app-release.aab

and upload the `.aab` in the Play Console. The upload key is read from `keystore.properties` beside this file
(`storeFile`, `storePassword`, `keyAlias`, `keyPassword`), which is never committed; Google Play signs the app
for people's phones with its own key.

## How the page and the app talk

The same as the iPhone app: the page calls `window.webkit.messageHandlers.plannerApp.postMessage(...)`, which
here is made at the start of each page on top of a web message listener only the planner's own site can reach.
See the top of `app/src/main/java/com/astroimagingtools/targetplanner/MainActivity.kt`.

#!/bin/zsh
# Build the Astro Plan Sender: the command-line tool and the Mac app.
# Needs Apple's command line tools (xcode-select --install). Apple Silicon only,
# like the ASIAIR app for Mac.
#
#     ./build.sh            → build/asiair-send and build/Astro Plan Sender.app
set -eu
cd "$(dirname "$0")"
mkdir -p build

flags=(-O -target arm64-apple-macos13)
core=(Sources/Core/*.swift)

ui=(Sources/SenderUI/*.swift)

# Signing. With a code-signing certificate of your own (SIGN_IDENTITY, or the
# local one tools/make-signing-cert.sh makes in ~/.asiair-signing), macOS
# recognises each new build as the same app, so permissions such as
# Accessibility survive updates. Without one, the apps get an ad-hoc signature
# and macOS asks again after every build.
sign_id="-"
local_kc="$HOME/.asiair-signing/signing.keychain-db"
if [[ -n "${SIGN_IDENTITY:-}" ]]; then
  sign_id="$SIGN_IDENTITY"
elif [[ -f "$local_kc" && -f "$HOME/.asiair-signing/password" ]]; then
  security unlock-keychain -p "$(cat "$HOME/.asiair-signing/password")" "$local_kc"
  sign_id="ASIAIR Mosaic Planner local signing"
fi
echo "signing with: ${sign_id/#-/ad-hoc signature}"

# Notarisation (Apple Developer Program members): set SIGN_IDENTITY to your
# "Developer ID Application: …" certificate and NOTARY_PROFILE to a notarytool
# keychain profile (made once with: xcrun notarytool store-credentials <profile>
# --apple-id … --team-id …). The zip is then sent to Apple, the ticket stapled
# to the app and the zip made again, so downloads open without the
# "unidentified developer" warning. Takes a few minutes.
notary="${NOTARY_PROFILE:-}"
sign_opts=(--force)
if [[ "$sign_id" == "Developer ID Application:"* ]]; then
  # Hardened runtime and a secure timestamp: both needed for notarisation.
  sign_opts+=(--options runtime --timestamp)
elif [[ -n "$notary" ]]; then
  echo "NOTARY_PROFILE needs SIGN_IDENTITY set to a \"Developer ID Application: …\" certificate"; exit 2
fi
swiftc $flags $core Sources/CLI/main.swift -o build/asiair-send
echo "built build/asiair-send"

appsrc=(Sources/App/*.swift(N))
if (( ${#appsrc} )); then
  # Assemble and sign outside synced folders (iCloud adds file attributes
  # that codesign refuses), then copy the results into build/.
  work="${TMPDIR:-/tmp}/asiair-plan-sender-build"
  rm -rf "$work"; mkdir -p "$work"
  app="$work/Astro Plan Sender.app"
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
  swiftc $flags -parse-as-library $core $ui $appsrc -o "$app/Contents/MacOS/Astro Plan Sender"
  cp Resources/Info.plist "$app/Contents/Info.plist"
  [[ -f Resources/AppIcon.icns ]] && cp Resources/AppIcon.icns "$app/Contents/Resources/"
  xattr -cr "$app"
  codesign $sign_opts --sign "$sign_id" "$app"
  codesign --verify --deep --strict "$app"
  # A zip for GitHub Releases (keeps the app's structure and signature).
  ditto -c -k --keepParent "$app" "$work/Astro-Plan-Sender.zip"
  if [[ -n "$notary" ]]; then
    echo "notarising (sending the zip to Apple and waiting)"
    xcrun notarytool submit "$work/Astro-Plan-Sender.zip" --keychain-profile "$notary" \
      --wait --timeout 30m | tee "$work/notary.log"
    grep -q "status: Accepted" "$work/notary.log" || {
      echo "notarisation failed; see: xcrun notarytool log <id> --keychain-profile $notary"; exit 1; }
    xcrun stapler staple "$app"
    xcrun stapler validate "$app"
    spctl --assess --type execute -vv "$app"
    rm -f "$work/Astro-Plan-Sender.zip"
    ditto -c -k --keepParent "$app" "$work/Astro-Plan-Sender.zip"
  fi
  rm -rf "build/Astro Plan Sender.app"
  ditto "$app" "build/Astro Plan Sender.app"
  cp "$work/Astro-Plan-Sender.zip" build/
  echo "built build/Astro Plan Sender.app and build/Astro-Plan-Sender.zip"
fi


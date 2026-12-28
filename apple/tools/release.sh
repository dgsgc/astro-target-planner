#!/bin/zsh
# Builds the Apple apps (iPhone/iPad and Mac) from the same code and uploads both to App Store Connect,
# with one version and build number, so they reach TestFlight together.
#
#   tools/release.sh 1.1          # new version 1.1, next build number
#   tools/release.sh              # same version, next build number
#   tools/release.sh 1.1 --no-upload   # archive only
#   tools/release.sh 1.3 --ios-only    # iPhone/iPad only, for a version the Mac app doesn't need
#
# Most changes never need this: the apps show the live planner page, so a change to the planner itself
# (pushed to main, published by GitHub Pages) reaches the browser, the iPhone/iPad/Mac apps and the
# Windows app at the same moment. Run this only when the app around the page changes.
#
# Needs: Xcode signed in to the team, DEVELOPMENT_TEAM in Local.xcconfig. Submitting for review and
# releasing are separate steps in App Store Connect (or the API), done by the owner's decision.
set -euo pipefail
cd "${0:A:h}/.."

VERSION="${1:-}"; [[ "$VERSION" == --* ]] && VERSION=""
UPLOAD=1; for a in "$@"; do [[ "$a" == "--no-upload" ]] && UPLOAD=0; done
KINDS=(ios mac); for a in "$@"; do [[ "$a" == "--ios-only" ]] && KINDS=(ios); done

TEAM=$(sed -n 's/^DEVELOPMENT_TEAM *= *//p' Local.xcconfig 2>/dev/null | tail -1)
[[ -z "$TEAM" ]] && { echo "Put DEVELOPMENT_TEAM in Local.xcconfig first."; exit 1; }
if grep -q '^PLANNER_URL' Local.xcconfig 2>/dev/null; then
  echo "Local.xcconfig sets PLANNER_URL (a test copy). Comment it out: releases must show the live planner."; exit 1
fi

PBX=TargetPlanner.xcodeproj/project.pbxproj
BUILD=$(( $(sed -n 's/.*CURRENT_PROJECT_VERSION = \([0-9]*\);.*/\1/p' $PBX | head -1) + 1 ))
sed -i '' "s/CURRENT_PROJECT_VERSION = [0-9]*;/CURRENT_PROJECT_VERSION = $BUILD;/" $PBX
[[ -n "$VERSION" ]] && sed -i '' "s/MARKETING_VERSION = [0-9.]*;/MARKETING_VERSION = $VERSION;/" $PBX
VERSION=$(sed -n 's/.*MARKETING_VERSION = \([0-9.]*\);.*/\1/p' $PBX | head -1)
echo "Astro Target Planner $VERSION ($BUILD)"

# Outside iCloud Drive: codesign fails on the "detritus" iCloud leaves in build folders.
DD=~/Library/Developer/Xcode/DerivedData/TargetPlanner-cli
OUT=~/Library/Developer/Xcode/Archives-atp
mkdir -p $OUT
OPTS=$(mktemp -t atp-export).plist
cat > $OPTS <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$([[ $UPLOAD == 1 ]] && echo upload || echo export)</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$TEAM</string>
  <key>uploadSymbols</key><true/>
</dict></plist>
EOF

for kind in $KINDS; do
  if [[ $kind == ios ]]; then DEST='generic/platform=iOS'; else DEST='generic/platform=macOS,variant=Mac Catalyst'; fi
  ARCHIVE=$OUT/TargetPlanner-$VERSION-$BUILD-$kind.xcarchive
  echo "== $kind: archive"
  xcodebuild -quiet -project TargetPlanner.xcodeproj -scheme TargetPlanner -configuration Release \
    -destination "$DEST" -derivedDataPath $DD -archivePath $ARCHIVE -allowProvisioningUpdates archive
  echo "== $kind: $([[ $UPLOAD == 1 ]] && echo upload || echo export)"
  xcodebuild -quiet -exportArchive -archivePath $ARCHIVE -exportOptionsPlist $OPTS \
    -exportPath $OUT/export-$VERSION-$BUILD-$kind -allowProvisioningUpdates
done
rm -f $OPTS
echo "Done: $VERSION ($BUILD) (${KINDS}). Commit the version change in $PBX."

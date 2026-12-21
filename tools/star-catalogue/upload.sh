#!/bin/sh
# Put astrometry.net's index files (4100 series, plus 4205/4206 for small fields)
# into the Cloudflare R2 bucket the planner downloads its star catalogue from.
# Needs wrangler signed in to the account, and R2 switched on there.
#   tools/star-catalogue/upload.sh <folder with the index files> [bucket]
# Files missing from the folder are fetched from data.astrometry.net first.
set -eu
DIR=${1:?folder with the index files}
BUCKET=${2:-atp-star-catalogue}
HERE=$(cd "$(dirname "$0")" && pwd)
W=${WRANGLER:-npx wrangler}
FILES=$(node -e "import('$HERE/../../src/localsolver.js').then(m=>console.log([...m.CATALOGUE,...m.SMALL_FIELDS].map(f=>f.name+':'+f.bytes).join(' ')))")
$W r2 bucket create "$BUCKET" 2>/dev/null || true
$W r2 bucket cors set "$BUCKET" --file "$HERE/cors.json" --force
for nb in $FILES; do
  n=${nb%%:*}; b=${nb##*:}
  case $n in index-42*) src=https://data.astrometry.net/4200/$n ;; *) src=https://data.astrometry.net/4100/$n ;; esac
  if [ ! -f "$DIR/$n" ] || [ "$(wc -c < "$DIR/$n" | tr -d ' ')" != "$b" ]; then
    echo "fetching $n"; curl -fsSL -o "$DIR/$n" "$src"
  fi
  [ "$(wc -c < "$DIR/$n" | tr -d ' ')" = "$b" ] || { echo "$n: wrong size"; exit 1; }
  echo "uploading $n"
  $W r2 object put "$BUCKET/$n" --file "$DIR/$n" --content-type application/fits --cache-control "public, max-age=31536000, immutable" --remote
done
echo "Done. Give $BUCKET a custom domain (R2 → Settings → Custom domains) and set CATALOGUE_URL in src/localsolver.js."

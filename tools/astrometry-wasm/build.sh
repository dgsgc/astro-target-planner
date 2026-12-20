#!/bin/sh
# Builds src/solver/atp-solver.{js,wasm}: astrometry.net's star finder and
# solving engine as WebAssembly, single-threaded, without GSL.
#
# Needs Emscripten (brew install emscripten). Downloads the official
# astrometry.net source (BSD-3) into a temporary folder.
#
#   tools/astrometry-wasm/build.sh
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(cd "$HERE/../../src/solver" && pwd)
VER=0.97
WORK=${WORK:-$(mktemp -d)}
export EM_CACHE=${EM_CACHE:-$WORK/emcache}

cd "$WORK"
if [ ! -d astrometry.net-$VER ]; then
  curl -fsSL -o an.tgz "https://github.com/dstndstn/astrometry.net/releases/download/$VER/astrometry.net-$VER.tar.gz"
  tar xzf an.tgz
fi
A=$WORK/astrometry.net-$VER
# single-threaded (threads need page headers GitHub Pages can't send)
sed -i.bak 's/-pthread//g; s/-lpthread//g' "$A/util/makefile.common"
# never build against the bundled GSL (GPL): our small stand-in replaces it
rm -rf "$A/gsl-an/gsl"

CC="emcc -I$HERE/stub"
G="-I$HERE/gsl-lite"
cd "$A"
emmake make config >/dev/null 2>&1 || true
(cd util && emmake make -j4 CC="$CC" GSL_INC="$G" libanbase.a libanutils.a libanfiles.a)
(cd qfits-an && emmake make -j4 CC="$CC")
(cd libkd && emmake make -j4 CC="$CC" GSL_INC="$G" libkd.a)
(cd catalogs && emmake make -j4 CC="$CC" GSL_INC="$G" libcatalogs.a)
(cd solver && emmake make -j4 CC="$CC" GSL_INC="$G" libastrometry.a)

emcc -O3 -I"$HERE/stub" -I"$HERE/gsl-lite" -I"$A/include" -I"$A/include/astrometry" -I"$A/util" \
  "$HERE/atp_solver.c" "$HERE/gsl-lite/atp_gsl.c" \
  "$A/solver/libastrometry.a" "$A/catalogs/libcatalogs.a" "$A/util/libanfiles.a" "$A/libkd/libkd.a" \
  "$A/util/libanutils.a" "$A/qfits-an/libqfits.a" "$A/util/libanbase.a" -lm -lworkerfs.js -lnodefs.js \
  -sMODULARIZE=1 -sEXPORT_NAME=createAtpSolver -sENVIRONMENT=worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2GB -sFORCE_FILESYSTEM=1 \
  -sEXPORTED_FUNCTIONS=_atp_extract,_atp_solve,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=FS,NODEFS,WORKERFS,ccall,HEAPF32,HEAP8 \
  -o "$OUT/atp-solver.js"
ls -la "$OUT/atp-solver.js" "$OUT/atp-solver.wasm"

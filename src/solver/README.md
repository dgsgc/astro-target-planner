# On-device plate solver

`atp-solver.js` and `atp-solver.wasm` are astrometry.net 0.97's star finder
(simplexy) and solving engine, built as WebAssembly by
`tools/astrometry-wasm/build.sh` from the official source
(https://github.com/dstndstn/astrometry.net). `solver-worker.js` runs them in a
Web Worker; the rest of the planner talks to it only by messages
(`src/localsolver.js`).

## Licence

astrometry.net's own code is BSD-3 (see `ASTROMETRY-NET-LICENSE`), but it
includes GPL code (the qfits FITS library from ESO, `ctmf.c` and `md5.c`), so
these built files are distributed under the **GNU GPL version 3 or later**.
The GNU Scientific Library that astrometry.net normally bundles is not used:
`tools/astrometry-wasm/gsl-lite` replaces the few routines needed (written for
the planner, MIT).

The source for everything in this folder is astrometry.net 0.97 plus the files
in `tools/astrometry-wasm/`.

The rest of the planner stays under the MIT licence: it only exchanges
messages with the worker. See also `THIRD-PARTY-NOTICES.md`.

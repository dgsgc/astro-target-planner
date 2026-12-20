# Third-party software

The Astro Target Planner, the Astro Plan Senders and the Mosaic Planner Bridge plugin are under the MIT licence
([LICENSE](LICENSE)). Some of what they ship or load is other people's open-source software, unchanged. Each keeps
its own licence. The data files are listed separately in [data/README.md](data/README.md).

## Astro Plan Sender for Windows (installer and Microsoft Store)

The Windows Plan Sender ships with its own Python and these packages. Their full licence texts are inside the
installed program, beside this file: Python's in its `python` folder, and each package's in its `*.dist-info`
folder under `python\Lib\site-packages`.

| Software | Used for | Licence |
|---|---|---|
| [Python](https://www.python.org/) 3.12, from [python-build-standalone](https://github.com/astral-sh/python-build-standalone) | runs the Sender | PSF-2.0, with its own bundled libraries (OpenSSL: Apache-2.0, and others listed in the build) |
| [cryptography](https://github.com/pyca/cryptography) | the ASIAIR handshake's signature | Apache-2.0 or BSD-3-Clause |
| [cffi](https://github.com/python-cffi/cffi), [pycparser](https://github.com/eliben/pycparser) | needed by cryptography | MIT-0; BSD-3-Clause |
| [python-zeroconf](https://github.com/python-zeroconf/python-zeroconf) | finding Astro Rig Monitor's relay on the home network | **LGPL-2.1-or-later** |
| [ifaddr](https://github.com/ifaddr/ifaddr) | needed by zeroconf | MIT |

**zeroconf (LGPL):** it's included as an ordinary, unmodified Python package that the Sender imports. You may
replace it with your own version, built from its source at the link above: it's a plain folder in the program's
`python\Lib\site-packages`. The source of the version we ship is on its project's release pages, or from us on
request through this repository's issues.

## The on-device plate solver (`src/solver/`)

Being tried out, not yet offered. `src/solver/atp-solver.js` and `atp-solver.wasm` are
[astrometry.net](https://github.com/dstndstn/astrometry.net) 0.97's star finder and solving engine, built as
WebAssembly by `tools/astrometry-wasm/build.sh`. astrometry.net's own code is BSD-3-Clause
([its licence](src/solver/ASTROMETRY-NET-LICENSE)), but it includes code under the GPL (the qfits FITS library from
the European Southern Observatory, `ctmf.c` and `md5.c`), so **these two built files are under the GNU GPL,
version 3 or later**. They're a separate program: the planner runs them in a Web Worker and only exchanges
messages with them. The rest of the planner stays under the MIT licence. The source is astrometry.net 0.97 plus
the files in `tools/astrometry-wasm/`; the small maths routines in `tools/astrometry-wasm/gsl-lite` (used instead
of the GNU Scientific Library) were written for the planner and are MIT. The star catalogue it uses is
astrometry.net's index files, downloaded by the user.

## Everything else

- **Astro Plan Sender for Mac:** only Apple's own frameworks; no third-party code.
- **The iPhone, iPad and Mac app** (`apple/`): no third-party code. It shows the live planner page.
- **The Windows planner app** (Microsoft Store): the live planner page in a package made with
  [PWABuilder](https://www.pwabuilder.com/) (see [windows-app/README.md](windows-app/README.md)); it runs on
  Microsoft Edge's app host and ships no third-party code of its own.
- **Mosaic Planner Bridge** (N.I.N.A. plugin): only its own `MosaicPlannerBridge.dll` ships. It builds against
  N.I.N.A.'s plugin package and System.Data.SQLite, which N.I.N.A. itself provides at run time.
- **The planner page** loads these from jsDelivr as it runs (they aren't copied into this repository):
  [Aladin Lite](https://aladin.cds.unistra.fr/AladinLite/) (GPL-3.0) for the sky view, and
  [d3-celestial](https://github.com/ofrohn/d3-celestial)'s constellation and deep-sky lists (BSD-3-Clause).
  Sky surveys and catalogue services are credited in the [README](README.md#credits).
- **The plate-solve relay** (`relay/`): no third-party code.

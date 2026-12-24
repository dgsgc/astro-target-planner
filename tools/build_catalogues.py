#!/usr/bin/env python3
"""Builds data/nebulae.json: the Sharpless, LBN, LDN, Barnard and van den Bergh
catalogues.

Positions are J2000 as computed by VizieR (CDS). Run it again only to refresh
the file; the planner itself never asks VizieR. Uses the Harvard copy of
VizieR, falling back to CDS.

    python3 tools/build_catalogues.py          # all of them
    python3 tools/build_catalogues.py vdb      # just one, keeping the others
"""
import csv
import io
import json
import pathlib
import sys
import urllib.parse
import urllib.request

SERVERS = ["https://vizier.cfa.harvard.edu/viz-bin/asu-tsv", "https://vizier.cds.unistra.fr/viz-bin/asu-tsv"]

# catalogue id in the file -> (VizieR table, name column, size column or None)
CATALOGUES = {
    "sh2": ("VII/20", "Sh2", "Diam"),
    "lbn": ("VII/9", "Seq", "Diam1"),
    "ldn": ("VII/7A", "LDN", None),
    "b": ("VII/220A", "Barn", "Diam"),
    # van den Bergh 1966 reflection nebulae: the largest radius seen on the
    # blue or red plate, doubled to a diameter.
    "vdb": ("VII/21", "VdB", ("BRadMax", "RRadMax")),
}


# Sharpless positions that miss small nebulae (VII/20 is good to a minute or two). Each fix is where two
# sources agree: the narrowband survey's Hα peak and the WISE HII catalogue (Anderson et al. 2014), or for
# Sh2-233 its ionising star (Ladeyschikov et al. 2015). Checked 24 Dec 2026.
SH2_FIX = {
    "61": (278.3254, -4.9741),
    "283": (99.6147, 0.7424),
    "194": (41.8694, 61.9111),
    "172": (3.8321, 61.248),
    "241": (90.9987, 30.2439),
    "62": (276.914, -3.839),
    "208": (64.8971, 52.9792),
    "233": (84.6313, 35.8553),
}


def fetch(table, cols):
    query = urllib.parse.urlencode({
        "-source": table,
        "-out.max": "unlimited",
        "-out": ",".join(cols),
        "-out.add": "_RAJ2000,_DEJ2000",
        "-oc.form": "d",
    })
    last = None
    for server in SERVERS:
        try:
            with urllib.request.urlopen(f"{server}?{query}", timeout=120) as r:
                return r.read().decode("utf-8")
        except OSError as e:
            last = e
    raise last


def rows(text):
    lines = [l for l in text.splitlines() if l and not l.startswith("#")]
    # header, units, dashes, then data
    header = lines[0].split("\t")
    for line in lines[3:]:
        yield dict(zip(header, (v.strip() for v in line.split("\t"))))


def main():
    out = {
        "source": "VizieR (CDS): VII/20 Sharpless 1959, VII/9 Lynds 1965 (LBN), VII/7A Lynds 1962 (LDN), VII/220A Barnard 1927, VII/21 van den Bergh 1966",
        "format": "[name, RA J2000 deg, Dec J2000 deg, size arcmin or null]",
    }
    path = pathlib.Path(__file__).resolve().parent.parent / "data" / "nebulae.json"
    only = sys.argv[1:]
    if only and path.exists():
        old = json.loads(path.read_text())
        out.update({k: v for k, v in old.items() if k in CATALOGUES})
    for key, (table, name_col, size_col) in CATALOGUES.items():
        if only and key not in only:
            continue
        size_cols = list(size_col) if isinstance(size_col, tuple) else ([size_col] if size_col else [])
        cols = [name_col] + size_cols
        items = []
        for row in rows(fetch(table, cols)):
            try:
                ra, dec = round(float(row["_RAJ2000"]), 4), round(float(row["_DEJ2000"]), 4)
            except (KeyError, ValueError):
                continue
            sizes = []
            for c in size_cols:
                try:
                    sizes.append(float(row[c]))
                except (KeyError, ValueError):
                    pass
            size = (2 * max(sizes) if isinstance(size_col, tuple) else sizes[0]) if sizes else None
            if key == "sh2" and row[name_col] in SH2_FIX:
                ra, dec = SH2_FIX[row[name_col]]
            items.append([row[name_col], ra, dec, size])
        out[key] = items
        print(f"{key}: {len(items)}")
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"wrote {path} ({path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()

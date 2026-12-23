#!/usr/bin/env python3
"""Builds data/skyglow.json: a rough guess at how dark the sky is anywhere on
Earth, for the "Your sky" question in Suggest a target.

Source: NASA Earth Observatory's Black Marble 2016 night lights, the
greyscale 0.1-degree GeoTIFF (BlackMarble_2016_01deg_gray_geo.tif, 3600 x
1800, from https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/).
Download it yourself and pass its path:

    python3 tools/build_skyglow.py ~/Downloads/BlackMarble_2016_01deg_gray_geo.tif

Each 0.1-degree cell gets its own lights plus the glow of lights up to about
30 km around (a town lights the sky well beyond its edge), sorted into the
four answers: 0 dark site, 1 rural, 2 suburban, 3 city. The picture is styled
for viewing, not measured brightness, so the result is a starting guess only.

Output rows run north to south from +90, cells west to east from -180, each
row run-length coded as a capital letter (class A dark … D city) + run length
in base 36 lower case; an empty row
is all dark. Needs Pillow and NumPy.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent.parent / "data" / "skyglow.json"
# Thresholds on the combined brightness, checked against places with known
# skies (central London/Paris/Tokyo city; Reading suburban; Cotswolds, Exmoor
# rural; Kielder, Galloway, mid Wales, Atacama, Kagga Kamma dark).
SUBURBAN, CITY, RURAL = 100, 400, 4


def blur(a, r):
    """About a Gaussian: three box blurs, wrapping east-west."""
    k = 2 * r + 1
    for _ in range(3):
        c = np.cumsum(np.pad(a, ((0, 0), (r + 1, r)), mode="wrap"), axis=1)
        a = (c[:, k:] - c[:, :-k]) / k
        c = np.cumsum(np.pad(a, ((r + 1, r), (0, 0)), mode="edge"), axis=0)
        a = (c[k:, :] - c[:-k, :]) / k
    return a


def main(path):
    grey = np.asarray(Image.open(path).convert("L")).astype(float)
    assert grey.shape == (1800, 3600), grey.shape
    light = (grey / 255.0) ** 2.2 * 1000          # undo the display curve
    score = blur(light, 1) + 0.4 * blur(light, 3)  # own lights + wider glow
    cls = np.zeros(score.shape, dtype=np.uint8)
    cls[score >= RURAL] = 1
    cls[score >= SUBURBAN] = 2
    cls[score >= CITY] = 3
    rows = []
    for row in cls:
        runs, v, n = [], row[0], 0
        for x in row:
            if x == v:
                n += 1
            else:
                runs.append(f"{'ABCD'[v]}{np.base_repr(n, 36).lower()}")
                v, n = x, 1
        runs.append(f"{'ABCD'[v]}{np.base_repr(n, 36).lower()}")
        rows.append("" if len(runs) == 1 and v == 0 else "".join(runs))
    OUT.write_text(json.dumps({
        "about": "Rough sky darkness from NASA Earth Observatory Black Marble 2016 night lights; A dark site, B rural, C suburban, D city; each row runs of class letter + base-36 length. tools/build_skyglow.py",
        "step": 0.1, "rows": rows,
    }, separators=(",", ":")))
    print(f"{OUT.name}: {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main(sys.argv[1])

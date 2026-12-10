#!/usr/bin/env python3
"""Checks the target window's gas levels against the Northern Sky Narrowband Survey.

The survey (Stefan Ziegenbalg, CC BY-NC-SA 4.0, mirrored by CDS) measures Hα,
OIII and SII in rayleighs over the sky north of about −17°. The planner reads
it live in the browser; nothing from it is stored in the repo. This script
reads it the same way (CDS hips2fits, a 96 × 96 box of 0.8 × the object's
size; the brighter quarter's start, or the brightest 5 % for objects 90′ and
bigger) and prints how well these agree:

  1. the measured levels (src/gases.js LINE_STEPS) with the hand-checked ones
     in data/gases.json;
  2. the predicted OIII (from the hottest star in data/hotstars.json) and SII
     (from Hα) with the measured ones, for every Sharpless region and NGC/IC
     emission nebula 3′ or more across in the survey's sky.

Results on 10 Dec 2026: (1) Hα 69 %, OIII 57 %, SII 51 % exactly the same
level, 95-98 % within a level (the worst misses are faint planetary nebulae,
which the survey shows as blank, so the planner doesn't measure those); (2)
over 295 nebulae, OIII 64 % exact and 93 % within a level (55 % exact from Hα
alone), SII 63 % exact and 98 % within a level.

    python3 tools/check_gases.py            # takes a few minutes
"""
import concurrent.futures as cf
import json
import math
import pathlib
import re
import struct
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from build_hotstars import code as type_code  # noqa: E402

DATA = pathlib.Path(__file__).resolve().parent.parent / 'data'
STEPS = (6, 30, 80, 300)   # = LINE_STEPS in src/gases.js
HIPS = {'ha': 'simg.de/P/NSNS/DR0_2/halpha', 'o3': 'simg.de/P/NSNS/DR0_2/oiii', 's2': 'simg.de/P/NSNS/DR0_2/sii'}


def level(r):
    return sum(r >= t for t in STEPS)


def read(hips, ra, dec, size):
    """The survey's figure for an object (rayleighs), or None outside the survey."""
    box = max(0.08, min(2.5, size / 60 * 0.8))
    q = urllib.parse.urlencode({'hips': hips, 'width': 96, 'height': 96, 'fov': box, 'projection': 'TAN',
                                'format': 'fits', 'ra': ra, 'dec': dec})
    raw = urllib.request.urlopen('https://alasky.cds.unistra.fr/hips-image-services/hips2fits?' + q, timeout=90).read()
    cards, i = {}, 0
    while True:
        card = raw[i:i + 80].decode('ascii', 'replace')
        i += 80
        if card[8:10] == '= ':
            cards[card[:8].strip()] = card[10:].split('/')[0].strip()
        if card.startswith('END'):
            break
    i = (i + 2879) // 2880 * 2880
    n = int(cards['NAXIS1']) * int(cards['NAXIS2'])
    vals = sorted(v for v in struct.unpack(f'>{n}f', raw[i:i + 4 * n]) if v == v)
    if len(vals) < 100:
        return None
    return vals[min(len(vals) - 1, int(len(vals) * (0.95 if size >= 90 else 0.75)))]


def measure(ra, dec, size):
    if dec < -20:
        return None
    try:
        got = {k: read(h, ra, dec, size) for k, h in HIPS.items()}
    except OSError:
        return None
    return got if all(v is not None for v in got.values()) else None


def sep(a, b):
    ra1, de1, ra2, de2 = map(math.radians, (*a, *b))
    c = math.sin(de1) * math.sin(de2) + math.cos(de1) * math.cos(de2) * math.cos(ra1 - ra2)
    return math.degrees(math.acos(max(-1, min(1, c))))


def hottest(stars, ra, dec, size):
    radius = max(3, min(60, size / 2)) / 60
    best = None
    for name, sra, sdec, sp in stars:
        if abs(sdec - dec) <= radius and sep((ra, dec), (sra, sdec)) <= radius:
            c = type_code(sp)
            if c is not None and (best is None or c < best):
                best = c
    return best


def predict(code, ha):   # = predictLines in src/gases.js
    hot = code is not None and code < 9
    cool = code is not None and not hot
    o3 = [0, 0, 1, 1, 2][ha] if hot else (1 if ha >= 4 else 0) if cool else [0, 0, 0, 1, 2][ha]
    return o3, [0, 0, 1, 1, 2][ha]


def places():
    """Name key -> (ra, dec, size) from the planner's own catalogues."""
    key = lambda s: re.sub(r'[^a-z0-9]', '', s.lower())
    out = {}
    for names, ra, dec, major, *_ in json.loads((DATA / 'sizes.json').read_text())['objects']:
        for n in names:
            out.setdefault(key(n), (ra, dec, major))
    for n, ra, dec, size in json.loads((DATA / 'nebulae.json').read_text())['sh2']:
        out.setdefault(key(f'Sh2-{n}'), (ra, dec, size or 10))
    return out, key


def table(title, pairs):
    exact = sum(a == b for a, b in pairs)
    near = sum(abs(a - b) <= 1 for a, b in pairs)
    n = len(pairs) or 1
    print(f'  {title}: {exact}/{len(pairs)} exact ({exact * 100 // n} %), {near * 100 // n} % within a level')


def main():
    where, key = places()
    stars = json.loads((DATA / 'hotstars.json').read_text())['stars']

    print('1. Measured against hand-checked (hii, mix, snr, wr, pn; 2.5′ or more):')
    hand = []
    for e in json.loads((DATA / 'gases.json').read_text())['objects']:
        p = next((where[key(n)] for n in [e['n'], *e.get('a', [])] if key(n) in where), None)
        if p and e['k'] in ('hii', 'mix', 'snr', 'wr', 'pn'):
            size = (e.get('s') or [p[2]])[0]
            if size >= 2.5:
                hand.append((e, p[0], p[1], size))
    with cf.ThreadPoolExecutor(8) as ex:
        got = list(ex.map(lambda h: measure(h[1], h[2], h[3]), hand))
    for i, gas in enumerate(('ha', 'o3', 's2')):
        table(gas, [(level(m[gas]), h[0]['g'][i][0]) for h, m in zip(hand, got)
                    if m and h[0]['g'][i][1] == 'k' and h[0]['g'][i][0] is not None])

    print('2. Predicted against measured (Sharpless and NGC/IC emission nebulae, 3′ or more):')
    nebulae = [(f'Sh2-{n}', ra, dec, size or 10) for n, ra, dec, size in json.loads((DATA / 'nebulae.json').read_text())['sh2']]
    nebulae += [(o[0][0], o[1], o[2], o[3]) for o in json.loads((DATA / 'sizes.json').read_text())['objects']
                if o[6] in ('HII', 'Neb', 'Cl+N', 'EmN')]
    nebulae = [n for n in nebulae if n[3] >= 3]
    with cf.ThreadPoolExecutor(8) as ex:
        got = list(ex.map(lambda n: measure(n[1], n[2], n[3]), nebulae))
    o3, o3_plain, s2 = [], [], []
    for (name, ra, dec, size), m in zip(nebulae, got):
        if not m:
            continue
        ha = level(m['ha'])
        po3, ps2 = predict(hottest(stars, ra, dec, size), ha)
        o3.append((po3, level(m['o3'])))
        o3_plain.append((predict(None, ha)[0], level(m['o3'])))
        s2.append((ps2, level(m['s2'])))
    table('OIII from the star and Hα', o3)
    table('OIII from Hα alone', o3_plain)
    table('SII from Hα', s2)


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""Builds data/hotstars.json: the hot stars that light emission nebulae.

The target window predicts a nebula's OIII from the hottest star inside it
(OIII needs the ultraviolet of an O star hotter than about O8, or a
Wolf-Rayet star) where the narrowband survey can't measure it: the southern
sky. tools/check_gases.py shows how well that works in the north.

Every O, Wolf-Rayet and B0-B0.5 star with a spectral type in four catalogues,
read from NASA's HEASARC (public data):

  goscat      Galactic O Stars with Accurate Spectral Classes (Maíz Apellániz et al. 2004)
  wrcat       The VIIth Catalogue of Galactic Wolf-Rayet Stars (van der Hucht 2001)
  ostars      Catalogue of Galactic O Stars (Garmany et al. 1982)
  galobstars  Catalogue of Galactic OB Stars (Reed 2003)

A star in more than one is kept once, with the type from the first list
above that has it (the newer, more careful classifications).

    python3 tools/build_hotstars.py
"""
import base64
import json
import math
import pathlib
import re
import struct
import urllib.parse
import urllib.request

TAP = 'https://heasarc.gsfc.nasa.gov/xamin/vo/tap/sync'
OUT = pathlib.Path(__file__).resolve().parent.parent / 'data' / 'hotstars.json'
TABLES = [('goscat', 'spect_type', 'vmag'), ('wrcat', 'spect_type', 'vmag'),
          ('ostars', 'spect_type', 'vmag'), ('galobstars', 'spect_type_1', 'app_mag')]


def query(adql):
    """A HEASARC TAP query, as a list of dicts (its answers are binary VOTables)."""
    data = urllib.parse.urlencode({'request': 'doQuery', 'lang': 'ADQL', 'query': adql}).encode()
    text = urllib.request.urlopen(TAP, data, timeout=300).read().decode()
    if 'value="ERROR"' in text:
        raise RuntimeError(re.search(r'ERROR">(.*?)<', text, re.S).group(1))
    fields = re.findall(r'<FIELD ([^>]*?)/?>', text)
    kinds = [(re.search(r'datatype="(\w+)"', f).group(1), 'arraysize' in f) for f in fields]
    names = [re.search(r'name="([^"]+)"', f).group(1) for f in fields]
    m = re.search(r'<STREAM encoding="base64">(.*?)</STREAM>', text, re.S)
    raw = base64.b64decode(m.group(1)) if m else b''
    sizes = {'int': ('>i', 4), 'double': ('>d', 8), 'float': ('>f', 4), 'short': ('>h', 2), 'long': ('>q', 8)}
    rows, i = [], 0
    while i < len(raw):
        row = []
        for kind, array in kinds:
            if kind == 'char' and array:
                n = struct.unpack('>i', raw[i:i + 4])[0]
                row.append(raw[i + 4:i + 4 + n].decode('latin1'))
                i += 4 + n
            elif kind in sizes:
                fmt, n = sizes[kind]
                row.append(struct.unpack(fmt, raw[i:i + n])[0])
                i += n
            else:
                row.append(raw[i])
                i += 1
        rows.append(dict(zip(names, row)))
    return rows


def code(sp):
    """A spectral type as a number: Wolf-Rayet 2, O3 3 ... O9.7 9.7, B0 10, B0.5 10.5; None for others."""
    sp = (sp or '').strip().upper()
    if re.match(r'^W[NCOR]', sp):
        return 2.0
    m = re.match(r'^O[CN]?\s*(\d+(?:\.\d+)?)', sp)
    if m:
        return min(float(m.group(1)), 9.9)
    m = re.match(r'^B[CN]?\s*(\d+(?:\.\d+)?)', sp)
    if m:
        return 10 + float(m.group(1))
    return None


def sep(a, b):
    ra1, de1, ra2, de2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    c = math.sin(de1) * math.sin(de2) + math.cos(de1) * math.cos(de2) * math.cos(ra1 - ra2)
    return math.degrees(math.acos(max(-1, min(1, c))))


def main():
    kept = []
    for table, sp_col, mag_col in TABLES:
        rows = query(f'SELECT name, ra, dec, {sp_col} AS sp, {mag_col} AS v FROM {table}')
        added = 0
        for r in rows:
            c = code(r['sp'])
            if c is None or c >= 11 or r['ra'] is None:
                continue
            here = (r['ra'], r['dec'])
            if any(abs(k[2] - r['dec']) < 0.005 and sep(here, (k[1], k[2])) < 15 / 3600 for k in kept):
                continue
            kept.append([r['name'].strip(), round(r['ra'], 4), round(r['dec'], 4), re.sub(r'\s+', ' ', r['sp'].strip())])
            added += 1
        print(f'{table}: {len(rows)} stars, {added} added')
    kept.sort(key=lambda s: s[2])
    out = {
        'about': 'O, Wolf-Rayet and B0-B0.5 stars with spectral types, for predicting OIII in nebulae they light. '
                 'From NASA HEASARC: GOS (Maíz Apellániz et al. 2004), WR VIIth catalogue (van der Hucht 2001), '
                 'Galactic O stars (Garmany et al. 1982), Galactic OB stars (Reed 2003). Made by tools/build_hotstars.py.',
        'format': '[name, RA J2000 deg, Dec J2000 deg, spectral type], sorted by Dec',
        'stars': kept,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f'{len(kept)} stars -> {OUT} ({OUT.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    main()

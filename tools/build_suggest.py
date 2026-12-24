#!/usr/bin/env python3
"""Builds data/suggest.json: the targets Suggest a target picks from.

One row per target in data/gases.json that has a size: the hand-checked targets
and the catalogue targets (tools/catalogue-targets.tsv) alike, so Suggest a target
and the target window use the same levels. Positions come from the catalogue file,
the other files here, or CDS Sesame for the rest, cached in
tools/suggest-positions.json so a rebuild asks again only for new names. The
catalogue targets were first picked from OpenNGC galaxies and clusters at least
3' across, Sharpless, the brighter LBN, the darker LDN, Barnard and van den Bergh
(git history has the picking code).

Run it again only to refresh the file; the planner never asks these services.
Needs a Python with working certificates (/usr/bin/python3 on a Mac).

    /usr/bin/python3 tools/build_suggest.py
"""
import csv
import io
import json
import math
import pathlib
import re
import sys
from concurrent.futures import ThreadPoolExecutor
import urllib.parse
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import build_catalogues as viz  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "suggest.json"
CACHE = pathlib.Path(__file__).resolve().parent / "suggest-positions.json"
HERE = pathlib.Path(__file__).resolve().parent
OPENNGC = "https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/"
SESAME = "https://cds.unistra.fr/cgi-bin/nph-sesame/-oI/SNV?"



def squash(name):
    s = re.sub(r"[^a-z0-9-]", "", str(name).lower().replace("−", "-"))
    # Minkowski's planetaries keep their hyphen: M2-9 (the Twin Jet) is not M29.
    if re.match(r"^m\d+-\d+$", s):
        return s
    return s.replace("-", "")


def keys(name):
    """The keys a name is found by, as src/gases.js nameKeys does (enough of it)."""
    k = squash(name)
    out = [k]
    m = re.match(r"^caldwell(\d+)$", k)
    if m:
        out.append(f"c{m.group(1)}")
    m = re.match(r"^c0*(\d+)$", k)
    if m:
        out.append(f"caldwell{m.group(1)}")
    m = re.match(r"^(?:b|barnard)0*(\d+)$", k)
    if m:
        out += [f"b{m.group(1)}", f"barnard{m.group(1)}"]
    m = re.match(r"^sh2?0*(\d+)$", k)
    if m:
        out += [f"sh2{m.group(1)}"]
    return out


def classic(names):
    """Messier, Caldwell or a popular common name: the targets every app suggests."""
    for n in names:
        if re.match(r"^M\s?\d+$", n) or re.match(r"^(C|Caldwell)\s?\d+$", n):
            return True
    return False


def openngc():
    out = []
    for f in ("NGC.csv", "addendum.csv"):
        with urllib.request.urlopen(OPENNGC + f, timeout=60) as r:
            out += list(csv.DictReader(io.StringIO(r.read().decode("utf-8")), delimiter=";"))
    return out


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def sesame(name):
    url = SESAME + urllib.parse.quote(name)
    with urllib.request.urlopen(url, timeout=12) as r:
        text = r.read().decode("utf-8", "replace")
    m = re.search(r"^%J\s+([\d.+-]+)\s+([\d.+-]+)", text, re.M)
    return [round(float(m.group(1)), 4), round(float(m.group(2)), 4)] if m else None


def main():
    gases = json.loads((DATA / "gases.json").read_text())["objects"]
    names = json.loads((DATA / "names.json").read_text())["names"]
    nebulae = json.loads((DATA / "nebulae.json").read_text())
    # Only real answers are kept: a name Sesame timed out on is tried again next time.
    cache = {k: v for k, v in (json.loads(CACHE.read_text()) if CACHE.exists() else {}).items() if v}

    # Positions by every name we have.
    pos = {}
    common = {}   # key -> popular common name (names.json)
    popular = set()

    def add(name, ra, dec):
        for k in keys(name):
            pos.setdefault(k, (ra, dec))

    for nm, ra, dec, desig, others in names:
        for n in [nm, desig, *others]:
            add(n, ra, dec)
            for k in keys(n):
                common.setdefault(k, nm)
                popular.add(k)
    prefix = {"sh2": "Sh2-", "lbn": "LBN ", "ldn": "LDN ", "b": "B ", "vdb": "vdB "}
    for cat, pre in prefix.items():
        for row in nebulae[cat]:
            add(pre + row[0], row[1], row[2])

    ngc = openngc()
    for row in ngc:
        if not row["RA"] or row["Type"] in ("Dup", "NonEx"):
            continue
        ra, dec = viz_deg(row["RA"], True), viz_deg(row["Dec"], False)
        for n in ngc_names(row):
            add(n, ra, dec)

    rows = []
    taken = set()  # keys of names already in a row

    def sep(ra1, dec1, ra2, dec2):
        r = math.radians
        a = math.sin(r(dec2 - dec1) / 2) ** 2 + math.cos(r(dec1)) * math.cos(r(dec2)) * math.sin(r(ra2 - ra1) / 2) ** 2
        return math.degrees(2 * math.asin(min(1, math.sqrt(a)))) * 60  # arcminutes

    def push(name, ra, dec, maj, mnr, kind, g, all_names, extra_classic=False, near_check=False):
        ks = {k for n in all_names for k in keys(n)}
        # data/gases.json has each target once, but two can share a looser name (B16 and
        # B17 are both in LDN 1445; IC 1318 and NGC 6302 are both called the Butterfly):
        # only the main name decides whether it's already in.
        if set(keys(name)) & taken:
            return
        # The wide catalogues repeat many objects under other numbers (LBN 771 is
        # the Pleiades' dust): skip one centred on an object already in the list.
        if near_check and any(abs(row[3] - dec) < 3 and sep(row[2], row[3], ra, dec) < max(5, 0.35 * max(row[4], maj))
                              and row[4] > 0.4 * maj for row in rows):
            return
        taken.update(ks)
        com = next((common[k] for n in all_names for k in keys(n) if k in common), "")
        if com and squash(com) == squash(name):
            com = ""
        tier = 2 if (extra_classic or classic(all_names) or ks & popular) else 1 if re.match(r"^(NGC|IC) ", name) else 0
        rows.append([name, com, round(ra, 4), round(dec, 4), round(maj, 1), round(mnr, 1), kind, *g, tier])

    # Every target in data/gases.json. Names no file here places are looked up in
    # CDS Sesame, a few at a time, and kept in the cache.
    catpos = {}
    for line in (HERE / "catalogue-targets.tsv").read_text().splitlines():
        if line.strip() and not line.startswith("#"):
            f = line.split("\t")
            catpos[f[0]] = (float(f[5]), float(f[6]))

    def local(e):
        if e["n"] in catpos:
            return catpos[e["n"]]
        return next((pos[k] for n in [e["n"], *e.get("a", [])] for k in keys(n) if k in pos), None)

    def look(e):
        tries = [e["n"], *e.get("a", [])][:3]
        m = re.match(r"^Abell (\d+)$", e["n"])
        if m:
            # Only the planetary nebula: plain "Abell 33" is the galaxy cluster, far away.
            tries = [f"PN A66 {m.group(1)}", *[t for t in tries if not re.match(r"^Abell \d+$", t)]]
        for n in tries:
            try:
                p = sesame(n)
            except Exception:  # noqa: BLE001 (timeouts, bad replies)
                p = None
            if p:
                return p
        return None

    todo = [e for e in gases if local(e) is None and e["n"] not in cache]
    print(f"looking up {len(todo)} names in Sesame", flush=True)
    with ThreadPoolExecutor(max_workers=6) as pool:
        for i, (e, p) in enumerate(zip(todo, pool.map(look, todo))):
            cache[e["n"]] = p
            if i % 20 == 19:
                CACHE.write_text(json.dumps(cache, indent=0, sort_keys=True))
                print(f"  {i + 1}", flush=True)
    missing = []
    for e in gases:
        all_names = [e["n"], *e.get("a", [])]
        p = local(e) or cache.get(e["n"])
        if p is None:
            missing.append(e["n"])
            continue
        s = e.get("s") or [None, None]
        maj = s[0] or 0
        mnr = s[1] or maj
        if not maj:
            continue  # no size: can't say whether it fits
        g = [lv[0] for lv in e["g"]]
        push(e["n"], p[0], p[1], maj, mnr, e["k"], g, all_names)
    CACHE.write_text(json.dumps(cache, indent=0, sort_keys=True))

    OUT.write_text(json.dumps({
        "about": "Targets for Suggest a target (tools/build_suggest.py).",
        "source": "data/gases.json (the project's own), OpenNGC by Mattia Verga (CC BY-SA 4.0), VizieR (CDS): "
                  "Sharpless 1959, Lynds 1965 (LBN), Lynds 1962 (LDN); positions also from CDS Sesame",
        "format": "[name, common name or '', RA J2000 deg, Dec J2000 deg, major arcmin, minor arcmin, kind, "
                  "Ha, OIII, SII, broadband (level 0-4 or null if not known), familiarity (2 classic, 1 NGC/IC, 0 less known)]",
        "targets": rows,
    }, separators=(",", ":"), ensure_ascii=False))
    print(f"{len(rows)} targets, {OUT.stat().st_size // 1024} KB")
    if missing:
        print(f"no position for {len(missing)}: {', '.join(missing[:30])}")


def viz_deg(text, hours):
    sign = -1 if text.strip().startswith("-") else 1
    h, m, s = (abs(float(x)) for x in text.strip().lstrip("+-").split(":"))
    return sign * (h + m / 60 + s / 3600) * (15 if hours else 1)


def ngc_names(row):
    m = re.match(r"^(NGC|IC)0*(\d+)\s*([A-Z]?)$", row["Name"])
    out = [f"{m.group(1)} {m.group(2)}{m.group(3)}" if m else row["Name"]]
    if row["M"]:
        out.insert(0, f"M{int(row['M'])}")
    out += [i.strip() for i in row["Identifiers"].split(",") if re.match(r"^(LBN|C|Sh2-?) ?\d+$", i.strip())]
    out += [n.strip() for n in row["Common names"].split(",") if n.strip()]
    return out


if __name__ == "__main__":
    main()

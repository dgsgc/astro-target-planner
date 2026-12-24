#!/usr/bin/env python3
"""Builds data/suggest.json: the targets Suggest a target picks from.

One row per target, from files already here plus a few brightness columns:
  - data/gases.json: the hand-checked targets with what they glow in (positions
    from the other files, or CDS Sesame for the rest, cached in
    tools/suggest-positions.json so a rebuild asks again only for new names);
  - OpenNGC galaxies and clusters at least 3' across, with brightness
    (surface brightness or magnitude), CC BY-SA 4.0 like data/sizes.json;
  - Sharpless HII regions with Sharpless's brightness class, the brighter LBN
    nebulae, the darker LDN clouds, Barnard's clouds and van den Bergh's
    reflection nebulae (VizieR).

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
# Targets checked by hand or by catalogue cross-check (Dec 2026), which replace the
# catalogue rules below: name, kind, levels (Ha OIII SII BB, "-" not known; a
# trailing letter k/e/m/t/u is ignored here), and optionally RA Dec where two
# sources agree on a better position. Kind "drop" removes a row that repeats a
# target already in the list under another name.
CHECKED = pathlib.Path(__file__).resolve().parent / "suggest-checked.tsv"
OPENNGC = "https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/"
SESAME = "https://cds.unistra.fr/cgi-bin/nph-sesame/-oI/SNV?"
MIN_SIZE = 3.0  # arcminutes: smaller is a few pixels across with most rigs

# Kinds as data/gases.json has them.
GAL_TYPES = {"G", "GPair", "GTrpl", "GGroup"}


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


def galaxy_level(sb, vmag, size):
    """Broadband level 1–4 for a galaxy from its mean surface brightness (B mag per square arcsecond).

    Note (Dec 2026): these steps suit magnitudes per square arcminute, so with OpenNGC's per-arcsecond
    values every galaxy comes out 1. The checked levels in suggest-checked.tsv (the planner's own
    rgbLevel on two magnitudes) replace them for every galaxy in the list."""
    if sb is None and vmag is not None and size:
        # Spread the light over the ellipse: rough, only when OpenNGC has no SurfBr.
        sb = vmag + 2.5 * math.log10(math.pi / 4 * (size * 60) ** 2)
    if sb is None:
        return 1
    return 4 if sb < 12.5 else 3 if sb < 13.5 else 2 if sb < 14.5 else 1


def star_level(vmag):
    if vmag is None:
        return 2
    return 4 if vmag < 5 else 3 if vmag < 7 else 2 if vmag < 9 else 1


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
        if ks & taken:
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

    # 1. The hand-checked targets. Names no file here places are looked up in
    # CDS Sesame, a few at a time, and kept in the cache.
    def local(e):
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
    hand = len(rows)

    # 2. OpenNGC galaxies and clusters.
    for row in ngc:
        maj = num(row["MajAx"])
        if maj is None or maj < MIN_SIZE or not row["RA"]:
            continue
        t = row["Type"]
        if t in GAL_TYPES:
            kind = "gal"
        elif t == "GCl":
            kind = "gc"
        elif t in ("OCl", "*Ass"):
            kind = "oc"
        else:
            continue
        mnr = num(row["MinAx"]) or maj
        vmag = num(row["V-Mag"]) or num(row["B-Mag"])
        if kind == "gal":
            bb = galaxy_level(num(row["SurfBr"]), vmag, (maj * mnr) ** 0.5)
            g = [1 if bb >= 3 else 0, 0, 0, bb]
        else:
            if vmag is None or vmag > 10:
                continue  # faint clusters don't make good pictures
            g = [0, 0, 0, star_level(vmag)]
        nm = ngc_names(row)
        push(nm[0], viz_deg(row["RA"], True), viz_deg(row["Dec"], False), maj, mnr, kind, g, nm, near_check=True)

    # 3. The wider nebula catalogues, with their own brightness classes.
    for r in viz.rows(viz.fetch("VII/20", ["Sh2", "Diam", "Bright"])):
        d = num(r.get("Diam"))
        if not d or d < MIN_SIZE:
            continue
        b = int(num(r.get("Bright")) or 1)  # 1 faint .. 3 bright
        ha = {1: 1, 2: 2, 3: 3}.get(b, 1)
        ra, dec = viz.SH2_FIX.get(r["Sh2"].strip(), (float(r["_RAJ2000"]), float(r["_DEJ2000"])))
        push(f"Sh2-{r['Sh2']}", ra, dec, d, d, "hii", [ha, None, None, 1], [f"Sh2-{r['Sh2']}"], near_check=True)
    for r in viz.rows(viz.fetch("VII/9", ["Seq", "Diam1", "Bright"])):
        d = num(r.get("Diam1"))
        b = int(num(r.get("Bright")) or 6)  # 1 brightest .. 6 faintest
        if not d or d < MIN_SIZE or b > 3:
            continue
        lv = {1: 3, 2: 2, 3: 1}[b]
        # Lynds judged brightness on photographic plates: glowing gas or dust lit
        # by stars, so Hα is held a step lower and never above "clear".
        push(f"LBN {r['Seq']}", float(r["_RAJ2000"]), float(r["_DEJ2000"]), d, d, "neb", [min(2, lv), None, None, lv], [f"LBN {r['Seq']}"], near_check=True)
    for r in viz.rows(viz.fetch("VII/7A", ["LDN", "Area", "Opacity"])):
        area = num(r.get("Area"))
        op = int(num(r.get("Opacity")) or 0)  # 6 darkest
        if not area or op < 5:
            continue
        d = 2 * math.sqrt(area / math.pi) * 60
        if d < MIN_SIZE * 2:
            continue
        push(f"LDN {r['LDN']}", float(r["_RAJ2000"]), float(r["_DEJ2000"]), d, d, "dark", [0, 0, 0, op - 3], [f"LDN {r['LDN']}"], near_check=True)
    for n, ra, dec, size in nebulae["b"]:
        if size and size >= MIN_SIZE:
            push(f"B {n}", ra, dec, size, size, "dark", [0, 0, 0, 2], [f"B {n}", f"Barnard {n}"], near_check=True)
    for n, ra, dec, size in nebulae["vdb"]:
        if size and size >= MIN_SIZE:
            push(f"vdB {n}", ra, dec, size, size, "rn", [0, 0, 0, 2], [f"vdB {n}"], near_check=True)

    rows = apply_checked(rows)
    OUT.write_text(json.dumps({
        "about": "Targets for Suggest a target (tools/build_suggest.py).",
        "source": "data/gases.json (the project's own), OpenNGC by Mattia Verga (CC BY-SA 4.0), VizieR (CDS): "
                  "Sharpless 1959, Lynds 1965 (LBN), Lynds 1962 (LDN); positions also from CDS Sesame",
        "format": "[name, common name or '', RA J2000 deg, Dec J2000 deg, major arcmin, minor arcmin, kind, "
                  "Ha, OIII, SII, broadband (level 0-4 or null if not known), familiarity (2 classic, 1 NGC/IC, 0 less known)]",
        "targets": rows,
    }, separators=(",", ":"), ensure_ascii=False))
    print(f"{len(rows)} targets ({hand} hand-checked), {OUT.stat().st_size // 1024} KB")
    if missing:
        print(f"no position for {len(missing)}: {', '.join(missing[:30])}")


def apply_checked(rows):
    if not CHECKED.exists():
        return rows
    fix = {}
    for line in CHECKED.read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        f = line.split("\t")
        fix[f[0].strip()] = f[1:]
    out, used = [], set()
    for row in rows:
        f = fix.get(row[0])
        if f is None:
            out.append(row)
            continue
        used.add(row[0])
        if f[0] == "drop":
            continue
        row[6] = f[0]
        row[7:11] = [None if v[0] == "-" else int(v[0]) for v in f[1].split()]
        if len(f) > 3 and f[2] and f[3]:
            row[2], row[3] = round(float(f[2]), 4), round(float(f[3]), 4)
        out.append(row)
    unused = sorted(set(fix) - used)
    if unused:
        print(f"suggest-checked.tsv: {len(unused)} names not in the list: {', '.join(unused[:20])}")
    return out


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

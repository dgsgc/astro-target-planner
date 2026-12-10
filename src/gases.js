// What an object glows in (Hα, OIII, SII, broadband), how sure that is, and
// which filters suit it on a rig.
//
// Three sources, best first:
//   1. data/gases.json: popular targets checked by hand (tools/build_gases.py).
//   2. The all-sky Hα survey (Finkbeiner 2003, served by CDS as a sky survey):
//      a measured Hα level for emission nebulae at least 10′ across.
//   3. Rules by type: what that kind of object nearly always shows.
// Where none of them knows (OIII and SII in most faint HII regions), it says so.

import { squash } from './search.js';

export const GASES = [
  { key: 'ha', label: 'Hα' },
  { key: 'o3', label: 'OIII' },
  { key: 's2', label: 'SII' },
  { key: 'bb', label: 'Broadband' },
];
export const SURE_TEXT = { k: 'Known', m: 'Measured', t: 'From type', u: 'Not known' };
const LEVEL_WORD = ['None', 'Faint', 'Clear', 'Bright', 'Very bright'];

// ---- the hand-checked list ----------------------------------------------------

/** Keys a name is found by: squashed, and "Caldwell 20" also as "C 20". */
export function nameKeys(name) {
  const k = squash(name);
  const out = [k];
  const m = /^caldwell(\d+)$/.exec(k);
  if (m) out.push(`c${m[1]}`);
  const c = /^c0*(\d+)$/.exec(k);
  if (c) out.push(`caldwell${c[1]}`);
  return out;
}

/** An index of data/gases.json's objects by every name they go by. */
export function gasIndex(data) {
  const index = new Map();
  for (const e of data?.objects ?? []) {
    for (const n of [e.n, ...(e.a ?? [])]) for (const k of nameKeys(n)) if (k && !index.has(k)) index.set(k, e);
  }
  return index;
}

let gasData = null;
/** data/gases.json with its index, loaded once. */
export function loadGases(base = import.meta.url) {
  gasData ??= fetch(new URL('../data/gases.json', base)).then((r) => (r.ok ? r.json() : null))
    .then((d) => ({ data: d, index: gasIndex(d) })).catch(() => ({ data: null, index: new Map() }));
  return gasData;
}

/** The hand-checked entry for the first of these names that has one, or null. */
export function findEntry(index, names = []) {
  for (const n of names.filter(Boolean)) {
    for (const k of nameKeys(n)) { const e = index.get(k); if (e) return e; }
  }
  return null;
}

// ---- kinds of object ----------------------------------------------------------

/** The planner's type text ("Emission nebula (HII region)", "Spiral galaxy (SA(s)b)"…) as a kind. */
export function kindOf(type) {
  const t = String(type || '').toLowerCase();
  if (!t) return null;
  if (/galax|quasar/.test(t)) return 'gal';
  if (/planetary/.test(t)) return 'pn';
  if (/supernova/.test(t)) return 'snr';
  if (/wolf-rayet/.test(t)) return 'wr';
  if (/reflection/.test(t)) return 'rn';
  if (/dark|molecular/.test(t)) return 'dark';
  if (/globular/.test(t)) return 'gc';
  if (/cluster|association|star$|double star/.test(t)) return 'oc';
  if (/emission|hii|bright nebula|star-forming|nebula/.test(t)) return 'hii';
  return null;
}

// What each kind nearly always shows: [level, sure] for Hα, OIII, SII, broadband.
// Broadband-only kinds are sure (k): no gas glows in them. Emission kinds are
// "from type" (t), and an HII region's OIII and SII are not known (u).
const BY_KIND = {
  gal: [[1, 't'], [0, 't'], [0, 't'], [4, 'k']],
  oc: [[0, 'k'], [0, 'k'], [0, 'k'], [4, 'k']],
  gc: [[0, 'k'], [0, 'k'], [0, 'k'], [4, 'k']],
  rn: [[0, 't'], [0, 't'], [0, 't'], [3, 't']],
  dark: [[0, 'k'], [0, 'k'], [0, 'k'], [2, 'k']],
  pn: [[3, 't'], [4, 't'], [1, 't'], [1, 't']],
  snr: [[3, 't'], [2, 't'], [3, 't'], [0, 't']],
  wr: [[3, 't'], [3, 't'], [1, 't'], [0, 't']],
  hii: [[3, 't'], [null, 'u'], [null, 'u'], [1, 't']],
  mix: [[2, 't'], [null, 'u'], [null, 'u'], [3, 't']],
};

const KIND_NOTES = {
  gal: { ha: 'Star-forming knots in the arms, if any.', bb: 'Starlight: every colour counts.' },
  oc: { bb: 'Stars only: nothing glows here.' },
  gc: { bb: 'Stars only: nothing glows here.' },
  rn: { bb: 'Starlight reflected by dust, usually blue.' },
  dark: { bb: 'Dust seen against the stars and glow behind it: broadband or L, long hours.' },
  pn: { o3: 'Planetary nebulae nearly always glow strongly in OIII.', s2: 'Usually faint in planetaries.' },
  snr: { s2: 'Supernova remnants nearly always show strong SII.', o3: 'Often in filaments, sometimes strong.' },
  wr: { o3: 'Bubbles round hot stars usually show OIII.' },
  hii: { o3: 'Not known. HII regions lit by hot O stars show it; those lit by cooler stars often don’t.', s2: 'Not known. HII regions usually have some, most along their edges.' },
  mix: { o3: 'Not known.', s2: 'Not known.' },
};

// ---- the Hα survey -------------------------------------------------------------

/** Hα level 0-4 from the survey's brightness in rayleighs. */
export function haLevel(rayleighs) {
  if (!(rayleighs >= 0)) return null;
  return rayleighs >= 150 ? 4 : rayleighs >= 50 ? 3 : rayleighs >= 15 ? 2 : rayleighs >= 5 ? 1 : 0;
}

/** The middle value of a small FITS image (a 32-bit float array), or null. */
export function fitsMedian(buf) {
  const bytes = new Uint8Array(buf);
  const text = (i) => String.fromCharCode(...bytes.subarray(i, i + 80));
  let end = -1;
  const cards = {};
  for (let i = 0; i + 80 <= bytes.length; i += 80) {
    const c = text(i);
    if (c.startsWith('END ') || c.trim() === 'END') { end = i; break; }
    if (c[8] === '=') cards[c.slice(0, 8).trim()] = c.slice(10).split('/')[0].trim();
  }
  if (end < 0 || cards.BITPIX !== '-32') return null;
  const start = Math.ceil((end + 80) / 2880) * 2880;
  const n = Number(cards.NAXIS1) * Number(cards.NAXIS2);
  if (!(n > 0) || start + n * 4 > bytes.length) return null;
  const view = new DataView(buf, start, n * 4);
  const vals = [];
  for (let i = 0; i < n; i++) { const v = view.getFloat32(i * 4, false); if (Number.isFinite(v)) vals.push(v); }
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  return vals[vals.length >> 1];
}

const HA_SURVEY = 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FFinkbeiner&width=9&height=9&fov=0.3&projection=TAN&format=fits';
const haCache = new Map();
/** The survey's Hα brightness (rayleighs) at ra, dec, or null if it can't be had. */
export function surveyHa(ra, dec) {
  const key = `${ra.toFixed(2)},${dec.toFixed(2)}`;
  if (!haCache.has(key)) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    haCache.set(key, fetch(`${HA_SURVEY}&ra=${ra.toFixed(4)}&dec=${dec.toFixed(4)}`, { signal: ctl.signal })
      .then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? fitsMedian(b) : null))
      .catch(() => null).finally(() => clearTimeout(timer)));
  }
  return haCache.get(key);
}

// ---- the profile ---------------------------------------------------------------

/**
 * What it glows in: { kind, rows: [{ key, label, level, sure, note }], tip, size, from }.
 * `entry` is the hand-checked one (or null), `type` the planner's type text,
 * `rayleighs` the survey's Hα (or null), `size` the major axis in arcminutes.
 */
export function gasProfile({ entry = null, type = null, rayleighs = null, size = null } = {}) {
  const kind = entry?.k ?? kindOf(type);
  if (!kind) return null;
  const base = entry ? entry.g : BY_KIND[kind] ?? BY_KIND.hii;
  const notes = { ...(entry ? {} : KIND_NOTES[kind] ?? {}), ...(entry?.t ?? {}) };
  const rows = GASES.map((g, i) => {
    let [level, sure] = base[i];
    let note = notes[g.key] ?? null;
    // The survey: Hα of emission nebulae not checked by hand, big enough for its 6′ detail.
    const measurable = ['hii', 'mix', 'snr', 'wr'].includes(kind) && (size == null || size >= 10);
    if (g.key === 'ha' && sure !== 'k' && measurable && rayleighs != null) {
      level = haLevel(rayleighs);
      sure = 'm';
      note = `The Hα survey reads about ${Math.round(rayleighs)} rayleighs here: ${['too faint to show', 'faint', 'clear', 'bright', 'very bright'][level]}.`;
    }
    return { key: g.key, label: g.label, level, sure, note: note ?? (level == null ? 'Not known.' : null), word: level == null ? 'Not known' : LEVEL_WORD[level] };
  });
  return { kind, rows, tip: entry?.t?.tip ?? null, size: entry?.s ?? null, from: entry ? 'list' : 'type' };
}

// ---- filter advice ----------------------------------------------------------------

/**
 * Filter sets for a profile on a rig: [{ set, sub, why, rank }] where rank is
 * 'best', 'ok', 'avoid' or 'missing' (a colour-camera filter the rig doesn't
 * have). `rig` = { mono, duo, so } (duo: a Hα + OIII dual-band; so: SII + OIII).
 * `moon` is the shown night's Moon, 0-1 lit, or null.
 */
export function filterAdvice(profile, { mono = true, duo = false, so = false } = {}, moon = null) {
  if (!profile) return [];
  const L = Object.fromEntries(profile.rows.map((r) => [r.key, r.level]));
  const ha = L.ha ?? 0, bb = L.bb ?? 0;
  const o3 = L.o3, s2 = L.s2;
  const known = (x) => x != null;
  const emission = Math.max(ha, o3 ?? 0, s2 ?? 0) >= 2;
  const bright = moon != null && moon >= 0.6;
  const out = [];
  const add = (rank, set, sub, why) => out.push({ rank, set, sub, why });

  if (!emission) {
    // Starlight: galaxies, clusters, reflection and dark nebulae.
    add('best', mono ? 'LRGB' : 'No filter', mono ? 'or RGB' : 'or a UV/IR cut', 'It’s starlight: every colour counts.');
    if (ha >= 1 && profile.kind === 'gal') {
      add('ok', mono ? 'Add Hα' : 'Dual-band', mono ? 'blended into red' : 'as an extra layer', 'Brings out the pink star-forming knots. Optional.');
    } else if (ha === 0 && (o3 ?? 0) === 0) {
      add('avoid', mono ? 'Narrowband' : 'Any dual-band', '', 'Leave it out: it blocks this light and shows only the stars.');
    }
    if (bright) out[0].why += ' Best on a moonless night: moonlight washes out broadband.';
    return out;
  }

  if (mono) {
    if (!known(o3) && !known(s2)) {
      add('best', 'Hα first', '', 'The sure part. Start here; it may be all there is.');
      add('ok', 'Test OIII and SII', '10 frames each', 'Before planning hours: stack each and look. If one shows, a bicolour or SHO picture is worth it.');
    } else {
      const O = o3 ?? 0, S = s2 ?? 0;
      if (O >= 2 && S >= 2) {
        add('best', 'SHO', 'Hα · OIII · SII', 'All three gases show.');
        add('ok', 'HOO', 'Hα · OIII', 'Natural red and teal; skips SII.');
      } else if (O >= 2) {
        add('best', 'HOO', 'Hα · OIII', S >= 1 ? 'SII is faint: it adds little.' : 'Hα and OIII carry it.');
        if (S >= 1) add('ok', 'SHO', 'Hα · OIII · SII', 'Possible, with plenty of SII time.');
      } else if (S >= 2) {
        add('best', 'Hα + SII', 'or SHO', O >= 1 ? 'OIII is faint: give it long hours or leave it out.' : 'Little or no OIII.');
        add('ok', 'Hα + RGB', '', 'Hα blended into a colour picture.');
      } else {
        add('best', ha >= 2 ? 'Hα' : 'Hα, long', 'with RGB stars', 'Hα is the signal here.');
      }
      if (!known(o3) || !known(s2)) add('ok', `Test ${!known(o3) ? 'OIII' : 'SII'}`, '10 frames', 'Not known for this one: a short test shows if it’s worth hours.');
    }
    if (bb >= 2 && !bright) add('ok', 'RGB', 'or LRGB', 'Bright enough for colour without filters too.');
  } else {
    const O = o3 ?? 0;
    const pair = ha >= 2 || O >= 2;
    if (pair) add(duo ? 'best' : 'missing', 'Hα + OIII dual-band', duo ? 'you have this' : 'not on this rig', `${duo ? '' : 'Would suit it: '}${O >= 2 ? 'both gases show: a red and teal picture.' : known(o3) ? 'mostly Hα; little OIII.' : 'catches the Hα; OIII not known.'}`);
    if ((s2 ?? 0) >= 2) add(so ? 'ok' : 'missing', 'SII + OIII dual-band', so ? 'you have this' : 'not on this rig', 'With the Hα + OIII one, gives a Hubble-style (SHO) picture from a colour camera.');
    if (bb >= 2) add(bright ? 'avoid' : 'ok', 'No filter', bright ? 'not tonight' : '', bright ? 'The Moon washes it out. Keep broadband for a dark night.' : 'Bright enough for a colour picture without a filter.');
    else add(bright ? 'avoid' : 'ok', 'No filter', bright ? 'not tonight' : 'dark sites only', bright ? 'The Moon washes it out.' : 'Faint without a filter.');
    if (!out.some((a) => a.rank === 'best')) {
      const first = out.find((a) => a.rank === 'ok');
      if (first) first.rank = 'best';
    }
  }
  if (bright) {
    const b = out.find((a) => a.rank === 'best');
    if (b && /Hα|dual-band|HOO|SHO/.test(b.set)) b.why += ' Narrow filters cope with moonlight: Hα best, OIII less well.';
  }
  return out;
}

// What an object glows in (Hα, OIII, SII, broadband), how sure that is, and
// which filters suit it on a rig.
//
// Sources, best first:
//   1. data/gases.json: popular targets checked by hand (tools/build_gases.py).
//   2. The Northern Sky Narrowband Survey (Stefan Ziegenbalg, CC BY-NC-SA,
//      mirrored by CDS): Hα, OIII and SII measured for nebulae at least 3′
//      across, north of about −17°. Read in the browser, never stored here.
//   3. The all-sky Hα survey (Finkbeiner 2003): Hα for nebulae at least 10′
//      across, where the narrowband survey doesn't reach.
//   4. Predictions: OIII from the hottest star lighting the nebula
//      (data/hotstars.json) and its Hα; SII from its Hα. For where the
//      narrowband survey doesn't reach. Checked against it in the north by
//      tools/check_gases.py: OIII and SII exactly right nearly 2 times in 3,
//      within a level more than 9 times in 10.
//   5. Rules by type: what that kind of object nearly always shows.
// Where none of them knows, it says so.

import { squash } from './search.js';

export const GASES = [
  { key: 'ha', label: 'Hα' },
  { key: 'o3', label: 'OIII' },
  { key: 's2', label: 'SII' },
  { key: 'bb', label: 'Broadband' },
];
export const SURE_TEXT = { k: 'Known', m: 'Measured', p: 'Predicted', t: 'From type', u: 'Not known' };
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
  gasData ??= fetch(new URL('../data/gases.json', base), { priority: 'low' }).then((r) => (r.ok ? r.json() : null))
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

/** A small FITS image (32-bit floats): { w, h, data } with rows from the bottom up, as FITS keeps them; or null. */
export function fitsImage(buf) {
  const bytes = new Uint8Array(buf);
  const cards = {};
  let end = -1;
  for (let i = 0; i + 80 <= bytes.length; i += 80) {
    const c = String.fromCharCode(...bytes.subarray(i, i + 80));
    if (c.startsWith('END ') || c.trim() === 'END') { end = i; break; }
    if (c[8] === '=') cards[c.slice(0, 8).trim()] = c.slice(10).split('/')[0].trim();
  }
  if (end < 0 || cards.BITPIX !== '-32') return null;
  const w = Number(cards.NAXIS1), h = Number(cards.NAXIS2);
  const start = Math.ceil((end + 80) / 2880) * 2880;
  if (!(w > 0 && h > 0) || start + w * h * 4 > bytes.length) return null;
  const view = new DataView(buf, start, w * h * 4);
  const data = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) data[i] = view.getFloat32(i * 4, false);
  return { w, h, data };
}

/**
 * Grey levels 0-255 for a gas picture (rows top down), and the brightness
 * taken as white: { shades, top }. Stretched to its own brightest parts, but
 * white is never less than `floor` rayleighs, so a gas that's faint
 * everywhere stays dark. (OIII and SII pass half the Hα picture's white as
 * the floor: a gas much weaker than Hα looks weak.)
 */
export function lineShades({ w, h, data: raw }, floor = 30) {
  // A 3 × 3 median first: the survey leaves small dark holes where it took stars out.
  const data = new Float32Array(w * h);
  const near = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      near.length = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy, xx = x + dx;
          if (yy >= 0 && yy < h && xx >= 0 && xx < w && Number.isFinite(raw[yy * w + xx])) near.push(raw[yy * w + xx]);
        }
      }
      near.sort((a, b) => a - b);
      data[y * w + x] = near.length ? near[near.length >> 1] : NaN;
    }
  }
  const vals = Array.from(data).filter(Number.isFinite).sort((a, b) => a - b);
  if (vals.length < 10) return null;
  const lo = vals[Math.floor(vals.length * 0.01)];
  const hi = Math.max(vals[Math.floor(vals.length * 0.995)], lo + floor);
  const k = 4, top = Math.asinh(k);
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = data[(h - 1 - y) * w + x];
      const t = Number.isFinite(v) ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 0;
      out[y * w + x] = Math.round((Math.asinh(t * k) / top) * 255);
    }
  }
  return { shades: out, top: hi };
}

/** The values of a small FITS image (32-bit floats), sorted, without blanks; or null. */
export function fitsValues(buf) {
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
  return vals.sort((a, b) => a - b);
}

/** The middle value of a small FITS image, or null. */
export function fitsMedian(buf) {
  const v = fitsValues(buf);
  return v ? v[v.length >> 1] : null;
}

// ---- the narrowband survey -------------------------------------------------------

// Levels from the narrowband survey's rayleighs, the same steps for every gas:
// fitted to the hand-checked list (tools/build_gases.py notes how).
export const LINE_STEPS = [6, 30, 80, 300];
export const lineLevel = (r) => (Number.isFinite(r) ? LINE_STEPS.filter((t) => r >= t).length : null);
/** Which value of the sorted readings stands for the object: the brighter quarter's start, or the brightest 5 % for big ones (thin filaments). */
export const lineFigure = (sorted, size) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * (size >= 90 ? 0.95 : 0.75)))];
/** The box read round an object, in degrees. */
export const lineBox = (size) => Math.max(0.08, Math.min(2.5, ((size ?? 10) / 60) * 0.8));

const NSNS = 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?width=96&height=96&projection=TAN&format=fits';
const LINE_HIPS = { ha: 'simg.de/P/NSNS/DR0_2/halpha', o3: 'simg.de/P/NSNS/DR0_2/oiii', s2: 'simg.de/P/NSNS/DR0_2/sii' };
const lineCache = new Map();
/**
 * The narrowband survey's Hα, OIII and SII (rayleighs) over an object of this
 * size (arcminutes): { ha, o3, s2 }, each null where the survey has nothing.
 * Null altogether if it can't be reached.
 */
export function surveyLines(ra, dec, size) {
  const box = lineBox(size);
  const key = `${ra.toFixed(3)},${dec.toFixed(3)},${box.toFixed(3)}`;
  if (!lineCache.has(key)) {
    const one = (hips) => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      return fetch(`${NSNS}&hips=${encodeURIComponent(hips)}&fov=${box.toFixed(4)}&ra=${ra.toFixed(5)}&dec=${dec.toFixed(5)}`, { signal: ctl.signal, priority: 'low' })
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((b) => { const v = fitsValues(b); return v && v.length > 100 ? lineFigure(v, size ?? 10) : null; })
        .finally(() => clearTimeout(timer));
    };
    lineCache.set(key, Promise.all(Object.values(LINE_HIPS).map(one))
      .then(([ha, o3, s2]) => ({ ha, o3, s2 })).catch(() => { lineCache.delete(key); return null; }));
  }
  return lineCache.get(key);
}

/** True if the narrowband survey can say something useful about this kind and size of object. */
export const lineMeasurable = (kind, size) => ['hii', 'mix', 'snr', 'wr'].includes(kind) && (size == null || size >= 3);

const HA_SURVEY = 'https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FFinkbeiner&width=9&height=9&fov=0.3&projection=TAN&format=fits';
const haCache = new Map();
/** The survey's Hα brightness (rayleighs) at ra, dec, or null if it can't be had. */
export function surveyHa(ra, dec) {
  const key = `${ra.toFixed(2)},${dec.toFixed(2)}`;
  if (!haCache.has(key)) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    haCache.set(key, fetch(`${HA_SURVEY}&ra=${ra.toFixed(4)}&dec=${dec.toFixed(4)}`, { signal: ctl.signal, priority: 'low' })
      .then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? fitsMedian(b) : null))
      .catch(() => null).finally(() => clearTimeout(timer)));
  }
  return haCache.get(key);
}

// ---- the star lighting it -----------------------------------------------------------

/** A spectral type as a number: Wolf-Rayet 2, O3 3 … O9.7 9.7, B0 10, B0.5 10.5; null for anything else. */
export function typeCode(sp) {
  const t = String(sp || '').trim().toUpperCase();
  if (/^W[NCOR]/.test(t)) return 2;
  let m = /^O[CN]?\s*(\d+(?:\.\d+)?)/.exec(t);
  if (m) return Math.min(Number(m[1]), 9.9);
  m = /^B[CN]?\s*(\d+(?:\.\d+)?)/.exec(t);
  return m ? 10 + Number(m[1]) : null;
}

let hotData = null;
/** data/hotstars.json's stars ([name, ra, dec, type], sorted by Dec), loaded once. */
export function loadHotStars(base = import.meta.url) {
  hotData ??= fetch(new URL('../data/hotstars.json', base), { priority: 'low' }).then((r) => (r.ok ? r.json() : null))
    .then((d) => d?.stars ?? []).catch(() => { hotData = null; return []; });
  return hotData;
}

const sepDeg = (ra1, de1, ra2, de2) => {
  const r = Math.PI / 180;
  const c = Math.sin(de1 * r) * Math.sin(de2 * r) + Math.cos(de1 * r) * Math.cos(de2 * r) * Math.cos((ra1 - ra2) * r);
  return Math.acos(Math.max(-1, Math.min(1, c))) / r;
};
/** The search radius for an object's lighting star, in degrees: half its size, 3′ to 60′. */
export const starRadius = (size) => Math.max(3, Math.min(60, (size ?? 10) / 2)) / 60;

/** The hottest of these stars within `radius` degrees of ra, dec: { name, type, code }, or null. */
export function hottestStar(stars, ra, dec, radius) {
  let lo = 0, hi = stars.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (stars[mid][2] < dec - radius) lo = mid + 1; else hi = mid; }
  let best = null;
  for (let i = lo; i < stars.length && stars[i][2] <= dec + radius; i++) {
    const [name, sra, sdec, type] = stars[i];
    const code = typeCode(type);
    if (code == null || (best && code >= best.code)) continue;
    if (sepDeg(ra, dec, sra, sdec) <= radius) best = { name, type, code };
  }
  return best;
}

/**
 * OIII and SII levels predicted from the hottest star (its code, or null if
 * none is listed) and the Hα level: [OIII, SII]. The steps were picked to
 * match the narrowband survey over about 300 northern nebulae.
 */
export function predictLines(code, ha) {
  if (ha == null) return [null, null];
  const hot = code != null && code < 9;      // O8.5 or hotter, or Wolf-Rayet
  const cool = code != null && !hot;          // O9 to B0.5
  const o3 = hot ? [0, 0, 1, 1, 2][ha] : cool ? (ha >= 4 ? 1 : 0) : [0, 0, 0, 1, 2][ha];
  const s2 = [0, 0, 1, 1, 2][ha];
  return [o3, s2];
}

// ---- the profile ---------------------------------------------------------------

/**
 * What it glows in: { kind, rows: [{ key, label, level, sure, note }], tip, size, from }.
 * `entry` is the hand-checked one (or null), `type` the planner's type text,
 * `rayleighs` the survey's Hα (or null), `size` the major axis in arcminutes.
 */
export function gasProfile({ entry = null, type = null, rayleighs = null, size = null, lines = null, lit = undefined } = {}) {
  const kind = entry?.k ?? kindOf(type);
  if (!kind) return null;
  const base = entry ? entry.g : BY_KIND[kind] ?? BY_KIND.hii;
  const notes = { ...(entry ? {} : KIND_NOTES[kind] ?? {}), ...(entry?.t ?? {}) };
  const said = ['too faint to show', 'faint', 'clear', 'bright', 'very bright'];
  const rows = [];
  for (const [i, g] of GASES.entries()) {
    let [level, sure] = base[i];
    let note = notes[g.key] ?? null;
    const r = lines?.[g.key];
    if (sure !== 'k' && r != null && lineMeasurable(kind, size)) {
      // The narrowband survey, for anything not checked by hand.
      level = lineLevel(r);
      sure = 'm';
      note = `The narrowband survey reads about ${Math.round(Math.max(0, r))} rayleighs: ${said[level]}.`;
    } else if (g.key === 'ha' && sure !== 'k' && ['hii', 'mix', 'snr', 'wr'].includes(kind) && (size == null || size >= 10) && rayleighs != null) {
      // The coarser all-sky Hα survey, where the narrowband one doesn't reach.
      level = haLevel(rayleighs);
      sure = 'm';
      note = `The Hα survey reads about ${Math.round(rayleighs)} rayleighs here: ${said[level]}.`;
    } else if (sure !== 'k' && lit !== undefined && ['hii', 'mix'].includes(kind) && (g.key === 'o3' || g.key === 's2')) {
      // Predicted from the star lighting it (lit: the hottest star, or null if none is listed) and the Hα.
      const ha = rows[0]?.level;
      const [o3, s2] = predictLines(lit?.code ?? null, ha);
      if ((g.key === 'o3' ? o3 : s2) != null) {
        level = g.key === 'o3' ? o3 : s2;
        sure = 'p';
        note = g.key === 'o3' ? o3Reason(lit, o3) : 'Predicted from its Hα: HII regions usually show SII at a tenth to a quarter of their Hα, strongest along the edges.';
      }
    }
    rows.push({ key: g.key, label: g.label, level, sure, note: note ?? (level == null ? 'Not known.' : null), word: level == null ? 'Not known' : LEVEL_WORD[level] });
  }
  return { kind, rows, tip: entry?.t?.tip ?? null, size: entry?.s ?? null, from: entry ? 'list' : 'type', star: lit ?? null };
}

/** Why OIII is predicted as it is, from the hottest star inside (or null). */
function o3Reason(lit, level) {
  if (!lit) {
    return level >= 2
      ? 'Predicted from its bright Hα: nebulae this bright usually have some OIII, though no hot O star is listed inside it. A short test shows for sure.'
      : 'Predicted: no hot O star is listed inside it, so probably little OIII. A short test shows for sure.';
  }
  const star = `${lit.name} (${lit.type})`;
  if (lit.code <= 2) return `Predicted: lit by the Wolf-Rayet star ${star}, hot enough for OIII.`;
  if (lit.code < 9) return `Predicted: lit by ${star}, an O star hot enough for OIII.`;
  if (lit.code < 10) return `Predicted: its hottest star, ${star}, is a cooler O star: OIII is usually faint, near the star.`;
  return `Predicted: its hottest star, ${star}, is too cool for much OIII.`;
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

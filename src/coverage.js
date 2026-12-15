// What I've imaged: every field you've shot, with its hours per filter, from
// the headers of your light frames (read in the browser) or from a field list
// that Astro Session Downloader writes. Both give the same shape:
//
//   { format: 'atp-coverage', version: 1, made, source, fields: [ {
//       rig, target, camera, telescope, focal_mm,
//       ra, dec, angle (east of north, null if not known), asiair_angle (ROTATOR, optional),
//       w, h (degrees), solved,
//       nights: { 'YYYY-MM-DD': { Ha: [subs, seconds], ... } } } ] }
//
// "Night" is the local date the night began, worked out from the site's
// longitude (or the Sun's time at Greenwich when there isn't one).

import { wcsFromHeader, pixelToSky, wcsFootprint } from './fits.js';
import { bearing, separation, asiairToPa, parseRa, parseDec } from './mosaic.js';

const num = (v) => (typeof v === 'number' ? v : Number.parseFloat(v));
const str = (v) => (v == null ? '' : String(v).trim());

const FILTER_WORDS = [
  ['Ha', /^(ha|h-?alpha|hα|h)$/i], ['OIII', /^(oiii|o3|o)$/i], ['SII', /^(sii|s2|s)$/i],
  ['L', /^(l|lum|luminance)$/i], ['R', /^(r|red)$/i], ['G', /^(g|green)$/i], ['B', /^(b|blue)$/i],
];

/** A filter name in the planner's own words (Ha, OIII, SII, L, R, G, B), or as given. */
export function filterName(f) {
  const s = str(f);
  if (!s) return '';
  for (const [name, re] of FILTER_WORDS) if (re.test(s)) return name;
  return s;
}

/**
 * What an ASIAIR-style file name says: Light_<target>_<exp>s_Bin1_<filter>_gain…_<date>…
 * { target, exposure, filter }, each possibly missing.
 */
export function fromFileName(name) {
  const base = str(name).replace(/\.[^.]+$/, '');
  const m = base.match(/^Light_(.+?)_(\d+(?:\.\d+)?)s(?:_|$)(.*)$/i);
  if (!m) return {};
  const target = m[1].replace(/^mosaic_/i, '');
  const rest = m[3].split('_');
  let filter = '';
  for (const part of rest) {
    if (/^(bin\d|gain\d+|\d{8}-\d{6}|-?\d+(\.\d+)?c|\d+deg|\d{4})$/i.test(part)) continue;
    const f = filterName(part);
    if (FILTER_WORDS.some(([n]) => n === f)) { filter = f; break; }
  }
  return { target, exposure: Number(m[2]), filter };
}

/** The local date a night began, from a UTC time and the site's longitude (east positive). */
export function nightOf(dateObs, lon = 0) {
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(dateObs) ? dateObs : `${dateObs}Z`);
  if (!Number.isFinite(t)) return null;
  // Local solar time, then back 12 hours, so everything from noon to noon is one night.
  const local = new Date(t + ((Number.isFinite(lon) ? lon : 0) / 15) * 3600e3 - 12 * 3600e3);
  return local.toISOString().slice(0, 10);
}

/**
 * One light frame from its FITS header cards (and file name): where it points,
 * how big it is, its filter, length and night. Null for anything that isn't a
 * light frame or has no position.
 */
export function subFromHeader(h, fileName = '') {
  const type = str(h.IMAGETYP || h.FRAME || h.FRAMETYP);
  const named = fromFileName(fileName);
  if (type ? !/light|object|science/i.test(type) : !/^light/i.test(fileName)) return null;
  const w = num(h.NAXIS1);
  const hh = num(h.NAXIS2);
  let ra = null, dec = null, angle = null, width = null, height = null, solved = false;
  const wcs = Number.isFinite(w) && Number.isFinite(hh) ? wcsFromHeader(h) : null;
  if (wcs) {
    const cx = (w + 1) / 2, cy = (hh + 1) / 2;
    const c = pixelToSky(wcs, cx, cy);
    const up = pixelToSky(wcs, cx, cy + hh / 4);
    const fp = wcsFootprint(wcs, w, hh);
    ({ ra, dec } = c);
    angle = bearing(c.ra, c.dec, up.ra, up.dec);
    width = fp.width; height = fp.height; solved = true;
  } else {
    ra = num(h.RA); dec = num(h.DEC);
    if (!Number.isFinite(ra) || !Number.isFinite(dec)) {
      ra = h.OBJCTRA != null ? parseRa(str(h.OBJCTRA).replace(/\s+/g, ':')) : null;
      dec = h.OBJCTDEC != null ? parseDec(str(h.OBJCTDEC).replace(/\s+/g, ':')) : null;
    }
    const focal = num(h.FOCALLEN);
    const pix = num(h.XPIXSZ);
    if (Number.isFinite(focal) && focal > 0 && Number.isFinite(pix) && Number.isFinite(w) && Number.isFinite(hh)) {
      // XPIXSZ already includes the binning (as the ASIAIR and N.I.N.A. write it).
      const scale = (pix / focal) * 206.265 / 3600;
      width = w * scale; height = hh * scale;
    }
    // The ASIAIR writes its camera angle; it's only a guide until a picture is solved.
    const rot = num(h.ROTATOR ?? h.ROTATANG);
    if (Number.isFinite(rot) && str(h.CREATOR).startsWith('ZWO')) angle = asiairToPa(rot);
  }
  if (!Number.isFinite(ra) || !Number.isFinite(dec)) return null;
  const exposure = num(h.EXPTIME ?? h.EXPOSURE);
  const filter = filterName(h.FILTER) || named.filter || (str(h.BAYERPAT) ? 'OSC' : '');
  return {
    target: str(h.OBJECT) || named.target || 'Unnamed',
    camera: str(h.INSTRUME),
    telescope: str(h.TELESCOP),
    creator: str(h.CREATOR),
    focal_mm: Number.isFinite(num(h.FOCALLEN)) ? num(h.FOCALLEN) : null,
    ra, dec, angle, w: width, h: height, solved,
    filter,
    seconds: Number.isFinite(exposure) ? exposure : (named.exposure || 0),
    dateObs: str(h['DATE-OBS']) || null,
    night: h['DATE-OBS'] ? nightOf(str(h['DATE-OBS']), num(h.SITELONG ?? h['SITE-LON'] ?? h.LONG)) : null,
  };
}

/** A name for the rig that took a frame: the capture device and camera, and the focal length. */
export function rigLabel(sub) {
  const cam = sub.camera.replace(/^ZWO\s+/i, '');
  const fl = sub.focal_mm ? `${Math.round(sub.focal_mm)} mm` : '';
  return [cam, fl].filter(Boolean).join(' · ') || sub.creator || 'Unknown rig';
}

const circMean = (angles) => {
  let s = 0, c = 0;
  for (const a of angles) { s += Math.sin((a * Math.PI) / 180); c += Math.cos((a * Math.PI) / 180); }
  return ((Math.atan2(s, c) * 180) / Math.PI + 360) % 360;
};

/**
 * Light frames grouped into fields: the same rig and target, pointing within a
 * tenth of the field of each other. Returns the coverage file's `fields`.
 */
export function fieldsFromSubs(subs) {
  const groups = [];
  // The same camera at focal lengths within 2% is one rig (headers say 573 one night, 574 the next).
  const rigs = [];
  const rigOf = (s) => {
    if (s.rig) return s.rig;
    let r = rigs.find((x) => x.camera === s.camera && x.creator === s.creator
      && (x.focal === s.focal_mm || (x.focal && s.focal_mm && Math.abs(x.focal - s.focal_mm) <= x.focal * 0.02)));
    if (!r) { r = { camera: s.camera, creator: s.creator, focal: s.focal_mm, label: rigLabel(s) }; rigs.push(r); }
    return r.label;
  };
  // The same frame kept in two folders (a copy in a work folder) counts once.
  const seen = new Set();
  for (const s of subs) {
    if (!s) continue;
    if (s.dateObs) {
      const key = `${s.dateObs}|${s.camera}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const rig = rigOf(s);
    const side = Math.min(s.w || 1, s.h || 1);
    const g = groups.find((x) => x.rig === rig && x.target === s.target && separation(x.ra, x.dec, s.ra, s.dec) < side * 0.1 + 1e-6);
    if (g) {
      g.subs.push(s);
    } else {
      groups.push({ rig, target: s.target, ra: s.ra, dec: s.dec, subs: [s] });
    }
  }
  return groups.map((g) => {
    const solved = g.subs.filter((s) => s.solved);
    const use = solved.length ? solved : g.subs;
    const mean = (k) => {
      const v = use.map((s) => s[k]).filter(Number.isFinite);
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    // RA averaged on the circle (a field across 0h).
    const ra = circMean(use.map((s) => s.ra));
    // A frame turned half round (after a meridian flip) covers the same sky, so angles are averaged modulo 180°.
    const angles = use.map((s) => s.angle).filter(Number.isFinite);
    const halfMean = (list) => (circMean(list.map((a) => (a * 2) % 360)) / 2);
    const nights = {};
    for (const s of g.subs) {
      const n = s.night || 'unknown';
      const f = s.filter || '';
      nights[n] ??= {};
      nights[n][f] ??= [0, 0];
      nights[n][f][0] += 1;
      nights[n][f][1] += s.seconds || 0;
    }
    const first = g.subs[0];
    return {
      rig: g.rig, target: g.target,
      camera: first.camera || null, telescope: first.telescope || null, focal_mm: first.focal_mm ?? null,
      ra: Math.round(ra * 1e5) / 1e5, dec: Math.round(mean('dec') * 1e5) / 1e5,
      angle: angles.length ? Math.round(halfMean(angles) * 10) / 10 : null,
      w: mean('w'), h: mean('h'), solved: solved.length > 0,
      nights,
    };
  });
}

/**
 * Fields of the same rig and target that are really one: a meridian flip turns
 * the frame half round, and a frame that wasn't plate-solved only knows where
 * the mount thought it was (often a fifth of a field out). Their nights are
 * added together; a solved field's outline wins.
 */
export function mergeFields(list) {
  const out = [];
  const sameAngle = (a, b) => a == null || b == null || Math.abs(((a - b) % 180 + 270) % 180 - 90) < 6;
  for (const f of [...list].sort((a, b) => Number(b.solved) - Number(a.solved))) {
    const side = Math.min(f.w || 1, f.h || 1);
    const g = out.find((x) => x.rig === f.rig && x.target === f.target && sameAngle(x.angle, f.angle)
      && separation(x.ra, x.dec, f.ra, f.dec) < side * (x.solved && f.solved ? 0.1 : 0.3) + 1e-6);
    if (!g) { out.push({ ...f, nights: structuredClone(f.nights) }); continue; }
    for (const [n, byF] of Object.entries(f.nights)) {
      g.nights[n] ??= {};
      for (const [k, [subs, s]] of Object.entries(byF)) {
        const have = g.nights[n][k] ?? [0, 0];
        g.nights[n][k] = [have[0] + subs, have[1] + s];
      }
    }
  }
  return out;
}

/** Checks a coverage file (from ASD or saved here) and returns its fields, or throws. */
export function parseCoverage(json) {
  const d = typeof json === 'string' ? JSON.parse(json) : json;
  if (!d || d.format !== 'atp-coverage' || !Array.isArray(d.fields)) throw new Error('This isn’t a field list from Astro Session Downloader (format atp-coverage).');
  // A field with no rig name is named after its camera and focal length (within 2% counts as the same).
  const rigs = [];
  const rigOf = (f) => {
    if (str(f.rig)) return str(f.rig);
    const focal = Number(f.focal_mm) || null;
    let r = rigs.find((x) => x.camera === str(f.camera) && (x.focal === focal || (x.focal && focal && Math.abs(x.focal - focal) <= x.focal * 0.02)));
    if (!r) { r = { camera: str(f.camera), focal, label: rigLabel({ camera: str(f.camera), focal_mm: focal, creator: '' }) }; rigs.push(r); }
    return r.label;
  };
  return mergeFields(d.fields.filter((f) => Number.isFinite(f?.ra) && Number.isFinite(f?.dec) && f.nights && typeof f.nights === 'object')
    .map((f) => ({
      ...f, rig: rigOf(f), target: str(f.target) || 'Unnamed',
      // An unsolved ASIAIR frame's own camera angle (ROTATOR), as the ASIAIR shows it, is a guide to the angle.
      angle: Number.isFinite(f.angle) ? f.angle : Number.isFinite(f.asiair_angle) ? asiairToPa(f.asiair_angle) : null,
      nights: Object.fromEntries(Object.entries(f.nights).map(([n, byF]) => [n, Object.fromEntries(Object.entries(byF || {}).map(([k, v]) => [filterName(k), v]))])),
    })));
}

/**
 * A field's totals under a filter: { seconds, subs, nights: [dates], byFilter: {f: seconds} }.
 * pick: { filters: Set|null, from: 'YYYY-MM-DD'|null, to: 'YYYY-MM-DD'|null }
 */
export function fieldTotals(field, pick = {}) {
  const out = { seconds: 0, subs: 0, nights: [], byFilter: {} };
  for (const [night, byF] of Object.entries(field.nights || {})) {
    if (pick.from && night < pick.from) continue;
    if (pick.to && night > pick.to) continue;
    let any = false;
    for (const [f, [n, s]] of Object.entries(byF)) {
      if (pick.filters && !pick.filters.has(f || 'None')) continue;
      out.seconds += s; out.subs += n; any = true;
      out.byFilter[f || 'None'] = (out.byFilter[f || 'None'] || 0) + s;
    }
    if (any) out.nights.push(night);
  }
  out.nights.sort();
  return out;
}

/** A mosaic's name without its panel part ("NGC 7000_1-2" or "NGC 7000 Panel 2" → "NGC 7000"), and the panel. */
export function panelOf(target) {
  const m = str(target).match(/^(.*?)(?:_(\d+-\d+)|\s+Panel\s+(\d+))$/i);
  return m ? { base: m[1], panel: m[2] || m[3] } : { base: str(target), panel: null };
}

/**
 * Fields that still need time: panels of a mosaic with less than three
 * quarters of the best panel's hours in some filter. Map(field → { filter: seconds short }).
 */
export function shortPanels(fields, totals) {
  const groups = new Map();
  for (const f of fields) {
    const { base, panel } = panelOf(f.target);
    if (!panel) continue;
    const key = `${f.rig}\n${base}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  const out = new Map();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const best = {};
    for (const f of list) for (const [k, s] of Object.entries(totals.get(f).byFilter)) best[k] = Math.max(best[k] || 0, s);
    for (const f of list) {
      const short = {};
      for (const [k, s] of Object.entries(best)) {
        const have = totals.get(f).byFilter[k] || 0;
        if (have < s * 0.75) short[k] = s - have;
      }
      if (Object.keys(short).length) out.set(f, short);
    }
  }
  return out;
}

export const hours = (s) => {
  const h = s / 3600;
  return h >= 10 ? `${Math.round(h)} h` : `${(Math.round(h * 10) / 10).toFixed(1)} h`;
};

/** Hours a finished picture's file name gives ("M31 100h", "NGC 7000 12.5 hours"), or null. */
export function hoursFromName(name) {
  const s = str(name).replace(/\.[a-z0-9]+$/i, '');
  const m = s.match(/(?:^|[\s_\-(])(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hours?)(?=$|[\s_\-).])/i);
  if (m) return Number(m[1]);
  // Stacking tools' names give the total in seconds: …_069x120sec_6480s_…
  const sec = s.match(/(?:^|[\s_\-(])(\d{3,})s(?=$|[\s_\-).])/i);
  return sec && Number(sec[1]) >= 600 ? Math.round(Number(sec[1]) / 360) / 10 : null;
}

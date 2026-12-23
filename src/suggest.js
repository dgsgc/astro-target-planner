// Suggest a target: picks a handful of targets from data/suggest.json that suit
// the rig (field, pixel scale), the filters, the kinds asked for, the sky, the
// time on offer and the night (or a month), and that aren't all the same
// classics. Plain functions, no page or Aladin, so they can be tested.

import { altAz, sunPosition, moonPosition, moonIllumination } from './sky.js';
import { floorAt } from './sky.js';
import { separation, toTangent } from './mosaic.js';
import { keepAway } from './planets.js';

// Row layout in data/suggest.json.
const NAME = 0, COMMON = 1, RA = 2, DEC = 3, MAJ = 4, MIN = 5, KIND = 6, HA = 7, O3 = 8, S2 = 9, BB = 10, TIER = 11;

export const KINDS = {
  emission: ['hii', 'mix', 'wr', 'neb'],
  galaxy: ['gal'],
  dark: ['dark'],
  reflection: ['rn', 'mix'],
  planetary: ['pn'],
  snr: ['snr'],
  cluster: ['oc', 'gc'],
};

/** Rows as objects. */
export function readTargets(data) {
  return (data?.targets ?? []).map((r) => ({
    name: r[NAME], common: r[COMMON] || '', ra: r[RA], dec: r[DEC], maj: r[MAJ], min: r[MIN] || r[MAJ],
    kind: r[KIND], g: [r[HA], r[O3], r[S2], r[BB]], tier: r[TIER],
  }));
}

/**
 * The dark part of one night at a site, sampled every `step` minutes from
 * `noon`: [{ time, moon: { ra, dec }, moonAlt }]. Astronomical dark, or
 * nautical when the sky never gets fully dark (a northern summer).
 */
export function darkSamples({ lat, lon, noon, step = 15 }) {
  const all = [];
  for (let m = 0; m <= 24 * 60; m += step) {
    const time = new Date(noon.getTime() + m * 60000);
    const sun = sunPosition(time);
    all.push({ time, sun: altAz(sun.ra, sun.dec, lat, lon, time).alt });
  }
  const limit = all.some((s) => s.sun < -18) ? -18 : -12;
  return all.filter((s) => s.sun < limit).map((s) => {
    const m = moonPosition(s.time);
    return { time: s.time, moon: m, moonAlt: altAz(m.ra, m.dec, lat, lon, s.time).alt };
  });
}

/**
 * One target over those samples: usable hours above the rig's lowest altitude
 * and horizon, the first and last usable times, the highest altitude, and the
 * Moon: the share of usable time it's up, and its closest distance then.
 */
export function targetNight(t, samples, { lat, lon, minAlt = 30, horizon = null, step = 15 }) {
  let n = 0, start = null, end = null, best = -90, moonUp = 0, moonSep = 180;
  for (const s of samples) {
    const { alt, az } = altAz(t.ra, t.dec, lat, lon, s.time);
    if (alt > best) best = alt;
    if (alt < floorAt({ az }, minAlt, horizon)) continue;
    n++;
    start ??= s.time;
    end = s.time;
    if (s.moonAlt > 0) {
      moonUp++;
      moonSep = Math.min(moonSep, separation(t.ra, t.dec, s.moon.ra, s.moon.dec));
    }
  }
  return { hours: (n * step) / 60, start, end, best, moonUpShare: n ? moonUp / n : 0, moonSep };
}

/**
 * How many frames of a rig (width × height, degrees) it takes to cover an
 * object (major × minor, arcminutes) with some margin and overlap, turning the
 * frame whichever way needs fewer: { across, down, panels, fill }.
 * `fill` is how much of one frame's width the object takes when it fits in one.
 */
export function framesFor(maj, min, w, h) {
  // As Fit to object (mosaic.js fitMosaic): 10% margin, 15% overlap, the frame lined up with the object.
  const a = (maj / 60) * 1.1;
  const b = (min / 60) * 1.1;
  const overlap = 0.15;
  const need = (size, f) => Math.max(1, Math.ceil((size / f - overlap) / (1 - overlap) - 1e-9));
  const way = (fw, fh) => {
    const across = need(a, fw);
    const down = need(b, fh);
    return { across, down, panels: across * down };
  };
  const p = way(w, h);
  const q = way(h, w);
  const best = q.panels < p.panels ? q : p;
  return { ...best, fill: Math.min(1, (maj / 60) / Math.max(w, h)) };
}

const lv = (x, unknown = 1) => (x == null ? unknown : x);

/**
 * How strongly a target shows with these filters, 0–4.
 *  rgb: broadband (one-shot colour or LRGB): starlight and dust; bright Hα still shows.
 *  duo: a dual-band filter on a colour camera: Hα and OIII.
 *  nb:  mono narrowband, Hα OIII SII.
 *  ha:  Hα only.
 */
export function signal(t, filters) {
  const [ha, o3, s2, bb] = t.g;
  const unknownBb = t.kind === 'hii' ? 1 : 2;
  switch (filters) {
    case 'duo': return Math.max(lv(ha), lv(o3, 0)) + (lv(ha) >= 2 && lv(o3, 0) >= 2 ? 0.5 : 0);
    case 'nb': return Math.min(4, Math.max(lv(ha), lv(o3, 0)) + 0.25 * (lv(o3, 0) >= 2) + 0.25 * (lv(s2, 0) >= 2));
    case 'ha': return lv(ha);
    default: return Math.max(lv(bb, unknownBb), lv(ha) - 1);
  }
}

// Usable signal needed for each sky: 1 city, 2 suburban, 3 rural, 4 dark site.
// Narrowband cuts through light pollution, so only broadband targets are held back.
function skyOk(t, filters, sky, sig) {
  if (filters !== 'rgb') return true;
  if (t.kind === 'dark') return sky >= 3 && (sky === 4 || sig >= 2);
  if (t.kind === 'gal' || t.kind === 'rn') return sig >= [0, 3, 2, 2, 1][sky];
  return true;
}

// Rough hours to a good picture: brighter targets need less; each panel needs its own.
export function hoursNeeded(sig, panels) {
  const per = sig >= 4 ? 4 : sig >= 3 ? 8 : sig >= 2 ? 14 : 24;
  return per * panels;
}

const BUDGET = { one: 6, few: 12, long: 30 };
const MAX_PANELS = { one: 1, small: 4, big: 30 };

/** Is a point inside a picture's outline ([[ra, dec] × 4], any order round)? */
export function insidePicture(ra, dec, corners) {
  if (!corners?.length) return false;
  const c0 = corners.reduce((a, [r, d]) => [a[0] + r / corners.length, a[1] + d / corners.length], [0, 0]);
  // The average of the corners' RA goes wrong across 0h: use the first corner's side.
  const ra0 = corners[0][0];
  const cra = ra0 + corners.reduce((s, [r]) => s + (((r - ra0 + 540) % 360) - 180), 0) / corners.length;
  const pts = corners.map(([r, d]) => toTangent(cra, c0[1], r, d));
  const p = toTangent(cra, c0[1], ra, dec);
  if (separation(cra, c0[1], ra, dec) > 60) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.eta > p.eta) !== (b.eta > p.eta) && p.xi < ((b.xi - a.xi) * (p.eta - a.eta)) / (b.eta - a.eta) + a.xi) inside = !inside;
  }
  return inside;
}

/**
 * Picks targets. `opts`:
 *  site { lat, lon, minAlt, horizon }, samples (darkSamples for the night),
 *  frame { w, h } degrees, scale ″/px,
 *  filters 'rgb' | 'duo' | 'nb' | 'ha', kinds [keys of KINDS] (empty: any),
 *  time 'one' | 'few' | 'long', size 'one' | 'small' | 'big',
 *  sky 1–4, familiar 'classic' | 'mix' | 'gems',
 *  pictures [corners…] to skip, skipNear [{ ra, dec }] (targets already in the list),
 *  moonKeep { distance, width } or null, tonight true (Moon counts) or false (a month).
 * Returns every target that passes, best first, each with its reasons:
 *  { t, score, night, frames, sig, need }.
 */
export function rankTargets(targets, opts) {
  const { site, samples, frame, scale = 2, filters = 'rgb', kinds = [], time = 'few', size = 'small', sky = 3,
    familiar = 'mix', pictures = [], skipNear = [], moonKeep = null, tonight = true } = opts;
  const step = samples.length > 1 ? (samples[1].time - samples[0].time) / 60000 : 15;
  const allowed = new Set(kinds.flatMap((k) => KINDS[k] ?? []));
  const minAlt = site.minAlt ?? 30;
  const nightHours = (samples.length * step) / 60;
  const moonMid = samples.length ? samples[Math.floor(samples.length / 2)].time : null;
  const illum = moonMid ? moonIllumination(moonMid) : 0;
  const keep = tonight && moonKeep && moonMid ? keepAway(moonMid, moonKeep) : 0;
  const out = [];
  for (const t of targets) {
    if (allowed.size && !allowed.has(t.kind)) continue;
    // Never high enough at this latitude: skip before working out the night.
    if (90 - Math.abs(site.lat - t.dec) < minAlt) continue;
    const sig = signal(t, filters);
    if (sig < 2) continue;
    if (!skyOk(t, filters, sky, sig)) continue;
    const frames = framesFor(t.maj, t.min, frame.w, frame.h);
    if (frames.panels > MAX_PANELS[size]) continue;
    // A few pixels across isn't a picture: at least about 120 px, and a tenth of the frame.
    if ((t.maj * 60) / scale < 120 || frames.fill < 0.08) continue;
    if (skipNear.some((p) => separation(p.ra, p.dec, t.ra, t.dec) < Math.max(0.2, t.maj / 120))) continue;
    if (pictures.some((c) => insidePicture(t.ra, t.dec, c))) continue;
    const night = targetNight(t, samples, { lat: site.lat, lon: site.lon, minAlt, horizon: site.horizon, step });
    if (night.hours < 1.5) continue;
    const need = hoursNeeded(sig, frames.panels);

    // Scores 0–1, weighted.
    const vis = Math.min(1, night.hours / Math.max(4, nightHours * 0.8));
    const strength = sig / 4;
    const fillScore = frames.panels > 1 ? 0.75 : Math.max(0, 1 - Math.abs(Math.log(frames.fill / 0.55)) / Math.log(6));
    const budget = BUDGET[time];
    const timeScore = need <= budget ? 1 : Math.max(0, 1 - Math.log(need / budget) / Math.log(4));
    let score = 0.3 * vis + 0.25 * strength + 0.2 * fillScore + 0.15 * timeScore;
    score += { classic: [-0.15, 0, 0.2], mix: [0, 0, 0.03], gems: [0.15, 0.05, -0.35] }[familiar][t.tier] ?? 0;
    // The Moon: up for much of the time, bright and close hurts broadband most.
    let moonNote = null;
    if (tonight && illum > 0.25 && night.moonUpShare > 0.3) {
      const close = keep ? night.moonSep < keep : night.moonSep < 45;
      const hurt = filters === 'rgb' ? 1 : filters === 'duo' ? 0.5 : 0.3;
      const oiii = filters !== 'rgb' && filters !== 'ha' && lv(t.g[1], 0) >= 2 && lv(t.g[0]) < 2 ? 0.3 : 0;
      const pen = illum * night.moonUpShare * (close ? 0.6 : 0.15) * (hurt + oiii);
      score -= pen;
      if (close) moonNote = 'close';
      // Right beside a bright Moon its glow swamps any filter.
      if (illum > 0.5 && night.moonSep < 25) score -= 0.5 * illum;
    }
    out.push({ t, score, night, frames, sig, need, moonNote, moonSep: night.moonSep });
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * The next `n` picks from a ranked list, spread out: none within a few degrees
 * (or a frame) of another pick, and at most two of a kind unless only one kind
 * was asked for. `shown` are names already shown (skipped).
 */
export function spreadPicks(ranked, { n = 6, frame = { w: 2, h: 1.5 }, oneKind = false, shown = new Set() } = {}) {
  const picks = [];
  const perKind = new Map();
  const gap = Math.max(3, frame.w);
  for (const r of ranked) {
    if (picks.length >= n) break;
    if (shown.has(r.t.name)) continue;
    if (!oneKind && (perKind.get(r.t.kind) ?? 0) >= 2) continue;
    if (picks.some((p) => separation(p.t.ra, p.t.dec, r.t.ra, r.t.dec) < gap)) continue;
    picks.push(r);
    perKind.set(r.t.kind, (perKind.get(r.t.kind) ?? 0) + 1);
  }
  // Not enough with the limits: fill up without them.
  for (const r of ranked) {
    if (picks.length >= n) break;
    if (!shown.has(r.t.name) && !picks.includes(r)) picks.push(r);
  }
  return picks;
}

const LEVEL = ['no', 'faint', 'clear', 'bright', 'very bright'];
const KIND_TEXT = {
  hii: 'Emission nebula', mix: 'Emission and reflection nebula', wr: 'Wolf-Rayet nebula', neb: 'Nebula',
  gal: 'Galaxy', dark: 'Dark nebula', rn: 'Reflection nebula', pn: 'Planetary nebula', snr: 'Supernova remnant',
  oc: 'Open cluster', gc: 'Globular cluster',
};
export const kindText = (k) => KIND_TEXT[k] ?? 'Object';

/** What it glows in, in words, for the filters picked: "Bright Hα, clear OIII". */
export function glowText(t, filters) {
  const [ha, o3, s2, bb] = t.g;
  if (filters === 'rgb') {
    if (t.kind === 'hii' && lv(ha) >= 3) return `${cap(LEVEL[ha])} Hα, shows red in colour`;
    return bb == null ? '' : `${cap(LEVEL[bb])} in broadband`;
  }
  const parts = [];
  if (ha != null && ha > 0) parts.push(`${LEVEL[ha]} Hα`);
  if (filters !== 'ha' && o3 != null && o3 > 0) parts.push(`${LEVEL[o3]} OIII`);
  if (filters === 'nb' && s2 != null && s2 > 0) parts.push(`${LEVEL[s2]} SII`);
  return cap(parts.join(', '));
}
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * The guessed sky (the Your sky answer: '1' city … '4' dark site) at a place,
 * from data/skyglow.json (rough, from NASA's night-lights map), or null.
 */
export function skyGuess(glow, lat, lon) {
  if (!glow?.rows || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const step = glow.step || 0.1;
  const r = Math.min(glow.rows.length - 1, Math.max(0, Math.floor((90 - lat) / step)));
  const col = Math.floor((((lon + 180) % 360 + 360) % 360) / step);
  const row = glow.rows[r];
  let cls = 0;
  if (row) {
    let at = 0;
    for (const [, v, n] of row.matchAll(/([A-D])([0-9a-z]+)/g)) {
      at += parseInt(n, 36);
      if (col < at) { cls = 'ABCD'.indexOf(v); break; }
    }
  }
  return String(4 - cls);
}

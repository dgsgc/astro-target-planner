// Extra things to show on the sky: a coordinate grid, constellation lines,
// borders and names, and one layer per object catalogue. Constellations,
// Messier, NGC, IC, Cederblad, RCW and supernova remnant data come from
// d3-celestial (BSD-3-Clause) on jsDelivr. The complete Sharpless, LBN, LDN,
// Barnard and van den Bergh catalogues ship with the planner (data/nebulae.json,
// made by tools/build_catalogues.py from VizieR), because d3-celestial's list
// misses many of them. Each is loaded the first time it's switched on, and
// none depends on the CDS servers. PGC galaxies (HyperLEDA) are too many to
// ship: they're looked up on VizieR for the part of the sky in view.

import { solarSystem, sunOnSky, litOutline, keepAway, skyCircle } from './planets.js';
import { daylightLayer } from './daylight.js';
import { raDecAt, toJ2000, fromJ2000, altAz } from './sky.js';
import { horizonAt } from './horizon.js';

const DATA = 'https://cdn.jsdelivr.net/npm/d3-celestial@0.7.35/data/';

// Deep-sky catalogues are too many to show over a wide view.
export const NGC_MAX_FOV = 20;
// PGC galaxies are looked up for the view, only once it's this narrow (degrees).
export const PGC_MAX_FOV = 1.5;
// SDSS galaxies: marks from this view width (degrees), to magnitude 19...
export const SDSS_MAX_FOV = 0.5;
// ...and labelled, to magnitude 20, from this one.
export const SDSS_LABEL_FOV = 0.25;

// group: 'sky' (drawn lines and names) or 'objects' (catalogues).
// d3: the catalogue prefix (or prefixes) in d3-celestial's list ("RCW 58").
// own: the key in data/nebulae.json, with how to write its names.
export const LAYERS = [
  { id: 'grid', short: 'Grid', label: 'Coordinate grid', group: 'sky', colour: '#8fb3ff' },
  { id: 'lines', short: 'Lines', label: 'Constellation lines', group: 'sky', colour: '#7fc8ff' },
  { id: 'borders', short: 'Borders', label: 'Constellation borders', group: 'sky', colour: '#d8a657' },
  { id: 'names', short: 'Names', label: 'Constellation names', group: 'sky', colour: '#a9c7e8' },
  { id: 'sun', short: 'Sun', label: 'The Sun at its size, with daylight and twilight over the rig’s site for the sky time: the glow fades after sunset until the sky is fully dark. An impression, not a measurement. Needs the rig’s latitude and longitude', group: 'solar', colour: '#ffe3a0' },
  { id: 'moon', short: 'Moon', label: 'The Moon at its size, with its lit part, for the sky time: now, or the time picked on the clock button at the top right of the sky', group: 'solar', colour: '#ffe3a0' },
  { id: 'planets', short: 'Planets', label: 'Mercury to Neptune, for the sky time: now, or the time picked on the clock button at the top right of the sky', group: 'solar', colour: '#ffe3a0' },
  { id: 'moonglow', short: 'Glow', label: 'A soft glow round the Moon, out to 40°, as strong as the Moon is bright', group: 'solar', colour: '#ffe3a0' },
  { id: 'moonkeep', short: 'Keep-away ring', label: 'A dashed ring at the distance to keep targets from the Moon (the classic moon-avoidance rule used by N.I.N.A.’s Target Scheduler and ACP), set below', group: 'solar', colour: '#ffe3a0' },
  { id: 'horizon', short: 'Horizon', label: 'The horizon from the rig’s site, with N, E, S and W, and the rig’s lowest altitude dashed. For the sky time (the clock button at the top right of the sky). Needs the rig’s latitude and longitude', group: 'sky', colour: '#8fdc8f', local: true },
  { id: 'meridian', short: 'Meridian', label: 'The meridian from the rig’s site: north to south through the overhead point, where targets are highest and mounts flip. Needs the rig’s latitude and longitude', group: 'sky', colour: '#f2a0d0', local: true },
  { id: 'altaz', short: 'Alt-az grid', label: 'Altitude and azimuth lines for the rig’s site: altitude every 15°, azimuth every 30°. Needs the rig’s latitude and longitude', group: 'sky', colour: '#9fd8c8', local: true },
  { id: 'upright', short: 'As seen from the rig', label: 'Turn the sky as it looks from the rig’s site: the overhead point up and the horizon level, with the sky below the horizon darkened. Off: north is up, as on a star chart. Needs the rig’s latitude and longitude', group: 'sky', colour: '#c8d6a0', local: true, view: true },
  { id: 'outlines', short: 'Outlines', label: 'Object outlines: each object drawn at its catalogue size, once it’s big enough to see', group: 'sky', colour: '#c9d1dc' },
  // Drawn by myimages.js, not here: the app passes this one there.
  { id: 'pictures', short: 'Your images', label: 'Your own pictures on the sky (added under Your images; each can also be hidden there)', group: 'sky', colour: '#3bb3a1', mine: true },
  { id: 'messier', short: 'Messier', label: 'Messier objects (110)', group: 'objects', colour: '#ff9f6b' },
  { id: 'ngc', short: 'NGC', label: 'NGC objects to magnitude 14', group: 'objects', colour: '#c79bff', d3: 'NGC', zoomed: true },
  { id: 'ic', short: 'IC', label: 'IC objects to magnitude 14', group: 'objects', colour: '#a8b4ff', d3: 'IC', zoomed: true },
  { id: 'sh2', short: 'Sh2', label: 'Sharpless HII regions (313)', group: 'objects', colour: '#ff6b8a', own: 'sh2', name: (n) => `Sh2-${n}`, zoomed: true },
  { id: 'lbn', short: 'LBN', label: 'Lynds bright nebulae (1,125)', group: 'objects', colour: '#ff9ec0', own: 'lbn', name: (n) => `LBN ${n}`, zoomed: true },
  { id: 'ldn', short: 'LDN', label: 'Lynds dark nebulae (1,791)', group: 'objects', colour: '#b8c0cc', own: 'ldn', name: (n) => `LDN ${n}`, zoomed: true, shape: 'square' },
  { id: 'barnard', short: 'Barnard', label: 'Barnard dark nebulae (349)', group: 'objects', colour: '#d9dee6', own: 'b', name: (n) => `B ${n}`, zoomed: true, shape: 'square' },
  { id: 'ced', short: 'Ced', label: 'Cederblad bright nebulae', group: 'objects', colour: '#ffb27a', d3: 'Ced', zoomed: true },
  { id: 'rcw', short: 'RCW', label: 'RCW HII regions (southern sky)', group: 'objects', colour: '#ff8f6b', d3: 'RCW', zoomed: true },
  { id: 'vdb', short: 'vdB', label: 'van den Bergh reflection nebulae (158)', group: 'objects', colour: '#7fb8ff', own: 'vdb', name: (n) => `vdB ${n}`, zoomed: true },
  { id: 'snr', short: 'SNR', label: 'Supernova remnants', group: 'objects', colour: '#6fe0c8', d3: 'SNR', zoomed: true },
  { id: 'pn', short: 'PN', label: 'Planetary nebulae without an NGC or IC number (528)', group: 'objects', colour: '#b6f36b', d3: ['PK', 'PN'], zoomed: true },
  { id: 'cr', short: 'Cr', label: 'Collinder open clusters (119)', group: 'objects', colour: '#ffe07a', d3: 'Cr', zoomed: true },
  { id: 'vdbh', short: 'vdBH', label: 'van den Bergh–Hagen open clusters, southern sky (112)', group: 'objects', colour: '#e6c3ff', d3: 'VdBH', zoomed: true },
  { id: 'pgc', short: 'PGC', label: 'PGC galaxies (HyperLEDA), looked up online for the part of the sky in view. On with the DESI Legacy sky', group: 'objects', colour: '#ffc98a', zoomed: 'deep' },
  { id: 'sdss', short: 'SDSS', label: 'Fainter galaxies from the Sloan Digital Sky Survey (northern sky, away from the Milky Way), looked up online for the view: marks to magnitude 19, then labelled to magnitude 20 when zoomed in further. On with the DESI Legacy sky', group: 'objects', colour: '#9fd8ff', zoomed: 'sdss' },
];
const byId = new Map(LAYERS.map((l) => [l.id, l]));
const COLOURS = Object.fromEntries(LAYERS.map((l) => [l.id, l.colour]));
// Labels without a mark: an empty picture, as Aladin gives a mark of size 0 a small
// black square, which shows against daylight.
const NO_MARK = typeof document === 'undefined' ? 'circle' : Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
// Constellation lines and borders, the coordinate grid and the alt-az grid: half strength over the sky.
const SKY_LINE_OPACITY = 0.5;

/** Older saved choices had grouped layers; turn them into the catalogue ones. */
export function upgradeLayers(layers = {}) {
  const out = { ...layers };
  if (out.outlines === undefined) out.outlines = true;   // new in December 2026: on unless turned off
  if (out.pictures === undefined) out.pictures = true;   // your own pictures: on unless turned off
  // The Moon and planets (December 2026) were one layer, 'planets'; now the
  // Moon, the planets, its glow and its keep-away ring each have their own.
  if (out.moon === undefined) {
    const was = out.planets !== false;
    out.moon = was;
    out.planets = was;
    out.moonglow = was;
    out.moonkeep = was;
  }
  const groups = { ngc: ['ngc', 'ic'], nebulae: ['sh2', 'lbn', 'ced', 'rcw', 'vdb', 'snr'], dark: ['ldn', 'barnard'] };
  if (out.nebulae !== undefined || out.dark !== undefined || (out.ngc && out.ic === undefined)) {
    for (const [old, ids] of Object.entries(groups)) {
      if (out[old]) for (const id of ids) out[id] = true;
    }
    delete out.nebulae;
    delete out.dark;
  }
  return out;
}

let ownData = null;
function loadOwn() {
  ownData ??= fetch(new URL('../data/nebulae.json', import.meta.url)).then((r) => {
    if (!r.ok) throw new Error(`nebulae.json: ${r.status}`);
    return r.json();
  }).catch((e) => { ownData = null; throw e; });
  return ownData;
}

// Object sizes for the outlines: OpenNGC's ellipses (data/sizes.json, with the
// position angle) where it has the object, else the catalogue's own size.
let ngcSizes = null;
const sizeKey = (n) => String(n).replace(/\s+/g, '').toUpperCase();
function loadNgcSizes() {
  ngcSizes ??= fetch(new URL('../data/sizes.json', import.meta.url)).then((r) => (r.ok ? r.json() : null)).then((d) => {
    const m = new Map();
    for (const [names, , , major, minor, pa] of d?.objects ?? []) {
      for (const n of names) m.set(sizeKey(n), [major, minor || major, pa]);
    }
    return m;
  }).catch(() => new Map());
  return ngcSizes;
}
/** [major, minor, position angle or null] in arcminutes from "120x100" or "60", or null. */
function parseDim(dim) {
  const [a, b] = String(dim ?? '').split('x').map(Number);
  if (!(a > 0)) return null;
  return [a, b > 0 ? b : a, null];
}
/** Give an Aladin source its outline size: [major, minor] in arcminutes, position angle in degrees. */
function sized(src, size) {
  // Without a position angle an ellipse would point the wrong way: draw a circle of the full size.
  if (size && size[0] > 0) src.outline = size[2] == null ? [size[0], size[0], null] : size;
  return src;
}

// ---- PGC galaxies ---------------------------------------------------------
// HyperLEDA's PGC catalogue on VizieR (VII/237, about a million galaxies),
// asked for a circle around the view. Harvard's copy first: it answers pages
// from other sites (CORS); Strasbourg's is the fallback.
const PGC_URLS = [
  'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?',
  'https://vizier.cds.unistra.fr/viz-bin/asu-tsv?',
];
const PGC_MAX_ROWS = 3000;

/** The VizieR query for PGC galaxies within r degrees of ra, dec. */
export function pgcQuery(ra, dec, r) {
  const q = new URLSearchParams({
    '-source': 'VII/237/pgc',
    '-c': `${ra.toFixed(5)} ${dec >= 0 ? '+' : ''}${dec.toFixed(5)}`,
    '-c.rd': r.toFixed(3),
    '-out.add': '_RAJ,_DEJ',
    '-oc.form': 'd',
    '-out': 'PGC,logD25,logR25,PA,MType,ANames',
    '-out.max': String(PGC_MAX_ROWS),
    '-sort': '-logD25',
  });
  return q.toString();
}

/** A galaxy's best-known name from HyperLEDA's other names: NGC, IC or UGC, else its PGC number. */
export function pgcName(pgc, anames = '') {
  const names = String(anames).trim().split(/\s{2,}|\s(?=[A-Z])/).filter(Boolean);
  for (const prefix of ['NGC', 'IC', 'UGC']) {
    const n = names.find((x) => new RegExp(`^${prefix}\\d`).test(x));
    if (n) return `${prefix} ${n.slice(prefix.length)}`;
  }
  return `PGC ${pgc}`;
}

/**
 * Galaxies from a VizieR tab-separated answer: name, position, and size as
 * [major, minor] arcminutes and position angle (null when not known).
 */
export function parsePgc(text) {
  const out = [];
  let cols = null;
  for (const line of String(text).split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const f = line.split('\t');
    if (!cols) { cols = f.map((c) => c.trim()); continue; }
    const get = (c) => (f[cols.indexOf(c)] ?? '').trim();
    const pgc = Number(get('PGC'));
    const ra = Number(get('_RAJ2000'));
    const dec = Number(get('_DEJ2000'));
    if (!(pgc > 0) || !Number.isFinite(ra) || !Number.isFinite(dec) || get('_RAJ2000') === '' || get('_DEJ2000') === '') continue;
    const logD = get('logD25');
    const major = logD === '' ? null : 0.1 * 10 ** Number(logD);
    const logR = get('logR25');
    const minor = major && logR !== '' ? major / 10 ** Number(logR) : major;
    const pa = get('PA') === '' ? null : Number(get('PA'));
    out.push({ pgc, ra, dec, name: pgcName(pgc, get('ANames')), type: get('MType'), size: major ? [major, minor, pa] : null });
  }
  return out;
}

/** A VizieR query's answer as text, from the first copy that answers; null if none does. */
async function askVizier(query) {
  for (const base of PGC_URLS) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      const res = await fetch(base + query, { signal: ctl.signal }).finally(() => clearTimeout(timer));
      if (res.ok) return await res.text();
    } catch { /* try the next copy */ }
  }
  return null;
}

// ---- SDSS galaxies ----------------------------------------------------------
// SDSS DR16 on VizieR (V/154): objects the survey classed as galaxies (class 3,
// primary detections only), from magnitude 14 (brighter "galaxies" are mostly
// saturated stars, and real ones are in PGC) to the limit for the zoom.
const SDSS_MAX_ROWS = 3000;

/** The VizieR query for SDSS galaxies within r degrees of ra, dec, to magnitude `limit` (r band). */
export function sdssQuery(ra, dec, r, limit) {
  return new URLSearchParams({
    '-source': 'V/154/sdss16',
    '-c': `${ra.toFixed(5)} ${dec >= 0 ? '+' : ''}${dec.toFixed(5)}`,
    '-c.rd': r.toFixed(3),
    '-out.add': '_RAJ,_DEJ',
    '-oc.form': 'd',
    '-out': 'SDSS16,rmag,class,mode',
    class: '3',
    mode: '1',
    rmag: `14..${limit}`,
    '-out.max': String(SDSS_MAX_ROWS),
    '-sort': 'rmag',
  }).toString();
}

/** SDSS galaxies from a VizieR answer: name ("SDSS J…"), position and r magnitude. */
export function parseSdss(text) {
  const out = [];
  let cols = null;
  for (const line of String(text).split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const f = line.split('\t');
    if (!cols) { cols = f.map((c) => c.trim()); continue; }
    const get = (c) => (f[cols.indexOf(c)] ?? '').trim();
    const name = get('SDSS16');
    const ra = Number(get('_RAJ2000'));
    const dec = Number(get('_DEJ2000'));
    const mag = Number(get('rmag'));
    if (!/^SDSS J/.test(name) || get('_RAJ2000') === '' || get('_DEJ2000') === '' || !Number.isFinite(ra) || !Number.isFinite(dec) || !(mag > 0)) continue;
    out.push({ name, ra, dec, mag });
  }
  return out;
}

/**
 * What the planner's own lists know about a designation ("M 31", "NGC 7000",
 * "IC 1396"): d3-celestial's type code, magnitude and Hubble type, and the
 * size [major, minor] in arcminutes. Null when none of them has it.
 */
export async function catalogueFacts(desig) {
  const key = sizeKey(desig);
  if (!key) return null;
  const [messier, dsos, sizes] = await Promise.all([load('messier.json').catch(() => null), load('dsos.14.json').catch(() => null), loadNgcSizes()]);
  const m = messier?.features.find((f) => sizeKey(f.properties.name) === key || sizeKey(f.properties.desig) === key);
  const d = dsos?.features.find((f) => sizeKey(f.properties.desig) === key);
  const p = m?.properties ?? d?.properties;
  const size = sizes.get(key) ?? (p ? (sizes.get(sizeKey(p.desig)) ?? parseDim(p.dim)) : null);
  if (!p && !size) return null;
  return { code: p?.type || null, mag: p?.mag ?? null, morph: (m ? p.cl : p?.morph) || null, size: size ? [size[0], size[1]] : null };
}

const rad = Math.PI / 180;
// d3-celestial gives RA from −180° to 180°.
const normRa = (ra) => ((ra % 360) + 360) % 360;

/** Points along the great circle from a to b, no more than `step` degrees apart. */
export function greatCircle(a, b, step = 1) {
  const v = ([ra, dec]) => [Math.cos(dec * rad) * Math.cos(ra * rad), Math.cos(dec * rad) * Math.sin(ra * rad), Math.sin(dec * rad)];
  const p = v(a);
  const q = v(b);
  const d = Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
  const n = Math.max(1, Math.ceil(d / rad / step));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const s = d < 1e-9 ? [1 - f, f] : [Math.sin((1 - f) * d) / Math.sin(d), Math.sin(f * d) / Math.sin(d)];
    const x = s[0] * p[0] + s[1] * q[0];
    const y = s[0] * p[1] + s[1] * q[1];
    const z = s[0] * p[2] + s[1] * q[2];
    out.push([normRa(Math.atan2(y, x) / rad), Math.asin(Math.max(-1, Math.min(1, z / Math.hypot(x, y, z)))) / rad]);
  }
  return out;
}

/**
 * Constellation borders run along lines of constant RA or Dec, so they are
 * filled in along RA and Dec (not great circles), the short way round in RA.
 */
export function alongRaDec(a, b, step = 1) {
  let dRa = b[0] - a[0];
  if (dRa > 180) dRa -= 360;
  if (dRa < -180) dRa += 360;
  const dDec = b[1] - a[1];
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dRa), Math.abs(dDec)) / step));
  const out = [];
  for (let i = 0; i <= n; i++) out.push([normRa(a[0] + (dRa * i) / n), a[1] + (dDec * i) / n]);
  return out;
}

function filled(line, fill) {
  const out = [];
  for (let i = 1; i < line.length; i++) {
    const seg = fill(line[i - 1], line[i]);
    out.push(...(i === 1 ? seg : seg.slice(1)));
  }
  return out;
}

const cache = new Map();
function load(file) {
  if (!cache.has(file)) {
    cache.set(file, fetch(DATA + file).then((r) => {
      if (!r.ok) throw new Error(`${file}: ${r.status}`);
      return r.json();
    }).catch((e) => { cache.delete(file); throw e; }));
  }
  return cache.get(file);
}

/**
 * Sets up the layers on an Aladin view. Returns show(id, on), which loads a
 * layer the first time it's needed.
 */
/**
 * onMove is called whenever the view moves or zooms. Aladin keeps one handler
 * per event, and these are the ones that stay, so others who need to know go
 * through it.
 */
export function skyLayers(A, aladin, { onMove = () => {} } = {}) {
  const made = new Map();

  // Drawings that are only there to look at: Aladin redraws any shape the
  // pointer comes near in a brighter outline, which turns the see-through glow
  // and shading patches into stray shapes. Shapes added here never count as hovered or clicked.
  function quiet(overlay) {
    const add = overlay.add.bind(overlay);
    overlay.add = (shape, ...rest) => {
      for (const one of [].concat(shape)) one.isInStroke = () => false;
      return add(shape, ...rest);
    };
    return overlay;
  }

  async function make(id) {
    if (id === 'lines' || id === 'borders') {
      const data = await load(id === 'lines' ? 'constellations.lines.json' : 'constellations.borders.json');
      // Aladin ignores an overlay's opacity, so it goes on each line: half strength, so they don't overpower the sky.
      const overlay = quiet(A.graphicOverlay({ color: COLOURS[id], lineWidth: id === 'lines' ? 1.2 : 1 }));
      aladin.addOverlay(overlay);
      const fill = id === 'lines' ? greatCircle : alongRaDec;
      for (const f of data.features) {
        for (const line of f.geometry.coordinates) {
          const pts = filled(line.map(([ra, dec]) => [normRa(ra), dec]), fill);
          overlay.add(A.polyline(pts, { color: COLOURS[id], opacity: SKY_LINE_OPACITY }));
        }
      }
      return overlay;
    }
    if (id === 'names') {
      const data = await load('constellations.json');
      const cat = A.catalog({ name: 'Constellations', shape: NO_MARK, sourceSize: 0, color: 'rgba(0,0,0,0)', displayLabel: true, labelColumn: 'name', labelColor: COLOURS.names, labelFont: '13px sans-serif' });
      aladin.addCatalog(cat);
      cat.addSources(data.features.map((f) => {
        const [ra, dec] = f.geometry.coordinates;
        return A.source(normRa(ra), dec, { name: f.properties.name });
      }));
      return cat;
    }
    if (id === 'messier') {
      const [data, sizes] = await Promise.all([load('messier.json'), loadNgcSizes()]);
      const cat = A.catalog({ name: 'Messier', shape: 'circle', sourceSize: 10, color: COLOURS.messier, displayLabel: true, labelColumn: 'name', labelColor: COLOURS.messier, labelFont: '12px sans-serif' });
      aladin.addCatalog(cat);
      cat.addSources(data.features.map((f) => {
        const [ra, dec] = f.geometry.coordinates;
        const p = f.properties;
        const size = sizes.get(sizeKey(p.desig)) ?? sizes.get(sizeKey(p.name.replace(/^M/, 'M '))) ?? parseDim(p.dim);
        return sized(A.source(normRa(ra), dec, { name: p.name, alt: p.alt || '', ngc: p.desig || '', type: p.type || '', mag: p.mag ?? '', morph: p.cl || '' }), size);
      }));
      return cat;
    }
    if (byId.get(id)?.local) {
      const colour = COLOURS[id];
      const shapes = quiet(A.graphicOverlay({ color: colour, lineWidth: id === 'altaz' ? 1 : 1.5, }));
      aladin.addOverlay(shapes);
      const labels = A.catalog({ name: 'Local sky', shape: NO_MARK, sourceSize: 0, color: 'rgba(0,0,0,0)', displayLabel: true, labelColumn: 'label', labelColor: colour, labelFont: id === 'horizon' ? '13px sans-serif' : '11px sans-serif' });
      aladin.addCatalog(labels);
      localParts.set(id, { shapes, labels });
      drawLocal(id);
      return {
        name: 'Local sky',
        show() { shapes.show(); labels.show(); },
        hide() { shapes.hide(); labels.hide(); },
      };
    }
    if (id === 'solar') {
      const colour = COLOURS.planets;
      const shapes = quiet(A.graphicOverlay({ color: colour, lineWidth: 1 }));
      aladin.addOverlay(shapes);
      const marks = A.catalog({ name: 'Solar system', shape: 'circle', sourceSize: 8, color: colour, displayLabel: true, labelColumn: 'label', labelColor: colour, labelFont: '12px sans-serif' });
      const moonMark = A.catalog({ name: 'Solar system', shape: NO_MARK, sourceSize: 0, color: 'rgba(0,0,0,0)', displayLabel: true, labelColumn: 'label', labelColor: colour, labelFont: '12px sans-serif' });
      aladin.addCatalog(marks);
      aladin.addCatalog(moonMark);
      solarParts = { shapes, marks, moonMark };
      drawSolar();
      // What's drawn follows the Solar system choices, so this layer
      // is always shown; clicks look in its labels.
      return {
        name: 'Solar system',
        show() {},
        hide() {},
        getSources: () => [...moonMark.getSources(), ...marks.getSources()],
      };
    }
    const layer = byId.get(id);
    if (id === 'sdss') {
      const opts = { shape: 'circle', sourceSize: 6, color: layer.colour, labelColumn: 'label', labelColor: layer.colour, labelFont: '10px sans-serif' };
      sdssMarks = A.catalog({ ...opts, name: layer.label, displayLabel: false });
      sdssNamed = A.catalog({ ...opts, name: layer.label, displayLabel: true });
      aladin.addCatalog(sdssMarks);
      aladin.addCatalog(sdssNamed);
      // One layer to the rest of the planner: shown and hidden together, and
      // clicks look in whichever catalogue holds the galaxies.
      return {
        name: layer.label,
        show() { sdssMarks.show(); sdssNamed.show(); },
        hide() { sdssMarks.hide(); sdssNamed.hide(); },
        getSources: () => [...sdssMarks.getSources(), ...sdssNamed.getSources()],
      };
    }
    if (id === 'pgc') {
      const cat = A.catalog({ name: layer.label, shape: 'circle', sourceSize: 6, color: layer.colour, displayLabel: true, labelColumn: 'name', labelColor: layer.colour, labelFont: '11px sans-serif' });
      aladin.addCatalog(cat);
      return cat;
    }
    if (layer?.d3 || layer?.own) {
      const cat = A.catalog({ name: layer.label, shape: layer.shape || 'circle', sourceSize: 7, color: layer.colour, displayLabel: true, labelColumn: 'name', labelColor: layer.colour, labelFont: '11px sans-serif' });
      aladin.addCatalog(cat);
      if (layer.d3) {
        // d3-celestial's deep-sky list down to magnitude 14.
        const [data, sizes] = await Promise.all([load('dsos.14.json'), loadNgcSizes()]);
        cat.addSources(data.features
          .filter((f) => [].concat(layer.d3).includes(String(f.properties.desig).split(' ')[0]))
          .map((f) => {
            const [ra, dec] = f.geometry.coordinates;
            const p = f.properties;
            return sized(A.source(normRa(ra), dec, { name: p.desig, type: p.type || '', mag: p.mag || '', morph: p.morph || '' }), sizes.get(sizeKey(p.desig)) ?? parseDim(p.dim));
          }));
      } else {
        const own = await loadOwn();
        cat.addSources((own[layer.own] ?? []).map(([n, ra, dec, size]) => sized(A.source(ra, dec, { name: layer.name(n), size: size ?? '' }), size ? [size, size, null] : null)));
      }
      return cat;
    }
    return null;
  }

  // Layers that should only show when zoomed in.
  const wanted = new Map();
  let fov = aladin.getFov()[0];
  const maxFov = (id) => {
    const z = byId.get(id)?.zoomed;
    return z === 'deep' ? PGC_MAX_FOV : z === 'sdss' ? SDSS_MAX_FOV : z ? NGC_MAX_FOV : Infinity;
  };
  const visible = (id) => wanted.get(id) && fov <= maxFov(id);
  async function refresh(id) {
    if (!made.has(id)) return;
    const layer = await made.get(id).catch(() => null);
    if (layer) (visible(id) ? layer.show() : layer.hide());
  }
  aladin.on('zoomChanged', (f) => {
    onMove();
    daylight.soon();
    fov = Array.isArray(f) ? f[0] : f;
    for (const l of LAYERS) if (l.zoomed) refresh(l.id);
    turnSoon();
    drawSoon();
    pgcSoon();
    sdssSoon();
    if (made.has('sdss') && (fov <= SDSS_LABEL_FOV) !== sdssLabelled) fillSdss();
  });
  new ResizeObserver(() => daylight.soon()).observe(aladin.aladinDiv ?? document.getElementById('aladin'));
  show.redrawDaylight = () => daylight.soon();
  aladin.on('positionChanged', () => { onMove(); daylight.soon(); drawSoon(); pgcSoon(); sdssSoon(); turnSoon(); });

  // PGC galaxies: looked up for a circle a little bigger than the view, and
  // kept, so moving about nearby asks again only past the circles already got.
  const pgcGot = new Map();   // PGC number → galaxy
  const pgcCircles = [];      // [ra, dec, radius] already asked for
  let pgcTimer = null;
  let pgcBusy = false;
  const sep = (ra1, dec1, ra2, dec2) => Math.acos(Math.min(1, Math.sin(dec1 * rad) * Math.sin(dec2 * rad)
    + Math.cos(dec1 * rad) * Math.cos(dec2 * rad) * Math.cos((ra1 - ra2) * rad))) / rad;
  function pgcSoon() {
    if (!visible('pgc')) return;
    clearTimeout(pgcTimer);
    pgcTimer = setTimeout(fetchPgc, 500);
  }
  async function fetchPgc() {
    if (!visible('pgc') || pgcBusy) return;
    const [w, h] = aladin.getSize();
    const reach = (Math.hypot(w, h) / w) * fov / 2;    // centre to corner, degrees
    const [ra, dec] = aladin.getRaDec();
    if (pgcCircles.some(([r0, d0, rr]) => sep(ra, dec, r0, d0) + reach <= rr)) return;
    const r = Math.min(2, Math.max(0.3, reach * 1.5));
    pgcBusy = true;
    try {
      const text = await askVizier(pgcQuery(ra, dec, r));
      if (text === null) return;
      if (pgcGot.size > 20000) { pgcGot.clear(); pgcCircles.length = 0; }
      for (const g of parsePgc(text)) pgcGot.set(g.pgc, g);
      pgcCircles.push([ra, dec, r]);
      await fillPgc();
    } finally {
      pgcBusy = false;
    }
    pgcSoon();   // the view may have moved on while asking
  }
  // NGC and IC galaxies already shown by their own layers aren't drawn twice.
  async function fillPgc() {
    const cat = made.has('pgc') ? await made.get('pgc').catch(() => null) : null;
    if (!cat) return;
    const shownElsewhere = new Set();
    for (const id of ['ngc', 'ic']) {
      if (!wanted.get(id) || !ready.has(id)) continue;
      for (const src of ready.get(id).getSources?.() ?? ready.get(id).sources ?? []) shownElsewhere.add(src.data?.name);
    }
    cat.removeAll();
    cat.addSources([...pgcGot.values()].filter((g) => !shownElsewhere.has(g.name))
      .map((g) => sized(A.source(g.ra, g.dec, { name: g.name, type: g.type, pgc: `PGC ${g.pgc}` }), g.size)));
    drawSoon();
    if (made.has('sdss')) fillSdss();
  }

  // SDSS galaxies: the same idea, with the magnitude limit going with the zoom.
  // Wider views get marks only; closer in they're labelled with their magnitude.
  const sdssGot = new Map();   // name → galaxy
  const sdssCircles = [];      // [ra, dec, radius, magnitude limit] already asked for
  let sdssTimer = null;
  let sdssBusy = false;
  let sdssLabelled = false;
  const sdssLimit = () => (fov <= SDSS_LABEL_FOV ? 20 : 19);
  function sdssSoon() {
    if (!visible('sdss')) return;
    clearTimeout(sdssTimer);
    sdssTimer = setTimeout(fetchSdss, 600);
  }
  async function fetchSdss() {
    if (!visible('sdss') || sdssBusy) return;
    const [w, h] = aladin.getSize();
    const reach = (Math.hypot(w, h) / w) * fov / 2;
    const [ra, dec] = aladin.getRaDec();
    const limit = sdssLimit();
    if (sdssCircles.some(([r0, d0, rr, lim]) => lim >= limit && sep(ra, dec, r0, d0) + reach <= rr)) return;
    const r = Math.min(0.6, Math.max(0.1, reach * 1.3));
    sdssBusy = true;
    try {
      const text = await askVizier(sdssQuery(ra, dec, r, limit));
      if (text === null) return;
      if (sdssGot.size > 30000) { sdssGot.clear(); sdssCircles.length = 0; }
      for (const g of parseSdss(text)) sdssGot.set(g.name, g);
      sdssCircles.push([ra, dec, r, limit]);
      await fillSdss();
    } finally {
      sdssBusy = false;
    }
    sdssSoon();
  }
  // Two catalogues, one with labels and one without; the zoom picks which one
  // holds the galaxies. Galaxies already marked by NGC, IC or PGC are left out.
  let sdssMarks = null;
  let sdssNamed = null;
  const SKIP_WITHIN = 8 / 3600;   // degrees: the same galaxy in another catalogue
  async function fillSdss() {
    const layer = made.has('sdss') ? await made.get('sdss').catch(() => null) : null;
    if (!layer) return;
    sdssLabelled = fov <= SDSS_LABEL_FOV;
    const limit = sdssLimit();
    const others = [];
    for (const id of ['ngc', 'ic', 'pgc']) {
      if (!wanted.get(id) || !ready.has(id)) continue;
      for (const src of ready.get(id).getSources?.() ?? ready.get(id).sources ?? []) others.push(src);
    }
    // Within a few arcseconds of another catalogue's galaxy, or inside its outline.
    const near = (g) => others.some((o) => {
      const reachDeg = Math.max(SKIP_WITHIN, (o.outline?.[1] ?? 0) / 120);
      return Math.abs(o.dec - g.dec) < reachDeg && sep(g.ra, g.dec, o.ra, o.dec) < reachDeg;
    });
    const list = [...sdssGot.values()].filter((g) => g.mag < limit && !near(g))
      .map((g) => A.source(g.ra, g.dec, { name: g.name, label: g.mag.toFixed(1), mag: g.mag.toFixed(2) }));
    sdssMarks.removeAll();
    sdssNamed.removeAll();
    (sdssLabelled ? sdssNamed : sdssMarks).addSources(list);
  }

  // The Moon and planets for a time (and a site, for the Moon's parallax):
  // the Moon drawn at its size with its lit part, inside a soft glow as strong
  // as it is bright; the planets as marks, with their discs when zoomed in.
  let solarParts = null;
  let solarAt = { date: new Date(), site: null, keep: null };
  // Daylight and twilight, with the Sun: over the site's sky only.
  const daylight = daylightLayer(aladin, aladin.aladinDiv ?? document.getElementById('aladin'), () => {
    const { date, site } = solarAt;
    if (!wanted.get('sun') || !site) return null;
    const sun = sunOnSky(date);
    return { sun: [sun.ra, sun.dec], overhead: raDecJ2000(90, 0, site, date), sunAlt: altAzJ2000(sun.ra, sun.dec, site, date).alt };
  });
  function drawSolar() {
    if (!solarParts) return;
    const { shapes, marks, moonMark } = solarParts;
    const colour = COLOURS.planets;
    const [moon, ...planets] = solarSystem(solarAt.date, solarAt.site);
    const want = (id) => !!wanted.get(id);
    shapes.removeAll();
    daylight.soon();
    if (want('moonglow') && moon.lit > 0.03) {
      // Rings of faint fill, stacked: brightest near the Moon, fading out to 40°.
      for (const r of [40, 32, 25, 19, 14, 10, 7, 4.5, 2.5]) {
        shapes.add(A.circle(moon.ra, moon.dec, r, { color: 'rgba(0,0,0,0)', fillColor: `rgba(255,236,190,${(0.028 * moon.lit).toFixed(4)})` }), false);
      }
    }
    if (want('moon')) {
      shapes.add(A.circle(moon.ra, moon.dec, moon.radius, { color: 'rgba(255,227,160,0.6)', fillColor: 'rgba(110,110,125,0.35)' }), false);
      const lit = litOutline(moon);
      if (lit.length) shapes.add(A.polygon(lit, { color: 'rgba(255,240,210,0.9)', fill: true, fillColor: 'rgba(245,238,215,0.92)' }), false);
    }
    const sun = want('sun') ? sunOnSky(solarAt.date) : null;
    if (sun) shapes.add(A.circle(sun.ra, sun.dec, sun.radius, { color: 'rgba(255,244,200,0.9)', fillColor: 'rgba(255,248,222,0.97)' }), false);
    // The keep-away ring, dashed, with its distance written at its top.
    const keep = want('moonkeep') && solarAt.keep ? keepAway(solarAt.date, solarAt.keep) : 0;
    let keepLabel = null;
    if (keep > moon.radius) {
      // A faint tint over the whole area to avoid, in small patches (one huge
      // shape doesn't draw reliably when it reaches past the side of the view).
      const bands = Math.max(2, Math.ceil(keep / 8));
      const steps = 48;
      const tint = { color: 'rgba(0,0,0,0)', lineWidth: 0, fill: true, fillColor: 'rgba(255,227,160,0.09)' };
      let inner = skyCircle(moon.ra, moon.dec, keep / bands, steps);
      shapes.add(A.polygon(inner.slice(0, steps), tint), false);
      for (let b = 1; b < bands; b++) {
        const outer = skyCircle(moon.ra, moon.dec, (keep * (b + 1)) / bands, steps);
        for (let i = 0; i < steps; i++) {
          shapes.add(A.polygon([inner[i], outer[i], outer[i + 1], inner[i + 1]], tint), false);
        }
        inner = outer;
      }
      const ring = skyCircle(moon.ra, moon.dec, keep, 144);
      for (let i = 0; i + 1 < ring.length; i += 2) {
        shapes.add(A.polyline([ring[i], ring[i + 1]], { color: 'rgba(255,227,160,0.75)', lineWidth: 1.5 }), false);
      }
      const top = moon.dec + keep <= 90 ? [moon.ra, moon.dec + keep] : [moon.ra, moon.dec - keep];
      keepLabel = A.source(top[0], top[1], { name: 'Moon', solar: 'moon', label: `Moon keep-away ${Math.round(keep)}°` });
    }
    if (want('planets')) {
      for (const p of planets) shapes.add(A.circle(p.ra, p.dec, p.size / 7200, { color: colour, fillColor: 'rgba(255,227,160,0.75)' }), false);
    }
    shapes.reportChange?.();
    moonMark.removeAll();
    // The label goes just off the Moon's western edge (labels are drawn to the
    // right, which is west), so it stays readable when the Moon is big.
    const edgeRa = (b) => (b.ra - (b.radius * 1.05) / Math.cos(b.dec * Math.PI / 180) + 360) % 360;
    if (sun) moonMark.addSources([A.source(edgeRa(sun), sun.dec, { name: 'Sun', solar: 'sun', label: 'Sun', centre: [sun.ra, sun.dec] })]);
    if (want('moon')) moonMark.addSources([A.source(edgeRa(moon), moon.dec, { name: 'Moon', solar: 'moon', label: `Moon ${Math.round(moon.lit * 100)}%`, centre: [moon.ra, moon.dec] })]);
    if (keepLabel) moonMark.addSources([keepLabel]);
    marks.removeAll();
    if (want('planets')) marks.addSources(planets.map((p) => A.source(p.ra, p.dec, { name: p.name, solar: p.id, label: p.name })));
  }

  // Horizon, meridian and alt-az grid for the rig's site at a time: lines of
  // altitude and azimuth turned into RA and Dec (then back to J2000).
  const localParts = new Map();
  let localAt = { date: new Date(), site: null, minAlt: null, horizon: null };
  function line(points, shapes, dashed = false, opacity) {
    const opts = opacity ? { opacity } : undefined;
    if (!dashed) { shapes.add(A.polyline(points, opts), false); return; }
    for (let i = 0; i + 1 < points.length; i += 2) shapes.add(A.polyline([points[i], points[i + 1]], opts), false);
  }
  function drawLocal(id) {
    const parts = localParts.get(id);
    if (!parts) return;
    const { shapes, labels } = parts;
    shapes.removeAll();
    labels.removeAll();
    const { date, site } = localAt;
    if (site) {
      const at = (alt, az) => { const p = raDecAt(alt, az, site.lat, site.lon, date); const q = toJ2000(p.ra, p.dec, date); return [q.ra, q.dec]; };
      const ring = (alt, step = 2) => Array.from({ length: 360 / step + 1 }, (_, i) => at(alt, i * step));
      const arc = (az, from, to, step = 2) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => at(from + i * step, az));
      const label = (alt, az, text) => { const [ra, dec] = at(alt, az); labels.addSources([A.source(ra, dec, { label: text })]); };
      if (id === 'horizon') {
        line(ring(0), shapes);
        const min = localAt.minAlt;
        if (min > 0 && min < 90) { line(ring(min, 1.5), shapes, true); label(min + 0.5, 200, `lowest ${min}°`); }
        // The site's own horizon (trees and houses), every degree round the sky.
        const own = localAt.horizon;
        if (own) {
          line(Array.from({ length: 361 }, (_, az) => at(Math.max(0, horizonAt(own, az)), az)), shapes);
          const top = own.reduce((a, b) => (b[1] > a[1] ? b : a));
          label(top[1] + 0.8, top[0], 'your horizon');
        }
        for (const [az, name] of [[0, 'N'], [45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW']]) label(1, az, name);
      } else if (id === 'meridian') {
        // North point, up through the overhead point, down to the south point.
        line([...arc(0, 0, 90), ...arc(180, 0, 90).reverse()], shapes);
        label(25, site.lat >= 0 ? 180 : 0, 'meridian');
      } else {
        for (const alt of [15, 30, 45, 60, 75]) {
          line(ring(alt, 3), shapes, false, SKY_LINE_OPACITY);
          label(alt + 0.3, 180, `${alt}°`);
        }
        for (let az = 0; az < 360; az += 30) {
          line(arc(az, 0, 84, 3), shapes, false, SKY_LINE_OPACITY);
          if (az % 90) label(8, az, `${az}°`);
        }
      }
    }
    shapes.reportChange?.();
  }

  // As seen from the rig: the view turned so the point overhead is up (the
  // horizon level), found by looking where a point a little higher than the
  // view's centre lands on screen and turning until it's straight above; and
  // the sky below the horizon darkened, in small patches of altitude and azimuth.
  let ground = null;
  let turning = false;
  function upright() { return !!(wanted.get('upright') && localAt.site); }
  // Turning while the sky is being dragged makes the point under the pointer
  // slide about, so the turn waits for the pointer to let go, then eases in.
  let held = false;
  let waiting = false;
  let easing = null;
  let easingUntil = 0;
  const skyBox = aladin.aladinDiv ?? document.getElementById('aladin');
  skyBox?.addEventListener('pointerdown', () => { held = true; cancelAnimationFrame(easing); }, true);
  const letGo = () => {
    if (!held) return;
    held = false;
    if (waiting) { waiting = false; turnView(true); }
  };
  window.addEventListener('pointerup', letGo, true);
  window.addEventListener('pointercancel', letGo, true);
  function turnSoon() {
    if (held) { waiting = true; return; }
    if (performance.now() < easingUntil) return;   // its own swing moves the view
    if (turning) return;
    turning = true;
    requestAnimationFrame(() => { turning = false; turnView(); });
  }
  // Aladin turns down an angle of exactly 0 (it reads it as no angle), so 0 is sent as 360.
  const setTurn = (deg) => { aladin.setRotation((((deg % 360) + 360) % 360) || 360); daylight.soon(); };
  const turnedBy = () => { const r = (((aladin.getRotation?.() ?? 0) % 360) + 360) % 360; return Math.min(r, 360 - r); };
  function turnView(ease = false) {
    if (!upright()) { if (turnedBy() > 1e-6) setTurn(0); return; }
    const from = aladin.getRotation?.() ?? 0;
    const { date, site } = localAt;
    const [ra, dec] = aladin.getRaDec();
    const { alt, az } = altAzJ2000(ra, dec, site, date);
    if (alt > 89) return;                 // overhead: any way up will do
    const [w, h] = aladin.getSize();
    for (let i = 0; i < 3; i++) {
      const up = raDecJ2000(Math.min(89.9, alt + 0.2 * Math.min(fov, 30) / 10 + 0.01), az, site, date);
      const p = aladin.world2pix(up[0], up[1]);
      if (!p) return;
      const off = Math.atan2(p[0] - w / 2, h / 2 - p[1]) / rad;   // 0 when straight up, positive when right
      if (Math.abs(off) < 0.05) break;
      setTurn(aladin.getRotation() + off);
    }
    // After a drag: swing round to the new angle over a moment instead of jumping.
    const to = aladin.getRotation?.() ?? 0;
    const change = ((to - from + 540) % 360) - 180;
    if (!ease || Math.abs(change) < 0.5) return;
    setTurn(from);
    const start = performance.now();
    easingUntil = start + 300;
    const step = (now) => {
      const f = Math.min(1, (now - start) / 250);
      setTurn(from + change * (1 - (1 - f) ** 3));
      if (f < 1) easing = requestAnimationFrame(step);
    };
    easing = requestAnimationFrame(step);
  }
  function drawGround() {
    if (!ground) {
      if (!upright()) return;
      ground = quiet(A.graphicOverlay({ color: 'rgba(0,0,0,0)', lineWidth: 0 }));
      aladin.addOverlay(ground);
    }
    ground.removeAll();
    if (upright()) {
      const { date, site } = localAt;
      const at = (alt, az) => raDecJ2000(alt, az, site, date);
      const bands = [[0, -4, 5], [-4, -10, 5], [-10, -20, 10], [-20, -35, 10], [-35, -55, 15], [-55, -75, 30], [-75, -90, 60]];
      for (const [top, bottom, step] of bands) {
        for (let az = 0; az < 360; az += step) {
          const quad = [at(top, az), at(top, az + step / 2), at(top, az + step), at(bottom, az + step), at(bottom, az)];
          ground.add(A.polygon(quad, { color: 'rgba(6,10,6,0.78)', lineWidth: 0.5, fill: true, fillColor: 'rgba(6,10,6,0.78)' }), false);
        }
      }
      // The site's own horizon: the trees and houses darkened too, a little lighter than the ground.
      const own = localAt.horizon;
      if (own) {
        for (let az = 0; az < 360; az += 2) {
          const h0 = horizonAt(own, az);
          const h1 = horizonAt(own, az + 2);
          if (h0 <= 0 && h1 <= 0) continue;
          const quad = [at(Math.max(0, h0), az), at(Math.max(0, h1), az + 2), at(0, az + 2), at(0, az)];
          ground.add(A.polygon(quad, { color: 'rgba(10,16,10,0.6)', lineWidth: 0.5, fill: true, fillColor: 'rgba(10,16,10,0.6)' }), false);
        }
      }
    }
    ground.reportChange?.();
  }
  const raDecJ2000 = (alt, az, site, date) => { const p = raDecAt(alt, az, site.lat, site.lon, date); const q = toJ2000(p.ra, p.dec, date); return [q.ra, q.dec]; };
  function altAzJ2000(ra, dec, site, date) {
    // From J2000 to the date's equinox (exactly the reverse of toJ2000), then to altitude and azimuth.
    const p = fromJ2000(ra, dec, date);
    return altAz(p.ra, p.dec, site.lat, site.lon, date);
  }

  // Object catalogues once made, for finding the object under a click.
  const ready = new Map();
  const isObjects = (id) => id !== 'names' && id !== 'lines' && id !== 'borders' && id !== 'grid' && id !== 'outlines' && !byId.get(id)?.local;

  // Outlines: each shown object drawn at its catalogue size (an ellipse at its
  // position angle where known), once it's big enough on screen to see. Only
  // the objects in view are drawn, redrawn as the view moves.
  const outlines = A.graphicOverlay({ lineWidth: 1, opacity: 0.6 });
  aladin.addOverlay(outlines);
  let drawn = [];
  let pending = false;
  let faded = false;   // a locked target is shown: outlines step back
  function drawSoon() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; drawOutlines(); });
  }
  const MIN_PX = 6;        // smaller than this (radius) stays a dot
  const MAX_OUTLINES = 400;
  function drawOutlines() {
    outlines.removeAll();
    drawn = [];
    if (!wanted.get('outlines')) { outlines.reportChange(); return; }
    const [w, h] = aladin.getSize();
    const maxPx = Math.max(w, h) * 0.75;                  // bigger than the view: no help, only clutter
    const pxPerDeg = w / fov;
    const [cRa, cDec] = aladin.getRaDec();
    const reach = Math.hypot(w, h) / 2 / pxPerDeg;       // degrees from the centre to a corner
    const cosC = Math.cos(cDec * rad);
    const sinC = Math.sin(cDec * rad);
    const list = [];
    for (const [id, cat] of ready) {
      if (!visible(id)) continue;
      const colour = COLOURS[id];
      for (const src of cat.getSources?.() ?? cat.sources ?? []) {
        const o = src.outline;
        if (!o) continue;
        const r = o[0] / 120;                              // half the major axis, degrees
        if (r * pxPerDeg < MIN_PX || r * pxPerDeg > maxPx) continue;
        const cosD = cosC * Math.cos(src.dec * rad) * Math.cos((src.ra - cRa) * rad) + sinC * Math.sin(src.dec * rad);
        if (Math.acos(Math.min(1, cosD)) / rad > reach + r) continue;
        const p = aladin.world2pix(src.ra, src.dec);
        const rPx = r * pxPerDeg;
        if (!p || p[0] < -rPx || p[1] < -rPx || p[0] > w + rPx || p[1] > h + rPx) continue;
        list.push({ src, cat, id, colour, o, rPx, x: p[0], y: p[1] });
      }
    }
    list.sort((a, b) => b.rPx - a.rPx);
    drawn = list.slice(0, MAX_OUTLINES);
    for (const d of drawn) {
      const [major, minor, pa] = d.o;
      outlines.add(A.ellipse(d.src.ra, d.src.dec, major / 120, minor / 120, pa ?? 0, faded ? { color: d.colour, opacity: 0.25 } : { color: d.colour }), false);
    }
    outlines.reportChange();
  }

  async function show(id, on) {
    wanted.set(id, on);
    if (id === 'upright') { turnSoon(); drawGround(); return; }
    // The Moon and planets choices share one drawing, made the first time any is on.
    if (byId.get(id)?.group === 'solar') {
      if (!made.has('solar')) {
        if (!on) return;
        wanted.set('solar', true);
        made.set('solar', make('solar'));
        ready.set('solar', await made.get('solar'));
      }
      drawSolar();
      return;
    }
    if (id === 'outlines') {
      drawSoon();
      return;
    }
    if (id === 'grid') {
      aladin.setCooGrid({ enabled: on, color: COLOURS.grid, opacity: SKY_LINE_OPACITY, labelSize: 12 });
      return;
    }
    if (!made.has(id)) {
      if (!on) return;
      made.set(id, make(id));
    }
    let layer;
    try {
      layer = await made.get(id);
    } catch (e) {
      made.delete(id);
      throw e;
    }
    if (layer && isObjects(id)) ready.set(id, layer);
    if (layer) (visible(id) ? layer.show() : layer.hide());
    if (isObjects(id)) drawSoon();
    if (id === 'pgc') { if (on) { await fillPgc(); pgcSoon(); } else if (made.has('sdss')) await fillSdss(); }
    else if (id === 'sdss') { if (on) { await fillSdss(); sdssSoon(); } }
    else if (id === 'ngc' || id === 'ic') {
      if (made.has('pgc')) await fillPgc();   // fills SDSS too
      else if (made.has('sdss')) await fillSdss();
    }
  }

  /** Draw the horizon, meridian and alt-az grid for a site ({lat, lon} or null) at a time, with the rig's lowest altitude. */
  // A drag in the turned view, taken over by the app: left and right swing
  // round in azimuth, up and down change altitude, and the horizon is levelled
  // on every step, the way a planetarium moves. Returns the new centre, or null
  // when the view isn't turned (the usual drag then applies).
  let dragAt = null;   // altitude and azimuth the last drag step moved to
  show.isTurned = () => upright();
  show.dragTurned = (dx, dy) => {
    if (!upright()) return null;
    const { date, site } = localAt;
    const [ra, dec] = aladin.getRaDec();
    // Carry altitude and azimuth on from the last step while the view is still
    // where that step put it: reading them back from the view each time lets
    // tiny rounding errors pile up, which shows as drift when zoomed right in.
    const kept = dragAt && Math.abs(((ra - dragAt.ra + 540) % 360) - 180) * Math.cos(dec * rad) < 1e-5 && Math.abs(dec - dragAt.dec) < 1e-5;
    const { alt, az } = kept ? dragAt : altAzJ2000(ra, dec, site, date);
    const pxPerDeg = aladin.getSize()[0] / fov;
    // An azimuth step is shorter on the sky the higher you look: cos(alt) of it.
    const across = Math.max(0.15, Math.cos(alt * rad));
    const newAlt = Math.max(-89, Math.min(89, alt + dy / pxPerDeg));
    const newAz = (((az - dx / (pxPerDeg * across)) % 360) + 360) % 360;
    const c = raDecJ2000(newAlt, newAz, site, date);
    cancelAnimationFrame(easing);
    aladin.gotoRaDec(c[0], c[1]);
    const [nowRa, nowDec] = aladin.getRaDec();
    dragAt = { alt: newAlt, az: newAz, ra: nowRa, dec: nowDec };
    turnView();
    waiting = false;
    return c;
  };
  show.localSky = (date, site, minAlt = null, horizon = null) => {
    localAt = { date, site, minAlt, horizon };
    for (const id of localParts.keys()) drawLocal(id);
    drawGround();
    turnSoon();
  };

  /** Move the Moon and planets to a time, seen from a site ({lat, lon}) if given, with a keep-away ring ({distance, width}). */
  show.solarTime = (date, site = null, keep = null) => {
    solarAt = { date, site, keep };
    drawSolar();
  };

  /** The shown object nearest to pixel x, y of the sky view (within maxPx), or null. */
  show.objectAt = (x, y, maxPx = 14) => {
    let best = null;
    let bestD = maxPx * maxPx;
    for (const [id, cat] of ready) {
      if (!visible(id)) continue;
      for (const src of cat.getSources?.() ?? cat.sources ?? []) {
        const p = aladin.world2pix(src.ra, src.dec);
        if (!p) continue;
        const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
        if (d < bestD) { bestD = d; best = { ra: src.ra, dec: src.dec, data: src.data, catalog: cat, layer: id, outline: src.outline ?? null }; }
      }
    }
    if (best) return best;
    // On the Moon's or the Sun's disc, however big it is drawn.
    for (const disc of solarParts?.moonMark.getSources().filter((s) => s.data?.centre) ?? []) {
      const [mra, mdec] = disc.data.centre;
      const c = aladin.world2pix(mra, mdec);
      const edge = aladin.world2pix(disc.ra, disc.dec);
      if (c && edge && (c[0] - x) ** 2 + (c[1] - y) ** 2 <= (c[0] - edge[0]) ** 2 + (c[1] - edge[1]) ** 2) {
        return { ra: mra, dec: mdec, data: disc.data, catalog: { name: 'Solar system' }, layer: 'solar', outline: null };
      }
    }
    // Not on a mark: the smallest outline the click is inside.
    let inside = null;
    for (const d of drawn) {
      if ((d.x - x) ** 2 + (d.y - y) ** 2 <= d.rPx ** 2 && (!inside || d.rPx < inside.rPx)) inside = d;
    }
    return inside && { ra: inside.src.ra, dec: inside.src.dec, data: inside.src.data, catalog: inside.cat, layer: inside.id, outline: inside.src.outline ?? null };
  };
  show.fadeOutlines = (on) => { faded = on; drawSoon(); };
  return show;
}

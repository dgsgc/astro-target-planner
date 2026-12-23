// Facts about a found object for its card: type, brightness, size, distance,
// other names, and links to Wikipedia, SIMBAD, NED or SDSS.
//
// The planner's own catalogues give the type (SIMBAD's own labels can
// mislead: it calls M31 an "AGN" and NGC 7000 a "cluster"). SIMBAD gives the
// other names, size, magnitude and distance; SDSS the magnitude and redshift
// of its faint galaxies; Wikipedia only whether there's a page to link to.
// Harvard's and Strasbourg's copies are asked at the same time; the first
// good answer is used.

const SIMBAD_TAP = [
  'https://simbad.cfa.harvard.edu/simbad/sim-tap/sync',
  'https://simbad.cds.unistra.fr/simbad/sim-tap/sync',
];
const VIZIER = [
  'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?',
  'https://vizier.cds.unistra.fr/viz-bin/asu-tsv?',
];
const WIKI = 'https://en.wikipedia.org/api/rest_v1/page/summary/';

// ---- plain words ------------------------------------------------------------

// d3-celestial's type codes.
const D3_TYPES = {
  s: 'Spiral galaxy', s0: 'Lenticular galaxy', e: 'Elliptical galaxy', i: 'Irregular galaxy', g: 'Galaxy',
  sd: 'Dwarf galaxy', gg: 'Galaxy group', dn: 'Dark nebula', bn: 'Bright nebula', en: 'Emission nebula',
  rn: 'Reflection nebula', pn: 'Planetary nebula', snr: 'Supernova remnant', oc: 'Open cluster',
  gc: 'Globular cluster', sfr: 'Star-forming region',
};
// The planner's other layers.
const LAYER_TYPES = {
  sh2: 'Emission nebula (HII region)', rcw: 'Emission nebula (HII region)', lbn: 'Bright nebula', ced: 'Bright nebula',
  ldn: 'Dark nebula', barnard: 'Dark nebula', vdb: 'Reflection nebula', snr: 'Supernova remnant', pn: 'Planetary nebula',
  cr: 'Open cluster', vdbh: 'Open cluster', pgc: 'Galaxy', sdss: 'Galaxy',
};
// SIMBAD's object types, for objects none of the planner's lists has.
const GALAXY_OTYPES = new Set(['G', 'GiG', 'GiC', 'GiP', 'BiC', 'SBG', 'H2G', 'EmG', 'AGN', 'SyG', 'Sy1', 'Sy2', 'LIN', 'Bla', 'BLL', 'rG', 'LSB', 'AG?', 'G?', 'bCG']);
const SIMBAD_TYPES = {
  HII: 'Emission nebula (HII region)', PN: 'Planetary nebula', SNR: 'Supernova remnant', RNe: 'Reflection nebula',
  DNe: 'Dark nebula', MoC: 'Molecular cloud', GNe: 'Nebula', ISM: 'Nebula', OpC: 'Open cluster', GlC: 'Globular cluster',
  'Cl*': 'Star cluster', 'As*': 'Stellar association', ClG: 'Galaxy cluster', GrG: 'Galaxy group', CGG: 'Galaxy group',
  PaG: 'Interacting galaxies', IG: 'Interacting galaxies', QSO: 'Quasar', '*': 'Star', '**': 'Double star',
};

/** A galaxy's type from its Hubble type (E, S0, SA(s)b, Im…), or null. */
export function galaxyType(morph) {
  const m = String(morph || '').trim();
  if (!m) return null;
  if (/^c?E(?!m)|^dE/.test(m)) return 'Elliptical galaxy';
  if (/^S0|^SA?B?0/.test(m)) return 'Lenticular galaxy';
  if (/^(S|SA|SB|SAB)[a-d(]|^S[a-d]|^Sm|^S\b/.test(m)) return 'Spiral galaxy';
  if (/^I|^dI/.test(m)) return 'Irregular galaxy';
  return null;
}

/**
 * The type in plain words. `local` is what the planner's lists know: the layer
 * it came from, d3-celestial's type code and the Hubble type. SIMBAD's type
 * and Hubble type fill in when the lists don't know.
 */
export function typeText(local = {}, simbad = null) {
  const morph = String(local.morph || simbad?.morph || '').split(/\s+/)[0];
  // The Hubble type in brackets when it says more than the words: "(SA(s)b)", not "(E)".
  const shown = (base) => (base && /galaxy/i.test(base) && /^[A-Z(]/.test(morph) && morph.length <= 12
    && !/^(E|S0|S|I|Im)$/.test(morph) ? `${base} (${morph})` : base);
  if (local.code && D3_TYPES[local.code]) {
    const base = D3_TYPES[local.code];
    return shown(base === 'Galaxy' ? galaxyType(morph) || base : base);
  }
  if (local.layer && LAYER_TYPES[local.layer]) {
    const base = LAYER_TYPES[local.layer];
    return shown(base === 'Galaxy' ? galaxyType(morph) || base : base);
  }
  if (!simbad?.otype) return null;
  if (GALAXY_OTYPES.has(simbad.otype)) return shown(galaxyType(morph) || 'Galaxy');
  return SIMBAD_TYPES[simbad.otype] ?? null;
}

/** Angular size as "3.3° × 1.2°" or "1.7′ × 1.2′" from arcminutes. */
export function sizeText(major, minor) {
  if (!(major > 0)) return null;
  const b = minor > 0 ? minor : major;
  const tidy = (x) => String(Number(x.toFixed(x < 10 ? 1 : 0)));
  if (major >= 60) {
    const deg = (x) => String(Number((x / 60).toFixed(1)));
    return major === b ? `${deg(major)}°` : `${deg(major)}° × ${deg(b)}°`;
  }
  return Math.abs(major - b) < 0.05 ? `${tidy(major)}′` : `${tidy(major)}′ × ${tidy(b)}′`;
}

const LY_PER_PC = 3.26156;

/** "About 2,600 light years", "About 2.5 million light years" from light years. */
export function lightYears(ly) {
  if (!(ly > 0)) return null;
  const two = (x) => Number(x.toPrecision(2));
  if (ly < 1e6) return `About ${two(ly).toLocaleString('en-GB')} light years`;
  if (ly < 1e9) return `About ${two(ly / 1e6)} million light years`;
  return `About ${two(ly / 1e9)} billion light years`;
}

/** Light travel time in billions of years for redshift z (flat ΛCDM, H0 70, Ωm 0.3). */
export function lookbackGyr(z) {
  const om = 0.3;
  const hubbleTime = 977.8 / 70;          // Gyr
  const n = 400;
  const f = (x) => 1 / ((1 + x) * Math.sqrt(om * (1 + x) ** 3 + (1 - om)));
  let sum = f(0) + f(z);
  for (let i = 1; i < n; i++) sum += f((i * z) / n) * (i % 2 ? 4 : 2);
  return (hubbleTime * sum * z) / (3 * n);
}

/**
 * Distance in words: a measured distance (light years) first, else the
 * redshift; far galaxies by how long their light has travelled.
 */
export function distanceText({ ly = null, z = null, photometric = false } = {}) {
  const est = photometric ? ' (estimated from its colours)' : '';
  if (ly > 0) return lightYears(ly) + est;
  if (!(z > 0.002)) return null;
  if (z >= 0.1) return `Light left it about ${Number(lookbackGyr(z).toPrecision(2))} billion years ago${est}`;
  return lightYears(((299792.458 * z) / 70) * 1e6 * LY_PER_PC) + est;
}

/**
 * Distance from SIMBAD's measurements [distance, unit, bibcode], in light
 * years: the newest paper's (the middle one if it gives several).
 */
export function newestDistance(rows = []) {
  const per = { pc: 1, kpc: 1e3, mpc: 1e6 };
  const all = rows.map(([d, unit, bib]) => ({
    ly: Number(d) * (per[String(unit).trim().toLowerCase()] ?? NaN) * LY_PER_PC,
    year: Number(String(bib || '').slice(0, 4)) || 0,
  })).filter((x) => x.ly > 0);
  if (!all.length) return null;
  const newest = Math.max(...all.map((x) => x.year));
  const ly = all.filter((x) => x.year === newest).map((x) => x.ly).sort((a, b) => a - b);
  const m = ly.length >> 1;
  return ly.length % 2 ? ly[m] : (ly[m - 1] + ly[m]) / 2;
}

// SIMBAD's identifiers, tidied, for the line of other names.
const NAME_ORDER = [/^M \d/, /^NGC /, /^IC /, /^C \d/, /^Sh2-/, /^LBN /, /^LDN /, /^B \d/, /^vdB /, /^Ced /, /^RCW /, /^Cr /, /^Mel /, /^UGC /, /^PGC /];
export function tidyId(id) {
  return String(id).replace(/\s+/g, ' ').trim().replace(/^Sh 2-/, 'Sh2-').replace(/^VDB /, 'vdB ').replace(/^Collinder /, 'Cr ');
}
/** Up to `max` of the best-known other names, leaving out the ones already shown. */
export function otherNames(ids = [], shown = [], max = 4) {
  const key = (x) => tidyId(x).replace(/\s+/g, '').toUpperCase();
  const skip = new Set(shown.filter(Boolean).map(key));
  const out = [];
  for (const re of NAME_ORDER) {
    for (const id of ids.map(tidyId)) {
      // Not names made from galactic coordinates, such as LBN 085.75-01.48.
      if (re.test(id) && !/\d\.\d/.test(id) && !skip.has(key(id)) && !out.includes(id)) out.push(id);
    }
  }
  return out.slice(0, max);
}

/** Wikipedia page titles to try, most likely first. */
export function wikiTitles(name, names = []) {
  const out = [];
  const add = (t) => { if (t && !out.includes(t)) out.push(t); };
  const n = String(name || '');
  if (n && !/^(SDSS|Custom target)/.test(n) && !/^[A-Za-z]{1,6}\s?\d/.test(n)) add(n);   // a common name, not a catalogue number
  for (const id of [n, ...names].map(tidyId)) {
    let m;
    if ((m = /^M ?(\d+)$/.exec(id))) add(`Messier ${m[1]}`);
    else if ((m = /^(NGC|IC|UGC) ?(\d+)$/.exec(id))) add(`${m[1]} ${m[2]}`);
    else if ((m = /^Sh2-(\d+)$/.exec(id))) add(`Sh 2-${m[1]}`);
    else if ((m = /^C (\d+)$/.exec(id))) add(`Caldwell ${m[1]}`);
  }
  return out.slice(0, 4);
}

// Words that show a Wikipedia page is about something in the sky (and not,
// say, the Pac-Man game for "Pacman").
const SKY_WORDS = /nebula|galax|cluster|constellation|star|remnant|light[- ]years?|astronom|parsec/i;

/** Links for the card: Wikipedia (if a page was found), SIMBAD, the Legacy viewer for SDSS galaxies, NED for galaxies. */
/** Others' pictures of an object on AstroBin: its search by name (the older address, which
 * AstroBin keeps and turns into a search for that object). No account needed. */
export function astrobinUrl(name) {
  return `https://www.astrobin.com/search/?q=${encodeURIComponent(String(name).trim())}`;
}

export function infoLinks({ wiki = null, simbadId = null, galaxy = false, nedName = null, sdss = false, astrobin = null, ra, dec }) {
  const links = [];
  if (wiki) links.push({ label: 'Wikipedia', href: wiki });
  if (astrobin) links.push({ label: 'AstroBin images', href: astrobinUrl(astrobin) });
  // SIMBAD at Harvard: the same database as Strasbourg's, and up when Strasbourg isn't.
  if (simbadId) links.push({ label: 'SIMBAD', href: `https://simbad.cfa.harvard.edu/simbad/sim-id?Ident=${encodeURIComponent(simbadId)}` });
  // SDSS SkyServer's object pages failed too often (error 500): the DESI Legacy
  // Survey viewer shows the galaxy, with SDSS and Legacy catalogue details on a click.
  if (sdss) {
    const at = `ra=${ra.toFixed(5)}&dec=${dec.toFixed(5)}`;
    links.push({ label: 'Legacy viewer', href: `https://www.legacysurvey.org/viewer?${at}&layer=ls-dr10&zoom=16&mark=${ra.toFixed(5)},${dec.toFixed(5)}` });
  }
  if (galaxy) {
    links.push({
      label: 'NED',
      href: nedName
        // NED's older searches answer straight away; the newer pages need their scripts.
        ? `https://ned.ipac.caltech.edu/cgi-bin/objsearch?objname=${encodeURIComponent(nedName).replace(/%20/g, '+')}&extend=no`
        : `https://ned.ipac.caltech.edu/cgi-bin/objsearch?search_type=Near+Position+Search&in_csys=Equatorial&in_equinox=J2000.0&lon=${ra.toFixed(5)}d&lat=${dec.toFixed(5)}d&radius=0.1`,
    });
  }
  return links;
}

// ---- asking -----------------------------------------------------------------

/**
 * Ask every copy at once and use the first good answer (the others are
 * cancelled). A copy that fails or doesn't answer in time is left out for
 * the next few minutes, so a server that's down costs one wait, not one per
 * lookup. If every copy is resting, they're all asked again.
 */
const resting = new Map();   // url → when it may be asked again
const REST_MS = 5 * 60 * 1000;
async function firstAnswer(urls, make, ms = 6000) {
  const now = Date.now();
  const awake = urls.filter((u) => !(resting.get(u) > now));
  if (!awake.length) return null;
  const ctls = awake.map(() => new AbortController());
  const timer = setTimeout(() => ctls.forEach((c) => c.abort()), ms);
  let won = false;
  try {
    return await Promise.any(awake.map(async (url, i) => {
      try {
        const res = await fetch(...make(url, ctls[i].signal));
        if (!res.ok) throw new Error(res.status);
        won = true;
        resting.delete(url);
        ctls.forEach((c, j) => { if (j !== i) c.abort(); });
        return res;
      } catch (e) {
        if (!won) resting.set(url, Date.now() + REST_MS);   // not merely cancelled because another answered
        throw e;
      }
    }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function adql(query) {
  const body = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'json', QUERY: query });
  const res = await firstAnswer(SIMBAD_TAP, (url, signal) => [url, { method: 'POST', body, signal, priority: 'low' }]);
  if (!res) return null;
  try { return (await res.json()).data ?? null; } catch { return null; }
}

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** SIMBAD's record for a name, or for the nearest object within 10″ of ra, dec. */
export async function simbadLookup(names, ra, dec) {
  const cols = 'b.oid, b.main_id, b.otype, b.rvz_redshift, b.galdim_majaxis, b.galdim_minaxis, b.morph_type';
  let row = null;
  for (const name of names.filter(Boolean).map(tidyId)) {
    const ask = /^Sh2-/.test(name) ? name.replace('Sh2-', 'Sh 2-') : name;
    const data = await adql(`SELECT TOP 1 ${cols} FROM basic AS b JOIN ident AS i ON i.oidref = b.oid WHERE i.id = ${quote(ask)}`);
    if (data === null) return null;                                   // SIMBAD can't be reached
    if (data.length) { row = data[0]; break; }
  }
  if (!row && Number.isFinite(ra)) {
    const data = await adql(`SELECT TOP 1 ${cols}, DISTANCE(POINT('ICRS', b.ra, b.dec), POINT('ICRS', ${ra}, ${dec})) AS d FROM basic AS b
      WHERE CONTAINS(POINT('ICRS', b.ra, b.dec), CIRCLE('ICRS', ${ra}, ${dec}, 0.0028)) = 1 ORDER BY d`);
    if (data?.length) row = data[0];
  }
  if (!row) return { found: false };
  const [oid, mainId, otype, z, major, minor, morph] = row;
  const [ids, flux, dist] = await Promise.all([
    adql(`SELECT id FROM ident WHERE oidref = ${Number(oid)}`),
    adql(`SELECT filter, flux FROM flux WHERE oidref = ${Number(oid)} AND filter IN ('V', 'B')`),
    adql(`SELECT dist, unit, bibcode FROM mesDistance WHERE oidref = ${Number(oid)}`),
  ]);
  const mags = Object.fromEntries((flux ?? []).map(([f, v]) => [f, v]));
  return {
    found: true, mainId: tidyId(mainId), otype: String(otype || '').trim(), z, morph: String(morph || '').trim(),
    size: major > 0 ? [major, minor] : null,
    mag: mags.V != null ? { value: mags.V, band: 'V' } : mags.B != null ? { value: mags.B, band: 'B' } : null,
    ids: (ids ?? []).map(([id]) => id), ly: newestDistance(dist ?? []),
  };
}

/** SDSS's magnitude and redshift for the galaxy at ra, dec. */
export async function sdssLookup(ra, dec) {
  const q = new URLSearchParams({
    '-source': 'V/154/sdss16', '-c': `${ra.toFixed(5)} ${dec >= 0 ? '+' : ''}${dec.toFixed(5)}`, '-c.rs': '2',
    '-out': 'rmag,zsp,zph,mode', '-sort': '_r', '-out.max': '5',
  });
  const res = await firstAnswer(VIZIER, (url, signal) => [url + q, { signal, priority: 'low' }]);
  if (!res) return null;
  let cols = null;
  for (const line of (await res.text()).split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const f = line.split('\t').map((x) => x.trim());
    if (!cols) { cols = f; continue; }
    const get = (c) => f[cols.indexOf(c)] ?? '';
    const r = Number(get('rmag'));
    if (!(r > 0)) continue;
    const zsp = Number(get('zsp'));
    const zph = Number(get('zph'));
    return { mag: r, z: get('zsp') !== '' && zsp > 0 ? zsp : get('zph') !== '' && zph > 0 ? zph : null, photometric: !(get('zsp') !== '' && zsp > 0) };
  }
  return null;
}

/** The Wikipedia page for the first title that's about something in the sky, or null. */
export async function wikiPage(titles) {
  for (const t of titles) {
    try {
      const res = await fetch(WIKI + encodeURIComponent(t.replace(/ /g, '_')), { priority: 'low' });
      if (!res.ok) continue;
      const d = await res.json();
      if (d.type === 'standard' && SKY_WORDS.test(`${d.description || ''} ${d.extract || ''}`)) return d.content_urls?.desktop?.page ?? null;
    } catch { /* the next title */ }
  }
  return null;
}

/**
 * The lead picture of the first Wikipedia page that's about something in the
 * sky: { thumb, page } (about 320 px wide), or null. Maps, charts and drawings
 * are skipped: the planner wants a photo.
 */
export async function wikiImage(titles) {
  for (const t of titles) {
    try {
      const res = await fetch(WIKI + encodeURIComponent(t.replace(/ /g, '_')), { priority: 'low' });
      if (!res.ok) continue;
      const d = await res.json();
      if (d.type !== 'standard' || !SKY_WORDS.test(`${d.description || ''} ${d.extract || ''}`)) continue;
      const thumb = d.thumbnail?.source;
      const file = decodeURIComponent(d.originalimage?.source || thumb || '');
      if (!thumb || /\.svg|\.gif|map|chart|location|finder|constellation|diagram/i.test(file)) return null;
      return { thumb, page: d.content_urls?.desktop?.page ?? null };
    } catch { /* the next title */ }
  }
  return null;
}

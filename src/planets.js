// The Moon and planets on the sky: where they are (RA and Dec in J2000, the
// frame the sky pictures use), how bright and how big, for any time.
// Planets from JPL's approximate orbital elements (Standish, valid 1800–2050,
// good to well under an arcminute for the outer planets and a few arcminutes
// for Mercury and Mars), with light time. The Moon from sky.js, turned back to
// J2000 and, given a site, moved by its parallax (up to a degree) to where the
// site sees it. Plenty for showing them on the sky; not for pointing a scope.

import { moonPosition, sunPosition, siderealTime, daysJ2000 } from './sky.js';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const norm = (d) => ((d % 360) + 360) % 360;
const OBLIQUITY = 23.43928;           // J2000
const KM_PER_AU = 149597870.7;
const EARTH_RADIUS_KM = 6378.14;
const MOON_RADIUS_KM = 1737.4;
const SUN_RADIUS_KM = 695700;

// a (AU), e, I, L, long. of perihelion, long. of node (degrees), and their rates per century.
const ELEMENTS = {
  mercury: [[0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593], [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  venus: [[0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255], [0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418]],
  earth: [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0], [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0]],
  mars: [[1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  uranus: [[19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503], [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589]],
  neptune: [[30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574], [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664]],
};

// Name, size at 1 AU (arcseconds across) and brightness (magnitude at 1 AU from
// the sun and the earth, plus a term for the phase angle i in degrees).
export const PLANETS = [
  { id: 'mercury', name: 'Mercury', d1: 6.74, mag: (i) => -0.42 + 0.0380 * i - 0.000273 * i * i + 0.000002 * i ** 3 },
  { id: 'venus', name: 'Venus', d1: 16.92, mag: (i) => -4.40 + 0.0009 * i + 0.000239 * i * i - 0.00000065 * i ** 3 },
  { id: 'mars', name: 'Mars', d1: 9.36, mag: (i) => -1.52 + 0.016 * i },
  { id: 'jupiter', name: 'Jupiter', d1: 196.94, mag: (i) => -9.40 + 0.005 * i },
  { id: 'saturn', name: 'Saturn', d1: 165.6, mag: (i) => -8.88 + 0.044 * i },   // the globe; the rings add up to a magnitude
  { id: 'uranus', name: 'Uranus', d1: 70.48, mag: () => -7.19 },
  { id: 'neptune', name: 'Neptune', d1: 68.3, mag: () => -6.87 },
];

/** Heliocentric ecliptic (J2000) position in AU, x y z. */
export function heliocentric(id, date) {
  const T = daysJ2000(date) / 36525;
  const [e0, rate] = ELEMENTS[id];
  const [a, e, I, L, peri, node] = e0.map((v, k) => v + rate[k] * T);
  const w = peri - node;
  const M = ((norm(L - peri) + 180) % 360) - 180;
  // Kepler's equation, degrees.
  let E = M + R2D * e * Math.sin(M * D2R);
  for (let k = 0; k < 8; k++) {
    const dE = (M - (E - R2D * e * Math.sin(E * D2R))) / (1 - e * Math.cos(E * D2R));
    E += dE;
    if (Math.abs(dE) < 1e-7) break;
  }
  const xp = a * (Math.cos(E * D2R) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E * D2R);
  const cw = Math.cos(w * D2R), sw = Math.sin(w * D2R);
  const cO = Math.cos(node * D2R), sO = Math.sin(node * D2R);
  const cI = Math.cos(I * D2R), sI = Math.sin(I * D2R);
  return [
    (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    (sw * sI) * xp + (cw * sI) * yp,
  ];
}

// Ecliptic x y z (J2000) to RA and Dec in degrees.
function toRaDec([x, y, z]) {
  const ce = Math.cos(OBLIQUITY * D2R), se = Math.sin(OBLIQUITY * D2R);
  const yq = y * ce - z * se;
  const zq = y * se + z * ce;
  return { ra: norm(Math.atan2(yq, x) * R2D), dec: Math.atan2(zq, Math.hypot(x, yq)) * R2D };
}

/** A planet as seen from the earth: RA, Dec (J2000), distance (AU), size (arcsec), magnitude, fraction lit. */
export function planetPosition(id, date) {
  const p = PLANETS.find((q) => q.id === id);
  const earth = heliocentric('earth', date);
  // Where the planet was when the light we see left it.
  let helio = heliocentric(id, date);
  let geo = helio.map((v, k) => v - earth[k]);
  let delta = Math.hypot(...geo);
  helio = heliocentric(id, new Date(date.getTime() - delta * 499.005 * 1000));
  geo = helio.map((v, k) => v - earth[k]);
  delta = Math.hypot(...geo);
  const r = Math.hypot(...helio);
  const R = Math.hypot(...earth);
  const cosI = Math.max(-1, Math.min(1, (r * r + delta * delta - R * R) / (2 * r * delta)));
  const phaseAngle = Math.acos(cosI) * R2D;
  return {
    id, name: p.name, ...toRaDec(geo),
    distAu: delta,
    size: p.d1 / delta,
    mag: p.mag(phaseAngle) + 5 * Math.log10(r * delta),
    lit: (1 + cosI) / 2,
  };
}

/**
 * The Moon: RA, Dec (J2000; as seen from the site when one is given), distance
 * (km), radius (degrees), fraction lit, and the position angle of its lit side
 * (degrees from north through east, pointing at the sun).
 */
export function moonOnSky(date, site = null) {
  const d = daysJ2000(date);
  const m = moonPosition(date);
  // From the equinox of the date back to J2000: precession along the ecliptic.
  const lambda = m.lambda - 1.396971 * (d / 36525);
  const cl = Math.cos(lambda * D2R), sl = Math.sin(lambda * D2R);
  const cb = Math.cos(m.beta * D2R), sb = Math.sin(m.beta * D2R);
  let { ra, dec } = toRaDec([cb * cl, cb * sl, sb]);
  let dist = m.dist;
  if (site && Number.isFinite(site.lat) && Number.isFinite(site.lon)) {
    // Take away the observer's place on the earth (a sphere is close enough).
    const lst = siderealTime(date, site.lon) - 0.0139 * (d / 365.25);   // near enough in J2000
    const moon = [Math.cos(dec * D2R) * Math.cos(ra * D2R), Math.cos(dec * D2R) * Math.sin(ra * D2R), Math.sin(dec * D2R)].map((v) => v * dist);
    const here = [Math.cos(site.lat * D2R) * Math.cos(lst * D2R), Math.cos(site.lat * D2R) * Math.sin(lst * D2R), Math.sin(site.lat * D2R)].map((v) => v * EARTH_RADIUS_KM);
    const v = moon.map((c, k) => c - here[k]);
    dist = Math.hypot(...v);
    ra = norm(Math.atan2(v[1], v[0]) * R2D);
    dec = Math.asin(v[2] / dist) * R2D;
  }
  const back = 1.396971 * (d / 36525);   // precession since J2000 along the ecliptic, degrees
  const sl0 = (sunPosition(date).lambda - back) * D2R;
  const sun = toRaDec([Math.cos(sl0), Math.sin(sl0), 0]);
  const dra = (sun.ra - ra) * D2R;
  const pa = norm(Math.atan2(Math.cos(sun.dec * D2R) * Math.sin(dra),
    Math.sin(sun.dec * D2R) * Math.cos(dec * D2R) - Math.cos(sun.dec * D2R) * Math.sin(dec * D2R) * Math.cos(dra)) * R2D);
  const cosPsi = Math.sin(sun.dec * D2R) * Math.sin(dec * D2R) + Math.cos(sun.dec * D2R) * Math.cos(dec * D2R) * Math.cos(dra);
  return {
    id: 'moon', name: 'Moon', ra, dec, dist,
    radius: Math.asin(MOON_RADIUS_KM / dist) * R2D,
    lit: (1 - cosPsi) / 2,
    litPa: pa,
  };
}

/**
 * The lit part of the Moon as an outline of RA, Dec points: the bright limb
 * round the side facing the sun, then back along the terminator.
 */
export function litOutline(moon, steps = 24) {
  const { ra, dec, radius: r, lit, litPa } = moon;
  if (lit < 0.005) return [];
  const k = 2 * lit - 1;                 // the terminator's width, −1 (new) to 1 (full)
  const pts = [];
  const put = (u, v) => {
    // u towards the sun, v at right angles; turn by the lit side's angle to north and east.
    const east = u * Math.sin(litPa * D2R) + v * Math.cos(litPa * D2R);
    const north = u * Math.cos(litPa * D2R) - v * Math.sin(litPa * D2R);
    pts.push([norm(ra + east / Math.cos(dec * D2R)), dec + north]);
  };
  for (let s = 0; s <= steps; s++) {
    const t = (-90 + (180 * s) / steps) * D2R;
    put(r * Math.cos(t), r * Math.sin(t));
  }
  for (let s = 1; s < steps; s++) {
    const t = (90 - (180 * s) / steps) * D2R;
    put(r * k * Math.cos(t), r * Math.sin(t));
  }
  return pts;
}

/** The Sun: RA, Dec (J2000), distance (km) and radius (degrees). Its parallax (9″) is left out. */
export function sunOnSky(date) {
  const d = daysJ2000(date);
  const l = (sunPosition(date).lambda - 1.396971 * (d / 36525)) * D2R;
  const g = (357.528 + 0.9856003 * d) * D2R;
  const dist = (1.00014 - 0.01671 * Math.cos(g) - 0.00014 * Math.cos(2 * g)) * KM_PER_AU;
  return { id: 'sun', name: 'Sun', ...toRaDec([Math.cos(l), Math.sin(l), 0]), dist, radius: Math.asin(SUN_RADIUS_KM / dist) * R2D };
}

/** Everything to draw at a time: the Moon and the seven planets. */
export function solarSystem(date, site = null) {
  return [moonOnSky(date, site), ...PLANETS.map((p) => planetPosition(p.id, date))];
}

/** "Magnitude −2.4", with a true minus sign. */
export const magText = (m) => `Magnitude ${m < 0 ? '−' : ''}${Math.abs(m).toFixed(1)}`;

/** The Moon's age in days since new, from how far it is round from the sun (0 to 29.5). */
export function moonAge(date) {
  const e = norm(moonPosition(date).lambda - sunPosition(date).lambda);
  return (e / 360) * 29.530589;
}

/**
 * How far to keep targets from the Moon, in degrees: the classic moon-avoidance
 * Lorentzian (from ACP, used by N.I.N.A.'s Target Scheduler): `distance` at full
 * Moon, half of it `width` days before or after. A distance of 0 turns it off.
 */
export function keepAway(date, { distance = 120, width = 14 } = {}) {
  if (!(distance > 0) || !(width > 0)) return 0;
  const fromFull = Math.abs(moonAge(date) - 29.530589 / 2);
  return distance / (1 + (fromFull / width) ** 2);
}

/** Points round a circle on the sky, `radius` degrees from a centre: [[ra, dec], …]. */
export function skyCircle(ra, dec, radius, steps = 120) {
  const pts = [];
  const d = dec * D2R, r = radius * D2R;
  for (let s = 0; s <= steps; s++) {
    const b = (360 * s / steps) * D2R;   // bearing from north through east
    const lat = Math.asin(Math.sin(d) * Math.cos(r) + Math.cos(d) * Math.sin(r) * Math.cos(b));
    const dra = Math.atan2(Math.sin(b) * Math.sin(r) * Math.cos(d), Math.cos(r) - Math.sin(d) * Math.sin(lat));
    pts.push([norm(ra + dra * R2D), lat * R2D]);
  }
  return pts;
}

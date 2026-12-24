// A site's own horizon: trees and houses, as altitude by azimuth.
//
// Read from a Stellarium landscape's horizon list (horizon.txt, "az alt" per
// line, as with polygonal_horizon_list_mode = azDeg_altDeg) or a N.I.N.A.
// horizon file (.hrz, the same two columns). Azimuth is from north through east.

/**
 * The points of a horizon file in the file's order: [[az, alt], ...], or null
 * if it holds fewer than 3 usable points. `altFirst` reads files whose first
 * column is the altitude (Stellarium's altDeg_azDeg mode); `turn` adds degrees
 * to every azimuth (polygonal_angle_rotatez).
 */
export function parseHorizon(text, { altFirst = false, turn = 0 } = {}) {
  const points = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim();
    if (!line) continue;
    const nums = line.split(/[\s,]+/).map(Number);
    if (nums.length < 2 || !Number.isFinite(nums[0]) || !Number.isFinite(nums[1])) continue;
    let [az, alt] = altFirst ? [nums[1], nums[0]] : [nums[0], nums[1]];
    if (alt < -90 || alt > 90) continue;
    az = (((az + turn) % 360) + 360) % 360;
    points.push([round(az), round(Math.max(-10, alt))]);
  }
  // Kept in order: the outline can step back in azimuth where a tree overhangs,
  // and sorting would cut a false gap there.
  return points.length >= 3 ? points : null;
}

/** Reads Stellarium's landscape.ini settings that change how the list is read, if given one. */
export function stellariumOptions(ini) {
  const get = (k) => String(ini || '').match(new RegExp(`^\\s*${k}\\s*=\\s*(.+?)\\s*$`, 'm'))?.[1];
  return {
    altFirst: /altdeg_azdeg|altrad_azrad/i.test(get('polygonal_horizon_list_mode') || ''),
    turn: Number(get('polygonal_angle_rotatez')) || 0,
  };
}

/**
 * The horizon's altitude at an azimuth: the outline is joined point to point
 * (the last back to the first, round north), each edge the short way round, and
 * where edges overlap (an overhang) the highest counts.
 */
export function horizonAt(points, az) {
  if (!points?.length) return -90;
  const a = ((az % 360) + 360) % 360;
  const turn = (d) => ((((d + 540) % 360) + 360) % 360) - 180;   // -180..180
  let best = -90;
  for (let i = 0; i < points.length; i++) {
    const [az0, alt0] = points[i];
    const [az1, alt1] = points[(i + 1) % points.length];
    const d = turn(az1 - az0);
    const off = turn(a - az0);
    if (Math.abs(d) < 1e-9) {
      if (Math.abs(off) < 1e-9) best = Math.max(best, alt0, alt1);   // a straight-up edge
      continue;
    }
    const f = off / d;
    if (f >= -1e-9 && f <= 1 + 1e-9) best = Math.max(best, alt0 + (alt1 - alt0) * f);
  }
  return best;
}

/** A horizon as a file's text: "azimuth altitude" per line, as Stellarium, N.I.N.A. (.hrz) and Load horizon file read it. */
export const horizonText = (points) => `${points.map(([az, alt]) => `${az} ${alt}`).join('\n')}\n`;

/** Lowest and highest altitude of a horizon, for a short description. */
export function horizonRange(points) {
  const alts = points.map((p) => p[1]);
  return { low: Math.min(...alts), high: Math.max(...alts) };
}

const round = (v) => Math.round(v * 100) / 100;

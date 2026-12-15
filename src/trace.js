// Tracing a site's horizon with a phone: where the back camera points, from
// the phone's motion sensors, and the skyline built from a sweep.
//
// The sensors give the phone's attitude as three angles (alpha, beta, gamma:
// the W3C DeviceOrientation frame, east-north-up). The back camera looks out
// along the phone's -Z axis; turned into the world frame that gives its
// azimuth (from north through east) and altitude. Altitude comes from gravity
// and is good to about a degree; azimuth comes from the compass, which can be
// several degrees out (more near metal), so a trace can be turned to match the
// Sun or Moon.

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const norm = (a) => ((a % 360) + 360) % 360;
/** The short way from a to b, -180..180. */
export const turnBetween = (a, b) => ((((b - a + 540) % 360) + 360) % 360) - 180;

/**
 * Where the back camera points for a phone attitude: { az, alt } in degrees.
 * alpha must be measured from north (an absolute reading) for az to mean
 * anything; otherwise az is off by a constant, which `compassOffset` finds.
 */
export function cameraPointing(alpha, beta, gamma) {
  const sA = Math.sin(alpha * D2R), cA = Math.cos(alpha * D2R);
  const sB = Math.sin(beta * D2R), cB = Math.cos(beta * D2R);
  const sG = Math.sin(gamma * D2R), cG = Math.cos(gamma * D2R);
  // -Z of the phone in the world: minus the third column of Rz(alpha)·Rx(beta)·Ry(gamma).
  const x = -(cG * sA * sB + cA * sG);
  const y = -(sA * sG - cA * cG * sB);
  const z = -(cB * cG);
  // The world's x is east and y north (alpha grows anticlockwise seen from above,
  // so a compass heading is 360 - alpha).
  const az = norm(Math.atan2(x, y) * R2D);
  const alt = Math.asin(Math.max(-1, Math.min(1, z))) * R2D;
  return { az, alt };
}

/**
 * An iPhone's sensors give alpha from wherever the phone faced when they
 * started, and the compass separately (webkitCompassHeading, clockwise from
 * north, for the direction the phone's back faces when it's held up). The
 * offset that turns the first into the second: the circular mean over the
 * readings so far, as [{ az, heading }].
 */
export function compassOffset(pairs) {
  let s = 0, c = 0;
  for (const { az, heading } of pairs) {
    const d = turnBetween(az, heading) * D2R;
    s += Math.sin(d);
    c += Math.cos(d);
  }
  return pairs.length ? Math.atan2(s, c) * R2D : 0;
}

/** Readings of a sweep, as { az, alt }, turned into a skyline at every `step` degrees. */
export class Skyline {
  constructor(step = 1) {
    this.step = step;
    this.bins = new Map(); // bin number → altitudes read there in the latest pass over it
    this.pass = new Map(); // bin number → which recording filled it
    this.recording = 0;
  }

  /** A new press of Record: the bins it passes over are read afresh (sweep again to correct a part). */
  start() { this.recording += 1; }

  add(az, alt) {
    if (!Number.isFinite(az) || !Number.isFinite(alt) || alt < -20 || alt > 85) return;
    const n = Math.round(norm(az) / this.step) % Math.round(360 / this.step);
    if (this.pass.get(n) !== this.recording) { this.pass.set(n, this.recording); this.bins.set(n, []); }
    this.bins.get(n).push(alt);
  }

  /** How much of the way round has a reading, 0..1. */
  coverage() { return this.bins.size / Math.round(360 / this.step); }

  /** The altitude read at a bin (the median of its readings), or null. */
  altAt(n) {
    const v = this.bins.get(n);
    if (!v?.length) return null;
    const s = [...v].sort((a, b) => a - b);
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  }

  /**
   * The horizon as [[az, alt], ...] in azimuth order, with `turn` degrees added
   * to every azimuth and `lift` to every altitude (a calibration), lightly
   * smoothed over neighbouring degrees. Null until a quarter of the way round
   * is covered. Gaps are left: the planner joins points round them.
   */
  points({ turn = 0, lift = 0 } = {}) {
    if (this.coverage() < 0.25) return null;
    const count = Math.round(360 / this.step);
    const out = [];
    for (let n = 0; n < count; n++) {
      const here = this.altAt(n);
      if (here == null) continue;
      // A three-bin median keeps tree edges sharp but drops a single bad reading.
      const near = [this.altAt((n + count - 1) % count), here, this.altAt((n + 1) % count)].filter((v) => v != null).sort((a, b) => a - b);
      const alt = near[Math.floor(near.length / 2)];
      out.push([round(norm(n * this.step + turn)), round(Math.max(-10, alt + lift))]);
    }
    out.sort((a, b) => a[0] - b[0]);
    // Fewer points where the skyline is flat: drop a point on a straight line between its neighbours.
    const keep = out.filter((p, i) => {
      if (i === 0 || i === out.length - 1 || p[0] % 15 === 0) return true;
      const [a0, h0] = out[i - 1];
      const [a1, h1] = out[i + 1];
      if (a1 - a0 > 3 * this.step) return true;
      const f = (p[0] - a0) / (a1 - a0);
      return Math.abs(h0 + (h1 - h0) * f - p[1]) > 0.15;
    });
    return keep.length >= 3 ? keep : null;
  }
}

const round = (v) => Math.round(v * 10) / 10;

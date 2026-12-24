// Point the phone at the sky: the planner's sky view follows where the back
// of the phone points, from its compass and tilt, the way a planetarium app
// does. Being tried out with horizon tracing: shown only after opening the
// planner once with ?trace, on phones and tablets.
//
// The pointing is worked out as in src/trace.js. The compass can be several
// degrees out (more near metal), so Line up lets the user drag a star they can
// see into the crosshair, and the difference is kept for the rest of the run.

import { cameraPointing, compassOffset, turnBetween } from './trace.js';
import { tryingOut } from './traceview.js';

/** Whether this device can point at the sky (the same sensors as tracing), and it's being tried out here. */
export const canPoint = () => tryingOut();

/** Ask for the motion sensors (iPhone and iPad ask once; must come from a tap). */
export async function askSensors() {
  if (typeof DeviceOrientationEvent?.requestPermission !== 'function') return;
  let answer = 'denied';
  try { answer = await DeviceOrientationEvent.requestPermission(); } catch { /* denied */ }
  if (answer !== 'granted') {
    throw new Error('Pointing needs the phone’s motion sensors. Allow Motion & Orientation Access for this site (Settings → Apps → Safari → Advanced → Website Data, or reload and allow it when asked).');
  }
}

/**
 * Follow the phone. onReading({ az, alt, north }) is called as the sensors
 * change (az from north through east, alt up from the horizon, smoothed;
 * north false while there's no compass yet). Returns { stop() }.
 */
export function followPhone(onReading) {
  let absolute = false;
  let haveCompass = false;
  let pairs = [];
  let smooth = null;
  const R = Math.PI / 180;
  const onOrientation = (e) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    if (e.type === 'deviceorientationabsolute' || e.absolute === true) absolute = true;
    else if (absolute) return;
    const raw = cameraPointing(e.alpha, e.beta, e.gamma);
    let az = raw.az;
    if (!absolute && Number.isFinite(e.webkitCompassHeading) && e.webkitCompassAccuracy >= 0) {
      haveCompass = true;
      if (Math.abs(raw.alt) < 50) {
        pairs.push({ az: raw.az, heading: e.webkitCompassHeading });
        if (pairs.length > 400) pairs = pairs.slice(-400);
      }
    }
    if (haveCompass) az = raw.az + compassOffset(pairs);
    const v = [Math.cos(raw.alt * R) * Math.sin(az * R), Math.cos(raw.alt * R) * Math.cos(az * R), Math.sin(raw.alt * R)];
    // Steady enough to read, quick enough to follow a sweep.
    smooth = smooth ? smooth.map((s, i) => s * 0.75 + v[i] * 0.25) : v;
    const [x, y, z] = smooth;
    onReading({
      az: ((Math.atan2(x, y) / R) % 360 + 360) % 360,
      alt: Math.asin(Math.max(-1, Math.min(1, z / Math.hypot(x, y, z)))) / R,
      north: absolute || haveCompass,
    });
  };
  window.addEventListener('deviceorientationabsolute', onOrientation);
  window.addEventListener('deviceorientation', onOrientation);
  return {
    stop() {
      window.removeEventListener('deviceorientationabsolute', onOrientation);
      window.removeEventListener('deviceorientation', onOrientation);
    },
  };
}

/** The correction Line up finds: what to add to the phone's reading to get where it really points. */
export const lineUpCorrection = (phone, real) => ({ az: turnBetween(phone.az, real.az), alt: real.alt - phone.alt });

/** A reading with a correction applied. */
export const corrected = (p, c) => ({ ...p, az: (((p.az + c.az) % 360) + 360) % 360, alt: Math.max(-90, Math.min(90, p.alt + c.alt)) });

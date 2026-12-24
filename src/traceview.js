// Trace the horizon with this phone: a full-screen view with the back camera
// and a crosshair. Put the crosshair on the skyline and tap Mark point, turn and
// mark again all the way round (or hold Sweep and turn slowly); the planner reads
// where the phone points (src/trace.js) and keeps the outline as the site's horizon. Phones and tablets only: a computer has
// no compass or tilt sensors, and keeps loading horizon files.

import { cameraPointing, compassOffset, Skyline, turnBetween } from './trace.js';
import { sunPosition, moonPosition, altAz, moonAltitude } from './sky.js';

const FLAG = 'atp-trace';

const hasSensors = () => typeof window.DeviceOrientationEvent !== 'undefined' && matchMedia('(pointer: coarse)').matches;

/** Whether this device can trace: a phone or tablet, in its browser or in an app that gives the page the camera. */
export function canTrace() {
  // (window.atpAppTrace: the app said so in its info reply; older apps have no camera permission.)
  const inApp = !!window.webkit?.messageHandlers?.plannerApp;
  return hasSensors() && (!inApp || window.atpAppTrace === true);
}

/** Features still being tried out: only after opening the planner once with ?trace. */
export function tryingOut() {
  try {
    if (new URLSearchParams(location.search).has('trace')) localStorage.setItem(FLAG, '1');
    return localStorage.getItem(FLAG) === '1' && hasSensors();
  } catch { return false; }
}

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k);
  return n;
};

/**
 * Open the trace view. `site` is { lat, lon } when known (for lining the trace
 * up on the Sun or Moon). Resolves with { name, points } to keep, or null.
 * Must be called from a tap: iPhones only ask for the sensors then.
 */
export async function openTrace(site) {
  // iPhone and iPad ask for the motion sensors once; it has to come from the tap.
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    let answer = 'denied';
    try { answer = await DeviceOrientationEvent.requestPermission(); } catch { /* denied */ }
    if (answer !== 'granted') {
      throw new Error('The planner needs the phone’s motion sensors to trace the horizon. Allow Motion & Orientation Access for this site (Settings → Apps → Safari → Advanced → Website Data, or reload and allow it when asked).');
    }
  }

  const skyline = new Skyline(1);
  const marks = [];         // points marked one by one: { az, alt } as read (before lining up)
  let recording = false;
  let compassPairs = [];
  let absolute = false;     // alpha read from north (Android's absolute event)
  let haveCompass = false;  // an iPhone's compass heading
  let smooth = null;        // pointing, smoothed: unit vector [east, north, up]
  let calTurn = 0;
  let calLift = 0;
  let calNote = '';
  let stream = null;

  const video = el('video', { class: 'trace-video', autoplay: true, muted: true, playsinline: true });
  const readout = el('div', { class: 'trace-readout' }, 'Waiting for the sensors…');
  const status = el('p', { class: 'trace-status' }, 'Put the crosshair on the skyline (a roof edge, a treetop, a dip) and tap Mark point. Turn and mark the next one, all the way round: a point wherever the skyline bends. Or hold Sweep and turn slowly.');
  const strip = el('canvas', { class: 'trace-strip', width: 720, height: 120, 'aria-label': 'The skyline traced so far' });
  const record = el('button', { type: 'button', class: 'ghost small trace-sweep' }, 'Hold to sweep');
  const mark = el('button', { type: 'button', class: 'trace-record' }, '+ Mark point');
  const undo = el('button', { type: 'button', class: 'ghost small', disabled: true }, 'Undo point');
  const done = el('button', { type: 'button', class: 'primary' }, 'Use this horizon');
  const cancel = el('button', { type: 'button', class: 'ghost' }, 'Cancel');
  const cross = el('div', { class: 'trace-cross', 'aria-hidden': 'true' });
  const calRow = el('div', { class: 'trace-cal' });
  const dialog = el('dialog', { class: 'trace-dialog', 'aria-label': 'Trace the horizon' },
    video,
    cross,
    el('div', { class: 'trace-top' }, readout, status),
    el('div', { class: 'trace-bottom' }, strip, calRow,
      el('div', { class: 'trace-buttons trace-more' }, undo, record),
      el('div', { class: 'trace-buttons' }, cancel, mark, done)));
  document.body.append(dialog);


  const pointing = () => {
    if (!smooth) return null;
    const [x, y, z] = smooth;
    const az = (Math.atan2(x, y) * 180) / Math.PI;
    const alt = (Math.asin(Math.max(-1, Math.min(1, z / Math.hypot(x, y, z)))) * 180) / Math.PI;
    return { az: ((az % 360) + 360) % 360, alt };
  };

  const onOrientation = (e) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    if (e.type === 'deviceorientationabsolute' || e.absolute === true) absolute = true;
    else if (absolute) return; // the absolute event is coming: ignore the relative one
    const raw = cameraPointing(e.alpha, e.beta, e.gamma);
    let az = raw.az;
    if (!absolute && Number.isFinite(e.webkitCompassHeading) && e.webkitCompassAccuracy >= 0) {
      haveCompass = true;
      // The heading means the camera's direction only while the phone is held up.
      if (Math.abs(raw.alt) < 50) {
        compassPairs.push({ az: raw.az, heading: e.webkitCompassHeading });
        if (compassPairs.length > 400) compassPairs = compassPairs.slice(-400);
      }
    }
    if (haveCompass) az = raw.az + compassOffset(compassPairs);
    const r = Math.PI / 180;
    const v = [Math.cos(raw.alt * r) * Math.sin(az * r), Math.cos(raw.alt * r) * Math.cos(az * r), Math.sin(raw.alt * r)];
    smooth = smooth ? smooth.map((s, i) => s * 0.6 + v[i] * 0.4) : v;
    const p = pointing();
    if (recording) skyline.add(p.az, p.alt);
    show(p);
  };

  let drawn = 0;
  function show(p) {
    const north = absolute || haveCompass;
    const shownAz = ((p.az + calTurn) % 360 + 360) % 360;
    const got = marks.length ? `${marks.length} point${marks.length > 1 ? 's' : ''}` : `${Math.round(skyline.coverage() * 100)}% of the way round`;
    readout.textContent = `${north ? `Facing ${Math.round(shownAz)}° (${compassPoint(shownAz)})` : 'No compass: line it up on the Sun or Moon'} · ${(p.alt + calLift).toFixed(1)}° up · ${got}`;
    const now = performance.now();
    if (now - drawn > 100) { drawn = now; drawStrip(shownAz); }
  }

  function drawStrip(markAz) {
    const g = strip.getContext('2d');
    const W = strip.width, H = strip.height, top = 45, bottom = -5;
    const y = (alt) => ((top - alt) / (top - bottom)) * H;
    const x = (az) => (az / 360) * W;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgb(5 7 12 / 0.6)';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgb(255 255 255 / 0.15)';
    g.fillStyle = 'rgb(255 255 255 / 0.55)';
    g.font = '16px system-ui, sans-serif';
    for (const [az, label] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']]) {
      g.beginPath(); g.moveTo(x(az), 0); g.lineTo(x(az), H); g.stroke();
      g.fillText(label, x(az) + 4, 18);
    }
    g.beginPath(); g.moveTo(0, y(0)); g.lineTo(W, y(0)); g.stroke();
    // Every degree read so far, as solid ground below the skyline.
    g.fillStyle = 'rgb(59 179 161 / 0.85)';
    const bin = W / 360;
    for (let n = 0; n < 360; n++) {
      const alt = skyline.altAt(n);
      if (alt == null) continue;
      const az = (((n + calTurn) % 360) + 360) % 360;
      g.fillRect(x(az) - bin / 2, y(alt + calLift), bin + 0.5, H - y(alt + calLift));
    }
    // Marked points, joined in azimuth order (the way the planner will join them).
    if (marks.length) {
      const pts = marks.map((m) => [(((m.az + calTurn) % 360) + 360) % 360, m.alt + calLift]).sort((a, b) => a[0] - b[0]);
      g.strokeStyle = '#3bb3a1';
      g.lineWidth = 2;
      g.beginPath();
      pts.forEach(([az, alt], i) => (i ? g.lineTo(x(az), y(alt)) : g.moveTo(x(az), y(alt))));
      g.stroke();
      g.lineWidth = 1;
      g.fillStyle = '#fff';
      for (const [az, alt] of pts) { g.beginPath(); g.arc(x(az), y(alt), 4, 0, 2 * Math.PI); g.fill(); }
    }
    if (Number.isFinite(markAz)) {
      g.strokeStyle = '#f0b45a';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(x(markAz), 0); g.lineTo(x(markAz), H); g.stroke();
      g.lineWidth = 1;
    }
  }

  // Lining up on the Sun or Moon: turns (and lifts) the whole trace to match.
  function calButtons() {
    calRow.replaceChildren();
    if (!site || !Number.isFinite(site.lat) || !Number.isFinite(site.lon)) {
      calRow.append(el('span', { class: 'hint' }, 'Add the site’s latitude and longitude to line the trace up on the Sun or Moon.'));
      return;
    }
    const now = new Date();
    const bodies = [];
    const s = sunPosition(now);
    const sun = altAz(s.ra, s.dec, site.lat, site.lon, now);
    if (sun.alt > 2) bodies.push(['Sun', sun]);
    const m = moonPosition(now);
    const moon = { az: altAz(m.ra, m.dec, site.lat, site.lon, now).az, alt: moonAltitude(site.lat, site.lon, now) };
    if (moon.alt > 2) bodies.push(['Moon', moon]);
    if (!bodies.length) {
      calRow.append(el('span', { class: 'hint' }, calNote || 'The Sun and Moon are down: the compass alone sets the directions (it can be a few degrees out).'));
      return;
    }
    for (const [name, pos] of bodies) {
      calRow.append(el('button', {
        type: 'button', class: 'ghost small',
        title: `Put the crosshair on the ${name} and tap${name === 'Sun' ? ' (a quick look through the phone’s camera only; never through a telescope or binoculars)' : ''}`,
        onclick: () => {
          const p = pointing();
          if (!p) return;
          calTurn = turnBetween(p.az, pos.az);
          calLift = Math.max(-5, Math.min(5, pos.alt - p.alt));
          calNote = `Lined up on the ${name}: turned ${calTurn >= 0 ? '+' : ''}${calTurn.toFixed(1)}°.`;
          calButtons();
          show(p);
        },
      }, `Crosshair on the ${name}: line up`));
    }
    if (calNote) calRow.append(el('span', { class: 'hint' }, calNote));
  }
  calButtons();

  const startRec = (e) => { e.preventDefault(); recording = true; skyline.start(); record.classList.add('on'); record.textContent = 'Sweeping… turn slowly'; };
  const stopRec = () => { if (!recording) return; recording = false; record.classList.remove('on'); record.textContent = 'Hold to sweep'; const p = pointing(); if (p) { drawn = 0; show(p); } };
  mark.addEventListener('click', () => {
    const p = pointing();
    if (!p) return;
    marks.push(p);
    undo.disabled = false;
    cross.classList.remove('marked');
    void cross.offsetWidth; // restart the flash
    cross.classList.add('marked');
    status.classList.remove('warn');
    status.textContent = `Point ${marks.length} at ${Math.round((((p.az + calTurn) % 360) + 360) % 360)}°, ${(p.alt + calLift).toFixed(1)}° up. Turn to the next bend in the skyline and mark again.`;
    drawn = 0;
    show(p);
  });
  undo.addEventListener('click', () => {
    marks.pop();
    undo.disabled = !marks.length;
    const p = pointing();
    drawn = 0;
    if (p) show(p); else drawStrip();
  });
  record.addEventListener('pointerdown', startRec);
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) record.addEventListener(t, stopRec);
  record.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('deviceorientationabsolute', onOrientation);
  window.addEventListener('deviceorientation', onOrientation);
  // Nothing from the sensors after a few seconds: say so.
  const quiet = setTimeout(() => { if (!smooth) readout.textContent = 'This device isn’t sending compass or tilt readings, so it can’t trace a horizon. Load a horizon file instead.'; }, 4000);

  dialog.showModal();
  drawStrip();
  // The back camera as a guide (asked for once the view is up); without it the crosshair still works.
  let closed = false;
  dialog.classList.add('no-camera');
  navigator.mediaDevices?.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }).then((s) => {
    if (closed) { s.getTracks().forEach((tr) => tr.stop()); return; }
    stream = s;
    video.srcObject = s;
    dialog.classList.remove('no-camera');
  }).catch(() => { /* no camera: the crosshair alone */ });

  const combine = () => combineTrace(skyline, marks, calTurn, calLift);

  return new Promise((resolve) => {
    const finish = (value) => {
      closed = true;
      clearTimeout(quiet);
      window.removeEventListener('deviceorientationabsolute', onOrientation);
      window.removeEventListener('deviceorientation', onOrientation);
      stream?.getTracks().forEach((t) => t.stop());
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    cancel.addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    done.addEventListener('click', () => {
      const points = combine();
      const gap = biggestGap(points);
      const enough = points.length >= 4 && gap <= 120 && (marks.length >= 4 || skyline.coverage() >= 0.5);
      if (!enough) {
        status.textContent = points.length < 4
          ? 'Not enough yet: mark at least four points round the skyline (the more the better).'
          : `Not all the way round yet: the biggest gap is ${Math.round(gap)}°. Mark a few points there too; gaps are joined straight across.`;
        status.classList.add('warn');
        return;
      }
      const date = new Date().toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
      finish({ name: `Traced with this phone, ${date}`, points, traced: true });
    });
  });
}

/** The swept outline and the marked points together, as [[az, alt], ...] in azimuth order; a mark wins within 1°. */
function combineTrace(skyline, marks, turn, lift) {
  const r = (v) => Math.round(v * 10) / 10;
  const norm = (a) => ((a % 360) + 360) % 360;
  let out = (skyline.coverage() >= 0.25 ? skyline.points({ turn, lift }) : null) || [];
  for (const m of marks) {
    const az = r(norm(m.az + turn));
    out = out.filter(([a]) => Math.abs(turnBetween(a, az)) >= 1);
    out.push([az, r(Math.max(-10, m.alt + lift))]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** The widest stretch of azimuth with no point, wrapping round north. */
function biggestGap(points) {
  if (points.length < 2) return 360;
  let gap = 360 - points[points.length - 1][0] + points[0][0];
  for (let i = 1; i < points.length; i++) gap = Math.max(gap, points[i][0] - points[i - 1][0]);
  return gap;
}

const compassPoint = (az) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(az / 45) % 8];

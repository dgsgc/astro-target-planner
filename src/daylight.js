// Daylight and twilight on the sky, as an impression: how the sky over the
// rig's site is coloured for the sun's height, from blue day through the glow
// after sunset to full night (the sun 18° down), when nothing is drawn.
// Drawn on its own canvas between the sky picture and the frames and labels.

const D2R = Math.PI / 180;

// By the sun's altitude: overhead, the horizon away from the sun and the
// horizon towards it, each as red, green, blue and how much of the sky
// picture it covers; then how high (degrees) the sunward glow reaches, and
// how closely it keeps to the sun's direction.
const LIGHT = [
  [-18, [6, 10, 28, 0], [8, 12, 30, 0], [40, 40, 70, 0], 8, 5],
  [-15, [6, 11, 31, 0.07], [9, 14, 34, 0.09], [62, 54, 86, 0.28], 9, 4.5],
  [-12, [8, 15, 40, 0.2], [13, 20, 46, 0.24], [112, 80, 94, 0.52], 10, 4],
  [-6, [24, 42, 90, 0.58], [46, 58, 98, 0.66], [232, 132, 78, 0.86], 13, 2.5],
  [-3, [42, 70, 128, 0.74], [88, 92, 130, 0.8], [250, 156, 86, 0.9], 15, 2],
  [0, [60, 98, 162, 0.84], [140, 142, 170, 0.87], [255, 184, 112, 0.92], 17, 1.7],
  [6, [58, 112, 188, 0.89], [152, 182, 212, 0.9], [238, 214, 178, 0.92], 18, 1.5],
  [15, [54, 114, 196, 0.9], [158, 196, 228, 0.9], [184, 212, 234, 0.91], 18, 1.2],
];
const mix = (a, b, f) => a + (b - a) * f;
const mixAll = (a, b, f) => (Array.isArray(a) ? a.map((v, i) => mix(v, b[i], f)) : mix(a, b, f));

/** The sky's light for the sun's altitude, or null at full night. */
export function lightFor(sunAlt) {
  if (!(sunAlt > LIGHT[0][0])) return null;
  let k = 1;
  while (k < LIGHT.length - 1 && LIGHT[k][0] < sunAlt) k++;
  const a = LIGHT[k - 1], b = LIGHT[k];
  const f = Math.min(1, (sunAlt - a[0]) / (b[0] - a[0]));
  const [, high, away, sunward, reach, narrow] = a.map((v, i) => mixAll(v, b[i], f));
  // The glare round the sun itself: whole while it's up, gone once it has set.
  const glare = Math.max(0, Math.min(1, (sunAlt + 1.2) / 1.5));
  const low = Math.max(0, Math.min(1, sunAlt / 12));
  return { high, away, sunward, reach, narrow, glare, glareColour: [255, mix(214, 250, low), mix(150, 232, low)] };
}

/**
 * The colour over one place in the sky, into out[at…]: red, green, blue and
 * cover (0 to 255). alt: its altitude; towards: the cosine of its azimuth from
 * the sun's (1 towards it, −1 away); apart: degrees from the sun.
 */
export function skyColour(light, alt, towards, apart, out, at = 0) {
  const low = Math.exp(-alt / 16);
  const glow = Math.exp(-alt / light.reach) * ((1 + towards) / 2) ** light.narrow;
  const glare = light.glare * Math.min(1, 0.95 * Math.exp(-apart / 2.5) + 0.4 * Math.exp(-apart / 14));
  for (let i = 0; i < 4; i++) {
    let v = mix(mix(light.high[i], light.away[i], low), light.sunward[i], glow);
    if (glare > 0) v = mix(v, i < 3 ? light.glareColour[i] : 1, glare);
    out[at + i] = i < 3 ? v : v * 255;
  }
}

const unit = (ra, dec) => [Math.cos(dec * D2R) * Math.cos(ra * D2R), Math.cos(dec * D2R) * Math.sin(ra * D2R), Math.sin(dec * D2R)];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const PIXEL = 4;    // screen pixels to each drawn one, smoothed when stretched
const CELL = 8;     // drawn pixels between the places asked of the sky view

/**
 * Draw the daylight over the sky view. `where()` gives { sun: [ra, dec],
 * overhead: [ra, dec], sunAlt } in J2000, or null for none.
 */
export function daylightLayer(aladin, box, where) {
  let canvas = null;
  let waiting = 0;
  const place = (x, y) => {
    let p = null;
    try { p = aladin.pix2world(x, y, 'j2000'); } catch { /* off the edge of the sky */ }
    return p && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? unit(p[0], p[1]) : null;
  };
  // How far the sky reaches from the middle of the view, in screen pixels.
  function rimRadius(w, h) {
    let inside = 0, outside = Math.hypot(w, h);
    for (let n = 0; n < 14; n++) {
      const r = (inside + outside) / 2;
      if (place(w / 2 + r, h / 2)) inside = r; else outside = r;
    }
    return inside;
  }
  function draw() {
    waiting = 0;
    const at = where();
    const light = at && lightFor(at.sunAlt);
    if (!light) { if (canvas) canvas.style.display = 'none'; return; }
    if (!canvas) {
      canvas = document.createElement('canvas');
      // Placed here rather than in style.css, so a stale cached style sheet can't leave it covering the sky.
      canvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
      const picture = box.querySelector('.aladin-imageCanvas');
      if (picture) picture.after(canvas); else return;
    }
    const [w, h] = aladin.getSize();
    const cols = Math.ceil(w / PIXEL), rows = Math.ceil(h / PIXEL);
    if (!cols || !rows) return;
    if (canvas.width !== cols) canvas.width = cols;
    if (canvas.height !== rows) canvas.height = rows;
    canvas.style.width = `${cols * PIXEL}px`;
    canvas.style.height = `${rows * PIXEL}px`;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(cols, rows);
    const up = unit(...at.overhead);
    const sun = unit(...at.sun);
    // Ask the sky view for a coarse net of places and fill in between them,
    // which is quick enough to follow a drag.
    const nx = Math.ceil(cols / CELL) + 1, ny = Math.ceil(rows / CELL) + 1;
    const net = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) net.push(place(i * CELL * PIXEL, j * CELL * PIXEL));
    // The sun's direction along the ground.
    const rise = dot(sun, up);
    const level = sun.map((v, i) => v - rise * up[i]);
    const len = Math.hypot(...level) || 1;
    const ahead = level.map((v) => v / len);
    // Edges are softened over one drawn pixel: the horizon, and the rim of the globe.
    const step = (aladin.getFov()[0] / w) * PIXEL;
    const rim = net.every(Boolean) ? Infinity : rimRadius(w, h);
    const colour = (v, k, share = 1) => {
      const s = dot(v, up);
      const cover = share * Math.min(1, Math.asin(Math.max(-1, Math.min(1, s))) / D2R / step + 0.5);
      if (cover <= 0) return;                    // below the horizon: left as it is
      const flat = Math.sqrt(Math.max(1e-9, 1 - s * s));
      const towards = Math.max(-1, Math.min(1, dot(v, ahead) / flat));
      const apart = light.glare > 0 ? Math.acos(Math.max(-1, Math.min(1, dot(v, sun)))) / D2R : 180;
      skyColour(light, Math.asin(Math.max(0, Math.min(1, s))) / D2R, towards, apart, img.data, k);
      if (cover < 1) img.data[k + 3] *= cover;
    };
    const v = [0, 0, 0];
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = net[j * nx + i], b = net[j * nx + i + 1], c = net[(j + 1) * nx + i], d = net[(j + 1) * nx + i + 1];
        if (!a && !b && !c && !d) continue;
        const whole = a && b && c && d;
        for (let y = 0; y < CELL && j * CELL + y < rows; y++) {
          for (let x = 0; x < CELL && i * CELL + x < cols; x++) {
            const px = i * CELL + x, py = j * CELL + y;
            const k = (py * cols + px) * 4;
            if (!whole) {                        // the edge of the globe: asked one by one
              const ox = (px + 0.5) * PIXEL - w / 2, oy = (py + 0.5) * PIXEL - h / 2;
              const out = Math.hypot(ox, oy);
              const share = Math.min(1, (rim - out) / PIXEL + 0.5);
              if (share <= 0) continue;
              const pull = out > rim - 1 ? (rim - 1) / out : 1;
              const p = place(w / 2 + ox * pull, h / 2 + oy * pull);
              if (p) colour(p, k, share);
              continue;
            }
            const fx = (x + 0.5) / CELL, fy = (y + 0.5) / CELL;
            let n = 0;
            for (let m = 0; m < 3; m++) {
              v[m] = mix(mix(a[m], b[m], fx), mix(c[m], d[m], fx), fy);
              n += v[m] * v[m];
            }
            n = Math.sqrt(n) || 1;
            v[0] /= n; v[1] /= n; v[2] /= n;
            colour(v, k);
          }
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    canvas.style.display = '';
  }
  return { soon() { if (!waiting) waiting = requestAnimationFrame(draw); } };
}

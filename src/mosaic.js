// Mosaic geometry and CSV export. Pure functions, no browser APIs, so the
// same file runs in the page and under `node --test`.
//
// Conventions:
//   RA and Dec in degrees everywhere (RA 0..360).
//   Position angle (PA) in degrees, measured from north through east, the
//   way Telescopius reports it. PA 0 = the frame's top edge points north.
//   The sky view is drawn with north up and east to the left, so column 1
//   of a mosaic is its east-most column (as in Telescopius exports).

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function normRa(ra) {
  const r = ra % 360;
  return r < 0 ? r + 360 : r;
}

/** Field of view in degrees for a camera on a telescope. */
export function cameraFov({ focalLength, pixelSize, sensorWidthPx, sensorHeightPx, binning = 1 }) {
  // Field width from the sensor size: 2·atan(size / 2f). Binning doesn't change it.
  const wMm = (pixelSize / 1000) * sensorWidthPx;
  const hMm = (pixelSize / 1000) * sensorHeightPx;
  return {
    width: 2 * Math.atan(wMm / (2 * focalLength)) * R2D,
    height: 2 * Math.atan(hMm / (2 * focalLength)) * R2D,
    scale: (206.265 * pixelSize * binning) / focalLength, // arcsec per (binned) pixel
  };
}

/** Effective field of a rig: a measured override (from a plate solve) wins. */
export function rigFov(rig) {
  if (rig.fovWidth > 0 && rig.fovHeight > 0) {
    return { width: rig.fovWidth, height: rig.fovHeight };
  }
  return cameraFov(rig);
}

/** A rig's arcsec per (binned) pixel; a measured field (from a plate solve) wins. */
export function rigScale(rig) {
  const cam = cameraFov(rig);
  if (rig.fovWidth > 0 && cam.width > 0) return cam.scale * (rig.fovWidth / cam.width);
  return cam.scale;
}

/**
 * Inverse gnomonic projection: a point on the tangent plane at (ra0, dec0)
 * back to the sky. xi points east, eta north; both in degrees (as tangents,
 * i.e. standard coordinates × 180/π).
 */
export function fromTangent(ra0, dec0, xi, eta) {
  const x = xi * D2R;
  const y = eta * D2R;
  const d0 = dec0 * D2R;
  const rho = Math.hypot(x, y);
  if (rho === 0) return { ra: normRa(ra0), dec: dec0 };
  const c = Math.atan(rho);
  const sinC = Math.sin(c);
  const cosC = Math.cos(c);
  const dec = Math.asin(cosC * Math.sin(d0) + (y * sinC * Math.cos(d0)) / rho);
  const ra = ra0 * D2R + Math.atan2(x * sinC, rho * Math.cos(d0) * cosC - y * Math.sin(d0) * sinC);
  return { ra: normRa(ra * R2D), dec: dec * R2D };
}

/** Forward gnomonic projection, the inverse of fromTangent. */
export function toTangent(ra0, dec0, ra, dec) {
  const d0 = dec0 * D2R;
  const d = dec * D2R;
  const da = (ra - ra0) * D2R;
  const cosC = Math.sin(d0) * Math.sin(d) + Math.cos(d0) * Math.cos(d) * Math.cos(da);
  const xi = (Math.cos(d) * Math.sin(da)) / cosC;
  const eta = (Math.cos(d0) * Math.sin(d) - Math.sin(d0) * Math.cos(d) * Math.cos(da)) / cosC;
  return { xi: xi * R2D, eta: eta * R2D };
}

/** Position angle (east of north) of point 2 as seen from point 1, degrees 0..360. */
export function bearing(ra1, dec1, ra2, dec2) {
  const d1 = dec1 * D2R;
  const d2 = dec2 * D2R;
  const da = (ra2 - ra1) * D2R;
  const y = Math.sin(da) * Math.cos(d2);
  const x = Math.cos(d1) * Math.sin(d2) - Math.sin(d1) * Math.cos(d2) * Math.cos(da);
  return normRa(Math.atan2(y, x) * R2D);
}

/** Angular separation in degrees. */
export function separation(ra1, dec1, ra2, dec2) {
  const d1 = dec1 * D2R;
  const d2 = dec2 * D2R;
  const da = (ra2 - ra1) * D2R;
  const a = Math.sin((d2 - d1) / 2) ** 2 + Math.cos(d1) * Math.cos(d2) * Math.sin(da / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a))) * R2D;
}

// A frame-local offset (u to the right on screen = west at PA 0, v up = north
// at PA 0) turned into tangent-plane xi (east) / eta (north) for a given PA.
function rotate(u, v, pa) {
  const t = pa * D2R;
  return {
    xi: -u * Math.cos(t) + v * Math.sin(t),
    eta: u * Math.sin(t) + v * Math.cos(t),
  };
}

/** The four corners of one frame (top-left, top-right, bottom-right, bottom-left). */
export function frameCorners(ra, dec, pa, width, height) {
  const hw = width / 2;
  const hh = height / 2;
  return [
    [-hw, hh],
    [hw, hh],
    [hw, -hh],
    [-hw, -hh],
  ].map(([u, v]) => {
    const { xi, eta } = rotate(u, v, pa);
    const p = fromTangent(ra, dec, xi, eta);
    return [p.ra, p.dec];
  });
}

/**
 * Work out the panels of a mosaic.
 *   centre: {ra, dec}  pa: degrees  cols, rows: counts  overlap: 0..0.9
 *   fov: {width, height} in degrees
 * Returns panels in Telescopius order (row 1 = top/north at PA 0, column 1 =
 * left/east), each with its own centre, local PA and corners.
 */
export function mosaicPanels({ centre, pa = 0, cols = 1, rows = 1, overlap = 0.1, fov }) {
  const stepU = fov.width * (1 - overlap);
  const stepV = fov.height * (1 - overlap);
  const panels = [];
  let n = 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const u = (c - (cols - 1) / 2) * stepU;
      const v = ((rows - 1) / 2 - r) * stepV;
      const { xi, eta } = rotate(u, v, pa);
      const p = fromTangent(centre.ra, centre.dec, xi, eta);
      // The panel's own PA: the direction of the mosaic's "up" at this panel.
      // Away from the centre, meridians converge, so this differs a little
      // from the mosaic PA (Telescopius lists it per pane).
      const upTan = rotate(u, v + stepV * 0.01 + 1e-6, pa);
      const up = fromTangent(centre.ra, centre.dec, upTan.xi, upTan.eta);
      let localPa = bearing(p.ra, p.dec, up.ra, up.dec);
      panels.push({
        index: n++,
        row: r + 1,
        col: c + 1,
        ra: p.ra,
        dec: p.dec,
        pa: localPa,
        corners: frameCorners(p.ra, p.dec, localPa, fov.width, fov.height),
      });
    }
  }
  return panels;
}

/**
 * Columns and rows a rig's frame (`fov`) needs to cover an area of sky
 * ({ width, height } in degrees) with the given overlap, up to `max` each way.
 */
export function panelsToCover(area, fov, overlap = 0.15, max = 12) {
  const need = (size, frame) => Math.max(1, Math.min(max, Math.ceil((size / frame - overlap) / (1 - overlap) - 1e-6)));
  return { cols: need(area.width, fov.width), rows: need(area.height, fov.height) };
}

/** Total sky area covered, for the summary line. */
export function mosaicExtent({ cols, rows, overlap, fov }) {
  return {
    width: fov.width * (cols - (cols - 1) * overlap),
    height: fov.height * (rows - (rows - 1) * overlap),
  };
}

// ---- formatting ----------------------------------------------------------

function sexagesimal(value, unitsPerWhole) {
  // Round to whole seconds first, then carry, so we never print 60".
  const total = Math.round(Math.abs(value) * unitsPerWhole * 3600);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const d = Math.floor(total / 3600);
  return { d, m, s };
}

const pad = (n) => String(n).padStart(2, '0');

/** RA as Telescopius writes it: 04hr 01' 17" */
export function formatRaTelescopius(ra) {
  let { d, m, s } = sexagesimal(normRa(ra), 1 / 15);
  if (d === 24) d = 0;
  return `${pad(d)}hr ${pad(m)}' ${pad(s)}"`;
}

/** Dec as Telescopius writes it: 36º 17' 44" (º is U+00BA, as in their export). */
export function formatDecTelescopius(dec) {
  const { d, m, s } = sexagesimal(dec, 1);
  const sign = dec < 0 && d + m + s > 0 ? '-' : '';
  return `${sign}${pad(d)}º ${pad(m)}' ${pad(s)}"`;
}

/** RA as 05h 35m 17.3s, for display. */
export function formatRa(ra) {
  const total = Math.round((normRa(ra) / 15) * 36000) % (24 * 36000);
  const ds = total % 600;
  const m = Math.floor(total / 600) % 60;
  const h = Math.floor(total / 36000);
  return `${pad(h)}h ${pad(m)}m ${(ds / 10).toFixed(1).padStart(4, '0')}s`;
}

/** Dec as +22° 00′ 52″, for display. */
export function formatDec(dec) {
  const { d, m, s } = sexagesimal(dec, 1);
  const sign = dec < 0 && d + m + s > 0 ? '−' : '+';
  return `${sign}${pad(d)}° ${pad(m)}′ ${pad(s)}″`;
}

/** Parse RA typed by a person: "5 35 17.3", "05h35m17s", "83.82" (degrees if it has a decimal and no separators > 24). */
export function parseRa(text) {
  const t = String(text).trim().toLowerCase();
  if (!t) return NaN;
  const parts = t.replace(/hr|[hms:'"°º]/g, ' ').split(/[\s,]+/).filter(Boolean).map(Number);
  if (parts.some(Number.isNaN)) return NaN;
  if (parts.length === 1) {
    const v = parts[0];
    // A bare number: hours if ≤ 24 and the text says "h", otherwise degrees.
    return /h/.test(t) ? v * 15 : v;
  }
  const [h, m = 0, s = 0] = parts;
  return (h + m / 60 + s / 3600) * 15;
}

/** Parse Dec: "+22 00 52", "-5°23'28\"", "-5.39". */
export function parseDec(text) {
  const t = String(text).trim();
  if (!t) return NaN;
  const neg = /^[-−]/.test(t);
  const parts = t.replace(/^[+\-−]/, '').replace(/[°º'′"″dms:]/g, ' ').split(/[\s,]+/).filter(Boolean).map(Number);
  if (parts.some(Number.isNaN) || parts.length === 0) return NaN;
  const [d, m = 0, s = 0] = parts;
  const v = d + m / 60 + s / 3600;
  return neg ? -v : v;
}

// ---- the ASIAIR's camera angle --------------------------------------------
// The ASIAIR (plate solve "angle", sky atlas "Rotation") measures the other
// way round from a position angle: PA of the frame's top = 180° − ASIAIR angle.
// Checked 18 Nov 2026 against the app's sky atlas (Rotation 148.8° drew a
// frame at PA 32°) and a 13 Nov plate solve (93° → image top at PA ≈ 83°).
// The formula is its own inverse.

/** ASIAIR angle → position angle (east of north) of the frame's top. */
export function asiairToPa(angle) {
  return (((180 - angle) % 360) + 360) % 360;
}

/** Position angle → the angle the ASIAIR shows. */
export const paToAsiair = asiairToPa;

// ---- the ASIAIR app's own plan text ----------------------------------------
// What the app's Share button writes and its Import accepts (checked with app
// 3.0.0, 18 Nov 2026):
//   Name,RA,DEC,Angle
//   Pane 1,21h 00m 33s,+44° 34′ 01″
// J2000. Dec needs °, ′ (U+2032) and ″ (U+2033): ASCII ' and " are rejected.
// The app leaves Angle empty; extra columns are accepted but ignored.

/** RA as the ASIAIR app writes it: 21h 00m 33s */
export function formatRaAsiair(ra) {
  let { d, m, s } = sexagesimal(normRa(ra), 1 / 15);
  if (d === 24) d = 0;
  return `${pad(d)}h ${pad(m)}m ${pad(s)}s`;
}

/** Dec as the ASIAIR app writes it: +44° 34′ 01″ */
export function formatDecAsiair(dec) {
  const { d, m, s } = sexagesimal(dec, 1);
  const sign = dec < 0 && d + m + s > 0 ? '-' : '+';
  return `${sign}${pad(d)}° ${pad(m)}′ ${pad(s)}″`;
}

/** A panel's target name, the way the ASIAIR app names its own mosaics: "NGC 7000_1-2". */
export function panelName(name, panel, count) {
  const clean = String(name).replace(/[,\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Target';
  return count > 1 ? `${clean}_${panel.row}-${panel.col}` : clean;
}

/**
 * Plan text for the ASIAIR app's Import: one line per panel of every target
 * given. Each target: {name, centre: {ra, dec}, pa, cols, rows, overlap, fov}.
 * No centre row (the app would make it a target of its own).
 */
/**
 * The order panels are shot in (names keep their row and column):
 *   'rows'       row by row, left to right (the default; Telescopius order)
 *   'serpentine' back and forth in DEC: panels are grouped along the grid
 *                direction closer to east–west, and within each group swept
 *                along the direction closer to north–south, reversing each
 *                group. Consecutive panels then differ in DEC, apart from one
 *                RA step per group (a Star Tracker Controller moves DEC
 *                itself). `pa` is the frame top's position angle: near 0°/180°
 *                that sweeps down the columns, near 90°/270° along the rows.
 */
export const PANEL_ORDERS = ['rows', 'serpentine', 'west'];

/**
 * Panels in shooting order: row by row; back and forth in DEC (a column at a
 * time, then one step in RA); or west first, the setting order: the same back
 * and forth, but starting with the most westerly column (lowest RA, which
 * sets first) and moving east, each column starting from its southern end.
 */
export function orderPanels(panels, order = 'rows', pa = 0) {
  if (order !== 'serpentine' && order !== 'west') return panels;
  // The grid's columns run along the frame's "up", which points to `pa`.
  const t = (pa * Math.PI) / 180;
  const columnsAreNorthSouth = Math.abs(Math.cos(t)) >= Math.abs(Math.sin(t));
  const group = columnsAreNorthSouth ? 'col' : 'row';
  const along = columnsAreNorthSouth ? 'row' : 'col';
  const n = Math.max(...panels.map((p) => p[group]));
  const lines = [];
  for (let g = 1; g <= n; g++) lines.push(panels.filter((p) => p[group] === g).sort((a, b) => a[along] - b[along]));
  if (order === 'west') {
    // RA measured from the first panel, so a mosaic across 0h sorts right.
    const ra0 = panels[0].ra;
    const east = (p) => ((p.ra - ra0 + 540) % 360) - 180;
    const mean = (line) => line.reduce((s, p) => s + east(p), 0) / line.length;
    lines.sort((a, b) => mean(a) - mean(b));
    const out = [];
    lines.forEach((line, i) => {
      const southFirst = [...line].sort((a, b) => a.dec - b.dec);
      out.push(...(i % 2 ? southFirst.reverse() : southFirst));
    });
    return out;
  }
  return lines.flatMap((line, g) => (g % 2 ? line.reverse() : line));
}

/** The panels of a target in its shooting order. */
export const targetPanels = (t) => orderPanels(mosaicPanels(t), t.order, t.pa || 0);

export function asiairPlanText(targets) {
  const lines = ['Name,RA,DEC,Angle'];
  for (const t of targets) {
    const panels = targetPanels(t);
    for (const p of panels) {
      lines.push(`${panelName(t.name, p, panels.length)},${formatRaAsiair(p.ra)},${formatDecAsiair(p.dec)},`);
    }
  }
  return lines.join('\n');
}

/**
 * A file for the Astro Plan Sender helper: one ASIAIR plan per entry.
 * Each plan: {name, target: {name, centre, pa, cols, rows, overlap, fov}, exposures, angle?}.
 * `angle` (optional) is the camera angle as the ASIAIR shows it; it is written
 * to the plan as `angle` (added 19 Nov 2026; readers that don't know it ignore it).
 * The import text is included ready-made, so the helper needn't format it.
 */
export function senderFile(plans, { rig = null, created = new Date().toISOString() } = {}) {
  return {
    format: 'asiair-plan-sender',
    version: 1,
    created,
    rig,
    plans: plans.map(({ name, target, exposures, angle }) => {
      const panels = targetPanels(target);
      return {
        name: String(name).replace(/[\r\n]+/g, ' ').trim() || 'Plan',
        ...(Number.isFinite(angle) ? { angle: Math.round(angle * 10) / 10 } : {}),
        importText: asiairPlanText([target]),
        targets: panels.map((p) => ({ name: panelName(target.name, p, panels.length), ra: p.ra, dec: p.dec })),
        exposures: (exposures || [])
          .filter((s) => Number(s.exp) > 0 && Number(s.repeat) > 0)
          .map((s) => ({
            type: ['Light', 'Dark', 'Flat', 'Bias'].includes(s.type) ? s.type : 'Light',
            exposure: Number(s.exp),
            gain: s.gain === '' || s.gain === null || s.gain === undefined ? null : Math.round(Number(s.gain)),
            count: Math.round(Number(s.repeat)),
            bin: [1, 2, 3, 4].includes(Number(s.bin)) ? Number(s.bin) : 1,
            // Mono rigs: the filter for this line (L, R, G, B, Ha, SII, OIII).
            ...(s.filter && s.type !== 'Dark' && s.type !== 'Bias' ? { filter: String(s.filter) } : {}),
          })),
      };
    }),
  };
}

/**
 * Where a Star Tracker Controller takes plans: its address plus /plan.
 * Accepts "tracker.local", "http://tracker.local", "http://192.168.1.50:8080/" and so on.
 * The controller receives the same send file as the Astro Plan Sender, by HTTP POST.
 */
export function rigPlanUrl(address) {
  let a = String(address || '').trim();
  if (!a) a = 'tracker.local';
  if (!/^https?:\/\//i.test(a)) a = `http://${a}`;
  a = a.replace(/\/+$/, '');
  if (!/\/plan$/.test(a)) a += '/plan';
  return a;
}

/** Total exposure time of a list of exposure lines, in seconds. */
export function sequenceSeconds(seqs = []) {
  return seqs.reduce((sum, s) => sum + (s.enabled === false ? 0 : (Number(s.exp) || 0) * (Number(s.repeat) || 0)), 0);
}

/** "3h 20m" style duration. */
export function formatDuration(seconds) {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

/**
 * The mosaic as a Telescopius-style CSV, which the ASIAIR app's Plan screen
 * can import by paste. Width and height are in arcmin.
 */
export function telescopiusCsv({ centre, pa, cols, rows, overlap, fov }) {
  const panels = mosaicPanels({ centre, pa, cols, rows, overlap, fov });
  const w = (fov.width * 60).toFixed(2);
  const h = (fov.height * 60).toFixed(2);
  const ov = `${Math.round(overlap * 100)}%`;
  const signedPa = (a) => {
    const x = ((a + 180) % 360 + 360) % 360 - 180; // -180..180, like Telescopius
    return (Math.abs(x) < 0.005 ? 0 : x).toFixed(2);
  };
  const lines = ['Pane, RA, DEC, Position Angle (East), Pane width (arcmins), Pane height (arcmins), Overlap, Row, Column'];
  lines.push(
    ['Center', formatRaTelescopius(centre.ra), formatDecTelescopius(centre.dec), signedPa(pa), w, h, ov, '-', '-'].join(', '),
  );
  for (const p of panels) {
    lines.push(
      [`Pane ${p.index}`, formatRaTelescopius(p.ra), formatDecTelescopius(p.dec), signedPa(p.pa), w, h, ov, p.row, p.col].join(', '),
    );
  }
  return lines.join('\n');
}

// ---- N.I.N.A. Target Scheduler --------------------------------------------
// Target Scheduler (a N.I.N.A. plugin) bulk-imports targets from a CSV with
// the columns name, ra, dec, rotation, roi and type (its CsvTargetLoader).
// RA and Dec go through N.I.N.A.'s HMSToDegrees / DMSToDegrees, which read
// the numbers in order and take the sign from a "-", so 05:35:17.3 and
// -05:23:28 both work. Rotation is the sky position angle (east of north):
// the same loader takes Telescopius's "position angle (east)" as Rotation.
// Exposures can't go in the file; they come from a template target picked
// at import.

/** RA as 05:35:17.3 (J2000), for Target Scheduler. */
export function formatRaTs(ra) {
  const total = Math.round((normRa(ra) / 15) * 36000) % (24 * 36000);
  const ds = total % 600;
  const m = Math.floor(total / 600) % 60;
  const h = Math.floor(total / 36000);
  return `${pad(h)}:${pad(m)}:${(ds / 10).toFixed(1).padStart(4, '0')}`;
}

/** Dec as -05:23:28 (J2000), for Target Scheduler. */
export function formatDecTs(dec) {
  const { d, m, s } = sexagesimal(dec, 1);
  const sign = dec < 0 && d + m + s > 0 ? '-' : '+';
  return `${sign}${pad(d)}:${pad(m)}:${pad(s)}`;
}

/** A panel's name in Target Scheduler: "NGC 7000 Panel 1", numbered in shooting order. */
export function tsPanelName(name, number, count) {
  const clean = String(name).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Target';
  return count > 1 ? `${clean} Panel ${number}` : clean;
}

const csvField = (v) => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * A Target Scheduler import file: one row per panel of every target given.
 * Each target: {name, centre: {ra, dec}, pa, cols, rows, overlap, order, fov}.
 * `type` is the target's name, so the import can pick one mosaic out of a
 * file holding several.
 */
export function targetSchedulerCsv(targets) {
  const lines = ['name,ra,dec,rotation,roi,type'];
  for (const t of targets) {
    const panels = targetPanels(t);
    const type = String(t.name).replace(/[\r\n]+/g, ' ').trim() || 'Target';
    panels.forEach((p, i) => {
      const rot = Math.round((((p.pa % 360) + 360) % 360) * 10) / 10;
      lines.push([tsPanelName(t.name, i + 1, panels.length), formatRaTs(p.ra), formatDecTs(p.dec), (rot === 360 ? 0 : rot).toFixed(1), 100, type].map(csvField).join(','));
    });
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Columns, rows and camera angle that cover an object with the fewest panels.
 * The object is an ellipse: major and minor axes in arcminutes and the major
 * axis's position angle (east of north), or a circle of the major axis when the
 * angle isn't known. The frame's height lies along its position angle `pa`.
 * Tries the rig's own angle and, for an ellipse, the frame lined up with the
 * object either way; fewest panels wins, then the smallest turn of the camera.
 * Each angle is given as the one nearest the rig's (a frame turned 180° covers
 * the same sky). `margin` adds sky around the object (0.1 = a 10% bigger area across).
 */
export function fitMosaic({ major, minor = major, objectPa = null, fov, overlap = 0.15, rigPa = 0, margin = 0.1, max = 12 }) {
  const a = major / 120; // semi-axes in degrees
  const b = (minor || major) / 120;
  const turn = (p) => { const d = ((p - rigPa) % 180 + 180) % 180; return d > 90 ? d - 180 : d; };
  const candidates = [rigPa];
  if (objectPa !== null && Number.isFinite(objectPa) && Math.abs(a - b) > 1e-9) {
    for (const p of [objectPa, objectPa + 90]) candidates.push(normRa(rigPa + turn(p)));
  }
  const need = (size, frame) => Math.max(1, Math.min(max, Math.ceil((size / frame - overlap) / (1 - overlap) - 1e-9)));
  let best = null;
  for (const pa of candidates) {
    let halfW;
    let halfH;
    if (objectPa === null || !Number.isFinite(objectPa)) {
      halfW = halfH = a;
    } else {
      const t = (objectPa - pa) * D2R;
      halfH = Math.sqrt((a * Math.cos(t)) ** 2 + (b * Math.sin(t)) ** 2);
      halfW = Math.sqrt((a * Math.sin(t)) ** 2 + (b * Math.cos(t)) ** 2);
    }
    const cols = need(2 * halfW * (1 + margin), fov.width);
    const rows = need(2 * halfH * (1 + margin), fov.height);
    const fit = { cols, rows, pa, turn: Math.abs(turn(pa)), fits: cols < max || 2 * halfW * (1 + margin) <= fov.width * (max - (max - 1) * overlap) };
    if (!best || cols * rows < best.cols * best.rows || (cols * rows === best.cols * best.rows && fit.turn < best.turn - 0.5)) best = fit;
  }
  return best;
}

/** Bridge address from a rig's N.I.N.A. PC setting: "192.168.1.20" → "http://192.168.1.20:1891". */
export function bridgeUrl(address) {
  let a = String(address || '').trim().replace(/\/+$/, '');
  if (!a) return '';
  if (!/^https?:\/\//i.test(a)) a = `http://${a}`;
  try {
    const u = new URL(a);
    if (!u.port) u.port = '1891';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

/**
 * The Mosaic Planner Bridge request that adds one planner target to Target
 * Scheduler: one Target Scheduler target per panel (named as in the file
 * export, "NGC 7000 Panel 1"), rotation as the panel's position angle.
 * `exposures`: [{filter, exposure, count}], added to every panel.
 */
export function bridgeRequest(target, { exposures = [], minimumAltitude = null, projectId = null, description = '' } = {}) {
  const panels = targetPanels(target);
  const name = String(target.name).replace(/[\r\n]+/g, ' ').trim() || 'Target';
  return {
    ...(projectId ? { projectId } : { projectName: name }),
    mosaic: panels.length > 1,
    ...(Number.isFinite(minimumAltitude) ? { minimumAltitude } : {}),
    description,
    targets: panels.map((p, i) => ({
      name: tsPanelName(target.name, i + 1, panels.length),
      ra: Math.round(normRa(p.ra) * 1e6) / 1e6,
      dec: Math.round(p.dec * 1e6) / 1e6,
      rotation: Math.round(normRa(p.pa) * 10) / 10 % 360,
    })),
    exposures,
  };
}

// ---- rebuilding a mosaic from its panels -------------------------------------
// For the planner's imports (Target Scheduler, an ASIAIR's plans, or one solved
// picture per panel): where each panel is → the mosaic's centre, angle, columns,
// rows and overlap, so it can be planned on as one target.

/** Mean of angles taken modulo 180° (frames turned half a turn, after a meridian flip, cover the same sky). */
function meanAngle180(angles) {
  let s = 0;
  let c = 0;
  for (const a of angles) { s += Math.sin(2 * a * D2R); c += Math.cos(2 * a * D2R); }
  const m = normRa(Math.round((Math.atan2(s, c) * R2D) / 2 * 1e6) / 1e6);
  // Keep the side most frames are on, so a mosaic shot at 200° isn't returned at 20°.
  const near = angles.filter((a) => Math.abs(((((a - m + 180) % 360) + 360) % 360) - 180) < 90).length;
  return near * 2 >= angles.length ? m : normRa(m + 180);
}

/** Groups sorted values where the gaps are big: a column (or row) is one group. */
function groupsOf(values, minStep) {
  const sorted = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const gaps = sorted.slice(1).map(([v], i) => v - sorted[i][0]);
  const big = Math.max(minStep, 0.5 * Math.max(0, ...gaps));
  const group = new Array(values.length);
  let g = 0;
  const means = [];
  let sum = sorted.length ? sorted[0][0] : 0;
  let count = sorted.length ? 1 : 0;
  sorted.forEach(([, i], k) => {
    if (k > 0 && gaps[k - 1] >= big) { means.push(sum / count); g++; sum = 0; count = 0; }
    if (k > 0) { sum += sorted[k][0]; count++; }
    group[i] = g;
  });
  if (count) means.push(sum / count);
  return { group, means };
}

/**
 * The mosaic that a set of panel centres came from. frames: [{ra, dec, pa?}]
 * (pa: the frame's top, degrees east of north), fov: one panel's {width, height}.
 * The angle is the frames' own when they have one (or `pa` when given), else it's
 * worked out from where they sit. Returns {centre, pa, cols, rows, overlap,
 * cells: [{col, row}] per frame, error} or null when the frames don't make a full,
 * evenly spaced grid. error: the worst distance from the grid, as a part of a frame.
 */
export function fitGrid(frames, fov, { pa = null } = {}) {
  const n = frames.length;
  if (!n || !(fov?.width > 0 && fov?.height > 0)) return null;
  const own = frames.map((f) => f.pa).filter(Number.isFinite);
  const given = Number.isFinite(pa) ? normRa(pa) : own.length === n ? meanAngle180(own) : null;
  if (n === 1) return { centre: { ra: frames[0].ra, dec: frames[0].dec }, pa: given ?? 0, cols: 1, rows: 1, overlap: null, cells: [{ col: 1, row: 1 }], error: 0 };
  // The centre of all the frames.
  let x = 0; let y = 0; let z = 0;
  for (const f of frames) {
    x += Math.cos(f.dec * D2R) * Math.cos(f.ra * D2R);
    y += Math.cos(f.dec * D2R) * Math.sin(f.ra * D2R);
    z += Math.sin(f.dec * D2R);
  }
  const c = { ra: normRa(Math.atan2(y, x) * R2D), dec: Math.atan2(z, Math.hypot(x, y)) * R2D };
  const pts = frames.map((f) => toTangent(c.ra, c.dec, f.ra, f.dec));
  // Angles to try: the frames' own, or the directions to each frame's nearest neighbour.
  let tries = [];
  if (given != null) tries = [given];
  else {
    for (const [i, p] of pts.entries()) {
      let best = null;
      for (const [j, q] of pts.entries()) {
        if (i === j) continue;
        const d = Math.hypot(q.xi - p.xi, q.eta - p.eta);
        if (!best || d < best.d) best = { d, a: Math.atan2(q.xi - p.xi, q.eta - p.eta) * R2D };
      }
      const a = ((best.a % 90) + 90) % 90;
      if (!tries.some((t) => Math.abs(t - a) < 0.5)) tries.push(a);
    }
    tries = tries.flatMap((a) => [a, a + 90]);
  }
  let best = null;
  for (const a of tries) {
    const uv = pts.map((p) => rotate(p.xi, p.eta, a)).map(({ xi, eta }) => ({ u: xi, v: eta }));
    const cu = groupsOf(uv.map((p) => p.u), fov.width * 0.05);
    const cv = groupsOf(uv.map((p) => p.v), fov.height * 0.05);
    const cols = cu.means.length;
    const rows = cv.means.length;
    if (cols * rows !== n) continue;
    const seen = new Set(uv.map((_, i) => `${cu.group[i]},${cv.group[i]}`));
    if (seen.size !== n) continue;
    const steps = (m) => m.slice(1).map((v, i) => v - m[i]);
    const su = steps(cu.means);
    const sv = steps(cv.means);
    const even = (s) => !s.length || s.every((d) => Math.abs(d - s.reduce((p, q) => p + q, 0) / s.length) < 0.2 * Math.max(...s));
    if (!even(su) || !even(sv)) continue;
    const mean = (s) => s.reduce((p, q) => p + q, 0) / s.length;
    const ou = su.length ? 1 - mean(su) / fov.width : null;
    const ov = sv.length ? 1 - mean(sv) / fov.height : null;
    const laps = [ou, ov].filter((o) => o != null);
    if (laps.some((o) => o < -0.1 || o > 0.9)) continue;
    if (laps.length === 2 && Math.abs(ou - ov) > 0.12) continue;
    const overlap = Math.min(0.9, Math.max(0, laps.reduce((p, q) => p + q, 0) / laps.length));
    // How far each frame is from its place in the grid, as a part of a frame.
    const midU = mean(cu.means);
    const midV = mean(cv.means);
    const stepU = fov.width * (1 - overlap);
    const stepV = fov.height * (1 - overlap);
    let error = 0;
    uv.forEach((p, i) => {
      const du = p.u - (midU + (cu.group[i] - (cols - 1) / 2) * stepU);
      const dv = p.v - (midV + (cv.group[i] - (rows - 1) / 2) * stepV);
      error = Math.max(error, Math.hypot(du / fov.width, dv / fov.height));
    });
    if (error > 0.15) continue;
    if (!best || error < best.error) {
      const mid = rotate(midU, midV, a);
      // Row 1 is the top (v largest), column 1 the left (u smallest), as mosaicPanels numbers them.
      const cells = uv.map((_, i) => ({ col: cu.group[i] + 1, row: rows - cv.group[i] }));
      best = { centre: fromTangent(c.ra, c.dec, mid.xi, mid.eta), pa: normRa(a), cols, rows, overlap: Math.round(overlap * 100) / 100, cells, error };
    }
  }
  return best;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { fromFileName, nightOf, subFromHeader, fieldsFromSubs, fieldTotals, shortPanels, panelOf, parseCoverage, filterName, hoursFromName } from '../src/coverage.js';

const close = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('ASIAIR file names give the target, length and filter', () => {
  assert.deepEqual(fromFileName('Light_NGC 7000_1-2_300.0s_Bin1_Ha_gain100_20260912-221500_-10.0C_0001.fit'), { target: 'NGC 7000_1-2', exposure: 300, filter: 'Ha' });
  assert.equal(fromFileName('Light_M 31_20.0s_Bin1_20261016-201505_356deg_0003.fit').filter, '');
  assert.equal(fromFileName('Light_mosaic_M 31_20.0s_IRCUT_20250806-013738.fit').target, 'M 31');
  assert.deepEqual(fromFileName('flat.fit'), {});
  assert.equal(filterName('H-alpha'), 'Ha');
  assert.equal(filterName('O3'), 'OIII');
});

test('a night runs from noon to noon, local time', () => {
  assert.equal(nightOf('2026-10-16T19:10:02'), '2026-10-16');
  assert.equal(nightOf('2026-10-17T03:10:02'), '2026-10-16');
  // Far east, 03:00 UTC is already the next afternoon.
  assert.equal(nightOf('2026-10-17T03:00:00', 150), '2026-10-17');
});

// A solved ASIAIR frame's header, cut down.
const solved = {
  NAXIS1: 6248, NAXIS2: 4176, CREATOR: 'ZWO 2600AIR', FOCALLEN: 264, XPIXSZ: 3.76, IMAGETYP: 'Light', EXPTIME: 300,
  RA: 334.95417, DEC: 56.066666, 'DATE-OBS': '2026-10-16T19:10:02.836470', INSTRUME: 'ZWO ASI2600MC Air', BAYERPAT: 'RGGB',
  OBJECT: 'GAIA 2198483880674251136', SITELONG: 0, ROTATOR: 356,
  CTYPE1: 'RA---TAN-SIP', CTYPE2: 'DEC--TAN-SIP', CRVAL1: 334.151559648, CRVAL2: 57.0613595495, CRPIX1: 3585.362548828, CRPIX2: 729.434051512,
  CD1_1: -0.0008141238684775, CD1_2: -5.0522172951e-5, CD2_1: 5.0557881117e-5, CD2_2: -0.000812707465755,
};

test('a solved frame gives its centre, angle and size', () => {
  const s = subFromHeader(solved, 'Light_x.fit');
  assert.ok(s.solved);
  close(s.w, 5.09, 0.02);
  close(s.h, 3.40, 0.02);
  assert.equal(s.filter, 'OSC');
  assert.equal(s.night, '2026-10-16');
  assert.equal(s.seconds, 300);
  assert.ok(Math.abs(s.dec - 56.07) < 0.3, `dec ${s.dec}`);
});

test('an unsolved frame uses the mount position, the optics and the ASIAIR angle', () => {
  const h = { ...solved };
  for (const k of ['CTYPE1', 'CTYPE2', 'CRVAL1', 'CRVAL2', 'CRPIX1', 'CRPIX2', 'CD1_1', 'CD1_2', 'CD2_1', 'CD2_2']) delete h[k];
  const s = subFromHeader(h, 'Light_x.fit');
  assert.equal(s.solved, false);
  close(s.ra, 334.954);
  close(s.w, 6248 * 3.76 / 264 * 206.265 / 3600, 1e-6);
  close(s.angle, 184); // 180 − 356
  assert.equal(subFromHeader({ ...h, IMAGETYP: 'Flat' }, 'Light_x.fit'), null);
});

test('frames become fields; a flip and a slightly different focal length stay one field', () => {
  const base = { target: 'M 31', camera: 'ZWO ASI533MM Pro', creator: 'ZWO', focal_mm: 573, ra: 10.68, dec: 41.27, angle: 88, w: 1.13, h: 1.13, solved: true, filter: 'Ha', seconds: 300, night: '2026-09-01' };
  const fields = fieldsFromSubs([
    base,
    { ...base, focal_mm: 574, angle: 268, ra: 10.70, night: '2026-09-02', filter: 'OIII' },
    { ...base, target: 'M 33', ra: 23.46, dec: 30.66 },
    { ...base, dateObs: '2026-09-01T22:00:00', target: 'M 33', ra: 23.46, dec: 30.66 },
    { ...base, dateObs: '2026-09-01T22:00:00', target: 'M 33', ra: 23.46, dec: 30.66 },
  ]);
  assert.equal(fieldTotals(fields.find((f) => f.target === 'M 33')).subs, 2);
  assert.equal(fields.length, 2);
  const m31 = fields.find((f) => f.target === 'M 31');
  close(m31.angle % 180, 88, 0.5);
  const t = fieldTotals(m31);
  assert.equal(t.seconds, 600);
  assert.deepEqual(t.nights, ['2026-09-01', '2026-09-02']);
  assert.equal(fieldTotals(m31, { filters: new Set(['Ha']) }).seconds, 300);
  assert.equal(fieldTotals(m31, { from: '2026-09-02' }).seconds, 300);
});

test('a mosaic panel behind the others needs more time', () => {
  assert.deepEqual(panelOf('NGC 7000_1-2'), { base: 'NGC 7000', panel: '1-2' });
  assert.deepEqual(panelOf('Veil Panel 3'), { base: 'Veil', panel: '3' });
  const f = (target, ha) => ({ rig: 'R', target, ra: 0, dec: 0, nights: { '2026-09-01': { Ha: [1, ha] } } });
  const list = [f('NA_1-1', 6 * 3600), f('NA_1-2', 2.5 * 3600), f('NA_2-1', 5 * 3600)];
  const totals = new Map(list.map((x) => [x, fieldTotals(x)]));
  const short = shortPanels(list, totals);
  assert.equal(short.size, 1);
  assert.equal(short.get(list[1]).Ha, 3.5 * 3600);
});

test('a field list from Astro Session Downloader is checked', () => {
  const ok = parseCoverage({ format: 'atp-coverage', version: 1, fields: [{ rig: 'A', target: 'M 1', ra: 83.6, dec: 22, w: 1, h: 1, angle: null, nights: {} }, { ra: 'x' }] });
  assert.equal(ok.length, 1);
  const asiair = parseCoverage({ format: 'atp-coverage', version: 1, fields: [{ rig: 'A', target: 'M 1', ra: 83.6, dec: 22, w: 1, h: 1, angle: null, asiair_angle: 356, solved: false, nights: { '2026-09-01': { H: [2, 600] } } }] })[0];
  close(asiair.angle, 184);
  assert.deepEqual(Object.keys(asiair.nights['2026-09-01']), ['Ha']);
  assert.throws(() => parseCoverage({ fields: [] }));
});

test('a field list joins a flipped frame and the mount’s own position for the same field', () => {
  const night = (n) => ({ [n]: { Ha: [1, 300] } });
  const list = parseCoverage({ format: 'atp-coverage', version: 1, fields: [
    { rig: '', camera: 'ZWO ASI533MM Pro', focal_mm: 715, target: 'IC 5070', ra: 312.64556, dec: 44.34882, angle: 87.32, w: 0.906, h: 0.906, solved: true, nights: night('2026-09-01') },
    { rig: '', camera: 'ZWO ASI533MM Pro', focal_mm: 713, target: 'IC 5070', ra: 312.88605, dec: 44.45861, angle: null, asiair_angle: 93, w: 0.906, h: 0.906, solved: false, nights: night('2026-09-02') },
    { rig: '', camera: 'ZWO ASI533MM Pro', focal_mm: 715, target: 'IC 5070', ra: 312.646, dec: 44.349, angle: 267.4, w: 0.906, h: 0.906, solved: true, nights: night('2026-09-02') },
  ] });
  assert.equal(list.length, 1);
  assert.equal(list[0].rig, 'ASI533MM Pro · 715 mm');
  assert.equal(list[0].solved, true);
  assert.deepEqual(list[0].nights['2026-09-02'].Ha, [2, 600]);
});

test('a finished picture’s name can give its hours', () => {
  assert.equal(hoursFromName('M31 100h.jpg'), 100);
  assert.equal(hoursFromName('NGC 7000 12.5 hours.png'), 12.5);
  assert.equal(hoursFromName('Coal Sack 20 panel.jpg'), null);
  assert.equal(hoursFromName('Alpha_centauri_069x120sec_6480s_2026-05-02_2115_paneled_mosaic_final.png'), 1.8);
  assert.equal(hoursFromName('Carina_MonsterMosaic_527x600sec_311100s_drizzle-1-0x.png'), 86.4);
  assert.equal(hoursFromName('Comet 30s.png'), null);
});

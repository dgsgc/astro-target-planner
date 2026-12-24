import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHorizon, horizonText, horizonAt, stellariumOptions, horizonRange } from '../src/horizon.js';
import { nightSummary } from '../src/sky.js';

const garden = `62 9
70 10
94 17
100 23
128 11
128 6
200 12
300 25
45 26
52 26
60 16`;

test('reads a Stellarium horizon list in its order', () => {
  const h = parseHorizon(garden);
  assert.deepEqual(h[0], [62, 9]);
  assert.equal(h.length, 11);
  assert.deepEqual(horizonRange(h), { low: 6, high: 26 });
  // A straight-up step (128° from 11° to 6°): the higher counts there.
  assert.equal(horizonAt(h, 128), 11);
});

test('an overhang (the outline steps back) takes the highest edge, with no false gap', () => {
  // From the owner's garden: 140 6, 145 6, 144 25, 149 30.
  const h = parseHorizon('135 8\n140 6\n145 6\n144 25\n149 30\n152 34\n200 9\n0 10\n90 10');
  assert.ok(horizonAt(h, 145) > 25, `got ${horizonAt(h, 145)}`);
  assert.ok(Math.abs(horizonAt(h, 142) - 6) < 1e-9);   // before the overhang starts
});

test('N.I.N.A. .hrz with comments, and odd lines skipped', () => {
  const h = parseHorizon('# my horizon\n0 10\n90 20 ; trees\n180 5\nnonsense\n270 15\n');
  assert.equal(h.length, 4);
  assert.equal(parseHorizon('0 10\n1 2'), null);
});

test('altitude between points, wrapping round north', () => {
  const h = parseHorizon('0 10\n90 20\n180 5\n270 15');
  assert.equal(horizonAt(h, 45), 15);
  assert.equal(horizonAt(h, 90), 20);
  assert.equal(horizonAt(h, 315), 12.5);   // 270 → 360 (= 0)
  assert.equal(horizonAt(h, 360), 10);
  // Not starting at 0: before the first point, round north from the last.
  const g = parseHorizon('45 26\n300 25\n200 12');
  assert.ok(Math.abs(horizonAt(g, 10) - (25 + (26 - 25) * (70 / 105))) < 1e-9);
});

test('Stellarium settings: altitude first and a turn', () => {
  const o = stellariumOptions('[landscape]\npolygonal_horizon_list_mode = altDeg_azDeg\npolygonal_angle_rotatez=10\n');
  assert.deepEqual(o, { altFirst: true, turn: 10 });
  assert.deepEqual(parseHorizon('20 0\n30 90\n10 180', o)[0], [10, 20]);
  assert.deepEqual(stellariumOptions('polygonal_horizon_list_mode = azDeg_altDeg\npolygonal_angle_rotatez=0'), { altFirst: false, turn: 0 });
});

test('a night counts only time above both the lowest altitude and the horizon', () => {
  const base = new Date('2026-12-02T18:00:00Z').getTime();
  // Dark all the time, altitude 35°, azimuth swinging from 90° to 270°.
  const samples = Array.from({ length: 13 }, (_, i) => ({ time: new Date(base + i * 3600000), alt: 35, az: 90 + i * 15, sun: -30, moon: -10, ha: i - 6 }));
  const hills = parseHorizon('0 0\n180 0\n200 40\n240 40\n260 0');
  assert.equal(nightSummary(samples, { minAlt: 30 }).usableHours, 13);
  // Azimuths 210, 225 and 240 are behind the 40° hill (195 is on its slope, at 30°).
  const n = nightSummary(samples, { minAlt: 30, horizon: hills });
  assert.equal(n.usableHours, 10);
});

test('a horizon saved as a file reads back the same', () => {
  const h = parseHorizon(garden);
  assert.deepEqual(parseHorizon(horizonText(h)), h);
  assert.equal(horizonText([[0, 5.5], [90, -1]]), '0 5.5\n90 -1\n');
});

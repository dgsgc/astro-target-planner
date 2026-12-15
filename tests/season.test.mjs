import test from 'node:test';
import assert from 'node:assert/strict';
import { finishPlan, monthHours, bestMonths, nightUse } from '../src/season.js';
import { panelsToCover } from '../src/mosaic.js';
import { shareHash, readShare } from '../src/share.js';
import { zonedTime } from '../src/zone.js';

const site = { lat: 51.48, lon: 0 };
const tz = 'Europe/London';
const orion = { ra: 83.82, dec: -5.39 };
const veil = { ra: 312.0, dec: 31.0 };

test('best months for M42 from the UK are the winter ones', () => {
  const months = monthHours({ ...orion, ...site, tz, year: 2026, minAlt: 20 });
  assert.equal(months.length, 12);
  assert.ok(months[0].hours > 3, `Jan ${months[0].hours}`);
  assert.ok(months[5].hours < 0.1, `Jun ${months[5].hours}`);
  const b = bestMonths(months);
  assert.ok([11, 12, 1].includes(b.start), b.text);
  assert.match(b.text, /h a night/);
});

test('best months: none, all year, one month', () => {
  const flat = (h) => Array.from({ length: 12 }, (_, i) => ({ month: i + 1, hours: h }));
  assert.equal(bestMonths(flat(0)), null);
  assert.match(bestMonths(flat(6)).text, /^all year \(about 6 h/);
  const one = flat(1); one[6].hours = 5;
  assert.match(bestMonths(one).text, /^Jul /);
  // A run across the year's end.
  const wrap = flat(1); for (const i of [10, 11, 0, 1]) wrap[i].hours = 7;
  const b = bestMonths(wrap);
  assert.equal(b.start, 11); assert.equal(b.length, 4); assert.match(b.text, /^Nov–Feb/);
});

test('nights to finish add up usable hours, skipping nights with the Moon close', () => {
  const noon = zonedTime(2026, 12, 2, 12, 0, tz);
  const one = nightUse({ ...orion, ...site, noon, minAlt: 20 });
  assert.ok(one.hours > 4);
  const p = finishPlan({ ...orion, ...site, noon, minAlt: 20, needHours: one.hours * 2.5 });
  assert.ok(p.done);
  assert.ok(p.nights >= 3 && p.nights <= 4, `nights ${p.nights}`);
  assert.equal(p.moonSkipped, 0);
  // With a wide keep-away some nights near full Moon are skipped, so it takes longer.
  const k = finishPlan({ ...orion, ...site, noon, minAlt: 20, needHours: one.hours * 20, keep: { distance: 180, width: 14 } });
  assert.ok(k.moonSkipped > 0, 'some nights skipped');
  assert.ok(k.done && k.last.getTime() - noon.getTime() >= (20 + k.moonSkipped - 1) * 86400000 - 7200000);
  // Never up in the dark: not done.
  const never = finishPlan({ ...veil, ...site, noon: zonedTime(2026, 6, 20, 12, 0, tz), minAlt: 85, needHours: 5, maxNights: 10 });
  assert.equal(never.done, false);
  assert.equal(never.nights, 0);
});

test('panels for another rig to cover the same sky', () => {
  assert.deepEqual(panelsToCover({ width: 1, height: 0.5 }, { width: 5, height: 3 }), { cols: 1, rows: 1 });
  // 2.55° wide with 1° frames at 15% overlap: 3 columns exactly.
  assert.deepEqual(panelsToCover({ width: 2.7, height: 1 }, { width: 1, height: 1 }), { cols: 3, rows: 1 });
  assert.deepEqual(panelsToCover({ width: 100, height: 1 }, { width: 1, height: 1 }).cols, 12);
});

test('share links carry the target and its field, and bad ones are refused', () => {
  const t = { name: 'NGC 7000 – North America', ra: 314.75, dec: 44.32, cols: 3, rows: 2, overlap: 0.15 };
  const h = shareHash(t, 148.8, { width: 0.9, height: 0.6 });
  assert.match(h, /^#share=[A-Za-z0-9_-]+$/);
  const back = readShare(`#x=1&${h.slice(1)}`);
  assert.deepEqual(back, { name: t.name, ra: 314.75, dec: 44.32, cols: 3, rows: 2, overlap: 0.15, angle: 148.8, fov: { width: 0.9, height: 0.6 } });
  assert.equal(readShare('#share=!!!'), null);
  assert.equal(readShare('#progress=abc'), null);
  const odd = readShare(shareHash({ name: 'x', ra: 10, dec: 95, cols: 1, rows: 1, overlap: 0 }, 0, { width: 1, height: 1 }));
  assert.equal(odd, null);
});

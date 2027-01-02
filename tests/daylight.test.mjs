import test from 'node:test';
import assert from 'node:assert/strict';
import { lightFor, skyColour } from '../src/daylight.js';
import { sunOnSky } from '../src/planets.js';
import { upgradeLayers, LAYERS } from '../src/layers.js';

const at = (sunAlt, alt, towards, apart = 90) => { const c = [0, 0, 0, 0]; skyColour(lightFor(sunAlt), alt, towards, apart, c); return c; };

test('the Sun agrees with JPL Horizons', () => {
  const s = sunOnSky(new Date('2026-12-02T00:00:00Z'));
  assert.ok(Math.abs(s.ra - 247.75711) < 0.02 && Math.abs(s.dec + 21.86173) < 0.02, `${s.ra}, ${s.dec}`);
  assert.ok(Math.abs(s.radius * 7200 - 1945.6) < 2);
});

test('nothing is drawn at full night', () => {
  assert.equal(lightFor(-18), null);
  assert.equal(lightFor(-40), null);
  assert.equal(lightFor(NaN), null);
});

test('the sky only ever darkens as the sun sinks, with no jumps', () => {
  for (const [alt, towards] of [[90, 0], [45, 1], [3, 1], [3, -1]]) {
    let before = at(60, alt, towards)[3];
    for (let s = 59.5; s > -18; s -= 0.5) {
      const now = at(s, alt, towards)[3];
      assert.ok(now <= before + 1.5 && before - now < 20, `sun ${s}, altitude ${alt}: ${before} to ${now}`);
      before = now;
    }
    assert.ok(before < 20);
  }
});

test('twilight is brightest low down towards the sun, and orange there', () => {
  const [glow, high, away] = [at(-6, 2, 1), at(-6, 80, 1), at(-6, 2, -1)];
  assert.ok(glow[3] > high[3] && glow[3] > away[3]);
  assert.ok(glow[0] > glow[2] && high[2] > high[0]);
});

test('every colour stays within range', () => {
  for (let s = -17.9; s <= 90; s += 3.7) for (const alt of [0, 20, 90]) for (const t of [-1, 0, 1]) for (const apart of [0, 5, 180]) {
    for (const v of at(s, alt, t, apart)) assert.ok(v >= 0 && v <= 255.001, `${v}`);
  }
});

test('the Sun is off unless it has been turned on', () => {
  assert.ok(LAYERS.some((l) => l.id === 'sun' && l.group === 'solar'));
  assert.ok(!upgradeLayers({ moon: true }).sun);
});

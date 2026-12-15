import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sunPosition, moonPosition, moonIllumination, moonWaxing, altAz, hourAngle,
  nightSamples, nightSummary, darkness,
} from '../src/sky.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (±${tol})`);
const nearTime = (a, iso, minutes) => near(a.getTime() / 60000, new Date(iso).getTime() / 60000, minutes, `${a.toISOString()} vs ${iso}`);

test('sun position at J2000', () => {
  // Astronomical Almanac: 2000-01-01 12:00 UT, RA 18h 45.1m, Dec −23° 02′.
  const s = sunPosition(new Date('2000-01-01T12:00:00Z'));
  near(s.ra, 281.28, 0.05);
  near(s.dec, -23.03, 0.05);
});

test('moon position against Meeus example 47.a', () => {
  // 1992 April 12, 0h TD: RA 134.688°, Dec 13.768°.
  const m = moonPosition(new Date('1992-04-12T00:00:00Z'));
  near(m.ra, 134.688, 0.4);
  near(m.dec, 13.768, 0.3);
});

test('moon phase: full on 24 Nov 2026, new on 9 Dec 2026', () => {
  near(moonIllumination(new Date('2026-11-24T15:00:00Z')), 1, 0.01);
  near(moonIllumination(new Date('2026-12-09T00:00:00Z')), 0, 0.01);
  assert.equal(moonWaxing(new Date('2026-11-20T00:00:00Z')), true);
  assert.equal(moonWaxing(new Date('2026-11-28T00:00:00Z')), false);
});

test('altitude: Polaris sits near the latitude, a star on the meridian at 90 − |lat − dec|', () => {
  const lat = 51.5;
  const lon = 0.3;
  const t = new Date('2026-11-29T22:00:00Z');
  near(altAz(37.95, 89.26, lat, lon, t).alt, lat, 0.8);
  // Pick an RA that is on the meridian now: its hour angle is 0.
  const ra = (hourAngle(0, lon, t) + 360) % 360;
  near(hourAngle(ra, lon, t), 0, 1e-6);
  near(altAz(ra, 30, lat, lon, t).alt, 90 - (lat - 30), 1e-6);
});

test('a London night in late November', () => {
  // Greenwich (51.48 N, 0.00), 29–30 Nov 2026. Almanac values: sunset about 15:55,
  // astronomical dark from about 17:59, sunrise about 07:44 (all GMT).
  const noon = new Date('2026-11-29T12:00:00Z');
  const samples = nightSamples({ ra: 10.68, dec: 41.27, lat: 51.48, lon: 0, noon, step: 2 });
  const n = nightSummary(samples, { minAlt: 30 });
  nearTime(n.sunset, '2026-11-29T15:55Z', 4);
  nearTime(n.sunrise, '2026-11-30T07:44Z', 4);
  nearTime(n.darkStart, '2026-11-29T17:59Z', 6);
  assert.equal(n.neverDark, false);
  // M31 crosses the meridian in the evening, nearly overhead (90 − 51.5 + 41.3 = 79.8°).
  near(n.meridian.alt, 79.8, 0.5);
  assert.ok(n.meridian.time > n.darkStart && n.meridian.time < new Date('2026-11-30T00:00Z'));
  assert.ok(n.usableHours > 8 && n.usableHours < 12, `usable ${n.usableHours}`);
});

test('a UK midsummer night never gets astronomically dark', () => {
  const noon = new Date('2026-06-21T11:00:00Z');
  const n = nightSummary(nightSamples({ ra: 299.9, dec: 40.7, lat: 51.48, lon: 0, noon }), { minAlt: 30 });
  assert.equal(n.neverDark, true);
  assert.equal(n.darkStart, null);
  assert.ok(n.usableHours > 0, 'Cygnus is usable in nautical darkness');
});

test('darkness levels', () => {
  assert.deepEqual([5, -3, -8, -15, -25].map(darkness), ['day', 'civil', 'nautical', 'astro', 'night']);
});

test('altitude and azimuth back to RA and Dec', async () => {
  const { raDecAt, altAz } = await import('../src/sky.js');
  const date = new Date('2026-12-02T22:00:00Z');
  for (const [alt, az] of [[0, 0], [30, 90], [45, 200], [80, 310], [10, 180]]) {
    const { ra, dec } = raDecAt(alt, az, 51.5, -0.1, date);
    const back = altAz(ra, dec, 51.5, -0.1, date);
    assert.ok(Math.abs(back.alt - alt) < 1e-6, `alt ${back.alt} for ${alt}`);
    assert.ok(Math.abs(((back.az - az + 540) % 360) - 180) < 1e-6, `az ${back.az} for ${az}`);
  }
  // The zenith is at the latitude's declination.
  assert.ok(Math.abs(raDecAt(90, 0, 51.5, -0.1, date).dec - 51.5) < 1e-6);
});

test('fromJ2000 exactly reverses toJ2000', async () => {
  const { toJ2000, fromJ2000 } = await import('../src/sky.js');
  const date = new Date('2026-12-02T22:00:00Z');
  for (const [ra, dec] of [[10, 41], [180, 0], [270, 70], [83, -5], [0.05, 60], [359.98, -30]]) {
    const p = fromJ2000(ra, dec, date);
    const q = toJ2000(p.ra, p.dec, date);
    const dra = (((q.ra - ra + 540) % 360) - 180) * Math.cos(dec * Math.PI / 180) * 3600;
    assert.ok(Math.abs(dra) < 0.01 && Math.abs((q.dec - dec) * 3600) < 0.01, `${ra}, ${dec}: ${dra}″`);
  }
});

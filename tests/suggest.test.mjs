import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  readTargets, darkSamples, targetNight, framesFor, signal, insidePicture, rankTargets, spreadPicks, glowText,
} from '../src/suggest.js';
import { zonedTime } from '../src/zone.js';

const data = JSON.parse(readFileSync(new URL('../data/suggest.json', import.meta.url)));
const targets = readTargets(data);
const uk = { lat: 51.48, lon: 0, minAlt: 25, horizon: null };
const winter = darkSamples({ ...uk, noon: zonedTime(2026, 12, 15, 12, 0, 'Europe/London') });
const summer = darkSamples({ ...uk, noon: zonedTime(2026, 6, 15, 12, 0, 'Europe/London') });
// A 102 mm refractor with an APS-C-ish sensor: about 1.8° × 1.2°.
const frame = { w: 1.8, h: 1.2 };
const base = { site: uk, samples: winter, frame, scale: 2, sky: 3 };
const byName = (n) => targets.find((t) => t.name === n);

test('the data has the hand-checked targets and the wider catalogues', () => {
  assert.ok(targets.length > 1500, `${targets.length}`);
  for (const n of ['M42', 'M31', 'NGC 7000']) assert.ok(byName(n), n);
  assert.ok(targets.some((t) => t.name.startsWith('Sh2-')));
  assert.ok(targets.some((t) => t.name.startsWith('LDN ')));
  assert.equal(byName('M42').tier, 2);
});

test('a December night in the UK is long and a June one short and never fully dark', () => {
  assert.ok(winter.length * 15 / 60 > 10, `${winter.length}`);
  assert.ok(summer.length * 15 / 60 < 5, `${summer.length}`);
});

test('M42 is up for hours on a December night, and never on a June one', () => {
  const m42 = byName('M42');
  assert.ok(targetNight(m42, winter, { ...uk }).hours > 4);
  assert.equal(targetNight(m42, summer, { ...uk }).hours, 0);
});

test('frames: a small galaxy fits one frame, the North America nebula needs a mosaic', () => {
  assert.equal(framesFor(10, 6, 1.8, 1.2).panels, 1);
  const n = framesFor(120, 100, 1.8, 1.2);
  assert.ok(n.panels >= 2, JSON.stringify(n));
  // Turning the frame helps a long thin object.
  assert.equal(framesFor(90, 20, 1.8, 1.2).panels, 1);
});

test('signal follows the filters', () => {
  const m31 = byName('M31');
  const ngc7000 = byName('NGC 7000');
  assert.ok(signal(m31, 'rgb') >= 3);
  assert.ok(signal(m31, 'nb') < 2);
  assert.ok(signal(ngc7000, 'nb') >= 3);
  assert.match(glowText(ngc7000, 'nb'), /Hα/);
});

test('a point inside and outside a picture outline, also across 0h', () => {
  const box = [[10, 40], [12, 40], [12, 42], [10, 42]];
  assert.ok(insidePicture(11, 41, box));
  assert.ok(!insidePicture(13, 41, box));
  const wrap = [[359, 0], [1, 0], [1, 2], [359, 2]];
  assert.ok(insidePicture(0, 1, wrap));
  assert.ok(!insidePicture(180, 1, wrap));
});

test('narrowband in December: emission targets that are up, none too big for the size asked', () => {
  const r = rankTargets(targets, { ...base, filters: 'nb', kinds: ['emission'], size: 'small' });
  assert.ok(r.length > 20, `${r.length}`);
  for (const x of r.slice(0, 30)) {
    assert.ok(['hii', 'mix', 'wr', 'neb'].includes(x.t.kind), x.t.name);
    assert.ok(x.frames.panels <= 4, x.t.name);
    assert.ok(x.night.hours >= 1.5, x.t.name);
  }
});

test('broadband galaxies in a city sky are only the bright ones; dark nebulae are dropped', () => {
  const city = rankTargets(targets, { ...base, sky: 1, filters: 'rgb', kinds: ['galaxy', 'dark'] });
  assert.ok(city.length > 0);
  assert.ok(city.every((x) => x.t.kind === 'gal' && x.sig >= 3));
});

test('hidden gems push the classics down, and already-imaged targets are left out', () => {
  const opts = { ...base, filters: 'nb', kinds: ['emission'], size: 'big', time: 'long' };
  const classic = rankTargets(targets, { ...opts, familiar: 'classic' }).slice(0, 10);
  const gems = rankTargets(targets, { ...opts, familiar: 'gems' }).slice(0, 10);
  const share = (l) => l.filter((x) => x.t.tier === 2).length;
  assert.ok(share(gems) < share(classic), `${share(gems)} vs ${share(classic)}`);
  const top = classic[0].t;
  const pic = [[top.ra - 0.5, top.dec - 0.5], [top.ra + 0.5, top.dec - 0.5], [top.ra + 0.5, top.dec + 0.5], [top.ra - 0.5, top.dec + 0.5]];
  const again = rankTargets(targets, { ...opts, familiar: 'classic', pictures: [pic] });
  assert.ok(!again.some((x) => x.t.name === top.name));
});

test('picks are spread out and not all one kind', () => {
  const r = rankTargets(targets, { ...base, filters: 'rgb', kinds: [], size: 'big', time: 'long' });
  const picks = spreadPicks(r, { n: 6, frame });
  assert.equal(picks.length, 6);
  const kinds = new Map();
  for (const p of picks) kinds.set(p.t.kind, (kinds.get(p.t.kind) ?? 0) + 1);
  assert.ok([...kinds.values()].every((n) => n <= 2), JSON.stringify([...kinds]));
  for (let i = 0; i < picks.length; i++) for (let j = i + 1; j < picks.length; j++) {
    const a = picks[i].t, b = picks[j].t;
    assert.ok(Math.hypot((a.ra - b.ra) * Math.cos(a.dec * Math.PI / 180), a.dec - b.dec) > 2.5, `${a.name} ${b.name}`);
  }
});

test('ranking the whole list is quick', () => {
  const t0 = performance.now();
  rankTargets(targets, { ...base, filters: 'rgb', size: 'big', time: 'long' });
  const ms = performance.now() - t0;
  assert.ok(ms < 800, `${ms.toFixed(0)} ms`);
});

test('the guessed sky: cities, countryside and dark sites', async () => {
  const { skyGuess } = await import('../src/suggest.js');
  const glow = JSON.parse(readFileSync(new URL('../data/skyglow.json', import.meta.url)));
  assert.equal(skyGuess(glow, 51.51, -0.13), '1');     // central London: city
  assert.equal(skyGuess(glow, 40.75, -73.99), '1');    // New York: city
  assert.equal(skyGuess(glow, 51.45, -0.97), '2');     // Reading: suburban
  assert.equal(skyGuess(glow, 51.85, -1.75), '3');     // Cotswolds: rural
  assert.equal(skyGuess(glow, 55.2, -2.5), '4');       // Kielder: dark
  assert.equal(skyGuess(glow, -32.74, 19.56), '4');    // Kagga Kamma: dark
  assert.equal(skyGuess(glow, -24.6, -70.4), '4');     // Atacama: dark
  assert.equal(skyGuess(glow, 0, 179.99), '4');        // the date line, open sea
  assert.equal(skyGuess(null, 51, 0), null);
});

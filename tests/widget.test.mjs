import assert from 'node:assert/strict';
import { widgetData, widgetKey, WIDGET_NIGHTS } from '../src/widget.js';
const at = (s, tz) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(s * 1000));
const T = (name, ra, dec, x = {}) => ({ name, ra, dec, minAlt: 30, horizon: null, ...x });
const M31 = T('M31', 10.68, 41.27), M81 = T('M81', 148.9, 69.4), ROS = T('Rosette', 97.98, 4.95), FLA = T('Flame', 85.24, -2.2);
const site = { lat: 50, lon: 0, tz: 'Europe/London' };
const run = (now, x = {}) => widgetData({ site, targets: [M31, M81, ROS, FLA], now: new Date(now), ...x });

// The mock-up's night, 15 January 2027.
let d = await run('2027-01-15T16:40:00Z');
assert.equal(d.nights.length, WIDGET_NIGHTS);
let n = d.nights[0];
assert.deepEqual(n.sun.map((t) => at(t, site.tz)), ['16:26', '07:52']);
assert.deepEqual(n.dark.map((t) => at(t, site.tz)), ['18:22', '05:56']);
assert.equal(n.full, true); assert.equal(n.polar, false);
assert.equal(at(n.moon.set, site.tz), '01:05');
assert.equal(n.moon.rise, null);
assert.equal(Math.round(n.moon.top), 53);
assert.deepEqual(n.targets.map((t) => t.name), ['M31', 'M81', 'Rosette', 'Flame']);
assert.deepEqual(n.targets[1].up, [n.dark]);                 // all night
assert(!JSON.stringify(d).includes('"lat"'), 'no position leaves the page');

// Nights follow on: each ends at a later sunrise, and it moves on after sunrise, not at midnight or noon.
for (let i = 1; i < d.nights.length; i++) assert(d.nights[i].end > d.nights[i - 1].end && d.nights[i].sun[0] > d.nights[i - 1].sun[1]);
assert.equal((await run('2027-01-16T03:00:00Z')).nights[0].end, n.end);
assert.equal((await run('2027-01-16T09:00:00Z')).nights[0].end, d.nights[1].end);

// Midsummer: no full darkness, deep twilight counts. Further north nothing does; in the far north there's no sunset.
n = (await run('2027-06-21T18:00:00Z')).nights[0];
assert.equal(n.full, false);
assert.deepEqual(n.dark.map((t) => at(t, site.tz)), ['23:03', '03:00']);
n = (await run('2027-06-21T18:00:00Z', { site: { ...site, lat: 57 } })).nights[0];
assert.equal(n.dark, null); assert.deepEqual(n.targets, []); assert(n.sun);
n = (await run('2027-06-21T18:00:00Z', { site: { lat: 69.6, lon: 18.9, tz: 'Europe/Oslo' } })).nights[0];
assert.equal(n.sun, null); assert(n.end);
// Midwinter there: no sunrise, but a night all the same.
n = (await run('2026-12-21T18:00:00Z', { site: { lat: 69.6, lon: 18.9, tz: 'Europe/Oslo' } })).nights[0];
assert.equal(n.full, true); assert.equal(n.polar, true); assert(n.sun[1] - n.sun[0] > 23 * 3600);

// Clock changes: real lengths either side, and no night is skipped or doubled.
for (const [now, k] of [['2027-03-26T12:30:00Z', 4], ['2027-10-29T12:30:00Z', 4]]) {
  const x = await run(now);
  for (let i = 1; i < k; i++) assert(Math.abs((x.nights[i].dark[1] - x.nights[i].dark[0]) - (x.nights[i - 1].dark[1] - x.nights[i - 1].dark[0])) < 600, `${now} night ${i}`);
}
// A southern site in its own time zone, seen from anywhere.
n = (await run('2027-01-15T12:00:00Z', { site: { lat: -33, lon: 20, tz: 'Africa/Johannesburg' } })).nights[0];
assert.equal(new Date(n.sun[0] * 1000).toISOString().slice(0, 10), '2027-01-15');
assert(at(n.sun[0], 'Africa/Johannesburg').startsWith('19:') || at(n.sun[0], 'Africa/Johannesburg').startsWith('20:'));

// A Moon that rises and sets the same night, and one that isn't up at all.
n = (await run('2027-06-18T18:00:00Z')).nights[0];
assert(n.moon.rise && n.moon.set && n.moon.rise < n.moon.set);
n = (await run('2027-01-07T18:00:00Z')).nights[0];
assert(n.moon.top < 0 && !n.moon.rise && !n.moon.set);

// Favourites first, then the longest; at most five, in the order they come up.
const many = Array.from({ length: 8 }, (_, i) => T(`N${i}`, 148.9, 60 + i));
n = (await run('2027-01-15T16:40:00Z', { targets: [...many, { ...FLA, fav: true }] })).nights[0];
assert.equal(n.targets.length, 5); assert(n.targets.some((t) => t.name === 'Flame'));
// One that dips below the lowest altitude and comes back has two spells.
n = (await run('2027-12-20T16:40:00Z', { targets: [T('Low pass', 290, 62, { minAlt: 30 })] })).nights[0];
assert.equal(n.targets[0].up.length, 2);
// A horizon counts.
const wall = [[0, 80], [180, 80], [360, 80]];
assert.deepEqual((await run('2027-01-15T16:40:00Z', { targets: [{ ...FLA, horizon: wall }] })).nights[0].targets, []);
// No site, no targets.
d = await run('2027-01-15T16:40:00Z', { site: null }); assert.equal(d.site, false); assert.deepEqual(d.nights, []);
d = await run('2027-01-15T16:40:00Z', { targets: [], saved: 3 }); assert.equal(d.here, 0); assert.equal(d.saved, 3);

// The key changes when something that matters does.
const k = (x = {}) => widgetKey({ site, targets: [M31], now: new Date('2027-01-15T16:40:00Z'), ...x });
assert.equal(k(), k({ now: new Date('2027-01-15T20:00:00Z') }));
assert.notEqual(k(), k({ now: new Date('2027-01-16T16:40:00Z') }));
assert.notEqual(k(), k({ targets: [{ ...M31, fav: true }] }));
assert.notEqual(k(), k({ site: { ...site, tz: 'Europe/Paris' } }));
// Quick enough: 200 targets over 30 nights.
const big = Array.from({ length: 200 }, (_, i) => T(`B${i}`, i * 1.8, (i % 90) - 20));
const t0 = performance.now(); d = await run('2027-01-15T16:40:00Z', { targets: big });
console.log(`widget: ok (200 targets ${Math.round(performance.now() - t0)} ms, ${Math.round(JSON.stringify(d).length / 1024)} kB)`);

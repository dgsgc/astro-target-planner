import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gasIndex, findEntry, listPosition, kindOf, gasProfile, filterAdvice, haLevel, fitsMedian, nameKeys, typeCode, hottestStar, predictLines, lineLevel, lineFigure, lineMeasurable, lineShades } from '../src/gases.js';

const data = JSON.parse(readFileSync(new URL('../data/gases.json', import.meta.url)));
const index = gasIndex(data);
const levels = (p) => p.rows.map((r) => r.level);

test('every hand-checked entry is well formed', () => {
  for (const e of data.objects) {
    assert.equal(e.g.length, 4, e.n);
    for (const [lv, sure] of e.g) {
      assert.ok(lv === null || (Number.isInteger(lv) && lv >= 0 && lv <= 4), e.n);
      assert.ok(['k', 'e', 'm', 't', 'u'].includes(sure), e.n);
    }
  }
});

test('entries are found by any of their names, however written', () => {
  assert.equal(findEntry(index, ['North America Nebula'])?.n, 'NGC 7000');
  assert.equal(findEntry(index, ['Sh2-117'])?.n, 'NGC 7000');
  assert.equal(findEntry(index, ['C 20'])?.n, 'NGC 7000');
  assert.equal(findEntry(index, ['M 42'])?.n, 'M42');
  assert.equal(findEntry(index, ['Nothing here', 'ngc6888'])?.n, 'NGC 6888');
  assert.equal(findEntry(index, ['M 13'])?.n, 'M13');
  assert.equal(findEntry(index, ['Barnard 72'])?.n, 'B72');
  assert.equal(findEntry(index, ['PN A66 39'])?.n, 'Abell 39');
  // Abell's galaxy clusters (bigger numbers) aren't his planetaries.
  assert.equal(findEntry(index, ['Abell 1656'])?.n, 'Abell 1656');
  assert.equal(findEntry(index, ['Abell 2000']), null);
  // Minkowski's planetaries aren't Messier objects.
  assert.equal(findEntry(index, ['M 2-9'])?.n, 'M2-9');
  assert.equal(findEntry(index, ['PN M 2-9'])?.n, 'M2-9');
  assert.equal(findEntry(index, ['M29'])?.n, 'M29');
  assert.equal(findEntry(index, ['M1-92']), null);
  assert.equal(findEntry(index, ['Nothing listed']), null);
});

test('the famous nicknames are all here', () => {
  for (const [nick, n] of [['Heart and Soul', 'Heart and Soul'], ['North America and Pelican', 'North America and Pelican'],
    ['Coathanger', 'Collinder 399'], ['Rho Ophiuchi', 'Rho Ophiuchi'], ['Pillars of Creation', 'M16'], ['Cygnus Wall', 'NGC 7000'],
    ['Eastern Veil', 'NGC 6960'], ['Mice Galaxies', 'NGC 4676'], ['Coalsack Nebula', 'Coalsack'], ['Flying Bat and Squid', 'Sh2-129']]) {
    assert.equal(findEntry(index, [nick])?.n, n, nick);
  }
  assert.deepEqual(nameKeys('Caldwell 20'), ['caldwell20', 'c20']);
});

test('kinds from the planner’s type words', () => {
  assert.equal(kindOf('Spiral galaxy (SA(s)b)'), 'gal');
  assert.equal(kindOf('Emission nebula (HII region)'), 'hii');
  assert.equal(kindOf('Planetary nebula'), 'pn');
  assert.equal(kindOf('Supernova remnant'), 'snr');
  assert.equal(kindOf('Open cluster'), 'oc');
  assert.equal(kindOf('Galaxy cluster'), 'gal');
  assert.equal(kindOf('Dark nebula'), 'dark');
  assert.equal(kindOf(null), null);
});

test('a hand-checked profile keeps its levels; an unknown HII region says so', () => {
  const nam = gasProfile({ entry: findEntry(index, ['NGC 7000']) });
  assert.deepEqual(levels(nam), [4, 2, 2, 2]);
  assert.equal(nam.rows[0].sure, 'k');
  const faint = gasProfile({ type: 'Emission nebula (HII region)', rayleighs: 99, size: 70 });
  assert.deepEqual(levels(faint), [3, null, null, 1]);
  assert.equal(faint.rows[0].sure, 'm');
  assert.equal(faint.rows[1].sure, 'u');
  // Too small for the survey's detail: stays "from type".
  assert.equal(gasProfile({ type: 'Emission nebula (HII region)', rayleighs: 99, size: 4 }).rows[0].sure, 't');
});

test('Hα levels from the survey’s rayleighs', () => {
  assert.deepEqual([0.7, 6, 25, 99, 320, 5800].map(haLevel), [0, 1, 2, 3, 4, 4]);
});

test('filter advice: mono and colour', () => {
  const p = (n) => gasProfile({ entry: findEntry(index, [n]) });
  assert.equal(filterAdvice(p('NGC 7000'), { mono: true })[0].set, 'SHO');
  assert.equal(filterAdvice(p('M27'), { mono: true })[0].set, 'HOO');
  assert.equal(filterAdvice(p('M45'), { mono: false })[0].set, 'No filter');
  assert.equal(filterAdvice(p('M45'), { mono: false }).at(-1).rank, 'avoid');
  const veil = filterAdvice(p('Veil Nebula'), { mono: false, duo: true });
  assert.equal(veil[0].set, 'Hα + OIII dual-band');
  assert.equal(veil.find((a) => a.set === 'SII + OIII dual-band').rank, 'missing');
  const unknown = filterAdvice(gasProfile({ type: 'Emission nebula (HII region)', rayleighs: 99, size: 70 }), { mono: true });
  assert.equal(unknown[0].set, 'Hα first');
  // A full Moon: broadband is "not tonight" for a colour camera.
  assert.equal(filterAdvice(p('NGC 7000'), { mono: false, duo: true }, 1).find((a) => a.set === 'No filter').rank, 'avoid');
});

test('the survey’s FITS answer is read', () => {
  // A 3×3 float image: header of three cards and END, padded to 2880 bytes.
  const card = (s) => s.padEnd(80, ' ');
  const head = [card('SIMPLE  =                    T'), card('BITPIX  =                  -32'), card('NAXIS   =                    2'),
    card('NAXIS1  =                    3'), card('NAXIS2  =                    3'), card('END')].join('').padEnd(2880, ' ');
  const buf = new ArrayBuffer(2880 * 2);
  new Uint8Array(buf).set([...head].map((c) => c.charCodeAt(0)));
  const view = new DataView(buf, 2880);
  [1, 2, 3, 4, 50, 6, 7, 8, 9].forEach((v, i) => view.setFloat32(i * 4, v, false));
  assert.equal(fitsMedian(buf), 6);
});

const hot = JSON.parse(readFileSync(new URL('../data/hotstars.json', import.meta.url))).stars;

test('spectral types as numbers', () => {
  assert.equal(typeCode('O6.5 V((f))'), 6.5);
  assert.equal(typeCode('ON9.7 Ia'), 9.7);
  assert.equal(typeCode('WC8'), 2);
  assert.equal(typeCode('B0.5 IV'), 10.5);
  assert.equal(typeCode('B2 V'), 12);
  assert.equal(typeCode('A0 V'), null);
  assert.equal(typeCode(''), null);
});

test('the hot star list is sorted by Dec and every type reads', () => {
  assert.ok(hot.length > 2000);
  for (let i = 1; i < hot.length; i++) assert.ok(hot[i][2] >= hot[i - 1][2]);
  for (const s of hot) assert.ok(typeCode(s[3]) != null && typeCode(s[3]) < 11, s.join(' '));
});

test('the star lighting a nebula is found', () => {
  // The Rosette is lit by NGC 2244's O stars; the Heart by IC 1805's O4-O5 stars.
  const rosette = hottestStar(hot, 97.98, 4.94, 0.6);
  assert.ok(rosette && rosette.code < 7, JSON.stringify(rosette));
  const heart = hottestStar(hot, 38.2, 61.45, 0.5);
  assert.ok(heart && heart.code < 6, JSON.stringify(heart));
  assert.equal(hottestStar(hot, 0, 89, 0.05), null);
});

test('predicted OIII follows the star’s heat; SII follows Hα', () => {
  assert.deepEqual(predictLines(5, 4), [2, 2]);     // hot O star, very bright Hα
  assert.deepEqual(predictLines(9.5, 4), [1, 2]);   // cooler O star
  assert.deepEqual(predictLines(10.5, 3), [0, 1]);  // B0.5: little OIII
  assert.deepEqual(predictLines(null, 2), [0, 1]);  // no hot star listed
  assert.deepEqual(predictLines(5, null), [null, null]);
});

test('narrowband survey levels and figures', () => {
  assert.deepEqual([0, 6, 29, 30, 80, 300, 5000].map(lineLevel), [0, 1, 1, 2, 3, 4, 4]);
  assert.equal(lineLevel(null), null);
  const v = Array.from({ length: 100 }, (_, i) => i);
  assert.equal(lineFigure(v, 20), 75);
  assert.equal(lineFigure(v, 200), 95);
  assert.ok(lineMeasurable('hii', 3) && !lineMeasurable('hii', 2) && !lineMeasurable('pn', 10) && !lineMeasurable('gal', 20));
});

test('measured levels replace rules and guesses, never hand-checked ones', () => {
  const lines = { ha: 120, o3: 40, s2: 10 };
  const p = gasProfile({ type: 'Emission nebula (HII region)', size: 20, lines });
  assert.deepEqual(levels(p).slice(0, 3), [3, 2, 1]);
  assert.deepEqual(p.rows.slice(0, 3).map((r) => r.sure), ['m', 'm', 'm']);
  // NGC 7000 is hand-checked: the survey doesn't change it.
  const n7000 = gasProfile({ entry: findEntry(index, ['NGC 7000']), size: 120, lines: { ha: 1, o3: 1, s2: 1 } });
  assert.deepEqual(n7000.rows.slice(0, 3).map((r) => r.sure), ['k', 'k', 'k']);
  // Nor does it change a level the list measured or estimated: it only fills a guess or a gap.
  const listed = gasProfile({ entry: { n: 'X', k: 'hii', g: [[3, 'm'], [0, 'e'], [null, 'u'], [1, 't']], t: { o3: 'Too cool for OIII.' } }, size: 20, lines });
  assert.deepEqual(listed.rows.slice(0, 3).map((r) => [r.level, r.sure]), [[3, 'm'], [0, 'e'], [1, 'm']]);
  assert.equal(listed.rows[1].note, 'Too cool for OIII.');
  const south = gasProfile({ entry: { n: 'Y', k: 'snr', g: [[2, 'm'], [1, 'e'], [2, 'e'], [0, 'e']] }, size: 40, rayleighs: 51 });
  assert.deepEqual([south.rows[0].level, south.rows[0].sure], [2, 'm']);
  // Too small to measure: the rules stand.
  const small = gasProfile({ type: 'Emission nebula (HII region)', size: 2, lines });
  assert.equal(small.rows[1].sure, 'u');
});

test('in the south, OIII and SII are predicted from the star and Hα', () => {
  const star = { name: 'HD 93129', type: 'O2 If*', code: 3 };
  const p = gasProfile({ type: 'Emission nebula (HII region)', size: 60, rayleighs: 400, lit: star });
  assert.deepEqual(levels(p).slice(0, 3), [4, 2, 2]);
  assert.deepEqual(p.rows.slice(0, 3).map((r) => r.sure), ['m', 'p', 'p']);
  assert.match(p.rows[1].note, /HD 93129/);
  const none = gasProfile({ type: 'Emission nebula (HII region)', size: 60, rayleighs: 20, lit: null });
  assert.deepEqual(levels(none).slice(0, 3), [2, 0, 1]);
  assert.match(none.rows[1].note, /no hot O star/);
  // Not looked up: still not known.
  assert.equal(gasProfile({ type: 'Emission nebula (HII region)', size: 60, rayleighs: 20 }).rows[1].sure, 'u');
});

test('gas pictures: bright gas shows, faint gas stays dark, rows flip to top down', () => {
  const w = 10, h = 10;
  const ramp = new Float32Array(w * h).map((_, i) => (i < 10 ? 200 : 0)); // FITS row 0 (the bottom) bright
  const { shades } = lineShades({ w, h, data: ramp });
  assert.equal(shades[(h - 1) * w], 255);   // bottom row in the picture
  assert.equal(shades[0], 0);
  // Noise of a few rayleighs: never stretched to white.
  const noise = new Float32Array(w * h).map((_, i) => (i * 7919) % 5);
  assert.ok(Math.max(...lineShades({ w, h, data: noise }).shades) < 200);
});

test('RGB: galaxies and clusters rated by brightness, faint dust flagged', async () => {
  const g = await import('../src/gases.js');
  assert.equal(g.GASES.at(-1).label, 'RGB');
  assert.equal(g.rgbLevel('gal', 8.4, [11, 7]), 3);          // M51
  assert.equal(g.rgbLevel('gal', 7.9, [29, 27]), 2);         // M101: spread thin
  assert.equal(g.rgbLevel('gal', 13.6, [1.5, 1]), 1);        // a faint group member
  assert.equal(g.rgbLevel('oc', 1.6, [110, 110]), 4);        // Pleiades
  assert.equal(g.rgbLevel('gal', null, [5, 5]), null);
  const m51 = g.gasProfile({ type: 'Spiral galaxy', mag: 8.4, dims: [11, 7], dust: 0.03, glat: 68 });
  assert.equal(m51.rows[3].level, 3);
  assert.equal(m51.rows[3].sure, 'm');
  assert.doesNotMatch(m51.rows[3].note, /IFN/);
  const m81 = g.gasProfile({ type: 'Spiral galaxy', mag: 6.9, dims: [27, 14], dust: 0.08, glat: 41 });
  assert.match(m81.rows[3].note, /IFN/);
});

test('dust clouds rated from the dust map; plain "nebula" is not assumed to glow', async () => {
  const g = await import('../src/gases.js');
  assert.equal(g.dustLevel(0.015), 0);
  assert.equal(g.dustLevel(0.08), 1);
  assert.equal(g.dustLevel(0.66), 3);
  assert.equal(g.dustLevel(1.3), 4);
  assert.ok(Math.abs(g.galacticLat(192.85948, 27.12825) - 90) < 0.01);   // the north galactic pole
  const ldn = g.gasProfile({ type: 'Dark nebula', dust: 0.66, glat: 15 });
  assert.equal(ldn.rows[3].level, 3);
  assert.equal(ldn.rows[3].sure, 'm');
  // In the Milky Way's plane the dust map can't tell a cloud from everything behind it.
  assert.equal(g.gasProfile({ type: 'Dark nebula', dust: 5, glat: 1 }).rows[3].sure, 't');
  assert.equal(g.kindOf('Bright nebula'), 'neb');
  assert.equal(g.kindOf('Emission nebula (HII region)'), 'hii');
  const neb = g.gasProfile({ type: 'Bright nebula' });
  assert.ok(neb.rows.slice(0, 3).every((r) => r.level == null));
  assert.equal(g.filterAdvice(neb, { mono: true })[0].set, 'Test Hα first');
  // Measured gas fills it in.
  const lit = g.gasProfile({ type: 'Bright nebula', size: 20, lines: { ha: 120, o3: 4, s2: 20 } });
  assert.equal(lit.rows[0].sure, 'm');
});

test('advice mentions IFN round a galaxy with faint dust', async () => {
  const g = await import('../src/gases.js');
  const m81 = g.gasProfile({ type: 'Spiral galaxy', mag: 6.9, dims: [27, 14], dust: 0.08, glat: 41 });
  assert.match(g.filterAdvice(m81, { mono: true })[0].why, /IFN/);
  const m51 = g.gasProfile({ type: 'Spiral galaxy', mag: 8.4, dims: [11, 7], dust: 0.03, glat: 68 });
  assert.doesNotMatch(g.filterAdvice(m51, { mono: true })[0].why, /IFN/);
});

test('the target list gives a position by any of its names', () => {
  const ix = gasIndex({ objects: [{ n: 'NGC 6857', a: ['Sh2-100'] }, { n: 'RCW 86' }] });
  const rows = [['NGC 6857', '', 300.45, 33.52]];
  assert.deepEqual(listPosition(ix, rows, 'sh2-100'), { desig: 'NGC 6857', ra: 300.45, dec: 33.52 });
  assert.equal(listPosition(ix, rows, 'RCW 86'), null);
  assert.equal(listPosition(ix, null, 'NGC 6857'), null);
  assert.equal(listPosition(ix, rows, 'Nothing 1'), null);
});

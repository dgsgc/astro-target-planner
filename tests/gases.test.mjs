import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gasIndex, findEntry, kindOf, gasProfile, filterAdvice, haLevel, fitsMedian, nameKeys } from '../src/gases.js';

const data = JSON.parse(readFileSync(new URL('../data/gases.json', import.meta.url)));
const index = gasIndex(data);
const levels = (p) => p.rows.map((r) => r.level);

test('every hand-checked entry is well formed', () => {
  for (const e of data.objects) {
    assert.equal(e.g.length, 4, e.n);
    for (const [lv, sure] of e.g) {
      assert.ok(lv === null || (Number.isInteger(lv) && lv >= 0 && lv <= 4), e.n);
      assert.ok(['k', 't', 'u'].includes(sure), e.n);
    }
  }
});

test('entries are found by any of their names, however written', () => {
  assert.equal(findEntry(index, ['North America Nebula'])?.n, 'NGC 7000');
  assert.equal(findEntry(index, ['Sh2-117'])?.n, 'NGC 7000');
  assert.equal(findEntry(index, ['C 20'])?.n, 'NGC 7000');
  assert.equal(findEntry(index, ['M 42'])?.n, 'M42');
  assert.equal(findEntry(index, ['Nothing here', 'ngc6888'])?.n, 'NGC 6888');
  assert.equal(findEntry(index, ['M 13']), null);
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

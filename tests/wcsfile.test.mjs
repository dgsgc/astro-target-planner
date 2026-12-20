import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wcsFileHeader } from '../src/coverageview.js';

const card = (k, v) => `${k.padEnd(8)}= ${String(v).padStart(20)}`.padEnd(80);
const cards = [card('SIMPLE', 'T'), card('NAXIS', 2), card('NAXIS1', 4000), card('NAXIS2', 3000),
  card('CTYPE1', "'RA---TAN'"), card('CTYPE2', "'DEC--TAN'"), card('CRVAL1', 83.8), card('CRVAL2', -5.4),
  card('CRPIX1', 2000.5), card('CRPIX2', 1500.5), card('CD1_1', -0.0003), card('CD1_2', 0), card('CD2_1', 0), card('CD2_2', 0.0003)];

test('a .wcs file as 80-character cards', () => {
  const h = wcsFileHeader(cards.join('') + 'END'.padEnd(80));
  assert.equal(h.CRVAL1, 83.8);
  assert.equal(h.IMAGEW, 4000);
  assert.equal(h.IMAGEH, 3000);
});

test('a .wcs file with line ends and no END', () => {
  const h = wcsFileHeader(cards.map((c) => c.trimEnd()).join('\n'));
  assert.equal(h.CRVAL2, -5.4);
  assert.equal(h.CTYPE1, 'RA---TAN');
});

test('not a plate solution', () => {
  assert.equal(wcsFileHeader('hello'), null);
  assert.equal(wcsFileHeader(card('SIMPLE', 'T') + 'END'.padEnd(80)), null);
});

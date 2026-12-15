import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
const { lineUpCorrection, corrected } = await import('../src/pointview.js');

test('Line up finds the compass error the short way round', () => {
  const fix = lineUpCorrection({ az: 355, alt: 40 }, { az: 8, alt: 41.5 });
  assert.equal(fix.az, 13);
  assert.equal(fix.alt, 1.5);
  const p = corrected({ az: 350, alt: 20, north: true }, fix);
  assert.equal(p.az, 3);
  assert.equal(p.alt, 21.5);
  assert.equal(p.north, true);
});

test('a correction never takes the altitude past straight up', () => {
  assert.equal(corrected({ az: 10, alt: 88 }, { az: 0, alt: 5 }).alt, 90);
});

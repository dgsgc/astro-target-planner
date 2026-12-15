// Steersman's answers (the backup plate solver) turned into the planner's
// plate solution. The answers are real ones for a 1.5° DSS2 cutout of the
// North America Nebula, rotated 25°, as it is and mirrored left to right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { steersmanHeader } from '../src/myimages.js';
import { wcsForPicture, pixelToSky } from '../src/fits.js';

const plain = {
  solution: { ra_deg: 312.9993103397943, dec_deg: 44.30000433396847, roll_deg: -155.0018470158871, focal_length_px: 61113.84149319544, width: 1600, height: 1100 },
  sky_footprint: { boundary: [[313.65334626804736, 45.08237387525066]] },
};
const mirrored = {
  solution: { ra_deg: 312.9993017981901, dec_deg: 44.3000052384141, roll_deg: -155.0009826886171, focal_length_px: 61114.008039121545, width: 1600, height: 1100, parity: -1 },
  sky_footprint: { boundary: [[311.7420259032602, 44.443478652351075]] },
};

const near = (p, ra, dec) => {
  const d = Math.hypot((((p.ra - ra + 540) % 360) - 180) * Math.cos((dec * Math.PI) / 180), p.dec - dec);
  assert.ok(d < 0.002, `${p.ra.toFixed(4)} ${p.dec.toFixed(4)} is ${(d * 3600).toFixed(1)}″ from ${ra} ${dec}`);
};

test('a Steersman solution puts the corners where the cutout has them', () => {
  const wcs = wcsForPicture(steersmanHeader(plain), 1600, 1100);
  // The sky view counts rows from the bottom: (0.5, 1100.5) is the top-left corner.
  near(pixelToSky(wcs, 0.5, 1100.5), 313.653, 45.082);
  near(pixelToSky(wcs, 1600.5, 1100.5), 311.742, 44.443);
  near(pixelToSky(wcs, 1600.5, 0.5), 312.363, 43.514);
  near(pixelToSky(wcs, 0.5, 0.5), 314.250, 44.143);
});

test('a mirrored picture (parity -1) is turned the right way', () => {
  const wcs = wcsForPicture(steersmanHeader(mirrored), 1600, 1100);
  near(pixelToSky(wcs, 0.5, 1100.5), 311.742, 44.443);
  near(pixelToSky(wcs, 1600.5, 1100.5), 313.653, 45.082);
});

test('a solution that disagrees with its own outline is refused', () => {
  const wrong = { ...plain, sky_footprint: { boundary: [[311.742, 44.443]] } };
  assert.equal(steersmanHeader(wrong), null);
  assert.equal(steersmanHeader({ outcome: 'no_match' }), null);
});

test('our copy at another size keeps the same sky', () => {
  const wcs = wcsForPicture(steersmanHeader(plain), 800, 550);
  near(pixelToSky(wcs, 0.5, 550.5), 313.653, 45.082);
});

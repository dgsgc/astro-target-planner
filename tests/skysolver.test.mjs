// SkySolver's answers (the second online plate solver) turned into the planner's
// plate solution. The answer is a real one for a 2048 × 1358 picture of M13
// (4.9° wide, mirrored); its corners are checked against what it reported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skysolverHeader } from '../src/myimages.js';
import { wcsFromHeader, pixelToSky } from '../src/fits.js';

const answer = {
  solved: true, width: 2048, height: 1358,
  wcs: { ctype: 'RA---TAN', crval: [250.4601264, 37.61545241], crpix: [1023.5, 678.5], cd: [[-8.814181396e-05, 0.002417170912], [0.002416275758, 8.821510516e-05]] },
  corners: [
    { name: 'top-left', x: -0.5, y: -0.5, ra: 248.5673197, dec: 35.068232 },
    { name: 'top-right', x: 2047.5, y: -0.5, ra: 248.2020267, dec: 40.00647455 },
    { name: 'bottom-right', x: 2047.5, y: 1357.5, ra: 252.4863923, dec: 40.13030514 },
    { name: 'bottom-left', x: -0.5, y: 1357.5, ra: 252.5763334, dec: 35.18410076 },
  ],
};

const near = (p, ra, dec) => {
  const d = Math.hypot((((p.ra - ra + 540) % 360) - 180) * Math.cos((dec * Math.PI) / 180), p.dec - dec);
  assert.ok(d < 0.002, `${p.ra.toFixed(4)} ${p.dec.toFixed(4)} is ${(d * 3600).toFixed(1)}″ from ${ra} ${dec}`);
};

test('SkySolver answer: centre and every corner where it said', () => {
  const h = skysolverHeader(answer);
  assert.ok(h);
  const wcs = wcsFromHeader(h);
  near(pixelToSky(wcs, 1024.5, 679.5), 250.4601264, 37.61545241);
  near(pixelToSky(wcs, 0.5, 0.5), 248.5673197, 35.068232);
  near(pixelToSky(wcs, 2048.5, 0.5), 248.2020267, 40.00647455);
  near(pixelToSky(wcs, 2048.5, 1358.5), 252.4863923, 40.13030514);
  near(pixelToSky(wcs, 0.5, 1358.5), 252.5763334, 35.18410076);
});

test('SkySolver: not solved, or a corner that disagrees, gives nothing', () => {
  assert.equal(skysolverHeader({ solved: false }), null);
  const bad = structuredClone(answer);
  bad.corners[0].ra += 3;
  assert.equal(skysolverHeader(bad), null);
});

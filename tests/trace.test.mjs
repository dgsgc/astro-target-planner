import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraPointing, compassOffset, Skyline, turnBetween } from '../src/trace.js';
import { horizonAt } from '../src/horizon.js';

const close = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
const closeAz = (a, b, tol = 0.01) => assert.ok(Math.abs(turnBetween(a, b)) < tol, `${a} vs ${b}`);

test('a phone held upright points its camera level, where its back faces', () => {
  // Upright, facing north: beta 90.
  let p = cameraPointing(0, 90, 0);
  closeAz(p.az, 0); close(p.alt, 0);
  // Turned to face east (clockwise from above): alpha 270, a compass heading of 90.
  p = cameraPointing(270, 90, 0);
  closeAz(p.az, 90); close(p.alt, 0);
  p = cameraPointing(180, 90, 0);
  closeAz(p.az, 180);
});

test('tilting the phone back raises the camera', () => {
  // Beta past 90 leans the top of the phone away: the camera looks up.
  const p = cameraPointing(0, 110, 0);
  closeAz(p.az, 0); close(p.alt, 20);
  const down = cameraPointing(0, 80, 0);
  close(down.alt, -10);
});

test('held sideways (landscape) the pointing is the same', () => {
  // Landscape: gamma ±90 with beta near 0; tipped back by 15° → 15° up.
  const p = cameraPointing(0, 0, -90);
  close(p.alt, 0, 0.5);
  const up = cameraPointing(0, 0, -105);
  close(Math.abs(up.alt), 15, 0.5);
});

test('the compass offset is a circular mean', () => {
  close(compassOffset([{ az: 350, heading: 10 }, { az: 10, heading: 30 }]), 20);
  close(compassOffset([]), 0);
});

test('a sweep becomes a skyline, and sweeping a part again replaces it', () => {
  const s = new Skyline();
  assert.equal(s.points(), null);
  s.start();
  for (let az = 0; az < 360; az += 0.5) s.add(az, az >= 90 && az <= 120 ? 25 : 8);
  const pts = s.points();
  assert.ok(pts.length >= 3);
  // Flat stretches are thinned out; the tree's edges stay.
  assert.ok(pts.length < 40, `${pts.length} points`);
  close(horizonAt(pts, 100), 25);
  close(horizonAt(pts, 60), 8);
  // A second pass over 95–105 reads it lower: those degrees take the new reading.
  s.start();
  for (let az = 95; az <= 105; az += 0.5) s.add(az, 18);
  close(horizonAt(s.points(), 100), 18);
  close(horizonAt(s.points(), 112), 25);
  // A calibration turns and lifts the whole outline.
  const moved = s.points({ turn: 10, lift: 1 });
  close(horizonAt(moved, 110), 19);
  close(horizonAt(moved, 70), 9);
});

test('a lone wild reading is dropped', () => {
  const s = new Skyline();
  s.start();
  for (let az = 0; az < 360; az += 1) s.add(az, 10);
  s.start();
  s.add(200, 60);
  close(horizonAt(s.points(), 200), 10);
});

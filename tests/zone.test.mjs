import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nearestZone, zoneParts, zoneOffset, zonedTime, siteNoon, zoneLabel, utcText, validZone } from '../src/zone.js';

const zones = JSON.parse(readFileSync(new URL('../data/zones.json', import.meta.url))).zones;

test('the nearest zone city to a site', () => {
  assert.equal(nearestZone(zones, 51.48, 0), 'Europe/London');
  // Sutherland (SAAO): South African time, as Johannesburg.
  const saao = nearestZone(zones, -32.38, 20.81);
  assert.equal(zoneOffset(new Date('2026-12-02T12:00:00Z'), saao), 120);
  assert.equal(nearestZone(zones, -31.27, 149.06), 'Australia/Sydney');
  // Near a border the nearest city can be over it: Paranal (Chile) comes out
  // as Salta (Argentina). That's why a rig's zone can be picked by hand.
  assert.equal(nearestZone(zones, -24.63, -70.40), 'America/Argentina/Salta');
  assert.ok(zones.length > 400);
});

test('local times in a zone', () => {
  assert.deepEqual(zoneParts(new Date('2026-12-02T22:30:00Z'), 'Africa/Johannesburg'), { y: 2026, m: 12, d: 3, h: 0, min: 30 });
  assert.equal(zoneOffset(new Date('2026-07-01T12:00:00Z'), 'Europe/London'), 60);
  assert.equal(zoneOffset(new Date('2026-12-01T12:00:00Z'), 'Asia/Kolkata'), 330);
  assert.equal(zonedTime(2026, 12, 2, 12, 0, 'Africa/Johannesburg').toISOString(), '2026-12-02T10:00:00.000Z');
  // Across the British clock change (29 March 2026).
  assert.equal(zonedTime(2026, 3, 29, 12, 0, 'Europe/London').toISOString(), '2026-03-29T11:00:00.000Z');
  assert.equal(zonedTime(2026, 1, 32, 12, 0, 'UTC').toISOString(), '2026-02-01T12:00:00.000Z');
});

test('a night begins at the site’s noon', () => {
  // 08:00 in London is 10:00 in South Africa: still last night there.
  const now = new Date('2026-12-02T08:00:00Z');
  assert.equal(siteNoon(now, 'Africa/Johannesburg').toISOString(), '2026-12-01T10:00:00.000Z');
  assert.equal(siteNoon(now, 'Africa/Johannesburg', 1).toISOString(), '2026-12-02T10:00:00.000Z');
  // In Sydney it's already 19:00 on the 2nd: tonight's night.
  assert.equal(siteNoon(now, 'Australia/Sydney').toISOString(), '2026-12-02T01:00:00.000Z');
});

test('zone names', () => {
  assert.equal(zoneLabel('Africa/Johannesburg', new Date('2026-12-02T12:00:00Z')), 'South Africa Standard Time');
  assert.equal(zoneLabel('Europe/London', new Date('2026-12-02T12:00:00Z')), 'British Time');
  assert.equal(utcText('Asia/Kolkata'), 'UTC+5:30');
  assert.equal(utcText('Europe/London', new Date('2026-12-02T12:00:00Z')), 'UTC');
  assert.ok(validZone('Africa/Johannesburg'));
  assert.ok(!validZone('Mars/Olympus'));
  assert.ok(!validZone(''));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { nameForms, mentions, pickPhoto } from '../src/photos.js';

test('name forms and matching', () => {
  const f = nameForms('Sh2-155', 'Cave Nebula');
  assert.ok(mentions('The Cave nebula, Sh 2-155, in Ha', f));
  assert.ok(mentions('Sharpless 155 from my garden', f));
  assert.ok(!mentions('Sh2-1550 somewhere else', f));
  assert.ok(mentions('Messier 106 LRGB', nameForms('M106')));
  assert.ok(!mentions('NGC 70 and friends', nameForms('NGC 7')));
});

const page = (title, artist, extra = {}) => ({
  title: `File:${title}`, index: 1,
  imageinfo: [{ thumburl: 'https://x/t.jpg', descriptionurl: 'https://x/p', width: 2000, extmetadata: {
    Artist: { value: artist }, LicenseShortName: { value: 'CC BY-SA 4.0' }, ImageDescription: { value: extra.desc ?? '' }, Credit: { value: extra.credit ?? '' },
  } }],
});

test('amateur photos are kept, professional ones, maps and other objects are not', () => {
  const forms = nameForms('NGC 7822');
  assert.equal(pickPhoto({ a: page('NGC 7822 Hubble view.jpg', 'NASA/ESA') }, forms), null);
  assert.equal(pickPhoto({ a: page('NGC 7822 finder chart.png', 'Someone') }, forms), null);
  assert.equal(pickPhoto({ a: page('NGC 7000.jpg', 'Someone') }, forms), null);
  assert.equal(pickPhoto({ a: page('NGC 7822 from DSS.jpg', 'Someone', { credit: 'Digitized Sky Survey' }) }, forms), null);
  const ok = pickPhoto({ a: page('NGC 7822, 2022-09-28.jpg', '<a href="x">Juan Lacruz</a>') }, forms);
  assert.equal(ok.author, 'Juan Lacruz');
  assert.equal(ok.licence, 'CC BY-SA 4.0');
});

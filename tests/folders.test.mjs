import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeFolders, noteFolderPictures, removeFolder, picturesIn, folderNameOf, folderNamed } from '../src/folders.js';

const pic = (ra) => ({ header: { CRVAL1: ra }, by: 'this device', w: 2048, h: 1365 });

test('a new folder is added with its pictures, by name', () => {
  const list = noteFolderPictures([], { name: 'Astro finished', device: 'Mac', pictures: { 'M31.jpg': pic(10) } });
  assert.equal(list.length, 1);
  assert.equal(list[0].device, 'Mac');
  assert.deepEqual(Object.keys(list[0].pictures), ['m31.jpg']);
  const again = noteFolderPictures(list, { name: 'astro FINISHED', device: 'iPad', pictures: { 'M42.jpg': pic(83) } });
  assert.equal(again.length, 1);
  assert.equal(again[0].device, 'Mac');
  assert.deepEqual(Object.keys(again[0].pictures).sort(), ['m31.jpg', 'm42.jpg']);
  assert.equal(Object.keys(list[0].pictures).length, 1, 'the old list is not changed');
});

test('merging joins the pictures two devices know', () => {
  const mac = [{ id: 'a', name: 'Astro finished', device: 'Mac', at: 1, pictures: { 'm31.jpg': pic(10) } }];
  const ipad = [{ id: 'b', name: 'Astro finished', device: 'iPad', at: 2, pictures: { 'm42.jpg': pic(83), 'm31.jpg': pic(99) } },
    { id: 'c', name: 'Widefield', at: 2, pictures: {} }];
  const m = mergeFolders(mac, ipad);
  assert.equal(m.length, 2);
  const f = folderNamed(m, 'astro finished');
  assert.equal(f.id, 'a');
  assert.equal(f.pictures['m31.jpg'].header.CRVAL1, 10, 'what this device has is kept');
  assert.equal(f.pictures['m42.jpg'].header.CRVAL1, 83);
  assert.equal(f.at, 2);
  assert.equal(mac[0].pictures['m42.jpg'], undefined, 'inputs are not changed');
});

test('a newer removal wins; an older one loses to newer pictures', () => {
  const live = [{ id: 'a', name: 'X', at: 5, pictures: { 'a.jpg': pic(1) } }];
  const gone = removeFolder([{ id: 'a', name: 'X', at: 1, pictures: {} }], 'x');
  assert.equal(gone[0].removed, true);
  const m1 = mergeFolders(live, gone);
  assert.equal(m1[0].removed, true);
  assert.deepEqual(m1[0].pictures, {});
  const oldRemoval = [{ id: 'a', name: 'X', at: 1, removed: true, pictures: {} }];
  const m2 = mergeFolders(oldRemoval, live);
  assert.equal(m2[0].removed, undefined);
  assert.ok(m2[0].pictures['a.jpg']);
});

test('only pictures are read from a folder, and its name comes from the paths', () => {
  const f = (name, path) => ({ name, webkitRelativePath: path });
  const files = [f('a.jpg', 'Astro/a.jpg'), f('b.PNG', 'Astro/sub/b.PNG'), f('._a.jpg', 'Astro/._a.jpg'), f('light.fits', 'Astro/light.fits'), f('x.tif', 'Astro/x.tif')];
  assert.deepEqual(picturesIn(files).map((x) => x.name), ['a.jpg', 'b.PNG']);
  assert.equal(folderNameOf(files), 'Astro');
  assert.equal(folderNameOf([{ name: 'a.jpg' }]), '');
});

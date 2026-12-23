import test from 'node:test';
import assert from 'node:assert/strict';
import { isMulti, inUse, targetsIn, tidyLists, newList, renameList, deleteList, moveTargets, copyTargets } from '../src/lists.js';

let k = 0;
const id = () => `id${++k}`;
const fresh = () => ({ targets: [{ id: 'a', name: 'M31' }, { id: 'b', name: 'M42' }] });

test('one list: nothing changes, every target in use', () => {
  const s = tidyLists(fresh());
  assert.equal(isMulti(s), false);
  assert.ok(s.targets.every((t) => inUse(s, t)));
  assert.equal('lists' in s, false);
});

test('the first new list turns the targets so far into "Targets", which stays in use', () => {
  const s = fresh();
  const l = newList(s, 'Moon up', id);
  assert.equal(isMulti(s), true);
  assert.deepEqual(s.lists.map((x) => x.name), ['Targets', 'Moon up']);
  assert.equal(s.listId, s.lists[0].id);
  assert.equal(targetsIn(s, s.lists[0].id).length, 2);
  assert.equal(targetsIn(s, l.id).length, 0);
});

test('a new target with no list goes into the list in use', () => {
  const s = fresh();
  const l = newList(s, 'Moon up', id);
  s.listId = l.id;
  s.targets.push({ id: 'c', name: 'M33' });
  assert.ok(inUse(s, s.targets[2]));
  tidyLists(s);
  assert.equal(s.targets[2].listId, l.id);
});

test('names stay unique; rename', () => {
  const s = fresh();
  newList(s, 'Moon up', id);
  const b = newList(s, 'moon up', id);
  assert.equal(b.name, 'moon up (2)');
  renameList(s, b.id, 'Later');
  assert.equal(b.name, 'Later');
});

test('move and copy', () => {
  const s = fresh();
  const l = newList(s, 'Later', id);
  assert.equal(moveTargets(s, ['a'], l.id), 1);
  assert.deepEqual(targetsIn(s, l.id).map((t) => t.id), ['a']);
  const copies = copyTargets(s, ['b'], l.id, id);
  assert.equal(copies.length, 1);
  assert.equal(copies[0].name, 'M42');
  assert.notEqual(copies[0].id, 'b');
  assert.equal(targetsIn(s, l.id).length, 2);
  assert.equal(targetsIn(s, s.lists[0].id).length, 1);
});

test('deleting a list moves its targets; down to one list goes back to no lists', () => {
  const s = fresh();
  const l = newList(s, 'Later', id);
  const m = newList(s, 'Moon up', id);
  moveTargets(s, ['a'], m.id);
  s.listId = m.id;
  const to = deleteList(s, m.id);
  assert.equal(to.id, l.id);
  assert.equal(s.listId, l.id);
  assert.equal(targetsIn(s, l.id).length, 1);
  deleteList(s, l.id);
  assert.equal(isMulti(s), false);
  assert.equal(s.targets.length, 2);
  assert.ok(s.targets.every((t) => !('listId' in t)));
});

test('bad saved data is put right', () => {
  const s = { targets: [{ id: 'a', listId: 'gone' }], lists: [{ id: 'x', name: '' }, { id: 'y', name: 'B' }], listId: 'nope' };
  tidyLists(s);
  assert.equal(s.listId, 'x');
  assert.equal(s.lists[0].name, 'List');
  assert.equal(s.targets[0].listId, 'x');
});

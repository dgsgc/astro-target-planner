import assert from 'node:assert/strict';
import { untouchedPlans } from '../src/appcloud.js';

const rig = (more = {}) => ({ id: 'a1', name: 'Example rig', focalLength: 500, angle: 0, controller: 'asiair', ...more });
const start = { rigs: [rig({ id: 'zz' })], targets: [] };

assert.equal(untouchedPlans({ rigs: [rig()], targets: [] }, start), true, 'the starting plans, whatever the id');
assert.equal(untouchedPlans({ rigs: [{ angle: 0, controller: 'asiair', name: 'Example rig', id: 'b', focalLength: 500, camera: undefined }], targets: [], folders: [] }, start), true, 'the order of the fields does not matter');
assert.equal(untouchedPlans({ rigs: [rig()], targets: [{ name: 'M31' }] }, start), false, 'a target');
assert.equal(untouchedPlans({ rigs: [rig({ focalLength: 714 })], targets: [] }, start), false, 'the example rig changed but not renamed');
assert.equal(untouchedPlans({ rigs: [rig({ lat: 51 })], targets: [] }, start), false, 'the example rig given a site');
assert.equal(untouchedPlans({ rigs: [rig(), rig({ id: 'c' })], targets: [] }, start), false, 'a second rig');
assert.equal(untouchedPlans({ rigs: [], targets: [] }, start), false, 'no rigs at all: someone removed it');
assert.equal(untouchedPlans({ rigs: [rig()], targets: [], folders: [{ name: 'Pictures' }] }, start), false, 'a picture folder');
assert.equal(untouchedPlans({ rigs: [rig()], targets: [], lists: [{}, {}] }, start), false, 'lists of their own');
console.log('appcloud: all passed');

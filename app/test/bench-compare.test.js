import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, leaks, median } from './bench-compare.mjs';

const run = o => ({ dom: 43, layouts: 1.17, redraws: 0.25, main: 12, cpu: 80, ...o });
const over = (...heads) => compare([run(), run(), run()], heads.map(run)).map(r => r.key);

test('the median ignores one odd run', () => {
  assert.equal(median([3, 100, 1]), 3);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.deepEqual(over({ cpu: 300 }, {}, {}), []);
});

test('the wander of a shared runner passes, a real jump does not', () => {
  assert.deepEqual(over({ cpu: 86, main: 13.5, dom: 43.3, layouts: 1.2 }), []);
  assert.deepEqual(over({ cpu: 110 }), ['cpu']);
  assert.deepEqual(over({ dom: 60 }), ['dom']);
  assert.deepEqual(over({ layouts: 2.2 }), ['layouts']);
  assert.deepEqual(over({ redraws: 1 }), ['redraws']);
});

test('a 3D redraw on a page that had none is caught', () => {
  assert.deepEqual(compare([run({ redraws: 0 })], [run({ redraws: 0.2 })]).map(r => r.key), ['redraws']);
});

test('elements that pile up with each visit are a leak', () => {
  const kept = nodes => ({ nodes, listeners: 1700 });
  assert.deepEqual(leaks([kept(5592), kept(5592), kept(5620)]), []);
  assert.deepEqual(leaks([kept(5592), kept(5800), kept(6000)]).map(r => r.key), ['nodes']);
});

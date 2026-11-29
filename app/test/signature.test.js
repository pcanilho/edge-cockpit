import test from 'node:test';
import assert from 'node:assert/strict';
import { pick, view, addRecent, addFind, tally, bestSell, RECENT_MAX } from '../ui/lib/signature.js';

const fit = (name, kind, count, each) => ({ name, kind, count, each });
const res = (value, fits, at = 1000) => ({ outcome: { kind: 'value', value, ms: 12 }, fits, at });
// 12000: 3 ROC deposits, 4 hand deposits or 6 salvage panels, by where you are.
const twelve = res(12000, [fit('Hand deposit', 'ground', 4, 3000), fit('ROC deposit', 'ground', 3, 4000), fit('Panel', 'salvage', 6, 2000)]);

test('fits follow where you are, fewest objects first', () => {
  assert.deepEqual(pick(twelve.fits, 'ground').map(f => f.name), ['ROC deposit', 'Hand deposit']);
  assert.deepEqual(pick(twelve.fits, 'salvage').map(f => f.name), ['Panel']);
  // A kind with no fit shows every fit rather than nothing.
  assert.equal(pick(twelve.fits, 'ship').length, 3);
});

test('a result with no fit is never shown as a value', () => {
  assert.equal(view(null).state, 'idle');
  assert.equal(view(res(12345, [])).state, 'unread');
  assert.equal(view({ outcome: { kind: 'none', ms: 3 }, at: 1 }).state, 'none');
  assert.equal(view({ outcome: { kind: 'nogame' }, at: 1 }).state, 'nogame');
  assert.equal(view({ outcome: { kind: 'unsure', ms: 3 }, at: 1 }).state, 'unread');
  const v = view(res(12810, [fit('Iron', 'ship', 3, 4270)]), 'ship');
  assert.equal(v.state, 'value'); assert.equal(v.value, 12810); assert.equal(v.fits[0].count, 3);
});

test('recent keeps values only, newest first, capped', () => {
  let list = [];
  for (let i = 0; i < RECENT_MAX + 3; i++) list = addRecent(list, res(4270 * 2, [fit('Iron', 'ship', 2, 4270)], i), 'ship');
  list = addRecent(list, { outcome: { kind: 'none' }, at: 99 }, 'ship');
  assert.equal(list.length, RECENT_MAX);
  assert.equal(list[0].at, RECENT_MAX + 2);
});

test('finds mark ties and leave out salvage; a tally skips ties', () => {
  const day = 86_400_000, now = 100 * day;
  let finds = addFind([], res(12810, [fit('Iron', 'ship', 3, 4270)], now - day), 'ship', 'Aberdeen');
  finds = addFind(finds, res(8540, [fit('Iron', 'ship', 2, 4270)], now - 2 * day), 'ship', 'Aberdeen');
  finds = addFind(finds, res(12000, twelve.fits, now), 'ground', 'Daymar');
  finds = addFind(finds, res(12000, twelve.fits, now), 'salvage', null);
  assert.ok(finds.filter(f => f.place === 'Daymar').every(f => f.tie));
  assert.ok(!finds.some(f => f.kind === 'salvage'));
  const t = tally(finds, 'week', now);
  assert.equal(t.length, 1);
  assert.deepEqual({ scans: t[0].scans, rocks: t[0].rocks, last: t[0].last }, { scans: 2, rocks: 5, last: now - day });
  assert.equal(tally(finds, 'week', now + 30 * day).length, 0);
});

test('best sell is the top price in your system', () => {
  const market = { places: [{ name: 'Orison', system: 'Stanton' }, { name: 'Levski', system: 'Nyx' }, { name: 'Lorville', system: 'Stanton' }],
    quotes: [{ name: 'Iron', place: 0, sell: 300 }, { name: 'Iron', place: 1, sell: 900 }, { name: 'Iron', place: 2, sell: 410 }, { name: 'Gold', place: 0, sell: 5000 }] };
  assert.deepEqual(bestSell(market, 'Iron', 'Stanton'), { price: 410, place: 'Lorville' });
  assert.equal(bestSell(market, 'Iron', null), null);
  assert.equal(bestSell(null, 'Iron', 'Stanton'), null);
});

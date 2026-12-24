import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drain, drop, until, jumps, jump, range, rough } from '../ui/lib/left.js';
import { since, money, empty } from '../ui/lib/history.js';

/** Feeds `v(second)` ten times a second. */
const run = (d, s, v, t0 = 0) => { for (let i = 0; i <= s * 10; i++) drop(d, v(i / 10), t0 + i * 100 + 1); return d; };
const air = () => drain({ window: 120e3, quiet: 15e3 }), near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('oxygen lasts as long as it falls', () => {
  const d = run(air(), 60, s => 0.5 - s * 0.0005);
  near(until(d), 940, 5);
  near(until(d, 0.4), 140, 5);
  assert.equal(until(d, 0.48), null);
});
test('nothing is told early, on a steady reading, or once it stops falling', () => {
  assert.equal(until(run(air(), 15, s => 0.5 - s * 0.001)), null);
  assert.equal(until(run(air(), 60, () => 0.5)), null);
  assert.equal(until(run(air(), 80, s => 0.5 - Math.min(s, 40) * 0.001)), null);
  assert.equal(until(run(air(), 60, s => 0.5 - s * 1e-5)), null);
});
test('a refill, a gap or no reading starts over', () => {
  const d = run(air(), 60, s => 0.5 - s * 0.001);
  drop(d, 1, 60_101); assert.equal(until(d), null);
  const e = run(air(), 60, s => 0.5 - s * 0.001);
  drop(e, 0.4, 90_000); assert.equal(until(e), null);
  const g = run(air(), 60, s => (s < 30 ? 1 : 0.5) - s * 0.0005);
  near(until(g), 940, 10);
  const f = run(air(), 60, s => 0.5 - s * 0.001);
  drop(f, null, 60_101); assert.equal(until(f), null);
});
test('a reading sent in steps is measured from step to step', () => {
  const d = run(drain({ window: 600e3, quiet: 120e3 }), 330, s => 0.6 - Math.floor(s / 30) * 0.01);
  near(until(d, 0.3), 570, 40);
});

const fly = (j, t, ship, from, to, had, has) => {
  jump(j, { ship, travelling: false, left: null, fuel: had }, t);
  for (let i = 1; i <= 10; i++) jump(j, { ship, travelling: true, left: from + (to - from) * i / 10, fuel: had }, t + i * 100);
  jump(j, { ship, travelling: false, left: null, fuel: has }, t + 1100);
};
test('the range comes from the ship\'s own jumps', () => {
  const j = jumps();
  fly(j, 0, 'A', 20e9, 0, 1, 0.9995);
  assert.equal(range(j, 'A', 0.9995), null);
  fly(j, 1e4, 'A', 20e9, 0, 0.9995, 0.9);
  const r = range(j, 'A', 0.5);
  assert.equal(r.jumps, 2); near(r.m / 1e9, 180, 1);
  assert.equal(range(j, 'B', 0.5), null);
  assert.equal(range(j, 'A', null), null);
  for (let i = 0; i < 8; i++) fly(j, 1e5 * (i + 1), 'A', 10e9, 0, 0.9, 0.8);
  near(range(j, 'A', 1).m / 1e9, 90, 0.1); assert.equal(range(j, 'A', 1).jumps, 5);
});
test('a jump that lost its link, its ship or its fuel reading, or refuelled, does not count', () => {
  const j = jumps(), on = { ship: 'A', travelling: true, left: 9e9, fuel: 0.9 };
  jump(j, on, 0); jump(j, { ship: 'A', travelling: false, left: null, fuel: 0.5 }, 60_000);
  jump(j, on, 1e5); jump(j, { ship: 'B', travelling: false, left: null, fuel: 0.5 }, 1e5 + 100);
  jump(j, on, 2e5); jump(j, { ...on, left: 1 }, 2e5 + 100); jump(j, { ship: 'A', travelling: false, left: null, fuel: 1 }, 2e5 + 200);
  jump(j, { ...on, fuel: null }, 3e5); jump(j, { ship: 'A', travelling: false, left: null, fuel: 0.5 }, 3e5 + 100);
  assert.equal(j.by.size, 0);
});
test('a range is told to two figures', () => assert.deepEqual([3.14, 21.4, 214, 1260].map(rough), [3.1, 21, 210, 1300]));

test('money since the session began counts as Money does', () => {
  const at = m => new Date(Date.UTC(2026, 11, 24, 20, m)).toISOString();
  const h = { ...empty(), money: [{ at: at(0), delta: 500, balance: 500, place: null }, { at: at(10), delta: -200, balance: 300, place: null }, { at: at(20), delta: 900, balance: 1200, place: null }] };
  const list = [{ trades: [{ at: at(10), what: 'buy', amount: 200, qty: 1 }, { at: at(15), what: 'buy', amount: 50, qty: 1 }] }];
  const s = since(h, Date.parse(at(5)), list);
  assert.deepEqual([s.earned, s.spent, s.rows.length], [900, 250, 3]);
  const all = money(h, 'week', Date.parse(at(30)), list);
  assert.deepEqual([all.earned, all.spent], [1400, 250]);
});

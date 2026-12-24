import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listen, fresh, nextHeight, sinkHigh, Queue } from '../ui/lib/callouts.js';

const D = { landed: false, gear: 3, ralt: 300, vsi: -4, speed: 20, missile: 1, weak: null, drive: null };
/** Runs updates 100 ms apart; returns what was called, heights as numbers. */
function run(list, s = fresh(), t0 = 1000) {
  const out = [];
  list.forEach((d, i) => { const r = listen(s, { ...D, ...d }, t0 + i * 100); s = r.state; out.push(...r.calls.map(c => c.n ?? (c.face ? `${c.kind}:${c.face}` : c.kind))); });
  return { out, s };
}
const down = (from, to, step, more = {}) => Array.from({ length: Math.round((from - to) / step) + 1 }, (_, i) => ({ ralt: from - i * step, ...more }));

test('heights are called on the way down, once each', () => {
  const r = run(down(210, 5, 0.4));
  assert.deepEqual(r.out, [200, 100, 50, 40, 30, 20, 10]);
  assert.equal(nextHeight(r.s), null);
  assert.equal(nextHeight(run([{ ralt: 43 }]).s), 40);
});
test('a fast descent skips the numbers it is already past', () => {
  assert.deepEqual(run([{ ralt: 260, vsi: -4 }, { ralt: 95 }, { ralt: 28 }]).out, [100, 30]);
});
test('no heights with the gear up, while climbing, over hills or without a height', () => {
  assert.deepEqual(run(down(210, 100, 1, { gear: 1 })).out, []);
  assert.deepEqual(run(down(120, 90, 1, { vsi: 3 })).out, []);
  assert.deepEqual(run([{ ralt: 60 }, { ralt: null }, { ralt: 45 }]).out, []);
  // Bouncing around 50 says it once; well above it, it counts again.
  assert.deepEqual(run([{ ralt: 52 }, { ralt: 49 }, { ralt: 53 }, { ralt: 49 }]).out, [50]);
  assert.deepEqual(run([{ ralt: 52 }, { ralt: 49 }, { ralt: 70 }, { ralt: 49 }]).out, [50, 50]);
});
test('sink rate: the gear out and the ground less than 4 seconds away, again every 4 seconds', () => {
  assert.ok(sinkHigh({ ...D, ralt: 30, vsi: -8 }));
  for (const d of [{ ralt: 40, vsi: -8 }, { ralt: 15, vsi: -4 }, { ralt: 30, vsi: -8, gear: 1 }, { ralt: 30, vsi: -8, landed: true }, { ralt: null, vsi: -8 }]) assert.ok(!sinkHigh({ ...D, ...d }));
  assert.equal(run(Array(45).fill({ ralt: 19, vsi: -8 })).out.filter(c => c === 'sink').length, 2);
});
test('gear: told when it is still up low and slow, and when it locks down', () => {
  assert.deepEqual(run([...down(70, 20, 1, { gear: 1 }), ...down(20, 15, 1, { gear: 1 })]).out, ['gearUp']);
  assert.deepEqual(run(down(28, 5, 1, { gear: 1 })).out, [], 'just after takeoff');
  assert.deepEqual(run(down(70, 20, 1, { gear: 1, speed: 180 })).out, [], 'low and fast is no landing');
  assert.deepEqual(run([{ gear: 2 }, { gear: 3 }, { gear: 3 }]).out, ['gearDown']);
});
test('missile, weak face and arrival', () => {
  assert.deepEqual(run([{ missile: 1 }, { missile: 5 }, { missile: 5 }, { missile: 1 }, { missile: 3 }]).out, ['missile', 'missile']);
  assert.deepEqual(run([{ weak: 'front' }, { weak: 'front' }, { weak: 'left' }, {}, { weak: 'left' }]).out, ['weak:front', 'weak:left']);
  const q = eta => ({ gear: 1, ralt: null, drive: { state: 4, eta_seconds: eta } }), end = { gear: 1, ralt: null, drive: { state: 5 } };
  assert.deepEqual(run([q(12), q(9.9), q(5), q(0.4), end]).out, ['arriving', 'arrived']);
  assert.deepEqual(run([q(60), q(59), end]).out, [], 'pulled out on the way: that is no arrival');
});
test('one voice: the urgent one cuts in, the old one is dropped', () => {
  const said = []; let cut = 0;
  const q = new Queue(c => said.push(c.n ?? c.kind), () => cut++);
  q.add({ kind: 'height', n: 100 }, 0);
  q.add({ kind: 'weak' }, 50); q.add({ kind: 'missile' }, 60);
  assert.deepEqual([said, cut], [[100, 'missile'], 1]);
  q.add({ kind: 'height', n: 50 }, 100); q.add({ kind: 'height', n: 40 }, 700);
  q.done(800);
  assert.equal(said.at(-1), 'weak', 'a weak face before a height');
  q.done(1500);
  assert.equal(said.length, 3, 'the height waited too long');
  q.add({ kind: 'arrived' }, 2000); q.add({ kind: 'gearDown' }, 2100);
  q.add({ kind: 'weak' }, 9000);
  assert.equal(said.at(-1), 'weak', 'a voice that never ended does not block the next');
  q.clear();
  assert.equal(cut, 2);
});

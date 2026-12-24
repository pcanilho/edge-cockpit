import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fresh, follow, behind, scale, takeoff } from '../ui/lib/track.js';

const F = JSON.parse(readFileSync(new URL('./fixtures/telemetry-5.0.json', import.meta.url), 'utf8'));
const fly = (t, now, o) => follow(t, { ship: 'X', landed: false, ralt: 100, vsi: 0, speed: 20, ...o }, now);

test('a ledge flown over is drawn behind the ship at its height', () => {
  const t = fresh();
  // Level at 20 m/s over flat ground, then the ground is 30 m higher for 40 m, then flat again.
  for (let i = 0; i <= 100; i++) { const x = i * 2; fly(t, i * 100, { ralt: x >= 100 && x < 140 ? 70 : 100 }); }
  const b = behind(t);
  assert.equal(b[0].back, 0);
  const at = m => b.reduce((a, p) => (Math.abs(p.back - m) < Math.abs(a.back - m) ? p : a));
  assert.ok(Math.abs(at(80).ground - 30) < 1, JSON.stringify(at(80)));
  assert.ok(Math.abs(at(20).ground) < 1 && Math.abs(at(150).ground) < 1);
  assert.ok(b.every(p => Math.abs(p.ship - 100) < 1));
});
test('coming down over flat ground, the ground stays flat', () => {
  const t = fresh();
  for (let i = 0; i <= 50; i++) fly(t, i * 100, { ralt: 100 - i * 0.6, vsi: -6 });
  assert.ok(behind(t).every(p => Math.abs(p.ground) < 0.1));
});
test('hovering adds no ground, and a gap starts over', () => {
  const t = fresh();
  for (let i = 0; i < 50; i++) fly(t, i * 100, { speed: 0.01 });
  assert.equal(t.points.length, 1);
  for (let i = 0; i < 20; i++) fly(t, 5000 + i * 100, {});
  assert.ok(t.points.length > 5);
  fly(t, 20000, {});
  assert.equal(t.points.length, 1);
  assert.deepEqual(behind(follow(t, { ship: 'X', landed: false, ralt: null, vsi: 0, speed: 20 }, 20100)), []);
});
test('touchdown keeps the sink rate from just before it', () => {
  const t = fresh();
  fly(t, 0, { vsi: -9 }); fly(t, 2000, { vsi: -1.4, ralt: 1 }); fly(t, 2200, { vsi: -0.2, ralt: 0.1 });
  follow(t, { ship: 'X', landed: true }, 2300);
  assert.deepEqual(t.touch, { at: 2300, sink: 1.4 });
  follow(t, { ship: 'X', landed: true }, 9000);
  assert.equal(t.touch.at, 2300);
  fly(t, 9100, {});
  assert.equal(t.touch, null);
  // Sat down in a ship that was already parked: no landing to tell.
  assert.equal(follow(fresh(), { ship: 'Y', landed: true }, 0).touch, null);
});
test('the scale comes down only with room to spare', () => {
  assert.equal(scale(43), 50); assert.equal(scale(51, 50), 100); assert.equal(scale(48, 100), 100); assert.equal(scale(30, 100), 50); assert.equal(scale(9e9), 250000);
});
test('the takeoff check counts what is left to do, and only that', () => {
  const v = structuredClone(F.landed.vehicle), row = (r, k) => r.rows.find(x => x.k === k);
  let r = takeoff(v, v.annunciators);
  assert.equal(row(r, 'thrusters').s, 'am');
  assert.deepEqual(row(r, 'quantum'), { k: 'quantum', v: 'later', s: '' });
  assert.deepEqual(row(r, 'hydrogen'), { k: 'hydrogen', v: 'later', s: '' }); // sent as 0, not empty
  Object.assign(v.power, { engines: true });
  v.flight.instruments.hydrogen_fuel = 0.05;
  assert.equal(row(takeoff(v, null), 'hydrogen').s, 'am');
  v.flight.instruments.hydrogen_fuel = 0.8;
  v.doors = { open_state: 1 };
  assert.deepEqual([takeoff(v, null).left, row(takeoff(v, null), 'doors').v], [1, 'open']);
  v.doors = null;
  r = takeoff(v, null);
  assert.equal(r.left, 0);
  assert.ok(!row(r, 'doors') && !row(r, 'lights') && !row(r, 'quantum'));
  // Everything off: power and thrusters are the two things to do.
  for (const k of Object.keys(v.power)) v.power[k] = false;
  assert.equal(takeoff(v, null).left, 2);
  assert.equal(row(takeoff(v, { pwr: 1, shld: 6, wpn: 4 }), 'lights').s, 'rd');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { steady, fresh, START_MS } from '../ui/lib/steady.js';

/** A recording from the site, played through: each update after steady(), with its time. */
function play(name) {
  const rec = JSON.parse(readFileSync(new URL(`../../site/recordings/${name}-5.0.json`, import.meta.url), 'utf8'));
  const live = structuredClone(rec.start), out = [];
  let state = fresh();
  for (const [t, ch] of [[0, []], ...rec.frames]) {
    for (const [path, v] of ch) { const k = path.split('.'), last = k.pop(); k.reduce((o, x) => o[x], live)[last] = v; }
    const raw = structuredClone(live), r = steady(state, raw, t);
    state = r.state;
    out.push({ t, v: r.live.vehicle, raw: raw.vehicle });
  }
  return { out, state };
}
const major = a => Object.entries(a).filter(([, x]) => x >= 5).map(([k]) => k);

test('radar altitude does not jump as the Titan lifts off and moves its gear', () => {
  const { out, state } = play('titan');
  assert.ok(Math.abs(state.steps.AEGS_Avenger_Titan - 4.5) < 0.2, JSON.stringify(state.steps));
  const alt = o => o.v.flight.instruments.radar_altitude;
  assert.ok(alt(out[0]) < 0.01, 'parked is 0');
  // Hovering at 8.6 m from 12 s on, while the gear goes up and down again.
  for (const o of out.filter(o => o.t > 12000)) assert.ok(Math.abs(alt(o) - 8.6) < 0.2, `${o.t}: ${alt(o)}`);
  assert.ok(out.some(o => o.raw.flight.instruments.radar_altitude > 13), 'the recording has the jump');
});

test('starting the Titan sets off no Master warning, and the lamps still say what the game says', () => {
  const { out } = play('titan');
  assert.ok(out.some(o => major(o.raw.annunciators).length));
  for (const o of out) {
    assert.deepEqual(major(o.v.calm || o.v.annunciators), [], `at ${o.t}`);
    assert.deepEqual(o.v.annunciators, o.raw.annunciators);
  }
});

const ship = (ann, o = {}) => ({ vehicle: { class_name: 'X', annunciators: { shld: 1, prox: 1, misl: 1, hit: 1, ...ann }, flight: { state: { is_landed: false, gear: 3, ...o.state }, instruments: { speed: 0, vertical_speed_indicator: 0, radar_altitude: 50, ...o.ins } } } });
const run = steps => { let s = fresh(), r; for (const [t, l] of steps) { r = steady(s, l, t); s = r.state; } return { calm: r.live.vehicle.calm || r.live.vehicle.annunciators, ralt: r.live.vehicle.flight.instruments.radar_altitude, state: s }; };

test('a warning that is no start-up counts at once', () => {
  assert.equal(run([[0, ship({ shld: 6 })]]).calm.shld, 6, 'already lit when the link opened');
  assert.equal(run([[0, ship({})], [100, ship({ shld: 6 })]]).calm.shld, 6, 'it was working');
  assert.equal(run([[0, ship({ misl: 2 })], [100, ship({ misl: 6 })]]).calm.misl, 6, 'a missile');
  assert.equal(run([[0, ship({ hit: 2 })], [100, ship({ hit: 6 })]]).calm.hit, 6, 'a hit');
});
test('a system that never starts is a warning in the end, and one that failed after starting at once', () => {
  assert.equal(run([[0, ship({ shld: 2 })], [100, ship({ shld: 6 })], [5000, ship({ shld: 6 })]]).calm.shld, 1);
  assert.equal(run([[0, ship({ shld: 2 })], [100, ship({ shld: 6 })], [100 + START_MS, ship({ shld: 6 })]]).calm.shld, 6);
  assert.equal(run([[0, ship({ shld: 2 })], [100, ship({ shld: 6 })], [900, ship({ shld: 4 })], [1000, ship({ shld: 6 })]]).calm.shld, 6);
});
test('Proximity is let go only as the ship leaves the ground', () => {
  const up = { state: { is_landed: true } };
  assert.equal(run([[0, ship({}, up)], [200, ship({ prox: 6 })]]).calm.prox, 1);
  assert.equal(run([[0, ship({}, up)], [200, ship({ prox: 6 })], [1300, ship({ prox: 6 })]]).calm.prox, 6);
  assert.equal(run([[0, ship({})], [200, ship({ prox: 6 })]]).calm.prox, 6);
});
test('a height with no jump measured, or none sent, is left alone', () => {
  assert.equal(run([[0, ship({}, { state: { gear: 1 } })]]).ralt, 50);
  assert.equal(run([[0, ship({}, { ins: { radar_altitude: 3.4e38 } })]]).ralt, 3.4e38);
  // Fast over hills the ground moves too.
  assert.deepEqual(run([[0, ship({}, { ins: { speed: 200 } })], [200, ship({}, { state: { gear: 4 }, ins: { speed: 200, radar_altitude: 62 } })]]).state.steps, {});
  // A ship whose reading does not jump has nothing taken off.
  assert.equal(run([[0, ship({})], [200, ship({}, { state: { gear: 4 } })]]).ralt, 50);
});

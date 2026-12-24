import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, feed, lost } from '../ui/lib/flights.js';
import * as history from '../ui/lib/history.js';

const S = { ship: 'X', landed: false, on: true, speed: 100, g: 1, hull: 1, faces: [1], mode: 2, hit: 1, misl: 1, jump: false, sink: null, place: 'Yela', health: 1, heart: 70 };
const wall = ms => new Date(Date.UTC(2026, 11, 24, 20) + ms).toISOString();
/** A recorder with a clock: `run(seconds, readings)` feeds ten updates a second and returns the flights it finished. */
function rec() {
  const r = fresh(); let t = 0;
  return { r, run: (s, more = {}) => { const out = []; for (let i = 0; i < s * 10; i++) { t += 100; const f = feed(r, { ...S, ...(typeof more === 'function' ? more(i) : more) }, t, wall(t)); if (f) out.push(f); } return out; }, lose: how => lost(r, how, t, wall(t)) };
}

test('a flight runs from takeoff to touchdown', () => {
  const x = rec();
  x.run(5, { landed: true, place: 'Orison' });
  x.run(60, i => ({ speed: i, g: 1 + (i % 300) / 100 }));
  const [f, more] = x.run(1, { landed: true, sink: 1.23, place: 'Daymar' });
  assert.equal(more, undefined);
  assert.deepEqual(f, { at: wall(5100), ship: 'X', from: 'Orison', to: 'Daymar', s: 60, top: 598, g: 4, sink: 1.2, end: 'landed' });
});
test('spikes and quantum travel count for neither top speed nor peak G', () => {
  const x = rec();
  x.run(1, { landed: true });
  x.run(30, i => (i === 100 ? { speed: 9000, g: 66 } : {}));
  x.run(10, { jump: true, speed: 2e8, g: 9 }); x.run(2, { speed: 5000, g: 8 }); x.run(30);
  const [f] = x.run(1, { landed: true });
  assert.deepEqual([f.top, f.g], [100, 1]);
});
test('a hop is no flight, and a flight joined halfway has no start', () => {
  const x = rec();
  x.run(1, { landed: true }); x.run(10);
  assert.deepEqual(x.run(1, { landed: true }), []);
  const y = rec(); y.run(40);
  assert.equal(y.run(1, { landed: true })[0].from, null);
});
test('walking about on board keeps the flight, leaving the ship for good ends it', () => {
  const x = rec(), away = { ship: '', landed: null, speed: null };
  x.run(1, { landed: true }); x.run(30); x.run(300, away); x.run(30);
  assert.equal(x.run(1, { landed: true })[0].s, 360);
  x.run(30); const out = x.run(16 * 60, away);
  assert.deepEqual([out.length, out[0].end, out[0].sink, out[0].s], [1, 'left', null, 30]);
  // Took another ship instead, and landing out of the seat tells no sink rate.
  x.run(40); assert.equal(x.run(1, { ship: 'Y' })[0].end, 'left');
  x.run(40, { ship: 'Y' }); x.run(30, away);
  assert.equal(x.run(1, { ship: 'Y', landed: true, sink: 3 })[0].sink, null);
});
test('a lost ship: the flight ends and its last minute is kept', () => {
  const x = rec();
  x.run(5, { landed: true, place: 'Orison' }); x.run(90);
  x.run(10, i => ({ misl: i > 20 ? 5 : 1, hit: i % 40 > 30 ? 5 : 1, hull: 1 - i / 100, faces: [0, 0.5], mode: i > 50 ? 1 : 2 }));
  x.run(1, { ship: '', landed: null });
  const { flight, last } = x.lose('disabled');
  assert.deepEqual([flight.end, flight.from, flight.to, flight.last], ['disabled', 'Orison', 'Yela', last.at]);
  assert.deepEqual([last.ship, last.t.at(-1), last.sh.at(-1), last.hu.at(-1) <= 3], ['X', 0, [0, 50], true]);
  assert.ok(last.t[0] >= -600 && last.t[0] < -590 && last.t.length > 190 && last.t.length < 280);
  assert.deepEqual(last.marks.map(m => m.k), ['missile', 'hit', 'nav', 'hit']);
  assert.ok(JSON.stringify(last).length < 20_000);
  // Destroyed right after: the same loss. The drifting wreck is no new flight; the next ship is.
  assert.deepEqual(x.lose('destroyed'), { flight: null, last: null, same: true });
  assert.deepEqual([x.run(40), x.r.flight], [[], null]);
  x.run(1, { landed: true }); x.run(5);
  assert.ok(x.r.flight);
});
test('downed on foot keeps health and heart rate', () => {
  const x = rec();
  x.run(30, i => ({ ship: '', landed: null, health: 1 - i / 300, heart: 70 + i / 10 }));
  const { flight, last } = x.lose('down');
  assert.deepEqual([flight, last.ship, last.he.at(-1) <= 1, last.hr.at(-1)], [null, '', true, 100]);
  assert.equal(rec().lose('down').last, null);
});
test('the history keeps flights in the range and the last ten minutes only', () => {
  let h = history.load(JSON.stringify({ v: 1, logs: {}, people: {}, money: [] }));
  const now = Date.parse(wall(0));
  for (let i = 0; i < 12; i++) h = history.addFlight(h, { at: wall(-i * 86_400_000), ship: 'X', end: 'disabled', last: wall(-i) }, { at: wall(-i), how: 'disabled' });
  assert.equal(history.flights(h, 'week', now).length, 8);
  assert.equal(h.last.length, history.LAST_MAX);
  assert.ok(history.lastMinute(h, wall(-11)) && !history.lastMinute(h, wall(0)));
  h = history.worse(h, 'destroyed');
  assert.deepEqual([h.flights.at(-1).end, h.last.at(-1).how, h.flights[0].end], ['destroyed', 'destroyed', 'disabled']);
});

// What the console says out loud, worked out from each telemetry update. Nothing here makes a sound:
// `listen` turns updates into callouts, `Queue` decides what is said now, next or not at all
// (ui/voice.js is the voice). The limits are the screen's own, so what is heard can be seen.

/** Heights called on the way down, in metres above the gear. */
export const HEIGHTS = [500, 200, 100, 50, 40, 30, 20, 10];
/** The switches in Settings, in their order there. */
export const GROUPS = ['landing', 'missile', 'shield', 'arrival'];
const DOWN = 3, UP = 1, LOWERING = 2;
/** The missile light lit in any way, amber or red. */
const LIT = new Set([3, 4, 5, 6]);

/** Coming down too fast for the height left, with the gear out: the sink gauge turns red here too. */
export const sinkHigh = d => d.landed === false && (d.gear === DOWN || d.gear === LOWERING) && d.ralt != null && d.vsi != null && d.vsi <= -5 && d.ralt < -d.vsi * 4;

// Again while it lasts, in ms. A shield face is told once, and one that hovers around the limit not again so soon.
const AGAIN = { missile: 5000, sink: 4000, weak: 10000 };
// The gear is called when it is still up this low and this slow, once the ship has been higher.
const LOW = 30, SLOW = 40, ARMED = 60;
/** The drive's last word on the time left, for it to count as an arrival and not a stop on the way. */
const NEAR_S = 3;
const GAP_MS = 1500;

/** `said` is the last height called, or the one above the ship: the next one is below it. */
export const fresh = () => ({ at: 0, said: null, armed: false, gearTold: false, gear: null, told: {}, weak: null, eta: null, travel: false });

const above = ralt => [...HEIGHTS].reverse().find(h => h >= ralt) ?? Infinity;
/** The height that is called next, or null when heights are not being called. */
export const nextHeight = s => (s.said == null ? null : HEIGHTS.find(h => h < s.said) ?? null);

/**
 * One update: { state, calls }. `d` holds { landed, gear, ralt, vsi, speed, missile (the light's
 * state), weak (the weak shield face or null), drive (the game's quantum_travel) }, null when not
 * sent. A call is { kind, group, n? (a height), face? }.
 */
export function listen(s, d, now) {
  const st = { ...s, told: { ...s.told }, at: now }, calls = [];
  if (now - s.at > GAP_MS) st.said = null;
  const call = (kind, group, more) => calls.push({ kind, group, ...more });
  const repeat = (kind, group, on) => {
    if (!on) { delete st.told[kind]; return; }
    if (st.told[kind] != null && now - st.told[kind] < AGAIN[kind]) return;
    st.told[kind] = now;
    call(kind, group);
  };
  repeat('missile', 'missile', LIT.has(d.missile));
  repeat('sink', 'landing', sinkHigh(d));

  const flying = d.landed === false, falling = flying && d.vsi != null && d.vsi < -0.5;
  if (flying && s.gear === LOWERING && d.gear === DOWN) call('gearDown', 'landing');
  if (d.landed) Object.assign(st, { armed: false, gearTold: false });
  else if (d.ralt > ARMED) Object.assign(st, { armed: true, gearTold: false });
  if (st.armed && !st.gearTold && falling && d.gear === UP && d.ralt != null && d.ralt < LOW && d.speed != null && d.speed < SLOW) { st.gearTold = true; call('gearUp', 'landing'); }
  st.gear = d.gear ?? s.gear;

  // Heights: only on the way down with the gear out. Climbing well past the last one calls it again.
  if (!flying || d.gear !== DOWN || d.ralt == null) st.said = null;
  else if (st.said == null || d.ralt > st.said * 1.3) st.said = above(d.ralt);
  else {
    const n = above(d.ralt);
    if (n < st.said) { st.said = n; if (falling) call('height', 'landing', { n }); }
  }

  if (!d.weak) st.weak = null;
  else if (d.weak !== s.weak) {
    st.weak = d.weak;
    if (!(now - st.told[d.weak] < AGAIN.weak)) { st.told[d.weak] = now; call('weak', 'shield', { face: d.weak }); }
  }

  const q = d.drive;
  if (q?.state === 4) {
    const eta = Number.isFinite(q.eta_seconds) ? q.eta_seconds : null;
    if (s.travel && s.eta > 10 && eta != null && eta <= 10 && eta > 5) call('arriving', 'arrival');
    Object.assign(st, { travel: true, eta: eta ?? s.eta });
  } else {
    if (s.travel && s.eta != null && s.eta <= NEAR_S) call('arrived', 'arrival');
    Object.assign(st, { travel: false, eta: null });
  }
  return { state: st, calls };
}

// Most urgent first. Gear up and down, and the two of an arrival, are never waiting together.
const ORDER = ['missile', 'sink', 'gearUp', 'gearDown', 'weak', 'height', 'arriving', 'arrived'];
/** How long a callout may wait its turn before it is old news. */
const WAIT_MS = { height: 400, sink: 1000 }, WAIT = 3000;
const CUTS = new Set(['missile', 'sink']);
// If the voice never reports the end of a callout, the next one doesn't wait for ever.
const STUCK_MS = 5000;

/** Says one callout at a time through `say(call)`; `stop()` cuts the one being said. `done()` when it has ended. */
export class Queue {
  constructor(say, stop) { this.say = say; this.stop = stop; this.waiting = []; this.now = null; }
  add(call, now) {
    const rank = ORDER.indexOf(call.kind);
    if (this.now && now - this.now.at > STUCK_MS) this.now = null;
    // A newer callout of the same kind replaces the one that waits.
    this.waiting = [...this.waiting.filter(w => w.call.kind !== call.kind), { call, rank, at: now }].sort((a, b) => a.rank - b.rank);
    if (this.now && CUTS.has(call.kind) && rank < this.now.rank) { this.now = null; this.stop(); }
    if (!this.now) this.next(now);
  }
  next(now) {
    this.waiting = this.waiting.filter(w => now - w.at <= (WAIT_MS[w.call.kind] ?? WAIT));
    const w = this.waiting.shift();
    if (!w) return;
    this.now = { rank: w.rank, at: now };
    this.say(w.call);
  }
  done(now) { this.now = null; this.next(now); }
  clear() { this.waiting = []; if (this.now) { this.now = null; this.stop(); } }
}

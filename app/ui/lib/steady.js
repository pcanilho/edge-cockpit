// Two readings of the game that mislead for a moment, put right before anything shows them.
//
// Radar altitude: in flight with the gear down it is the height under the gear. Parked, or with the
// gear up or on its way up, it is taken from higher in the hull (4.5 m on an Avenger Titan), so it
// jumps as the gear moves and as the ship lifts off. The jump is measured on each ship, when it
// happens, and taken off. Until it has been seen, the game's own number stands. Parked is 0.
//
// Warning lights: a system switched on shows a major warning until it has started, and Proximity
// shows one as the ship leaves the ground. The lamps show what the game says; `calm` is the same
// set without those, for Master caution and warning. Missile and hit are never held back.
import { radarAlt } from './telemetry.js';

const SYSTEMS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr'];
const OFF = 2, OK = 1, MAJOR = new Set([5, 6]);
/** A system that is still in a major warning this long after it was switched on is in trouble. */
export const START_MS = 15000;
/** How long Proximity is let go after leaving the ground. */
export const LIFT_MS = 1000;
// A jump is believed only between two close updates at low speed: fast over hills, the ground moves too.
const GAP_MS = 1500, SLOW = 30, MOST = 40;

/** Nothing seen yet. `steps` is each ship class's jump in metres, as kept from before. */
export const fresh = (steps = {}) => ({ ship: '', steps, last: null, ann: null, starting: {}, lifted: -Infinity });

/** Whether the game takes radar altitude from the hull now, not from under the gear. Null: not known. */
const fromHull = st => (!st ? null : st.is_landed ? true : st.gear === 1 || st.gear === 4 ? true : st.gear === 2 || st.gear === 3 ? false : null);

/**
 * One update: { state, live }. `live` is the same object when there was nothing to put right,
 * and otherwise a copy down to what changed. `state.steps` is a new object when a jump was measured.
 */
export function steady(s, live, now) {
  const v = live?.vehicle, ship = v?.class_name || '';
  if (!v) return { state: s.ship ? fresh(s.steps) : s, live };
  const st = s.ship === ship ? { ...s } : { ...fresh(s.steps), ship };
  const f = v.flight, ins = f?.instruments, landed = f?.state?.is_landed ?? null;

  const raw = radarAlt(ins), hull = fromHull(f?.state);
  let ralt = raw;
  if (raw != null && hull != null) {
    const p = st.last;
    if (p && p.hull !== hull && now - p.at <= GAP_MS && Math.abs(ins.speed) < SLOW && Math.abs(p.speed) < SLOW) {
      const moved = (p.vsi + ins.vertical_speed_indicator) / 2 * (now - p.at) / 1000;
      const step = hull ? raw - p.raw - moved : p.raw - raw + moved;
      // Leaving the ground is quick and rough: it only counts until the gear has moved in flight.
      const rough = landed || p.landed;
      if (step > -1 && step < MOST && !(rough && ship in st.steps)) st.steps = { ...st.steps, [ship]: Math.max(0, Math.round(step * 10) / 10) };
    }
    st.last = { raw, hull, landed, at: now, speed: ins.speed, vsi: ins.vertical_speed_indicator };
    // Not quite 0: the game's 0 stands for "not sent".
    if (landed) ralt = 0.001;
    else if (hull && st.steps[ship]) ralt = Math.max(0.001, raw - st.steps[ship]);
  } else st.last = null;

  const ann = v.annunciators;
  let calm = ann;
  if (ann) {
    if (landed === false && st.wasLanded) st.lifted = now;
    const starting = { ...st.starting };
    for (const k of SYSTEMS) {
      if (!MAJOR.has(ann[k])) delete starting[k];
      else if (st.ann?.[k] === OFF) starting[k] = now;
    }
    st.starting = starting;
    const held = Object.keys(starting).filter(k => now - starting[k] < START_MS);
    if (MAJOR.has(ann.prox) && now - st.lifted < LIFT_MS) held.push('prox');
    if (held.length) { calm = { ...ann }; for (const k of held) calm[k] = OK; }
    st.ann = ann;
  }
  if (landed != null) st.wasLanded = landed;

  if (ralt === raw && calm === ann) return { state: st, live };
  const out = { ...v, calm };
  if (ralt !== raw) out.flight = { ...f, instruments: { ...ins, radar_altitude: ralt } };
  return { state: st, live: { ...live, vehicle: out } };
}

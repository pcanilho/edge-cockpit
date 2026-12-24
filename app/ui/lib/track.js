// The ground you have flown over and how the last landing went, worked out from height, vertical
// speed and speed as they come. The game sends no direction and no terrain, so the ground is known
// only along the path behind the ship, never ahead of it.

/** Metres between two points of the ground, at least, and how many are kept. */
const APART = 2, KEEP = 160;
// Longer than this without an update and the thread is lost.
const GAP_MS = 1500;
/** How long before touchdown its sink rate is looked for: the ship is already slowed when the game says Landed. */
const TOUCH_MS = 1000;

/** `points` are { x, g, z }: metres flown, height of the ground and of the ship, all from an arbitrary zero. */
export const fresh = () => ({ ship: '', last: null, x: 0, z: 0, points: [], sinks: [], touch: null });

/**
 * One update into the track, in place. `d` holds { ship, landed, ralt, vsi, speed } (null when not sent).
 * `touch` becomes { at, sink } on landing (sink null when the approach was not seen), and stays until
 * the ship flies again.
 */
export function follow(t, d, now) {
  if (d.ship !== t.ship) Object.assign(t, fresh(), { ship: d.ship });
  const p = t.last;
  if (d.landed) {
    if (p && p.landed === false) t.touch = { at: now, sink: t.sinks.length ? Math.max(0, ...t.sinks.filter(s => now - s.at <= TOUCH_MS).map(s => -s.vsi)) : null };
    t.points = []; t.sinks = []; t.last = { landed: true, at: now };
    return t;
  }
  if (d.landed === false) t.touch = null;
  if (d.vsi != null && d.landed === false) {
    t.sinks.push({ at: now, vsi: d.vsi });
    while (now - t.sinks[0].at > TOUCH_MS) t.sinks.shift();
  }
  if (d.ralt == null || d.vsi == null || d.speed == null || d.landed == null) { t.points = []; t.last = { landed: d.landed, at: now }; return t; }
  const along = Math.sqrt(Math.max(0, d.speed ** 2 - d.vsi ** 2));
  if (p?.vsi == null || now - p.at > GAP_MS) t.points = [];
  else {
    const s = (now - p.at) / 1000;
    t.x += (p.along + along) / 2 * s;
    t.z += (p.vsi + d.vsi) / 2 * s;
  }
  t.last = { landed: false, at: now, vsi: d.vsi, along, ralt: d.ralt };
  // Hovering adds nothing: a point is a new piece of ground.
  if (!t.points.length || t.x - t.points.at(-1).x >= APART) {
    t.points.push({ x: t.x, g: t.z - d.ralt, z: t.z });
    if (t.points.length > KEEP) t.points.shift();
  }
  return t;
}

/** The track as seen from the ship: { back, ground, ship }, metres behind and heights above the ground under it, newest first. */
export function behind(t) {
  const l = t.last;
  if (l?.ralt == null) return [];
  const g0 = t.z - l.ralt;
  return [{ back: 0, ground: 0, ship: l.ralt }, ...t.points.map(p => ({ back: t.x - p.x, ground: p.g - g0, ship: p.z - g0 })).reverse()];
}

/** Less hydrogen than this is something to do before leaving. */
const LOW_FUEL = 0.1;
const NICE = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000];
/** The round full scale that holds `need`; it comes down from `was` only with room to spare, so it doesn't flicker. */
export function scale(need, was = 0) {
  const fit = NICE.find(n => n >= need) || NICE.at(-1);
  if (was > fit && need > fit * 0.8) return was;
  return fit;
}

/**
 * What is left before takeoff: rows { k, v, s } where s is 'on', 'am' (to do), 'rd' or '' (only told), and
 * `left`, how many are to do. What the game does not send for this ship is not in the list.
 * `v` is a number (percent), or 'on', 'off', 'open', 'closed', 'later', or a list of warning lights.
 */
export function takeoff(vehicle, need) {
  const p = vehicle?.power, ins = vehicle?.flight?.instruments, rows = [], powered = !!p?.powerplants;
  const sw = (k, on, todo = true) => rows.push({ k, v: on ? 'on' : 'off', s: on ? 'on' : todo ? 'am' : '' });
  const full = (k, v, s = 'on') => { if (typeof v === 'number' && Number.isFinite(v)) rows.push({ k, v: Math.max(0, Math.min(100, Math.floor(v * 100 + 1e-6))), s }); };
  if (p) { sw('power', p.powerplants); sw('thrusters', p.engines); }
  const door = vehicle?.doors?.open_state;
  if (door === 1 || door === 2) rows.push({ k: 'doors', v: door === 1 ? 'open' : 'closed', s: door === 1 ? 'am' : 'on' });
  // With the power off these are off too: Power is the one thing to do about them.
  if (p) { sw('life', p.life_support, powered); sw('coolers', p.coolers, powered); }
  if (need) {
    const lit = Object.keys(need).filter(k => need[k] >= 3 && need[k] <= 6), major = lit.some(k => need[k] >= 5);
    rows.push({ k: 'lights', v: lit, s: major ? 'rd' : lit.length ? '' : 'on' });
  }
  if (p && !p.shield_generators) rows.push({ k: 'shields', v: 'off', s: '' });
  else full('shields', vehicle?.shields?.level, vehicle?.shields?.level >= 0.995 ? 'on' : '');
  const hull = vehicle?.health;
  full('hull', hull, hull < 0.25 ? 'rd' : hull < 0.5 ? 'am' : 'on');
  // With the thrusters off the game sends no quantum fuel, and hydrogen as 0: not known yet, not empty.
  if (p && !p.engines && !ins?.hydrogen_fuel) rows.push({ k: 'hydrogen', v: 'later', s: '' });
  else full('hydrogen', ins?.hydrogen_fuel, ins?.hydrogen_fuel < LOW_FUEL ? 'am' : 'on');
  if (ins?.quantum_fuel != null) full('quantum', ins.quantum_fuel);
  else if (p && !p.engines) rows.push({ k: 'quantum', v: 'later', s: '' });
  return { rows, left: rows.filter(r => r.s === 'am' && r.k !== 'hull').length };
}

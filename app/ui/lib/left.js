// How long something lasts and how far the quantum fuel goes, measured from the game's own readings.
// Nothing is looked up: no reading that moves, no answer.

const EVERY_MS = 1000, GAP_MS = 5000;

/** A falling reading. `window` is how far back it looks, `quiet` how long without a fall means it has stopped. */
export const drain = ({ window, quiet }) => ({ window, quiet, seen: 0, at: 0, falls: [], rate: null });
// Falls to see, and over how long, before a rate is told.
const FALLS = 4, OVER_MS = 20_000;
// More than this at once is no steady fall.
const LEAP = 0.05;

/** One reading (0 to 1, null when not sent) into the drain, in place. `rate` becomes the fall a second, or null. */
export function drop(d, v, now) {
  if (v == null || (d.seen && now - d.seen > GAP_MS)) { d.falls = []; d.rate = null; d.at = 0; d.seen = v == null ? 0 : now; if (v == null) return d; }
  d.seen = now;
  const last = d.falls.at(-1);
  // Eaten, drunk or refilled, or another suit or body with other readings: start over.
  if (last && (v > last.v + 1e-6 || last.v - v > LEAP)) { d.falls = []; d.at = 0; }
  if (d.at && now - d.at < EVERY_MS) return d;
  d.at = now;
  // Only falls are kept, so a reading the game sends in steps is measured from step to step.
  if (!d.falls.length || v < d.falls.at(-1).v - 1e-6) d.falls.push({ at: now, v });
  while (d.falls.length > 1 && now - d.falls[0].at > d.window) d.falls.shift();
  const a = d.falls[0], b = d.falls.at(-1);
  d.rate = d.falls.length > FALLS && b.at - a.at >= OVER_MS && now - b.at <= d.quiet ? (a.v - b.v) / ((b.at - a.at) / 1000) : null;
  return d;
}

/** Seconds until the last reading falls to `to`, or null: not falling, already there, or too far off to mean anything. */
export function until(d, to = 0) {
  const v = d.falls.at(-1)?.v;
  if (!d.rate || v == null || v <= to) return null;
  const s = (v - to) / d.rate;
  return s < 12 * 3600 ? s : null;
}

const JUMPS = 5;
/** Tank share the jumps must have used before a range is told: less is mostly rounding. */
const MEASURABLE = 0.005;

/** The jumps of each ship flown since the app started. A drive changed in between corrects itself within five jumps. */
export const jumps = () => ({ now: null, by: new Map() });

/** One update into the jumps, in place. `left` is metres to go, `fuel` the tank from 0 to 1; both null when not sent. */
export function jump(j, { ship, travelling, left, fuel }, now) {
  const n = j.now;
  if (n && (ship !== n.ship || now - n.seen > GAP_MS)) j.now = null;
  if (travelling) {
    if (!j.now) { if (ship && left != null && fuel != null) j.now = { ship, from: left, to: left, had: fuel, seen: now }; return j; }
    if (left != null) j.now.to = Math.min(j.now.to, left);
    j.now.seen = now;
    return j;
  }
  // Over: the fuel is read once the drive has stopped.
  if (j.now && fuel != null) {
    const used = j.now.had - fuel, m = j.now.from - j.now.to;
    if (used >= 0 && m > 0) j.by.set(ship, [...(j.by.get(ship) || []), { m, used }].slice(-JUMPS));
    j.now = null;
  }
  return j;
}

/** How far the fuel in the tank goes: { m, jumps }, or null until this ship's jumps used enough to tell. */
export function range(j, ship, fuel) {
  const list = j.by.get(ship);
  if (!list || fuel == null) return null;
  const used = list.reduce((n, x) => n + x.used, 0);
  return used < MEASURABLE ? null : { m: fuel * list.reduce((n, x) => n + x.m, 0) / used, jumps: list.length };
}

/** Two figures are all a measured range is good for: 214 is 210. */
export const rough = n => { const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n))) - 1); return n < 10 ? Math.round(n * 10) / 10 : Math.round(n / p) * p; };

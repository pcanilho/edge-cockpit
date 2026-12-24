// The flight recorder: what each flight was (from takeoff to touchdown), and the last minute before
// you lost the ship or went down. It runs on the game link's updates, keeps one minute in memory and
// nothing else, and hands over a finished flight or a last minute for the history to keep.

/** The minute kept, how often a sample is taken, and the fewest samples worth showing. */
export const SPAN_MS = 60_000;
const EVERY_MS = 225, FEWEST = 8;
/** Shorter hops than this are no flight, unless the ship was lost. */
const SHORT_S = 20;
/** Out of the seat this long, the flight ended there: up to then you may just be walking about on board. */
const AWAY_MS = 15 * 60_000;
/** A loss belongs to what was recorded this long before it; one within a minute of another is the same one. */
const LATE_MS = 10_000, SAME_MS = 60_000;
/** Speed and G settle this long after quantum travel. */
const SETTLE_MS = 3000;
const LIT = s => s >= 3 && s <= 6;

export const fresh = () => ({ ring: [], marks: [], last: null, flight: null, waits: false, lost: null, jumped: -Infinity, g3: [], v1: null });

const pct = v => (v == null ? null : Math.round(Math.max(0, Math.min(1, v)) * 100));
const close = (f, end, wall, sink = null, to = f.to) => ({ at: f.at, ship: f.ship, from: f.from, to, s: Math.round((f.end ?? 0) / 1000), top: Math.round(f.top), g: Math.round(f.g * 10) / 10, sink: sink == null ? null : Math.round(sink * 10) / 10, end });
const worth = f => f.s >= SHORT_S;

/**
 * One update, into the recorder. `d` holds { ship ('' out of a ship), landed, on (thrusters), speed, g,
 * hull, faces, mode, hit, misl (their lights), jump (in quantum travel), sink (the last touchdown's), place,
 * health (0 to 1), heart }, null when not sent; `now` in ms, `wall` the clock as ISO time.
 * Returns a finished flight, or null.
 */
export function feed(r, d, now, wall) {
  const p = r.last;
  let done = null;
  // Marks: a light coming on, and the master mode changing, which drops the shields on purpose.
  if (d.ship && p?.ship === d.ship) {
    if (LIT(d.misl) && !LIT(p.misl)) r.marks.push({ at: now, k: 'missile' });
    if (LIT(d.hit) && !LIT(p.hit)) r.marks.push({ at: now, k: 'hit' });
    if (d.mode != null && p.mode != null && d.mode !== p.mode) r.marks.push({ at: now, k: d.mode === 1 ? 'nav' : 'scm' });
  }
  if (!r.ring.length || now - r.ring.at(-1).at >= EVERY_MS || !!r.ring.at(-1).ship !== !!d.ship) {
    r.ring.push(d.ship ? { at: now, ship: d.ship, sh: d.faces?.length ? d.faces.map(pct) : null, hu: pct(d.hull), v: d.speed, g: d.g } : { at: now, ship: '', he: pct(d.health), hr: d.heart });
  }
  while (r.ring.length && now - r.ring[0].at > SPAN_MS + LATE_MS) r.ring.shift();
  while (r.marks.length && now - r.marks[0].at > SPAN_MS + LATE_MS) r.marks.shift();

  // The flight.
  let f = r.flight;
  if (f && (d.ship ? d.ship !== f.ship : now - f.seen > AWAY_MS)) { done = close(f, 'left', wall); r.flight = f = null; }
  if (d.ship) {
    if (d.landed || d.ship !== p?.ship) r.waits = r.waits && !d.landed && r.lost?.ship === d.ship;
    if (f && d.landed) {
      f.end = now - f.t0;
      done = close(f, 'landed', wall, now - f.seen <= 2000 ? d.sink : null, d.place);
      r.flight = f = null;
    } else if (!f && d.landed === false && d.on !== false && !r.waits) {
      // Seen on the ground just before: that is where it left from. Otherwise the start is not known.
      r.flight = f = { ship: d.ship, at: wall, t0: now, from: p?.ship === d.ship && p.landed ? p.place : null, to: null, top: 0, g: 0, seen: now, end: 0 };
    }
    if (f) {
      Object.assign(f, { seen: now, end: now - f.t0, to: d.place ?? f.to });
      if (d.jump) r.jumped = now;
      const settled = now - r.jumped > SETTLE_MS;
      // One wild reading is a glitch: a speed counts once it is held, a G load once two of three agree.
      if (d.speed != null) { if (settled && r.v1 != null) f.top = Math.max(f.top, Math.min(r.v1, d.speed)); r.v1 = settled ? d.speed : null; }
      if (d.g != null) { r.g3 = settled ? [...r.g3.slice(-2), d.g] : []; if (r.g3.length === 3) f.g = Math.max(f.g, [...r.g3].sort((a, b) => a - b)[1]); }
    } else { r.v1 = null; r.g3 = []; }
  }
  r.last = d;
  return done && worth(done) ? done : null;
}

/**
 * The log says you lost the ship (`how` 'disabled' or 'destroyed') or went down ('down').
 * Returns { flight (ended by it, or null), last (the minute before, or null), same (true: the loss already
 * told a moment ago, now worse) }.
 */
export function lost(r, how, now, wall) {
  if (r.lost && now - r.lost.at < SAME_MS) { r.lost.at = now; return { flight: null, last: null, same: true }; }
  const f = how === 'down' ? null : r.flight;
  const newest = r.ring.at(-1), inShip = r.ring.findLast(s => s.ship);
  // Being thrown out of the wreck, or dying with it, ends the ship's readings a moment before the log says so.
  const ship = inShip && newest.at - inShip.at < LATE_MS ? inShip.ship : '';
  const run = r.ring.filter(s => s.ship === ship), end = run.at(-1)?.at;
  let last = null;
  if (run.length >= FEWEST && now - end < LATE_MS) {
    const own = run.filter(s => end - s.at <= SPAN_MS), t = own.map(s => Math.round((s.at - end) / 100));
    const col = k => own.map(s => (s[k] == null ? null : Math.round(s[k] * 10) / 10));
    last = { at: wall, ship, how, t, marks: r.marks.filter(m => ship && m.at <= end && end - m.at <= SPAN_MS).map(m => ({ t: Math.round((m.at - end) / 100), k: m.k })),
      ...(ship ? { sh: own.map(s => s.sh), hu: col('hu'), v: own.map(s => (s.v == null ? null : Math.round(s.v))), g: col('g') } : { he: col('he'), hr: own.map(s => (s.hr == null ? null : Math.round(s.hr))) }) };
  }
  r.lost = { at: now, ship: ship || f?.ship || '' };
  r.waits = !!ship;
  r.flight = null;
  return { flight: f ? { ...close(f, how, wall), last: last ? wall : null } : null, last, same: false };
}

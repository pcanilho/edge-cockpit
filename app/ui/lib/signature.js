// Decode signature: what a one-tap read of the scan chip means. The Rust side reads the number
// and lists every exact "count × one object" fit (src-tauri/src/scan.rs); this picks the fits
// that make sense where you are, keeps your recent decodes and your finds, and looks up what the
// mineral sells for. Nothing here guesses: no fit, no answer.

/** The kinds of object a signature can be: ship minerals, ground deposits, salvage objects. */
export const KINDS = ['ship', 'ground', 'salvage'];
export const RECENT_MAX = 8;
export const FINDS_MAX = 400;

/**
 * The fits worth showing. With a context kind (a mining ship: "ship"; on foot or a ground
 * vehicle: "ground"; a salvage ship: "salvage") only that kind, when it has any; else all.
 * Fewest objects first: a cluster of 3 is likelier than 9 of something smaller.
 */
export function pick(fits, kind = null) {
  const own = kind ? fits.filter(f => f.kind === kind) : [];
  return (own.length ? own : fits).slice().sort((a, b) => a.count - b.count || a.name.localeCompare(b.name));
}

/**
 * The readout's state for a scan result: idle (nothing yet), value (one or more fits), unread
 * (something there, no agreed number), none (no chip on screen), nogame (no game window in front).
 */
export function view(result, kind = null) {
  if (!result) return { state: 'idle' };
  const o = result.outcome || {};
  if (o.kind === 'value') {
    const fits = pick(result.fits || [], kind);
    return fits.length ? { state: 'value', value: o.value, fits, at: result.at } : { state: 'unread', at: result.at };
  }
  if (o.kind === 'none') return { state: 'none', at: result.at };
  if (o.kind === 'nogame') return { state: 'nogame', at: result.at };
  return { state: 'unread', at: result.at };
}

/** Your recent decodes, newest first, one entry per reading. */
export function addRecent(list, result, kind = null) {
  const v = view(result, kind);
  if (v.state !== 'value') return list;
  const top = v.fits[0];
  return [{ at: result.at, value: v.value, name: top.name, count: top.count, more: v.fits.length - 1 }, ...list].slice(0, RECENT_MAX);
}

/**
 * Your finds: each decoded mineral or deposit with where the game log put you at the time.
 * A reading with two answers is kept as both, marked, so a tie is never counted as a find of either.
 */
export function addFind(finds, result, kind, place) {
  const v = view(result, kind);
  if (v.state !== 'value') return finds;
  const tie = v.fits.length > 1;
  const rows = v.fits.filter(f => f.kind !== 'salvage').map(f => ({ at: result.at, name: f.name, kind: f.kind, count: f.count, place: place || null, tie }));
  return [...rows, ...finds].slice(0, FINDS_MAX);
}

const SPAN = { week: 7, month: 30, year: 365 };
/** Finds over a span, by mineral and place: scans, rocks, last found. Ties are left out. */
export function tally(finds, range, now) {
  const since = now - SPAN[range] * 86_400_000, rows = new Map();
  for (const f of finds) {
    if (f.tie || f.at < since) continue;
    const k = `${f.name}\n${f.place || ''}`;
    const r = rows.get(k) || { name: f.name, kind: f.kind, place: f.place, scans: 0, rocks: 0, last: 0 };
    r.scans++; r.rocks += f.count; r.last = Math.max(r.last, f.at);
    rows.set(k, r);
  }
  return [...rows.values()].sort((a, b) => b.last - a.last);
}

/**
 * The best price a mineral's refined commodity sells for in a system, from the UEX prices the
 * Verse page uses: { price, place } or null. Ground deposits and salvage have no single price.
 */
export function bestSell(market, name, system) {
  if (!market || !system) return null;
  let best = null;
  for (const q of market.quotes) {
    if (q.name !== name || !(q.sell > 0) || market.places[q.place]?.system !== system) continue;
    if (!best || q.sell > best.price) best = { price: q.sell, place: market.places[q.place].name };
  }
  return best;
}

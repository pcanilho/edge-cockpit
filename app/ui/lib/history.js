// The Log page's history: what each session's Game.log said, kept by the app so it outlives the
// game's own log backups, and the balance changes the game link sent. Nothing here is guessed:
// a session is what its log said, money is what the balance did.

import { sessionsOf, minutes } from './gamelog.js';
import { peopleOf, merge } from './people.js';

export const RANGES = { week: 7, month: 30, year: 365 };
const DAY = 86_400_000;
/** At most this many balance changes are kept (about a year of busy play). */
export const MONEY_MAX = 5000;

/** An empty history. `logs` is each read log backup's name to its sessions (none for a log with no session);
 *  `people` the same log's name to the players it named (a book, see people.js). */
export const empty = () => ({ v: 1, logs: {}, people: {}, money: [], flights: [], last: [] });

/** A history from its saved JSON, or an empty one when there is none or it is not one. */
export function load(json) {
  try {
    const h = JSON.parse(json || 'null');
    // A history kept before players were: those logs are read again for them.
    if (h && h.v === 1 && h.logs && typeof h.logs === 'object' && Array.isArray(h.money)) return { ...h, people: h.people && typeof h.people === 'object' ? h.people : {}, flights: Array.isArray(h.flights) ? h.flights : [], last: Array.isArray(h.last) ? h.last : [] };
  } catch { /* a broken file starts over */ }
  return empty();
}

/** What is kept of one session: its tally without the recap-only fields, seat time in minutes. */
export function digest(t) {
  const seat = {};
  for (const [ship, ms] of Object.entries(t.seatMs || {})) if (ms >= 30_000) seat[ship] = Math.round(ms / 60_000);
  return { start: t.start, end: t.end, min: minutes(t), kills: t.kills, injuries: t.injuries, deaths: t.deaths,
    missions: t.missions, failed: t.failed, ships: t.ships, seat, combat: t.combat || [], contracts: t.contracts || [], trades: t.trades || [] };
}

/** The history with one more log backup read: its name and filtered lines. */
export const addLog = (h, name, lines) => ({ ...h, logs: { ...h.logs, [name]: sessionsOf(lines).map(digest) }, people: { ...h.people, [name]: peopleOf(lines) } });

/** Names of the log backups read whole (sessions and players): the ones not to read again. */
export const read = h => Object.keys(h.logs).filter(n => n in h.people);

/** Everyone the kept logs named whose last meeting in that log falls in the range, as one book. */
export function people(h, range, now) {
  const from = now - RANGES[range] * DAY;
  let book = {};
  for (const log of Object.values(h.people)) {
    const seen = Object.fromEntries(Object.entries(log).filter(([, p]) => p.last?.ts && Date.parse(p.last.ts) >= from));
    book = merge(book, seen);
  }
  return book;
}

/** The history with a balance the game link sent: a change from the last one becomes an entry.
 *  `last` is the balance seen before in this link session (null for the first: no change to tell). */
export function addBalance(h, last, balance, at, place = null) {
  if (last == null || balance == null || balance === last) return h;
  const money = [...h.money, { at, delta: balance - last, balance, place }];
  return { ...h, money: money.length > MONEY_MAX ? money.slice(-MONEY_MAX) : money };
}

/** At most this many flights, and last minutes (about 10 KB each), are kept: the newest. */
export const FLIGHTS_MAX = 2000, LAST_MAX = 10;
/** The history with a finished flight and the last minute that ended it (see flights.js); either may be null. */
export const addFlight = (h, flight, last = null) => ({ ...h, flights: flight ? [...h.flights, flight].slice(-FLIGHTS_MAX) : h.flights, last: last ? [...h.last, last].slice(-LAST_MAX) : h.last });
/** The loss just kept turned out worse: disabled, then destroyed. */
export const worse = (h, how) => {
  const end = (list, k) => (list.length && list.at(-1)[k] === 'disabled' ? [...list.slice(0, -1), { ...list.at(-1), [k]: how }] : list);
  return how === 'destroyed' ? { ...h, flights: end(h.flights, 'end'), last: end(h.last, 'how') } : h;
};
/** Flights that took off within the range, newest first. */
export const flights = (h, range, now) => h.flights.filter(f => Date.parse(f.at) >= now - RANGES[range] * DAY).reverse();
/** The last minute kept under this time, or null. */
export const lastMinute = (h, at) => h.last.find(l => l.at === at) || null;

/** Every kept session, plus the one being played (a digest or null), newest first, started within the range. */
export function sessions(h, range, now, current = null) {
  const from = now - RANGES[range] * DAY;
  const all = Object.values(h.logs).flat();
  if (current?.start && !all.some(s => s.start === current.start)) all.push(current);
  return all.filter(s => s.start && Date.parse(s.start) >= from).sort((a, b) => b.start.localeCompare(a.start));
}

/** Combat: being downed and your ship disabled or destroyed, newest first. */
export const combat = list => list.flatMap(s => s.combat || []).sort((a, b) => b.at.localeCompare(a.at));

/** Contracts grouped by title, kind or organisation (`group`): how often taken, completed, failed and
 *  withdrawn, and when last. A contract whose kind the log did not name groups under null. Most taken first. */
export function contracts(list, group = 'title') {
  const by = new Map();
  const field = { title: 'title', kind: 'kind', org: 'org' }[group] || 'title';
  for (const c of list.flatMap(s => s.contracts || [])) {
    const key = c[field] ?? null;
    const r = by.get(key) || { title: key, taken: 0, complete: 0, failed: 0, withdrawn: 0, last: c.at };
    r.taken++;
    if (['complete', 'failed', 'withdrawn'].includes(c.status)) r[c.status]++;
    if (c.at > r.last) r.last = c.at;
    by.set(key, r);
  }
  return [...by.values()].sort((a, b) => b.taken - a.taken || b.last.localeCompare(a.last));
}

/** Ships you took the seat of: minutes, sessions, times disabled and destroyed, last flown. Most flown first. */
export function ships(list) {
  const by = new Map();
  const row = ship => by.get(ship) || { ship, min: 0, sessions: 0, disabled: 0, destroyed: 0, last: null };
  for (const s of list) {
    for (const ship of new Set([...(s.ships || []), ...Object.keys(s.seat || {})])) {
      const r = row(ship);
      r.min += s.seat?.[ship] || 0;
      r.sessions++;
      if (!r.last || s.end > r.last) r.last = s.end;
      by.set(ship, r);
    }
    for (const c of s.combat || []) {
      if (!c.ship || (c.what !== 'disabled' && c.what !== 'destroyed')) continue;
      const r = row(c.ship);
      r[c.what]++;
      by.set(c.ship, r);
    }
  }
  return [...by.values()].sort((a, b) => b.min - a.min || b.sessions - a.sessions);
}

/** A purchase or sale and a balance change are one when the amounts agree within this long. */
const SAME = 20_000;

/** Within the range, newest first: purchases and sales from the log (`list`, sessions) and balance changes
 *  from the game link, a trade and the balance change it made shown as one row. Each row:
 *  { at, delta, balance (null when the link was off), place, trade (null for a change the log did not explain) }.
 *  Earned and spent count each change once. */
export const money = (h, range, now, list = []) => since(h, now - RANGES[range] * DAY, list);
/** The same, from a moment on (ms). */
export function since(h, from, list = []) {
  const changes = h.money.filter(m => Date.parse(m.at) >= from).map(m => ({ ...m, trade: null }));
  const used = new Set();
  for (const t of list.flatMap(s => s.trades || [])) {
    if (Date.parse(t.at) < from) continue;
    const delta = t.what === 'buy' ? -t.amount : t.amount;
    const ta = Date.parse(t.at);
    const i = changes.findIndex((c, k) => !used.has(k) && !c.trade && c.delta === delta && Math.abs(Date.parse(c.at) - ta) <= SAME);
    if (i >= 0) { used.add(i); changes[i] = { ...changes[i], trade: t }; } else changes.push({ at: t.at, delta, balance: null, place: null, trade: t });
  }
  const rows = changes.sort((a, b) => b.at.localeCompare(a.at));
  return { rows, earned: rows.reduce((n, m) => n + Math.max(0, m.delta), 0), spent: rows.reduce((n, m) => n + Math.max(0, -m.delta), 0) };
}

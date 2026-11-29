// The Log page's history: what each session's Game.log said, kept by the app so it outlives the
// game's own log backups, and the balance changes the game link sent. Nothing here is guessed:
// a session is what its log said, money is what the balance did.

import { sessionsOf, minutes } from './gamelog.js';

export const RANGES = { week: 7, month: 30, year: 365 };
const DAY = 86_400_000;
/** At most this many balance changes are kept (about a year of busy play). */
export const MONEY_MAX = 5000;

/** An empty history. `logs` is each read log backup's name to its sessions (none for a log with no session). */
export const empty = () => ({ v: 1, logs: {}, money: [] });

/** A history from its saved JSON, or an empty one when there is none or it is not one. */
export function load(json) {
  try {
    const h = JSON.parse(json || 'null');
    if (h && h.v === 1 && h.logs && typeof h.logs === 'object' && Array.isArray(h.money)) return h;
  } catch { /* a broken file starts over */ }
  return empty();
}

/** What is kept of one session: its tally without the recap-only fields, seat time in minutes. */
export function digest(t) {
  const seat = {};
  for (const [ship, ms] of Object.entries(t.seatMs || {})) if (ms >= 30_000) seat[ship] = Math.round(ms / 60_000);
  return { start: t.start, end: t.end, min: minutes(t), kills: t.kills, injuries: t.injuries, deaths: t.deaths,
    missions: t.missions, failed: t.failed, ships: t.ships, seat, combat: t.combat || [], contracts: t.contracts || [] };
}

/** The history with one more log backup read: its name and filtered lines. */
export const addLog = (h, name, lines) => ({ ...h, logs: { ...h.logs, [name]: sessionsOf(lines).map(digest) } });

/** The history with a balance the game link sent: a change from the last one becomes an entry.
 *  `last` is the balance seen before in this link session (null for the first: no change to tell). */
export function addBalance(h, last, balance, at, place = null) {
  if (last == null || balance == null || balance === last) return h;
  const money = [...h.money, { at, delta: balance - last, balance, place }];
  return { ...h, money: money.length > MONEY_MAX ? money.slice(-MONEY_MAX) : money };
}

/** Every kept session, plus the one being played (a digest or null), newest first, started within the range. */
export function sessions(h, range, now, current = null) {
  const from = now - RANGES[range] * DAY;
  const all = Object.values(h.logs).flat();
  if (current?.start && !all.some(s => s.start === current.start)) all.push(current);
  return all.filter(s => s.start && Date.parse(s.start) >= from).sort((a, b) => b.start.localeCompare(a.start));
}

/** Combat: being downed and your ship disabled or destroyed, newest first. */
export const combat = list => list.flatMap(s => s.combat || []).sort((a, b) => b.at.localeCompare(a.at));

/** Contracts by title: how often taken, completed, failed and withdrawn, and when last. Most taken first. */
export function contracts(list) {
  const by = new Map();
  for (const c of list.flatMap(s => s.contracts || [])) {
    const r = by.get(c.title) || { title: c.title, taken: 0, complete: 0, failed: 0, withdrawn: 0, last: c.at };
    r.taken++;
    if (c.status in r && c.status !== 'title') r[c.status]++;
    if (c.at > r.last) r.last = c.at;
    by.set(c.title, r);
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

/** Balance changes within the range, newest first, and what came in and went out. */
export function money(h, range, now) {
  const from = now - RANGES[range] * DAY;
  const rows = h.money.filter(m => Date.parse(m.at) >= from).reverse();
  return { rows, earned: rows.reduce((n, m) => n + Math.max(0, m.delta), 0), spent: rows.reduce((n, m) => n + Math.max(0, -m.delta), 0) };
}

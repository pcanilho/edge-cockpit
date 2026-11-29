// Players Game.log names around you: party members, the owner of a ship you board,
// who downed you or your ship, and who you downed. Nothing here is guessed: a player
// shows only once a log line names them, and NPCs are left out.

import { parseLine, reduce, EMPTY, stamp, culprit, weaponName } from './gamelog.js';

/** How you met someone, strongest first. */
export const KINDS = ['downed-you', 'hit-ship', 'crime', 'you-downed', 'party', 'friend', 'crew', 'aboard', 'paid'];
const LABEL = { 'downed-you': 'Downed you', 'hit-ship': 'Hit your ship', crime: 'Crime against you', 'you-downed': 'You downed them',
  party: 'Party', friend: 'Friend', crew: 'Same crew', aboard: 'Aboard their ship', paid: 'Money' };
const PARTY = { online: 'Came online', offline: 'Went offline', invite: 'Sent you a party invite', qt: 'Jumped to you',
  calibrating: 'Started a party jump', calibrated: 'Calibrated a party jump', leader: 'Became party leader', 'member-joined': 'Joined your party',
  'member-left': 'Left your party', launch: 'Launched the party into the verse', joined: 'You joined their party' };

/** A player's handle, or null for NPCs, unknowns and you. */
const player = (name, me) => {
  const who = culprit(name, me);
  return who && who === name && /^[\w-]{3,}$/.test(name) ? name : null;
};

/**
 * The players line event ev names, given the state before (was) and after (now) it:
 * [{ who, kind, ...detail }]. kind is one of KINDS.
 */
export function met(was, now, ev) {
  if (!ev) return [];
  const me = now.me || was.me;
  const out = [];
  const add = (name, kind, detail = {}) => { const who = player(name, me); if (who) out.push({ who, kind, ...detail }); };
  if (ev.type === 'party' && ev.who) add(ev.who, 'party', { what: ev.what });
  else if (ev.type === 'person') { const { type, who, ...detail } = ev; add(who, ev.kind, detail); }
  else if (ev.type === 'seat' && ev.board && ev.seated && ev.owner) add(ev.owner, 'aboard', { ship: ev.ship });
  else if (ev.type === 'kill' && me) {
    if (ev.victim === me.name) add(ev.killer, 'downed-you', { weapon: ev.weapon || null });
    else if (ev.killer === me.name) add(ev.victim, 'you-downed', {});
  } else if (ev.type === 'wreck' && now.wrecked > was.wrecked && now.wreckedBy) add(now.wreckedBy, 'hit-ship', { level: now.wrecked, ship: now.ship });
  return out;
}

/**
 * Adds what met() found to the book { [name]: { name, kinds: { kind: count }, last, sessions: [id] } }.
 * last is the newest meeting with its time; sid names the session (its start time).
 */
export function meet(book, found, ts, sid) {
  if (!found.length) return book;
  const next = { ...book };
  for (const f of found) {
    const p = next[f.who] ? { ...next[f.who], kinds: { ...next[f.who].kinds } } : { name: f.who, kinds: {}, last: null, sessions: [] };
    p.kinds[f.kind] = (p.kinds[f.kind] || 0) + 1;
    const { who, ...what } = f;
    if (!p.last || !ts || !p.last.ts || ts >= p.last.ts) p.last = { ...what, ts: ts || p.last?.ts || null };
    if (sid && !p.sessions.includes(sid)) p.sessions = [...p.sessions, sid];
    next[f.who] = p;
  }
  return next;
}

/** Everyone a whole log names, as a book. */
export function peopleOf(lines) {
  let state = { ...EMPTY }, book = {}, sid = null;
  for (const line of lines) {
    const ev = parseLine(line);
    if (!ev) continue;
    const ts = stamp(line);
    if (ev.type === 'session') sid = ts;
    const was = state;
    state = reduce(state, ev);
    book = meet(book, met(was, state, ev), ts, sid || ts);
  }
  return book;
}

/** Two books as one: counts add up, the newest meeting wins. */
export function merge(a, b) {
  let out = { ...a };
  for (const [name, p] of Object.entries(b)) {
    const q = out[name];
    if (!q) { out[name] = p; continue; }
    const kinds = { ...q.kinds };
    for (const [k, n] of Object.entries(p.kinds)) kinds[k] = (kinds[k] || 0) + n;
    const last = !q.last?.ts || (p.last?.ts && p.last.ts > q.last.ts) ? p.last : q.last;
    out = { ...out, [name]: { name, kinds, last, sessions: [...new Set([...q.sessions, ...p.sessions])] } };
  }
  return out;
}

/** The book as a list, most recently met first. */
export const listOf = book => Object.values(book).sort((a, b) => (b.last?.ts || '').localeCompare(a.last?.ts || ''));

/** 'Downed you · Party': every way you met, strongest first. */
export const howText = p => KINDS.filter(k => p.kinds[k]).map(k => LABEL[k]).join(' · ');

/** The newest meeting as a sentence. ship turns a ship class into its name. */
export function lastText(last, ship = s => s) {
  if (!last) return '';
  switch (last.kind) {
    case 'downed-you': return last.weapon ? `Downed you with a ${weaponName(last.weapon)}` : 'Downed you';
    case 'hit-ship': return `${last.level >= 2 ? 'Destroyed' : 'Disabled'} your ${last.ship ? ship(last.ship) : 'ship'}`;
    case 'you-downed': return 'You downed them';
    case 'party': return PARTY[last.what] || 'Party';
    case 'aboard': return `You boarded their ${last.ship ? ship(last.ship) : 'ship'}`;
    case 'crew': return `${last.left ? 'Left' : 'Joined'} the crew channel of the ${last.ship ? ship(last.ship) : 'ship'}`;
    case 'friend': return last.added ? 'Added as a friend' : 'Sent you a friend request';
    case 'crime': return `Committed ${last.crime} against you`;
    case 'paid': return last.to ? `You sent them ${last.amount} aUEC` : `Sent you ${last.amount} aUEC`;
    default: return '';
  }
}

/** Marks cycle on tap: none, hostile, friendly. */
export const nextMark = m => (m === 'hostile' ? 'friendly' : m === 'friendly' ? null : 'hostile');

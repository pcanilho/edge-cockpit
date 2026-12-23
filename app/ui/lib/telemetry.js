// The game link: what Star Citizen's own telemetry says, turned into what the console shows.
// Pure functions, so the tests can check them. A value the game doesn't send is left out,
// never guessed: the console then shows nothing for it, as it does without telemetry.

import { tr, group } from './i18n.js';

// Deployment states: 1 retracted, 2 deploying, 3 deployed, 4 retracting.
const deployed = s => s == null ? undefined : s === 2 || s === 3;
// A flight setting's switch is `enabled`; `active` says whether it is acting right now (G-safe at a
// standstill is on, not active). Checked against each action's effect, on and off.
const avail = a => a ? !!a.enabled : undefined;

/**
 * Switch state keys (as the layout names them) and their value, from a live update's
 * `vehicle` and `weapons`. Port locks, lock rotation, look ahead and auto precision aren't sent, so
 * they never appear; nor do door locks, which the game sends but doesn't keep right.
 */
/** The seat operator's mode (ActorOperatorMode): only the ones the console acts on. */
export const OP = { inactive: 1, flight: 2, scanning: 6, mining: 7, salvage: 11 };
/** The operator mode the game sent (only while seated), or null. */
export function operatorMode(live) {
  const m = live?.actor?.state?.operator_mode;
  return m > 0 ? m : null;
}

/**
 * Where you are, from the game: the innermost place, the ones round it (nearest first), and the law
 * there. `system` and `body` (the planet's number) place it on the system strip. Null while unknown.
 */
export function whereabouts(live) {
  const l = live?.actor?.state?.location, all = l?.hierarchy?.filter(p => p.display_name) || [];
  if (!all.length) return null;
  // The star has its system's name: it says nothing more, unless it is all there is.
  const list = all.filter(p => !/^[A-Z][a-z]+Star$/.test(p.id)), at = list.at(-1) || all.at(-1);
  let system = null, body = null;
  for (const { id } of all) {
    const m = /^(Stanton|Pyro|Nyx)(\d*)/.exec(id);
    if (m) { system ||= m[1]; body ||= Number(m[2]) || null; }
  }
  return { name: at.display_name, within: list.slice(0, -1).reverse().map(p => p.display_name), system, body, law: l.jurisdiction?.display_name || null, armistice: !!l.armistice_zone };
}

/** The contract you track, or null: { title, giver, objective, done, total, ends (ms since 1970, or null) }. */
export function contract(live) {
  const c = live?.actor?.state?.tracked_contract?.details;
  if (!c?.title) return null;
  return { title: c.title, giver: c.giver_name || '', objective: c.current_objective?.text || '', done: c.objectives_completed || 0, total: c.objectives_total || 0, ends: Number(c.ends_at_unix_ms) || null };
}

/** The quantum drive while it lines up or travels, else null: { going, to (null = no name), eta (s), km, calibrated (0 to 1) }. */
export function jump(live) {
  const q = live?.vehicle?.quantum_travel;
  if (q?.state !== 3 && q?.state !== 4) return null;
  const m = finite(q.remaining_distance_m);
  return { going: q.state === 4, to: q.destination?.display_name || null, eta: finite(q.eta_seconds) ? q.eta_seconds : null, km: m ? q.remaining_distance_m / 1000 : null, calibrated: q.calibration_ratio || 0 };
}

/** The step the quantum drive is on (0 spool, 1 calibrate, 2 align, 3 jump, 4 cool down) and how many are behind it. */
export function driveStep(q, mode) {
  if (q.state === 5) return { now: 4, done: 0 };
  if (q.state === 4) return { now: 3, done: 3 };
  if (q.state === 3) return { now: 2, done: 2 };
  if (q.state !== 2 || mode !== 1) return { now: -1, done: 0 };
  if (q.spool_ratio < 1) return { now: 0, done: 0 };
  if (q.calibration_ratio >= 1) return { now: -1, done: 2 };
  return { now: q.calibration_ratio > 0 ? 1 : -1, done: 1 };
}

/**
 * The warning lights that need you. In a quantum jump the game lights Thrusters as a major warning:
 * they are off because the drive is flying.
 */
export const warnings = v => {
  const s = v?.quantum_travel?.state, a = v?.annunciators;
  return a && (s === 4 || s === 5) ? { ...a, thr: 1 } : a;
};

export function switchesOf(live) {
  const out = {};
  const v = live?.vehicle, w = live?.weapons;
  if (v) {
    const f = v.flight, s = f?.settings, p = v.power;
    if (p) Object.assign(out, { power: !!p.powerplants, pwr_thr: !!p.engines, pwr_shd: !!p.shield_generators, pwr_wpn: !!p.weapons });
    out.lights = !!v.lights_enabled;
    // One state for the whole ship: 1 open, 2 closed.
    const door = v.doors?.open_state;
    if (door === 1 || door === 2) out.doors = door === 1;
    if (f?.state) { out.gear = deployed(f.state.gear); out.vtol = deployed(f.state.vtol); }
    if (s) {
      const coupled = avail(s.ifcs_coupled);
      out.decoupled = coupled == null ? undefined : !coupled;
      Object.assign(out, {
        limiter: avail(s.ifcs_speed_limiter), gsafe: avail(s.ifcs_g_safe), esp: avail(s.ifcs_esp), prox: avail(s.ifcs_proximity_assist),
        stability: avail(s.ifcs_stability), gravcomp: avail(s.ifcs_gravity_compensation), windcomp: avail(s.ifcs_wind_compensation),
      });
      out.lightamp = !!s.flight_light_amplification;
      // Advanced HUD is set per mode; the one for the mode you're in.
      const mode = v.master_mode?.mode;
      if (mode === 1 || mode === 2) out.advhud = !!(mode === 1 ? s.advanced_hud_enabled_nav : s.advanced_hud_enabled_scm);
    }
    const mode = v.master_mode?.mode;
    if (mode === 1 || mode === 2) out.navmode = mode === 1 ? 'nav' : 'scm';
  }
  if (w?.settings) { out.gimbal = !!w.settings.gimbals_locked; out.stagger = !!w.settings.staggered_fire; }
  // The gun group in use, from 0; with no guns listed it means nothing.
  if (w?.weapons?.length) out.guns = w.preset_index || 0;
  // The operator mode lights Scan mode, and Mining mode or Salvage mode.
  const op = operatorMode(live);
  if (op) { out.scan = op === OP.scanning; out.industrial = op === OP.mining || op === OP.salvage; }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Decoys and noise left, when the ship carries them. The game sends no maximum. */
export function countermeasures(live) {
  const out = {};
  for (const c of live?.weapons?.countermeasures || []) {
    if (c.type === 1) out.decoy = c.amount;
    if (c.type === 2) out.noise = c.amount;
  }
  return out;
}

/** Guns ready to fire out of those fitted, or null with no weapons frame. */
export function guns(live) {
  const list = live?.weapons?.weapons;
  if (!list?.length) return null;
  return { ready: list.filter(g => g.is_powered && g.ready_to_fire).length, total: list.length };
}

export const ANNUNCIATORS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'];
/** The warning lights in words: the game's own short codes would cut them. */
export const ANNUNCIATOR_NAMES = group('tp.ann');
/** A warning light's look: '' off or unknown, 'n' nominal, 'm' minor, 'x' major; flashing too. */
export function lamp(state) {
  return { cls: state === 1 ? 'n' : state === 3 || state === 4 ? 'm' : state === 5 || state === 6 ? 'x' : '', flash: state === 3 || state === 5 };
}

const pct = v => Math.max(0, Math.min(100, Math.floor(v * 100 + 1e-6)));
export const finite = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e30;
// With no ground below, the game sends the largest float or tens of millions of km.
const NO_GROUND = 250_000;
/** Radar altitude in metres, or null with no ground in range. */
export const radarAlt = ins => ins && finite(ins.radar_altitude) && ins.radar_altitude > 0 && ins.radar_altitude < NO_GROUND ? ins.radar_altitude : null;
/** Outside temperature in °C, or null: absolute zero is what the game sends for no reading. */
export const outside = e => e && finite(e.external_temperature) && e.external_temperature > -273 ? e.external_temperature : null;

/** The ship's instruments for the status display; a missing one is null. */
export function instruments(v) {
  const ins = v?.flight?.instruments;
  return {
    shields: v?.shields ? pct(v.shields.level) : null,
    hull: v?.health != null ? pct(v.health) : null,
    boost: ins?.boost ? pct(ins.boost.reserves) : null,
    speed: ins && finite(ins.speed) ? Math.round(ins.speed) : null,
    radarAlt: radarAlt(ins),
    vertical: ins && finite(ins.vertical_speed_indicator) ? Math.round(ins.vertical_speed_indicator) : null,
  };
}

const SEATS = { 1: tr('tele.seat.pilot'), 2: tr('tele.seat.gunner'), 3: tr('tele.seat.crew') };
const LANDED = tr('tele.landed'), FLYING = tr('tele.flying'), SPOOLED = tr('tele.spooled');
const MODES = { 1: 'NAV', 2: 'SCM' };
/** The role line's telemetry part: seat, landed or flying, mode and spool. */
export function shipLine(live) {
  const v = live?.vehicle;
  if (!v) return null;
  const parts = [];
  const seat = SEATS[live.actor?.state?.crew_role];
  if (seat) parts.push(seat);
  if (v.flight?.state) parts.push(v.flight.state.is_landed ? LANDED : FLYING);
  const m = MODES[v.master_mode?.mode];
  if (m) parts.push(m + (v.master_mode.spooled ? SPOOLED : ''));
  return parts.join(' · ');
}

/**
 * Steps for the vitals, so a bar or a number takes a colour only when it needs attention:
 * '' fine, 'caution' (amber) or 'warning' (red). The game publishes no thresholds, so these are
 * ours: percentages of what the game calls full, and body temperature in °C both ways.
 */
export const VITAL_STEPS = { health: [50, 25], oxygen: [40, 15], hunger: [30, 10], thirst: [30, 10] };
export const BODY_STEPS = { cold: [35, 32], hot: [38.5, 40] };
export function vitalStep(kind, p) {
  const s = VITAL_STEPS[kind];
  return !s || p == null ? '' : p < s[1] ? 'warning' : p < s[0] ? 'caution' : '';
}
export function bodyStep(t) {
  if (t == null) return '';
  const { cold, hot } = BODY_STEPS;
  return t < cold[1] || t > hot[1] ? 'warning' : t < cold[0] || t > hot[0] ? 'caution' : '';
}

/** On foot or in EVA: the vitals for the status display, or null when seated or unknown. */
export function vitals(live) {
  const a = live?.actor, loc = a?.state?.locomotion;
  if (!a?.vitals || (loc !== 1 && loc !== 2)) return null;
  const vt = a.vitals, e = a.environment;
  const gauge = (g, scale) => g && g.max > 0 ? { value: g.current, pct: pct(g.current / g.max), scale } : null;
  return {
    eva: loc === 2,
    health: gauge(vt.health), oxygen: gauge(vt.oxygen), hunger: gauge(vt.hunger), thirst: gauge(vt.thirst),
    body: vt.body_temperature ? vt.body_temperature.current : null,
    heart: vt.heart_rate > 0 ? Math.round(vt.heart_rate) : null,
    gravity: finite(vt.gravity) ? vt.gravity : null,
    outside: outside(e),
    breathable: e ? !!e.breathable_atmosphere : null,
  };
}

/**
 * Whether a press goes through the game link: a tap of an action the game says it takes,
 * while the link is up and sending through it is on. Holds stay on keys, and so do the door locks:
 * 5.0 answers ok to that one and locks nothing (cig-oss/starcitizen-sdk issue 17).
 */
const DEAF = new Set(['v_toggle_all_doorlocks']);
export const viaGame = (link, k, mode, on) => !!(on && link?.link === 'live' && mode === 'tap' && k?.action && !DEAF.has(k.action) && link.actions?.includes(k.action));

// The operator mode (actor state field 5) lights the keys that pick it.
const MODE_KEYS = { 2: 'op_flight', 3: 'op_guns', 5: 'missile', 6: 'op_scan', 8: 'op_quantum' };
/**
 * More switch state keys, beside switchesOf: cruise control and, while the game sends the operator
 * mode, the keys that pick one.
 */
export function keyLamps(live) {
  const out = {};
  const s = live?.vehicle?.flight?.settings;
  if (s?.ifcs_cruise_mode) out.cruise = avail(s.ifcs_cruise_mode);
  const mode = operatorMode(live);
  if (mode) for (const [m, key] of Object.entries(MODE_KEYS)) out[key] = +m === mode;
  return out;
}

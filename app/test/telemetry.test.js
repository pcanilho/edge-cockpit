import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { switchesOf, operatorMode, keyLamps, countermeasures, guns, lamp, instruments, shipLine, vitals, viaGame, whereabouts, contract, jump, warnings, driveStep } from '../ui/lib/telemetry.js';
import { Keys, RENAMED } from '../ui/lib/renamed.js';

const U = JSON.parse(readFileSync(new URL('./fixtures/telemetry-prospector.json', import.meta.url)));
const live = U.live;
// Real 5.0 frames: a landed Prospector (LIVE), and an F8C cruising, jumping and on gun group 2.
const F = JSON.parse(readFileSync(new URL('./fixtures/telemetry-5.0.json', import.meta.url)));

test('switches read from a real frame', () => {
  assert.deepEqual(switchesOf(live), {
    power: true, pwr_thr: false, pwr_shd: true, pwr_wpn: true, lights: false, gear: true, vtol: true,
    decoupled: false, limiter: true, gsafe: true, esp: true, prox: true, stability: true, gravcomp: true, windcomp: true,
    lightamp: false, advhud: false, navmode: 'scm', gimbal: true, stagger: false, guns: 0,
  });
});

test('real 5.0 frames: the assists read their switch, not whether they act right now', () => {
  // G-safe and ESP stay switched on through a jump, though neither acts in it.
  assert.deepEqual(F.jump.vehicle.flight.settings.ifcs_g_safe, { enabled: true, active: false });
  for (const f of [F.landed, F.cruise, F.jump]) { const s = switchesOf(f); assert.ok(s.gsafe && s.esp && s.prox && s.decoupled === false); }
  assert.equal(switchesOf(F.landed).doors, false);
  assert.equal(switchesOf({ vehicle: { ...F.landed.vehicle, doors: { open_state: 1, lock_state: 2 } } }).doors, true);
  assert.equal(switchesOf(F.cruise).guns, 0);
  assert.equal(switchesOf(F.group2).guns, 1);
  assert.deepEqual(keyLamps(F.cruise), { cruise: true, op_flight: false, op_guns: false, missile: false, op_scan: false, op_quantum: true });
  assert.equal(keyLamps(F.landed).op_guns, true);
});

test('the operator mode lights the scan and industrial modes', () => {
  const st = m => ({ actor: { state: { crew_role: 1, operator_mode: m } } });
  assert.deepEqual(switchesOf(st(7)), { scan: false, industrial: true });
  assert.deepEqual(switchesOf(st(11)), { scan: false, industrial: true });
  assert.deepEqual(switchesOf(st(6)), { scan: true, industrial: false });
  assert.deepEqual(switchesOf(st(2)), { scan: false, industrial: false });
  // Only sent while seated: both stay unknown.
  assert.deepEqual(switchesOf(st(undefined)), {});
  assert.equal(operatorMode(st(0)), null);
});

test('nothing is claimed without the section', () => {
  assert.deepEqual(switchesOf({}), {});
  assert.deepEqual(switchesOf({ weapons: { ...live.weapons, weapons: [] } }), { gimbal: true, stagger: false });
  // Off comes as neither enabled nor active; not sent at all stays unknown.
  const v = structuredClone(live.vehicle); v.flight.settings.ifcs_g_safe = { enabled: false, active: false }; v.flight.settings.ifcs_esp = null;
  const s = switchesOf({ vehicle: v });
  assert.equal(s.gsafe, false);
  assert.ok(!('esp' in s));
  // Gear and VTOL the ship doesn't have.
  v.flight.state.gear = null; v.flight.state.vtol = null;
  assert.ok(!('gear' in switchesOf({ vehicle: v })));
  // Doors only once the game sends them; door locks (sent, but wrong) and what it never sends, never.
  for (const k of ['doors', 'doorlocks', 'portlocks', 'autoprec', 'rotlock']) assert.ok(!(k in s));
});

test('deploying counts as down, retracting as up', () => {
  const v = structuredClone(live.vehicle);
  v.flight.state.gear = 2; assert.equal(switchesOf({ vehicle: v }).gear, true);
  v.flight.state.gear = 4; assert.equal(switchesOf({ vehicle: v }).gear, false);
  v.flight.state.gear = 1; assert.equal(switchesOf({ vehicle: v }).gear, false);
});

test('NAV mode reads its own advanced HUD', () => {
  const v = structuredClone(live.vehicle);
  v.master_mode.mode = 1; v.flight.settings.advanced_hud_enabled_nav = true;
  assert.equal(switchesOf({ vehicle: v }).advhud, true);
  assert.equal(switchesOf({ vehicle: v }).navmode, 'nav');
});

test('counts, guns and lights', () => {
  assert.deepEqual(countermeasures(live), { decoy: 48, noise: 5 });
  assert.deepEqual(guns(live), { ready: 2, total: 2 });
  assert.equal(guns({}), null);
  assert.deepEqual(lamp(1), { cls: 'n', flash: false });
  assert.deepEqual(lamp(4), { cls: 'm', flash: false });
  assert.deepEqual(lamp(5), { cls: 'x', flash: true });
  assert.deepEqual(lamp(0), { cls: '', flash: false });
});

test('instruments, with the no-ground altitude left out', () => {
  assert.deepEqual(instruments(live.vehicle), { shields: 100, hull: 100, boost: 100, speed: 0, radarAlt: 4.433704, vertical: 0 });
  const v = structuredClone(live.vehicle);
  v.flight.instruments.radar_altitude = 3.4028235e38; v.health = null; v.shields = null;
  const i = instruments(v);
  assert.equal(i.radarAlt, null); assert.equal(i.hull, null); assert.equal(i.shields, null);
  // The other value 5.0 sends for no ground below, and a hull really at 0.
  v.flight.instruments.radar_altitude = 5.946e10; v.health = 0;
  assert.equal(instruments(v).radarAlt, null); assert.equal(instruments(v).hull, 0);
  assert.equal(shipLine(live), 'Pilot seat · Landed · SCM spooled');
});

test('vitals only on foot or in EVA', () => {
  assert.equal(vitals(live), null);
  const a = structuredClone(live.actor); a.state.locomotion = 1;
  const v = vitals({ actor: a });
  assert.equal(v.health.pct, 100); assert.equal(v.hunger.pct, 73); assert.equal(v.thirst.pct, 39);
  assert.equal(v.heart, 61); assert.equal(v.breathable, true); assert.equal(v.eva, false);
  // Absolute zero is no reading.
  a.environment.external_temperature = -273.15;
  assert.equal(vitals({ actor: a }).outside, null);
  assert.equal(vitals(F.onfoot).health.pct, 100);
});

test('presses go through the game only for actions it takes', () => {
  const k = { action: 'v_lights' };
  assert.equal(viaGame(U, k, 'tap', true), true);
  assert.equal(viaGame(U, k, 'tap', false), false);
  assert.equal(viaGame(U, k, 'down', true), false);
  assert.equal(viaGame(U, { action: 'v_eject' }, 'tap', true), false);
  assert.equal(viaGame({ ...U, link: 'off' }, k, 'tap', true), false);
  // The game answers ok to the door locks and locks nothing: the key does it.
  const locks = 'v_toggle_all_doorlocks';
  assert.equal(viaGame({ ...U, actions: [locks] }, { action: locks }, 'tap', true), false);
});

test('decoupled comes as coupled neither enabled nor active', () => {
  const at = c => switchesOf({ vehicle: { flight: { settings: { ifcs_coupled: c } } } }).decoupled;
  assert.equal(at({ enabled: true, active: true }), false);
  assert.equal(at({ enabled: true, active: false }), false, 'coupled, with the flight computer idle');
  assert.equal(at({ enabled: false, active: false }), true);
  assert.equal(at(null), undefined);
});

test('vitals take a colour only past their marks', async () => {
  const { vitalStep, bodyStep } = await import('../ui/lib/telemetry.js');
  assert.equal(vitalStep('health', 62), '');
  assert.equal(vitalStep('health', 49), 'caution');
  assert.equal(vitalStep('health', 24), 'warning');
  assert.equal(vitalStep('oxygen', 18), 'caution');
  assert.equal(vitalStep('oxygen', 14), 'warning');
  assert.equal(vitalStep('thirst', 8), 'warning');
  assert.equal(vitalStep('hunger', 30), '');
  assert.equal(vitalStep('hunger', null), '');
  assert.equal(bodyStep(36.5), '');
  assert.equal(bodyStep(38.9), 'caution');
  assert.equal(bodyStep(34), 'caution');
  assert.equal(bodyStep(40.5), 'warning');
  assert.equal(bodyStep(31), 'warning');
  assert.equal(bodyStep(null), '');
});

test('a ring gauge glows as one group, not one blur per lit segment', async () => {
  const { ring } = await import('../ui/lib/gauges.js');
  const s = ring(100, 100, 80, 60, { title: 'Shields', c: '#0cf', glow: true });
  assert.equal(s.match(/filter="url\(#gx-gl\)"/g).length, 1);
  assert.equal(s.match(/<path /g).length, 40);
  assert.equal(ring(100, 100, 80, 0, { title: 'Hull', c: '#0f0', glow: true }).includes('filter='), false);
});

test('cruise control lights from the game, and operator mode keys only when it is sent', () => {
  assert.deepEqual(keyLamps(live), { cruise: false });
  assert.deepEqual(keyLamps({}), {});
  const scanning = { ...live, actor: { ...live.actor, state: { ...live.actor.state, operator_mode: 6 } } };
  assert.deepEqual(keyLamps(scanning), { cruise: false, op_flight: false, op_guns: false, missile: false, op_scan: true, op_quantum: false });
});

test('a key saved under its old name still finds the renamed key', () => {
  const keys = new Keys([['Cruise control', { label: 'Cruise control' }]]);
  assert.equal(keys.get('Cruise throttle')?.label, 'Cruise control');
  assert.ok(keys.has('Cruise throttle'));
  assert.equal([...keys.values()].length, 1);
  assert.equal(keys.get('Nothing'), undefined);
  // Every new name is in the layout.
  const layout = readFileSync(new URL('../../layouts/star-citizen.json', import.meta.url), 'utf8');
  for (const [old, now] of Object.entries(RENAMED)) {
    assert.ok(layout.includes(`"label": "${now}"`), now);
    assert.ok(!layout.includes(`"label": "${old}"`), old);
  }
});

test('place, contract and quantum jump read from real frames', () => {
  assert.deepEqual(whereabouts(F.armistice), { name: 'Orison', within: ['Crusader', 'Stanton System'], system: 'Stanton', body: 2, law: 'Crusader Industries', armistice: true });
  assert.equal(whereabouts(F.jump).name, 'Stanton System');
  assert.equal(whereabouts({ actor: { state: {} } }), null);
  assert.deepEqual(contract(F.contract), { title: 'Orison Platforms Under Attack', giver: 'Northrock Service Group', objective: 'Go to Shuttle Stop', done: 1, total: 2, ends: null });
  assert.equal(contract(F.jump), null, 'a revision whose details have not come');
  const j = jump(F.jump);
  assert.deepEqual([j.going, j.to, Math.round(j.eta), Math.round(j.km)], [true, 'Crusader', 4, 65171]);
  assert.equal(jump(F.cruise), null);
  // A target with no name.
  assert.equal(jump({ vehicle: { quantum_travel: { state: 4, eta_seconds: 50, remaining_distance_m: 6.7e9 } } }).to, null);
});

test('Thrusters is no warning in a quantum jump', () => {
  assert.equal(F.jump.vehicle.annunciators.thr, 6);
  assert.equal(warnings(F.jump.vehicle).thr, 1);
  assert.equal(warnings({ ...F.jump.vehicle, quantum_travel: { state: 2 } }).thr, 6);
});

test('the drive\'s step follows spool, calibration and state', () => {
  const at = (state, spool_ratio, calibration_ratio, mode = 1) => { const s = driveStep({ state, spool_ratio, calibration_ratio }, mode); return [s.now, s.done]; };
  assert.deepEqual(at(2, 0.4, 0), [0, 0]);
  assert.deepEqual(at(2, 1, 0), [-1, 1]);
  assert.deepEqual(at(2, 1, 0.3), [1, 1]);
  assert.deepEqual(at(2, 1, 1), [-1, 2]);
  assert.deepEqual(at(3, 1, 1), [2, 2]);
  assert.deepEqual(at(4, 1, 1), [3, 3]);
  assert.deepEqual(at(5, 0.2, 0), [4, 0]);
  // In SCM the drive stands by; off is off.
  assert.deepEqual(at(2, 0, 0, 2), [-1, 0]);
  assert.deepEqual(at(1, 0, 0), [-1, 0]);
});

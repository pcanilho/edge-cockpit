// The pages of the console. A ship page is four plates: power, the role module, flight
// and gear. On foot, map and downed pages use the whole width for their own plates.
import { plate, placard, label, keycap, rocker, toggle, onOff, onOffKey, rotary, wheelKnob, slider, slideConfirm, guard, gearLever, quantum,
  roundButton, dial, screen, missileRack, fitted, icon, esc, h, pressable, blank } from './controls.js';
import { lefts, unset } from './lib/custom.js';
import { isTele, scene as teleScene } from './telepages.js';
import { tr } from './lib/i18n.js';
import * as sig from './signature.js';

let K;
export const init = ctx => { K = ctx; };

// Plate positions on the 2560 x 720 stage (the status display is 6..376).
const X = { power: 382, role: 838, flight: 1662, gear: 2280 };
const W = { power: 450, role: 818, flight: 612, gear: 274 };

/** Which role module a page shows. */
export const MODULE = {
  flight: 'systems', power: 'systems', combat: 'fighter', industry: 'mining',
  'multi-crew': 'crew', mfd: 'mfd', mining: 'mining', salvage: 'salvage', cargo: 'cargo', medical: 'medical', ground: 'ground',
};
/** Your own pages by id (lib/custom.js), set by the app. They follow the curated ship pages in the swipe. */
export const CUSTOM = new Map();
export const moduleOf = id => (CUSTOM.has(id) ? CUSTOM.get(id).module || 'systems' : null) || MODULE[id] || (id.startsWith('light-fighter') || id.startsWith('heavy-fighter') ? 'fighter' : id.startsWith('multi-crew') ? 'crew' : null);
/** Pages a swipe on the role module steps through. */
export const SWIPE = ['light-fighter', 'heavy-fighter', 'multi-crew', 'mining', 'salvage', 'cargo', 'medical', 'ground', 'flight', 'mfd'];
/** Curated ship pages taken out of the swipe (Settings › General › Ship pages, or the welcome screen), set by the app. */
export const HIDDEN = new Set();
/** The curated ship pages still in the swipe; with none of them and no pages of yours, Flight stays. */
const shownSwipe = () => { const l = SWIPE.filter(s => !HIDDEN.has(s)); return l.length || CUSTOM.size ? l : ['flight']; };
/** The swipe with your pages after the curated ones. */
export const swipeList = () => [...shownSwipe(), ...CUSTOM.keys()];
/** Where a page sits in the swipe: your pages by id, curated ones by their base. */
export const swipeIndex = id => { const l = shownSwipe(); return CUSTOM.has(id) ? l.length + [...CUSTOM.keys()].indexOf(id) : l.findIndex(s => id.startsWith(s)); };
/** The swipe base of a curated ship page ('heavy-fighter--no-emp' is 'heavy-fighter'), or null. */
export const swipeBase = id => SWIPE.find(s => id.startsWith(s)) || null;

const tag = (el, cls) => { el.classList.add(cls); return el; };
const add = (p, ...els) => { for (const e of els.flat()) if (e) p.appendChild(e); return p; };
const cut = { cut: true, lc: 'var(--cyan)', lit: true };
// Open and close rather than one toggle: the game doesn't say whether the doors are open.
const doors = (x, w) => [keycap(x, 44, w, 92, 'Open doors', { fs: 12, kb: w > 110 }), keycap(x, 140, w, 92, 'Close doors', { fs: 12, kb: w > 110 })];

// ================= ship plates =================

function powerPlate() {
  const p = plate(X.power, W.power, tr('scenes.power'));
  return add(p,
    onOff(16, 44, 'Power', { guard: true, w: 100 }), onOff(122, 44, 'Thrusters', { w: 100 }),
    onOff(228, 44, 'Shields', { w: 100 }), onOff(334, 44, 'Weapons', { w: 100 }),
    tag(keycap(18, 262, 274, 196, 'Flight ready', { fs: 22, is: 40, lc: 'var(--ok)', lit: true }), 'when-ok'),
    tag(keycap(298, 262, 134, 196, 'All systems on', { label: tr('scenes.allSystemsOn'), fs: 13, is: 28, ...cut }), 'when-ok'),
    // With the ship disabled, what helps instead: repair it, or get out.
    tag(keycap(18, 262, 274, 196, 'Self repair', { label: tr('scenes.selfRepairAll'), fs: 20, is: 40, lc: 'var(--ok)', lit: true }), 'when-wrecked'),
    tag(keycap(298, 262, 134, 196, 'Emergency exit', { fs: 13, is: 28, lc: 'var(--danger)', lit: true }), 'when-wrecked'),
    placard(18, 470, tr('scenes.powerAssignment')),
    keycap(18, 496, 134, 92, 'Weapons +', { fs: 12 }), keycap(158, 496, 134, 92, 'Engines +', { fs: 12 }),
    keycap(298, 496, 134, 92, 'Shields +', { fs: 12 }),
    keycap(18, 596, 414, 90, 'Power reset', { fs: 13 }));
}

function flightPlate() {
  const p = plate(X.flight, W.flight, tr('scenes.flight'));
  add(p,
    slider(20, 62, 112, 480, { title: tr('scenes.speedLimit'), onStep: s => K.step('limiter', s, p) }),
    onOffKey(20, 590, 112, 96, 'Speed limiter', { label: tr('scenes.limiter') }),
    rotary(150, 52, 116, [{ label: tr('scenes.scm'), angle: -40, key: 'Set SCM' }, { label: tr('scenes.nav'), angle: 40, key: 'Set NAV' }], { title: tr('scenes.flightMode'), pointer: 'var(--cyan)', radius: 92 }),
    quantum(372, 44, 220, 'Quantum'),
    onOffKey(150, 276, 140, 90, 'Decoupled'),
    keycap(296, 276, 140, 90, 'Freelook', { fs: 13 }),
    keycap(442, 276, 150, 90, 'Startup', { label: tr('scenes.readyAndAtc'), fs: 13, ...cut }),
    keycap(150, 374, 150, 78, 'Decoy', { fs: 13 }),
    rocker(306, 374, 142, 78, 'Decoy burst −', 'Decoy burst +', { vertical: false, ia: false, ib: false, la: tr('scenes.burstMinus'), lb: tr('scenes.burstPlus') }),
    keycap(454, 374, 138, 78, 'Noise', { fs: 13 }),
  );
  const brake = h('<div class="hz" style="left:150px;top:460px;width:442px;height:110px"></div>');
  brake.appendChild(keycap(8, 8, 426, 94, 'Space brake', { fs: 20, is: 30, lc: 'var(--hold)', lit: true }));
  return add(p, brake,
    keycap(150, 580, 106, 106, 'ATC request', { fs: 11, is: 20 }), keycap(262, 580, 106, 106, 'Autoland', { fs: 11, is: 20 }),
    onOffKey(374, 580, 106, 106, 'Lights'), onOffKey(486, 580, 106, 106, 'VTOL'));
}

function gearPlate() {
  const p = plate(X.gear, W.gear, tr('scenes.gear'));
  return add(p,
    gearLever(24, 40, 'Gear'),
    placard(24, 456, tr('scenes.eject'), 'red'), slideConfirm(24, 480, 226, 88, 'Eject', { text: tr('scenes.slideToEject') }),
    placard(24, 584, tr('scenes.selfDestruct'), 'red'), guard(24, 608, 226, 78, 'Self destruct'));
}

// ================= role modules (818 wide) =================

function fighter() {
  const cx = 409, cy = 368;
  return [
    dial(cx, cy, {
      bezel: 258, centreR: 80, centre: 'Auto target',
      rings: [
        { r0: 94, r1: 188, keys: [{ label: 'Lock pin 1', a0: -88, a1: -2 }, { label: 'Lock pin 2', a0: 2, a1: 88 }, { label: 'Lock pin 3', a0: 92, a1: 178 }, { label: 'Unlock', a0: 182, a1: 268 }] },
        { r0: 196, r1: 238, keys: [{ label: 'Look ahead', a0: -64, a1: -22 }, { label: 'Ping', a0: -20, a1: 20 }, { label: 'Scan mode', a0: 22, a1: 64 },
          { label: 'Next hostile', text: tr('scenes.hostile'), a0: 68, a1: 100 }, { label: 'Next attacker', text: tr('scenes.attacker'), a0: 102, a1: 134 },
          { label: 'Look behind', a0: 136, a1: 178 }, { label: 'Gimbal mode', text: tr('scenes.cycleGimbal'), a0: 182, a1: 224 },
          { label: 'Subtarget', a0: 226, a1: 258 }, { label: 'Aim mode', text: tr('scenes.aim'), a0: 260, a1: 294 }] },
      ],
    }),
    // The game doesn't say how many missiles are armed, so the rack never fills from a count.
    placard(20, 54, tr('scenes.missiles')),
    ...(fitted('Arm more missiles') ? [
      missileRack(20, 80, 128, 70),
      keycap(20, 158, 62, 100, 'Arm fewer missiles', { label: tr('scenes.armFewer'), icon: 'minus', fs: 11, is: 20 }),
      keycap(86, 158, 62, 100, 'Arm more missiles', { label: tr('scenes.armMore'), icon: 'plus', fs: 11, is: 20 }),
      keycap(20, 266, 128, 64, 'Reset armed missiles', { label: tr('scenes.resetArmed'), icon: false, fs: 11 }),
    ] : [keycap(20, 80, 128, 158, 'Arm more missiles'), keycap(20, 246, 128, 84, 'Reset armed missiles')]),
    keycap(20, 338, 62, 100, 'EMP', { fs: 13, is: 20 }), keycap(86, 338, 62, 100, 'QED', { fs: 13, is: 20 }),
    keycap(20, 446, 128, 110, 'Missile mode', { fs: 12, is: 22 }),
    keycap(20, 564, 128, 122, 'Combat prep', { label: tr('scenes.battleStations'), fs: 12, ...cut }),
    placard(670, 54, tr('scenes.gimbals')),
    rotary(670, 80, 68, [{ label: tr('scenes.locked'), angle: -48, key: 'Gimbals locked' }, { label: tr('scenes.free'), angle: 48, key: 'Gimbals free' }], { radius: 60 }),
    tag(placard(670, 252, tr('scenes.gunGroups')), 'guns-placard'),
    keycap(670, 278, 62, 220, 'Guns group 1', { label: '1', fs: 26, r: 31, icon: 'guns' }),
    keycap(738, 278, 62, 220, 'Guns group 2', { label: '2', fs: 26, r: 31, icon: 'guns' }),
    onOffKey(670, 508, 130, 84, 'Staggered fire', { label: tr('scenes.stagger') }),
    keycap(670, 600, 130, 86, 'Evade', { fs: 12, ...cut }),
  ];
}

function crew() {
  return [
    dial(256, 380, {
      bezel: 236, centreR: 72, centre: 'Auto target',
      rings: [
        { r0: 84, r1: 168, keys: [{ label: 'Lock pin 1', a0: -88, a1: -2 }, { label: 'Lock pin 2', a0: 2, a1: 88 }, { label: 'Lock pin 3', a0: 92, a1: 178 }, { label: 'Unlock', a0: 182, a1: 268 }] },
        { r0: 176, r1: 214, keys: [{ label: 'Look ahead', a0: -64, a1: -22 }, { label: 'Ping', a0: -20, a1: 20 }, { label: 'Scan mode', a0: 22, a1: 64 }] },
      ],
    }),
    ...doors(500, 98), toggle(602, 44, 'Door locks', { w: 98 }), toggle(704, 44, 'Look behind', { w: 98 }),
    // Each operator mode set straight, rather than one key that steps through them unseen.
    placard(504, 244, tr('scenes.operatorMode')),
    ...[['Operator flight', 'flight', 504, 64], ['Operator guns', 'guns', 572, 60], ['Operator scan', 'scan', 636, 60], ['Operator quantum', 'quantum', 700, 100]]
      .map(([l, m, x, w]) => keycap(x, 270, w, 76, l, { label: tr(`scenes.op.${m}`), fs: 11, icon: false, kb: false })),
    keycap(500, 354, 148, 90, 'Guns group 1', { fs: 12 }), keycap(652, 354, 148, 90, 'Guns group 2', { fs: 12 }),
    ...(fitted('Arm more missiles') ? [keycap(500, 452, 72, 90, 'Arm fewer missiles', { label: tr('scenes.armFewer'), icon: 'minus', fs: 11, is: 16 }),
      keycap(576, 452, 92, 90, 'Arm more missiles', { label: tr('scenes.armMore'), icon: 'plus', fs: 11, is: 16 })] : [keycap(500, 452, 168, 90, 'Arm more missiles')]),
    keycap(672, 452, 128, 90, 'Gimbal mode', { label: tr('scenes.cycleGimbal'), fs: 11 }),
    keycap(500, 550, 98, 136, 'Loading area', { fs: 11 }), keycap(602, 550, 98, 136, 'Port locks', { fs: 11 }), keycap(704, 550, 96, 136, 'Docking request', { label: tr('scenes.docking'), fs: 11 }),
  ];
}

function mining() {
  return [
    wheelKnob(259, 116, 200, { title: tr('scenes.laserPower'), onStep: (s, el) => K.step('laser', s, el) }),
    sig.key(182, 432, 150, 172), sig.readout(340, 432, 292, 172),
    keycap(254, 610, 310, 76, 'Mining mode', { fs: 14, lc: 'var(--cyan)' }),
    keycap(20, 60, 150, 110, 'Scan mode', { fs: 13, lc: 'var(--cyan)' }), keycap(20, 178, 150, 110, 'Ping', { fs: 13 }),
    keycap(20, 296, 150, 100, 'Lock rotation', { fs: 12 }), keycap(20, 404, 150, 100, 'Operator mode', { fs: 12 }),
    keycap(20, 512, 150, 84, 'Clear pins', { fs: 12 }), keycap(20, 604, 150, 82, 'Loading area', { fs: 12 }),
    placard(648, 54, tr('scenes.modules')),
    ...[1, 2, 3].map(m => keycap(648, 80 + (m - 1) * 80, 150, 76, `Module ${m}`, { fs: 13, lc: 'var(--cyan)' })),
    keycap(648, 320, 150, 76, 'Perm. module', { label: tr('scenes.permanentModule'), fs: 12, icon: false }),
    keycap(648, 404, 150, 96, 'Laser type', { label: tr('scenes.fractureOrExtract'), fs: 12 }),
    placard(648, 512, tr('scenes.jettison'), 'red'), guard(648, 536, 150, 150, 'Jettison cargo'),
  ];
}

function salvage() {
  return [
    dial(409, 330, {
      bezel: 236, centreR: 74, centre: 'Focus all',
      rings: [{ r0: 86, r1: 200, keys: [{ label: 'Fracture', text: tr('scenes.fireFracture'), a0: -44, a1: 44 }, { label: 'Fire right', text: tr('scenes.rightHead'), a0: 46, a1: 134 }, { label: 'Disintegrate', text: tr('scenes.fireDisintegrate'), a0: 136, a1: 224 }, { label: 'Fire left', text: tr('scenes.leftHead'), a0: 226, a1: 314 }] }],
    }),
    keycap(20, 60, 150, 110, 'Salvage mode', { fs: 13, lc: 'var(--cyan)' }),
    keycap(20, 178, 150, 100, 'Head gimbal', { label: tr('scenes.gimbalMode'), fs: 12 }), keycap(20, 286, 150, 100, 'Reset gimbal', { fs: 12 }),
    keycap(20, 394, 150, 100, 'Focus fracture', { fs: 12 }), keycap(20, 502, 150, 84, 'Scan mode', { fs: 12 }), keycap(20, 594, 150, 92, 'Lock rotation', { fs: 12 }),
    slider(666, 66, 112, 290, { title: tr('scenes.beamSpacing'), onStep: s => K.step('spacing', s, null), colour: 'var(--hold)' }),
    sig.key(648, 398, 150, 128, { compact: true, fs: 12 }),
    placard(648, 534, tr('scenes.jettison'), 'red'), guard(648, 558, 150, 128, 'Jettison cargo'),
    keycap(200, 600, 200, 86, 'Ping', { fs: 13 }), keycap(418, 600, 200, 86, 'Operator mode', { fs: 13 }),
  ];
}

function cargo() {
  const beam = (s, el) => K.fire(K.key(s > 0 ? 'Beam farther' : 'Beam closer'), el);
  return [
    ...doors(20, 100), toggle(126, 44, 'Door locks', { w: 100 }), toggle(232, 44, 'Port locks', { w: 100 }),
    keycap(20, 258, 154, 92, 'Loading area', { fs: 12 }), keycap(180, 258, 154, 92, 'Lock rotation', { fs: 12 }),
    keycap(20, 358, 154, 92, 'Cruise control', { fs: 12 }), keycap(180, 358, 154, 92, 'Ping', { fs: 12 }),
    keycap(20, 458, 154, 92, 'Scan mode', { fs: 12 }), keycap(180, 458, 154, 92, 'Operator mode', { fs: 12 }),
    keycap(20, 558, 314, 128, 'Docking request', { fs: 14 }),
    placard(380, 54, tr('scenes.tractorBeam')),
    slider(380, 86, 112, 520, { title: tr('scenes.beamDistance'), onStep: beam, colour: 'var(--hold)' }),
    roundButton(540, 80, 230, 'Tractor rotate', { colour: 'var(--hold)', is: 40 }),
    keycap(530, 340, 250, 100, 'Tractor detach', { fs: 14 }),
    keycap(530, 452, 250, 120, 'Look behind', { fs: 13 }),
    keycap(530, 584, 250, 102, 'Look ahead', { fs: 13 }),
  ];
}

function medical() {
  return [
    dial(296, 364, {
      bezel: 250, centreR: 82, centre: 'Scan mode',
      rings: [
        { r0: 94, r1: 190, keys: [{ label: 'Loading area', a0: -88, a1: -2 }, { label: 'Docking request', a0: 2, a1: 88 }, { label: 'Look behind', a0: 92, a1: 178 }, { label: 'Look ahead', a0: 182, a1: 268 }] },
        { r0: 198, r1: 236, keys: [{ label: 'Ping', a0: -40, a1: -2 }, { label: 'Lock rotation', a0: 2, a1: 40 }] },
      ],
    }),
    ...doors(566, 116), toggle(684, 44, 'Door locks', { w: 116 }),
    keycap(566, 256, 116, 96, 'Port locks', { fs: 12 }), keycap(686, 256, 114, 96, 'Operator mode', { fs: 11 }),
    keycap(566, 360, 116, 96, 'Gimbal mode', { label: tr('scenes.cycleGimbal'), fs: 11 }), keycap(686, 360, 114, 96, 'Guns group 1', { fs: 11 }),
    keycap(566, 464, 234, 96, 'Cruise control', { fs: 13 }),
    keycap(566, 568, 234, 118, 'Visor wipe', { fs: 13 }),
  ];
}

function ground() {
  return [
    dial(296, 364, {
      bezel: 250, centreR: 82, centre: 'Third person',
      rings: [
        { r0: 94, r1: 190, keys: [{ label: 'Lock pin 1', a0: -88, a1: -2 }, { label: 'Unlock', a0: 2, a1: 88 }, { label: 'Look behind', a0: 92, a1: 178 }, { label: 'Gimbal mode', text: tr('scenes.cycleGimbal'), a0: 182, a1: 268 }] },
        { r0: 198, r1: 236, keys: [{ label: 'Scan mode', a0: -40, a1: -2 }, { label: 'Ping', a0: 2, a1: 40 }] },
      ],
    }),
    ...doors(566, 116), toggle(684, 44, 'Door locks', { w: 116 }),
    keycap(566, 256, 234, 96, 'Operator mode', { fs: 13 }),
    keycap(566, 360, 116, 96, 'Guns group 1', { fs: 11 }), keycap(686, 360, 114, 96, 'Guns group 2', { fs: 11 }),
    keycap(566, 464, 234, 96, 'Auto target', { fs: 13 }),
    keycap(566, 568, 116, 118, 'Look ahead', { fs: 12 }), keycap(686, 568, 114, 118, 'Horn', { fs: 13 }),
  ];
}

function systems() {
  const row = (y, ht, labels, o = {}) => labels.map((l, i) => keycap(23 + i * 130, y, 122, ht, l, { fs: 11, is: 20, ...o }));
  return [
    ...['G-safe', 'ESP', 'Proximity assist', 'Lock rotation', 'Advanced HUD', 'Door locks'].map((l, i) => onOff(19 + i * 112, 44, l, { w: 108 })),
    ...doors(19 + 6 * 112, 108),
    ...row(258, 100, ['Cruise control', 'Loading area', 'Docking request', 'Scan mode', 'Ping', 'Starmap']),
    ...row(366, 100, ['Look behind', 'Look ahead', 'Port locks']),
    onOffKey(23 + 3 * 130, 366, 122, 100, 'Light amplification'),
    onOffKey(23 + 4 * 130, 366, 122, 100, 'Stability'), onOffKey(23 + 5 * 130, 366, 122, 100, 'Gravity compensation'),
    keycap(23, 476, 250, 98, 'Combat prep', { label: tr('scenes.battleStations'), fs: 13, ...cut }), keycap(281, 476, 250, 98, 'Evade', { fs: 13, ...cut }),
    keycap(539, 476, 126, 98, 'Power throttle −', { fs: 12 }), keycap(669, 476, 126, 98, 'Power throttle +', { fs: 12 }),
    keycap(23, 584, 250, 102, 'Weapons to maximum', { fs: 13 }), keycap(281, 584, 250, 102, 'Shields to maximum', { fs: 13 }), keycap(539, 584, 256, 102, 'Engines to maximum', { fs: 13 }),
  ];
}

// MFD screens, the assists that have their own ON and OFF, and self repair.
function mfd() {
  const views = [['MFD Comms', 'comms'], ['MFD Diagnostics', 'diagnostics'], ['MFD IFCS', 'ifcs'], ['MFD Power', 'power'],
    ['MFD Scanning', 'scanning'], ['MFD Self status', 'selfStatus'], ['MFD Target status', 'targetStatus'], ['MFD Config', 'config']].map(([l, v]) => [l, tr(`scenes.mfd.${v}`)]);
  return [
    placard(23, 46, tr('scenes.mfdScreens')),
    ...views.map(([l, label], i) => keycap(23 + (i % 4) * 194, 76 + Math.floor(i / 4) * 116, 186, 108, l, { label, fs: 13, is: 24 })),
    placard(23, 316, tr('scenes.assists')),
    ...['Light amplification', 'Auto precision', 'Wind compensation'].map((l, i) => onOff(23 + i * 128, 346, l, { w: 120 })),
    placard(431, 316, tr('scenes.repair')),
    keycap(431, 346, 364, 196, 'Self repair', { label: tr('scenes.selfRepairAll'), fs: 15, is: 30 }),
    label(23, 572, 772, tr('scenes.mfdNote'), 'left'),
  ];
}

// ================= log =================
/** What the game logged this session: the last time you went down, where you are, refining, ships, and a timeline. */
function logPage() {
  const p = plate(382, 1100, tr('scenes.log'), { cls: 'logp' });
  const card = (id, x, y, w, ht, title) => screen(x, y, w, ht, `<small>${esc(title)}</small><span class="t" id="${id}-t"></span><b id="${id}-b"></b><p id="${id}-p"></p><p id="${id}-q"></p>`, 'card');
  // Two plates, so that two-row mode can stack them.
  const list = plate(1488, 1066, tr('scenes.thisSession'), { cls: 'logp' });
  const stats = [['lg-time', tr('log.played')], ['lg-kills', tr('log.injuries')], ['lg-deaths', tr('log.downed')], ['lg-missions', tr('log.missions')], ['lg-ships-n', tr('log.shipsFlown')]]
    .map(([id, l]) => `<div><b id="${id}">0</b><small>${esc(l)}</small></div>`).join('') + `<div hidden><b id="lg-bal"></b><small>${tr('log.balance')}</small></div>`;
  return [add(p,
    add(card('lg-down', 24, 46, 520, 150, tr('log.lastDowned')), h(`<button class="lastmin" id="lg-down-min" hidden>${esc(tr('hist.last.open'))}</button>`)), card('lg-where', 556, 46, 520, 150, tr('log.where')),
    card('lg-ref', 24, 204, 520, 150, tr('log.refinery')), card('lg-ships', 556, 204, 520, 150, tr('log.ships')),
    screen(24, 362, 1052, 318, '<div class="hbar" id="lg-hbar"></div><table id="lg-past"></table><div class="note" id="lg-past-note"></div>', 'past hist')),
  add(list, screen(24, 46, 1018, 96, stats, 'stats'), screen(24, 154, 1018, 526, `<span class="seg" id="lg-tabs"><button data-lgtab="timeline" class="cur">${tr('people.tab.timeline')}</button><button data-lgtab="people">${tr('people.tab.people')}</button><button data-lgtab="finds">${tr('finds.tab')}</button></span><span class="seg" id="lg-prange" hidden></span>`
    + '<span class="note" id="lg-people-note" hidden></span><ol id="lg-list"></ol><table id="lg-people" hidden></table><table id="lg-finds" class="lg-finds" hidden></table><div id="lg-last" hidden></div>', 'list'))];
}

// ================= verse =================
/** Executive hangars, your timers and servers on one plate; the commodity market where you are on the other. The content is painted by world.js. */
function worldPage() {
  const a = plate(382, 1100, tr('scenes.verse'), { cls: 'worldp' });
  const named = (el, id) => { el.id = id; return el; };
  add(a, named(screen(24, 46, 1052, 334, '', 'card xh'), 'wd-xh'), named(screen(24, 392, 640, 292, '', 'tm-wrap'), 'wd-tm'), named(screen(676, 392, 400, 292, '', 'sv'), 'wd-sv'));
  const b = plate(1488, 1066, tr('scenes.commodities'), { cls: 'worldp' });
  add(b, h('<div class="cm-head" id="wd-cmhead"></div>'), named(screen(24, 118, 1018, 488, '', 'cm'), 'wd-cm'), h('<div class="cm-foot" id="wd-cmfoot"></div>'));
  return [a, b];
}

const MODULES = { mfd, fighter, crew, mining, salvage, cargo, medical, ground, systems };
/** The role modules you can put on a ship page, in the order arrange mode offers them. */
export const MODULE_NAMES = Object.fromEntries(['fighter', 'crew', 'mining', 'salvage', 'cargo', 'medical', 'ground', 'systems', 'mfd'].map(m => [m, tr(`modules.${m}`)]));

/** Page n of the ship pages, with arrows to step through them as well as swiping. */
function pager(i) {
  const el = h(`<div class="pager"><button class="pg prev" aria-label="Previous ship page">${icon('left', 18)}</button>
    <span><b>${i + 1}</b> / ${swipeList().length}</span><button class="pg next" aria-label="Next ship page">${icon('right', 18)}</button></div>`);
  for (const [sel, dir] of [['.prev', -1], ['.next', 1]]) {
    const b = el.querySelector(sel);
    pressable(b, { up: () => K.swipe(dir) });
    // A tap on an arrow is not the start of a swipe.
    b.addEventListener('pointerdown', e => e.stopPropagation());
  }
  return el;
}

function rolePlate(page) {
  const p = plate(X.role, W.role, '', { cls: 'rolemod' });
  const id = page.id;
  const i = swipeIndex(id);
  const mine = CUSTOM.has(id);
  // You can put another role module on a ship page (arrange mode); the title says so. Your own pages carry their own.
  const stock = moduleOf(id), mod = (!mine && K.moduleFor?.(id)) || stock;
  const swapped = mod !== stock && MODULES[mod];
  add(p, h(`<div class="rtitle">${icon(K.theme(page).glyph, 18)}<span>${esc(page.name)}</span>${mine ? `<small class="yours">${tr('arrange.yours')}</small>` : swapped ? `<small>${esc(tr('arrange.module', { name: MODULE_NAMES[mod] }))}</small>` : ''}</div>`),
    pager(i),
    h(`<div class="swipe-hint lab">${tr('arrange.swipeHint')}</div>`));
  add(p, MODULES[swapped ? mod : stock]());
  // Swipe sideways anywhere on the plate between controls to step through the role modules.
  let x0 = null;
  p.addEventListener('pointerdown', e => { x0 = e.clientX; });
  p.addEventListener('pointerup', e => {
    if (x0 === null) return;
    const dx = (e.clientX - x0) / K.scale();
    x0 = null;
    if (Math.abs(dx) > 120) K.swipe(dx < 0 ? 1 : -1);
  });
  return p;
}

// ================= on foot, map, downed =================

function weaponWheel(cx, cy) {
  const keys = [['Primary', -36, 36], ['Secondary', 36, 108], ['Sidearm', 108, 180], ['Melee', 180, 252], ['Gadget', 252, 324]];
  return dial(cx, cy, { bezel: 270, centreR: 96, centre: 'Reload', rings: [{ r0: 110, r1: 250, keys: keys.map(([l, a0, a1]) => ({ label: l, a0: a0 + 1, a1: a1 - 1 })) }] });
}

function onFoot() {
  const a = plate(382, 760, tr('scenes.weapons'));
  add(a, weaponWheel(380, 370),
    toggle(20, 44, 'Lower weapon', { w: 120 }), toggle(620, 44, 'Flashlight', { w: 120 }),
    keycap(20, 560, 150, 126, 'Crouch', { fs: 14 }), keycap(590, 560, 150, 126, 'Third person', { fs: 13 }));
  const b = plate(1148, 600, tr('scenes.suit'));
  add(b, toggle(24, 44, 'Helmet on/off', { w: 130, label: tr('scenes.helmet') }),
    keycap(170, 50, 196, 120, 'Visor wipe', { fs: 14 }), keycap(374, 50, 202, 120, 'mobiGlas', { fs: 14, is: 30 }),
    roundButton(24, 256, 260, 'Heal target', { colour: 'var(--ok)', is: 44 }),
    roundButton(316, 256, 260, 'Consume', { colour: 'var(--hold)', is: 44 }),
    keycap(24, 560, 268, 126, 'Tractor detach', { fs: 14 }), keycap(300, 560, 276, 126, 'Revive request', { fs: 14 }));
  return [a, b, comms(1754, 800)];
}

function comms(x, w) {
  const p = plate(x, w, tr('scenes.commsAndMap'));
  const half = (w - 60) / 2;
  add(p, placard(20, 44, tr('scenes.replies')),
    ...[1, 2, 3, 4].map(n => keycap(20, 70 + (n - 1) * 124, half, 116, `Reply ${n}`, { fs: 16, icon: 'chat' })),
    keycap(20, 566, half / 2 - 4, 116, 'Reply 5', { fs: 14, icon: 'chat' }),
    pageKey(24 + half / 2, 566, half / 2 - 4, 116, tr('scenes.emotes'), 'hand', 'emotes'),
    keycap(40 + half, 70, half, 116, 'Local map', { fs: 15 }), keycap(40 + half, 194, half, 116, 'Starmap', { fs: 15 }),
    keycap(40 + half, 318, half, 116, 'Plan route', { fs: 15 }), keycap(40 + half, 442, half / 2 - 4, 116, 'Accept', { fs: 14 }), keycap(44 + half * 1.5, 442, half / 2 - 4, 116, 'Ignore', { fs: 14 }),
    keycap(40 + half, 566, half / 2 - 4, 116, 'Chat window', { label: tr('scenes.chat'), fs: 14 }),
    keycap(44 + half * 1.5, 566, half / 2 - 4, 116, 'Push to talk', { fs: 13 }));
  return p;
}

/** A key that opens another console page rather than pressing a game key. */
function pageKey(x, y, w, ht, text, glyph, page) {
  const el = h(`<div class="well key page-key" style="left:${x}px;top:${y}px;width:${w}px;height:${ht}px">
    <div class="cap">${icon(glyph, 22)}<span class="lg" style="--fs:14px">${esc(text)}</span><span class="tg">${tr('keys.tag.page')}</span></div></div>`);
  pressable(el, { up: () => K.go(page) });
  return el;
}

const EMOTES = ['Wave', 'Salute', 'Point', 'Come', 'Wait', 'Agree', 'Disagree', 'Cheer', 'Clap', 'Laugh', 'Dance', 'Bow',
  'Greet', 'Threaten', 'Taunt', 'Rude', 'Sit', 'Sleep', 'Flex', 'Gloat', 'Angry', 'At ease', 'Attention', 'Whistle'];

function emotes() {
  const a = plate(382, 760, tr('scenes.handSignals'));
  add(a,
    keycap(280, 50, 200, 140, 'Signal forward', { label: tr('scenes.forward'), fs: 15, is: 36 }),
    keycap(70, 200, 200, 140, 'Signal left', { label: tr('scenes.left'), fs: 15, is: 36 }),
    keycap(280, 200, 200, 140, 'Signal stop', { label: tr('scenes.stop'), fs: 15, is: 36 }),
    keycap(490, 200, 200, 140, 'Signal right', { label: tr('scenes.right'), fs: 15, is: 36 }),
    keycap(70, 380, 305, 140, 'Signal yes', { label: tr('scenes.yes'), fs: 15, is: 36 }),
    keycap(385, 380, 305, 140, 'Signal no', { label: tr('scenes.no'), fs: 15, is: 36 }),
    pageKey(70, 560, 620, 120, tr('scenes.backToOnFoot'), 'back', 'onfoot'));
  const b = plate(1148, 1406, tr('scenes.emotes'));
  const cw = (1406 - 40 - 5 * 8) / 6, rh = 150;
  add(b, ...EMOTES.map((l, i) => keycap(20 + (i % 6) * (cw + 8), 50 + Math.floor(i / 6) * (rh + 8), cw, rh, l, { fs: 15, is: 58 })));
  return [a, b];
}

/** The Map softkey's two pages: the map keys and the system chart, with arrows between them. */
function mapPager(i) {
  const el = h(`<div class="pager"><button class="pg prev" aria-label="Map keys">${icon('left', 18)}</button>
    <span><b>${i + 1}</b> / 2</span><button class="pg next" aria-label="System chart">${icon('right', 18)}</button></div>`);
  for (const b of el.querySelectorAll('.pg')) {
    pressable(b, { up: () => K.go(i ? 'map' : 'chart') });
    b.addEventListener('pointerdown', e => e.stopPropagation());
  }
  return el;
}

function mapPage() {
  const a = plate(382, 760, tr('scenes.map'));
  a.querySelector('.title').classList.add('fit');
  add(a, mapPager(0),
    dial(380, 380, {
      bezel: 270, centreR: 96, centre: 'Go to selection',
      rings: [{ r0: 110, r1: 250, keys: [{ label: 'Local map', a0: -44, a1: 44 }, { label: 'My location', a0: 46, a1: 134 }, { label: 'Plan route', a0: 136, a1: 224 }, { label: 'Step back', a0: 226, a1: 314 }] }],
    }),
    keycap(20, 44, 150, 110, 'Clear route', { fs: 13 }), keycap(590, 44, 150, 110, 'Quantum actions', { fs: 13 }),
    keycap(20, 576, 150, 110, 'Starmap', { fs: 13 }), keycap(590, 576, 150, 110, 'mobiGlas', { fs: 13 }));
  const b = plate(1148, 600, tr('scenes.displays'));
  add(b,
    rocker(24, 50, 270, 140, 'Scan tab ◀', 'Scan tab ▶', { vertical: false, ia: 'left', ib: 'right' }), label(24, 196, 270, tr('scenes.scanTab')),
    rocker(306, 50, 270, 140, 'Contact ▲', 'Contact ▼', { vertical: false, ia: 'up', ib: 'down' }), label(306, 196, 270, tr('scenes.contact')),
    rocker(24, 236, 270, 140, 'MFD ◀', 'MFD ▶', { vertical: false, ia: 'left', ib: 'right' }), label(24, 382, 270, tr('scenes.displayPage')),
    toggle(380, 230, 'Advanced HUD', { w: 130 }),
    keycap(24, 430, 270, 120, 'Scoreboard', { fs: 15 }), keycap(306, 430, 270, 120, 'Look ahead', { fs: 15 }),
    keycap(24, 560, 270, 126, 'Scan mode', { fs: 15 }), keycap(306, 560, 270, 126, 'Ping', { fs: 15 }));
  const c = plate(1754, 800, tr('scenes.comms'));
  const half = 370;
  add(c, ...[1, 2, 3, 4, 5].map(n => keycap(20, 50 + (n - 1) * 128, half, 120, `Reply ${n}`, { fs: 16, icon: 'chat' })),
    keycap(410, 50, half, 120, 'ATC request', { fs: 16 }), keycap(410, 178, half / 2 - 4, 120, 'Chat window', { label: tr('scenes.chat'), fs: 15 }),
    keycap(414 + half / 2, 178, half / 2 - 4, 120, 'Push to talk', { fs: 14 }), keycap(410, 306, half, 120, 'Docking request', { fs: 16 }),
    keycap(410, 434, half, 120, 'Hail target', { fs: 16 }),
    keycap(410, 562, half / 2 - 4, 116, 'Accept', { fs: 15 }), keycap(414 + half / 2, 562, half / 2 - 4, 116, 'Ignore', { fs: 15 }));
  return [a, b, c];
}

// The system chart: drawn by chartview.js, filled by starchart.js while the page shows.
function chartPage() {
  const a = plate(382, 1366, tr('scenes.systemChart'), { cls: 'chartp' });
  a.querySelector('.title').classList.add('fit');
  add(a, mapPager(1), h(`<div class="sc" id="sc-host"><div class="sc-msg" id="sc-msg"></div>
    <div class="sc-note">${tr('chart.notToScale')}</div>
    <div class="sc-hint"><span>↻</span>${tr('chart.hint')}</div></div>`));
  const b = plate(1754, 800, tr('scenes.location'), { cls: 'chartp' });
  const kw = 248, kh = 160;
  add(b, screen(20, 44, 760, 286, '', 'sc-card'), ...['Starmap', 'Plan route', 'Go to selection', 'Clear route', 'Local map', 'My location']
    .map((k, i) => keycap(20 + (i % 3) * (kw + 8), 346 + Math.floor(i / 3) * (kh + 10), kw, kh, k, { fs: 15, is: 26 })));
  b.querySelector('.sc-card').id = 'sc-card';
  return [a, b];
}

function downed() {
  const a = plate(382, 1060, tr('scenes.downed'), { cls: 'down' });
  add(a,
    roundButton(70, 90, 520, 'Revive request', { colour: 'var(--danger)', is: 64, sub: tr('scenes.holdToCallForHelp') }),
    screen(650, 70, 380, 270, `<div class="lab" style="left:20px;top:18px;text-align:left;color:var(--danger)">${tr('downed.title')}</div>
      <div class="dn-t">${tr('downed.call')}</div>
      <div class="dn-s">${tr('downed.note')}</div>`),
    keycap(650, 366, 186, 110, 'Consume', { fs: 14 }), keycap(844, 366, 186, 110, 'Heal target', { fs: 14 }),
    keycap(650, 486, 186, 96, 'Visor wipe', { fs: 13 }), keycap(844, 486, 186, 96, 'Helmet on/off', { label: tr('scenes.helmet'), fs: 13 }),
    placard(650, 598, tr('scenes.giveUpAndRespawn'), 'red'), guard(650, 622, 380, 64, 'Give up', { text: tr('scenes.giveUp') }));
  const b = plate(1448, 1106, tr('scenes.comms'));
  add(b, ...[1, 2, 3, 4, 5].map(n => keycap(20, 50 + (n - 1) * 128, 520, 120, `Reply ${n}`, { fs: 16, icon: 'chat' })),
    keycap(560, 50, 260, 248, 'Local map', { fs: 18, is: 34 }), keycap(828, 50, 258, 248, 'Plan route', { fs: 18, is: 34 }),
    keycap(560, 306, 260, 186, 'Scoreboard', { fs: 16 }), keycap(828, 306, 258, 186, 'mobiGlas', { fs: 16 }),
    keycap(560, 500, 260, 186, 'Third person', { fs: 16 }), keycap(828, 500, 258, 186, 'Push to talk', { fs: 16 }));
  return [a, b];
}

// ================= your pages =================

const STOCK_PLATES = { power: () => powerPlate(), role: page => rolePlate(page), flight: () => flightPlate(), gear: () => gearPlate() };
// Plate furniture that is not a control: never hidden or moved by an edit.
const FIXED = '.screw, .title, .rtitle, .pager, .swipe-hint, .grab';

/** Names a stock plate's controls in build order, so your edits find them again: index and label. */
export function controlsOf(plateEl) {
  return [...plateEl.children].filter(e => !e.matches(FIXED)).map((el, i) => {
    const text = (el.querySelector('.lg, .placard, .lab')?.textContent || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    return { el, id: `${i}:${text}` };
  });
}

/** One control of yours, built by the same code as the stock ones. */
export function item(it) {
  const { x, y, w, h: ht } = it;
  // Only the page editor draws a control that has no key yet; a saved page never holds one.
  if (unset(it)) return blank(x, y, it.t === 'switch' ? 84 : w, it.t === 'switch' ? 196 : ht, 0, tr('keys.pickAKey'));
  switch (it.t) {
    case 'key': return keycap(x, y, w, ht, it.key, { label: it.label || undefined, fs: w < 100 ? 11 : 13 });
    case 'seq': {
      // A macro of your own: each step's key in turn, the gap between them. On / off steps
      // carry their state, so switches on the console follow what the sequence set.
      const keys = (it.steps || []).map(st => K.key(st.key)).filter(Boolean);
      const steps = keys.flatMap((k, i) => (i ? [{ delay: it.gap || 250 }, { key: k }] : [{ key: k }]));
      const k = { label: it.label || tr('keys.sequence'), role: 'macro', press: 'tap', activation: '', icon: 'ready', steps };
      return keycap(x, y, w, ht, k, { fitted: true, kb: false, fs: w < 100 ? 11 : 13, sub: ht >= 96 ? `${keys.length} steps` : '' });
    }
    case 'round': return roundButton(x, y, Math.min(w, ht), it.key, { label: it.label || undefined });
    case 'rocker': return rocker(x, y, w, ht, it.a, it.b, { vertical: ht >= w });
    case 'switch': return onOff(x, y, it.key, { label: it.label || undefined, w: 84 });
    case 'onoffkey': return onOffKey(x, y, w, ht, it.key, { label: it.label || undefined });
    case 'rotary': {
      const pos = (it.positions || []).filter(p => p.key);
      const span = pos.length > 1 ? 100 / (pos.length - 1) : 0;
      return rotary(x, y, Math.min(w, ht) - 60, pos.map((p, i) => ({ label: p.label || p.key, key: p.key, angle: pos.length > 1 ? -50 + i * span : 0 })), { title: it.label || undefined });
    }
    case 'slider': return slider(x, y, w, ht, { title: it.label || undefined, onStep: s => K.fire(K.key(s > 0 ? it.a : it.b)) });
    case 'guard': return guard(x, y, w, ht, it.key, { text: it.label || undefined });
    case 'slide': return slideConfirm(x, y, w, ht, it.key, { text: it.label || tr('keys.slideTo', { key: String(it.key).toUpperCase() }) });
    case 'label': return label(x, y, w, it.text || '');
    case 'placard': return placard(x, y, it.text || '');
    case 'screen': {
      const el = screen(x, y, w, ht, `<small class="cs-f"></small><b class="cs-v"></b>`, 'custom-screen');
      el.paint = () => {
        const f = el.querySelector('.cs-f'), b = el.querySelector('.cs-v'), name = K.fieldName?.(it.field) || '';
        if (f.textContent !== name) f.textContent = name;
        // A game value draws as an instrument; the rest, and anything not live, as text.
        const g = K.gauge?.(it.field, w, ht);
        if (g != null) { if (el.dataset.g !== g) { el.dataset.g = g; b.innerHTML = g; } el.classList.add('gauged'); return; }
        el.classList.remove('gauged'); delete el.dataset.g;
        const v = K.live?.(it.field) ?? '–';
        if (b.textContent !== v) b.textContent = v;
      };
      el.classList.add('painted');
      el.paint();
      return el;
    }
    default: return null;
  }
}

/** The plates of a page of yours: stock plates with your edits, and plates of your own. */
function customScene(page) {
  const spec = CUSTOM.get(page.id);
  const xs = lefts(spec);
  return spec.plates.map((pl, i) => {
    let p;
    if (pl.stock) {
      p = STOCK_PLATES[pl.stock](page);
      const { hide, move } = pl.edits;
      for (const c of controlsOf(p)) {
        c.el.dataset.cid = c.id;
        if (hide.includes(c.id)) c.el.remove();
        else if (move[c.id]) { const [x, y, w, ht] = move[c.id]; Object.assign(c.el.style, { left: `${x}px`, top: `${y}px`, ...(c.el.matches('.well') ? { width: `${w}px`, height: `${ht}px` } : {}) }); }
      }
      p.dataset.slot = pl.stock;
    } else {
      p = plate(xs[i], pl.w, pl.title || '');
      p.dataset.slot = `mine${i}`;
    }
    p.style.left = `${xs[i]}px`;
    p.classList.add('mine');
    add(p, pl.add.map((it, n) => { const el = item(it); if (el) el.dataset.add = n; return el; }));
    return p;
  });
}

/** The plates for a page. */
export function scene(page) {
  if (isTele(page.id)) return teleScene(page.id);
  if (CUSTOM.has(page.id)) return customScene(page);
  if (page.id === 'onfoot') return onFoot();
  if (page.id === 'map') return mapPage();
  if (page.id === 'chart') return chartPage();
  if (page.id === 'emotes') return emotes();
  if (page.id === 'downed') return downed();
  if (page.id === 'log') return logPage();
  if (page.id === 'world') return worldPage();
  const plates = { power: powerPlate(), role: rolePlate(page), flight: flightPlate(), gear: gearPlate() };
  for (const [slot, p] of Object.entries(plates)) p.dataset.slot = slot;
  return Object.values(plates);
}

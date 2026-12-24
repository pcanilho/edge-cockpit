// The Telemetry pages: instruments drawn from the game's own live stream. They exist only while
// the game link is live and the Telemetry layout is on; Classic never shows them. Every value is
// one the game sent in this update. One it didn't send shows as "Not sent" or "—", never a guess.
import * as G from './lib/gauges.js';
import { plate, screen, keycap, onOffKey, h, icon, esc, pressable } from './controls.js';
import { model as fyModel, paints as fyPaints } from './outlines.js';
import { gun as gunInfo, plainName, classOf } from './guns.js';
import { view as shipView } from './ship3d.js';
import { vitalStep, VITAL_STEPS, bodyStep, BODY_STEPS, finite, radarAlt, outside, whereabouts, driveStep, operatorMode, countermeasures } from './lib/telemetry.js';
import { group, tr, trf, trn, NUMS } from './lib/i18n.js';
import * as trackOf from './lib/track.js';
import * as left from './lib/left.js';
import { HEIGHTS, sinkHigh } from './lib/callouts.js';

const { C, T, mono } = G;
// The pages' words, looked up once: they repaint with every telemetry update.
const S = group('tp');
const FT = {
  lastHit: trf('tp.lastHit'), hullLost: trf('tp.hullLost'), rate: trf('tp.rate'), emptyIn: trf('tp.emptyIn'), fullIn: trf('tp.fullIn'),
  secs: trf('tp.secs'), sec: trf('tp.sec'), groupN: trf('tp.groupN'), gunN: trf('tp.gunN'), notSentCaps: trf('tp.notSentCaps'), perMin: trf('tp.perMin'),
  crewRole: trf('tp.crewRole'), size: trf('tp.size'), shipTotal: trf('tp.shipTotal'), rated: trf('tp.rated'), gPeak: trf('tp.gPeak'),
  leftToDo: trf('tp.tk.left'), touchedAt: trf('tp.tk.touchedAt'), clockH: trf('tp.clockH'), clockM: trf('tp.clockM'), clockS: trf('tp.clockS'), minutes: trf('tp.minutes'), lowIn: trf('tp.lowIn'), about: trf('tp.about'),
};

/** The pages, in the order the pager steps through them. */
export const TELE_PAGES = [
  { id: 'tl-ship', name: S.page.ship, glyph: 'ship' },
  { id: 'tl-instruments', name: S.page.instruments, glyph: 'gauge' },
  { id: 'tl-approach', name: S.page.approach, glyph: 'land' },
  { id: 'tl-systems', name: S.page.systems, glyph: 'power' },
  { id: 'tl-combat', name: S.page.combat, glyph: 'target' },
  { id: 'tl-suit', name: S.page.suit, glyph: 'helmet' },
  { id: 'tl-quantum', name: S.page.quantum, glyph: 'quantum' },
  { id: 'tl-deck', name: S.page.deck, glyph: 'gauge' },
  { id: 'tl-turret', name: S.page.turret, glyph: 'target' },
];
export const isTele = id => typeof id === 'string' && id.startsWith('tl-');

/** Why a page isn't in the swipe right now, or '' when it is there: Turret needs a gunner's seat. */
export const waitsFor = (id, live) => (id !== 'tl-turret' || isGunner(live) ? '' : S.waitsGunner);
/** The pages to step through: the ones the game can fill now, less those you hid. */
export function pages(live, hidden = K?.hidden?.() || []) {
  const list = TELE_PAGES.filter(p => !hidden.includes(p.id) && !waitsFor(p.id, live));
  return list.length ? list : TELE_PAGES.filter(p => p.id === 'tl-ship');
}

let K;
/** ctx: go(id) shows a page, scale() is the stage scale, tele() the latest update, repaint() redraws. */
export const init = ctx => {
  K = ctx;
  // The gauges' glow filters, fades and hatching, defined once for every page.
  if (!document.getElementById('gx-defs')) document.body.insertAdjacentHTML('afterbegin', `<svg id="gx-defs" width="0" height="0" style="position:absolute" aria-hidden="true">${G.DEFS}</svg>`);
};

// ---------- reading the update ----------
const pct = v => (finite(v) ? Math.max(0, Math.min(100, Math.floor(v * 100 + 1e-6))) : null);
const ANN = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl'];
/** The warning lights in words: the game's own short codes would truncate them. */
const ANN_NAME = S.ann;
const lampCls = s => (s === 1 ? 'n' : s === 2 ? 'o' : s === 3 || s === 4 ? 'm' : s === 5 || s === 6 ? 'x' : '');
const flashing = s => s === 3 || s === 5;
const DEP = { 1: S.dep.up, 2: S.dep.lowering, 3: S.dep.down, 4: S.dep.raising };
// Down is green, moving is amber, up is dark: stowed gear is the normal state in flight.
const depCls = v => (v === 3 ? 'on' : v === 1 ? '' : 'am');

/** The flight values the pages draw, null where the game didn't send one. */
export function flightOf(live) {
  const v = live?.vehicle, f = v?.flight, i = f?.instruments, st = f?.state;
  return {
    v,
    speed: i && finite(i.speed) ? i.speed : null,
    vsi: i && finite(i.vertical_speed_indicator) ? i.vertical_speed_indicator : null,
    ralt: radarAlt(i),
    hdg: i && finite(i.heading) ? i.heading : null,
    g: i?.g_meter && finite(i.g_meter.current) && finite(i.g_meter.max) ? i.g_meter : null,
    boost: i?.boost || null,
    h2: i && finite(i.hydrogen_fuel) ? i.hydrogen_fuel : null,
    qt: i && finite(i.quantum_fuel) ? i.quantum_fuel : null,
    shields: v?.shields ? v.shields.level : null,
    faces: v?.shields?.faces || [],
    hull: v?.health ?? null,
    ann: v?.annunciators || null,
    calm: v?.calm || v?.annunciators || null,
    mode: v?.master_mode?.mode ?? null,
    spooled: v?.master_mode ? !!v.master_mode.spooled : null,
    landed: st ? !!st.is_landed : null,
    gear: st?.gear ?? null,
    vtol: st?.vtol ?? null,
  };
}
const anyAnn = (ann, states) => !!ann && ANN.some(k => states.includes(ann[k]));

// ---------- pager ----------
function pager(id) {
  const el = h(`<div class="pager tl-pager"><button class="pg prev" aria-label="${S.prevPage}">${icon('left', 18)}</button>
    <span data-tk="pg" data-page="${id}"></span><button class="pg next" aria-label="${S.nextPage}">${icon('right', 18)}</button></div>`);
  for (const [sel, dir] of [['.prev', -1], ['.next', 1]]) {
    const b = el.querySelector(sel);
    pressable(b, { up: () => K.go(step(id, dir)) });
    b.addEventListener('pointerdown', e => e.stopPropagation());
  }
  return el;
}
/** The page dir steps from id, among the pages shown. */
function step(id, dir) {
  const list = pages(K.tele()), i = list.findIndex(p => p.id === id), n = list.length;
  return list[i < 0 ? 0 : (i + dir + n) % n].id;
}
/** A plate whose title carries the page's name and the pager. */
function head(x, w, id) {
  const p = plate(x, w, '');
  const page = TELE_PAGES.find(t => t.id === id);
  p.append(h(`<div class="rtitle">${icon(page.glyph, 18)}<span>${esc(page.name)}</span></div>`), pager(id));
  // Swipe sideways on the plate for the next page.
  let x0 = null;
  p.addEventListener('pointerdown', e => { x0 = e.clientX; });
  p.addEventListener('pointerup', e => {
    if (x0 === null) return;
    const dx = (e.clientX - x0) / K.scale();
    x0 = null;
    if (Math.abs(dx) > 120) K.go(step(id, dx < 0 ? 1 : -1));
  });
  return p;
}
const slot = (x, y, w, ht, k, glass = true) => {
  const el = glass ? screen(x, y, w, ht, '', 'tl-slot') : h(`<div class="tl-slot bare" style="left:${x}px;top:${y}px;width:${w}px;height:${ht}px"></div>`);
  el.dataset.tk = k;
  return el;
};
// A tap on a lit master caution or warning quietens it until another light comes on.
const ackable = el => {
  el.addEventListener('pointerup', e => { if (e.target.closest('[data-ack]')) { acknowledge(K.tele()); K.repaint(); } });
  return el;
};
const bigCount = el => { el.classList.add('cm-big'); return el; };
const add = (p, ...els) => { for (const e of els) p.appendChild(e); return p; };
/**
 * One big gauge drawn as separate instruments on one glass: the same picture on the console, while
 * a phone can give each instrument the whole width. parts: [key, x, y, w, h] inside the glass.
 */
const PARTS = {
  air: [['hdg', 130, 0, 592, 100], ['spd', 0, 96, 212, 536], ['vsi', 212, 96, 428, 536], ['ralt', 640, 96, 212, 536]],
  vitals: [['health', 0, 0, 288, 400], ['oxygen', 288, 0, 276, 400], ['heart', 564, 0, 288, 400], ['needs', 0, 400, 852, 232]],
};
const split = (x, y, w, ht, k) => [screen(x, y, w, ht, '', 'tl-glass'), ...PARTS[k].map(([p, px, py, pw, ph]) => { const el = slot(x + px, y + py, pw, ph, `${k}-${p}`, false); el.classList.add('tl-part'); return el; })];
/** The part of a w x h drawing that one instrument covers. */
const cut = (k, p, body) => {
  const [, x, y, w, ht] = PARTS[k].find(r => r[0] === p);
  return `<svg class="gx" width="${w}" height="${ht}" viewBox="${x} ${y} ${w} ${ht}">${body}</svg>`;
};

// ---------- the mode deck ----------
// The operator modes that have a deck of their own; in any other the deck shows Flight.
const DECK = { 3: 'guns', 5: 'missiles', 6: 'scan', 8: 'quantum' };
const deckOf = live => DECK[operatorMode(live)] || 'flight';
const DECK_NAME = { flight: tr('scenes.op.flight'), guns: tr('scenes.op.guns'), missiles: S.missiles, scan: tr('scenes.op.scan'), quantum: tr('scenes.op.quantum') };
const DECK_KEYS = {
  flight: ['Landing gear', 'Cruise control', 'ATC request', 'Autoland', 'Freelook', 'Look behind', 'Look ahead', 'Lock rotation', 'Docking request', 'Loading area'],
  guns: ['Decoy', 'Noise', 'Guns group 1', 'Guns group 2', 'Next hostile', 'Next attacker', 'Pin target', 'Gimbal mode', 'Subtarget', 'Unlock'],
  missiles: ['Decoy', 'Noise', 'Arm fewer missiles', 'Arm more missiles', 'Next hostile', 'Next attacker', 'Pin target', 'Reset armed missiles', 'Subtarget', 'Unlock'],
  scan: ['Ping', 'Look ahead', 'Next hostile', 'Subtarget', 'Pin target', 'Unlock', 'Hail target', 'Freelook', 'MFD Scanning', 'Starmap'],
  quantum: ['Quantum', 'NAV / SCM', 'Starmap', 'Plan route', 'Clear route', 'My location', 'ATC request', 'Autoland', 'Landing gear', 'Cruise control'],
};
const deckKeys = m => DECK_KEYS[m].map((k, i) => { const el = keycap(24 + (i % 2) * 330, 44 + Math.floor(i / 2) * 129, 322, 120, k, { fs: 15, is: 28 }); el.classList.add('tl-dkey'); return el; });
function deckPlate() {
  const p = plate(1854, 700, S.plate.keys);
  p.dataset.tk = 'deckkeys';
  p.dataset.deck = 'flight';
  return add(p, ...deckKeys('flight'));
}
/** The keys of the mode you are in. A key held down stays until you let go of it. */
function swapDeck(p, m) {
  if (p.dataset.deck === m || p.querySelector('.pressed')) return;
  p.dataset.deck = m;
  for (const el of p.querySelectorAll('.tl-dkey')) el.remove();
  add(p, ...deckKeys(m));
  p.previousElementSibling.querySelector('.title').textContent = DECK_NAME[m];
  K.lamps?.();
}
const VSI_NAME = tr('gx.verticalSpeed');
const reading = (n, v, unit = '') => `<div><i>${n}</i><b>${v == null ? '—' : v}${v != null && unit ? `<small>${unit}</small>` : ''}</b></div>`;
const meters = v => (v == null ? null : v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString(NUMS));
function deck(d, live) {
  const m = deckOf(live), boost = d.boost ? pct(d.boost.reserves) : null;
  if (m === 'quantum') return `<div class="tl-dk"><div class="dq">${qmode(d)}</div>${G.svg(992, 220, G.hbar(40, 40, 912, 44, pct(d.h2), { title: S.g.hydrogen, c: C.cyan, n: 36 }) + G.hbar(40, 146, 912, 44, pct(d.qt), { title: S.g.quantumFuel, c: C.cyan, n: 36 }))}</div>`;
  const speed = reading(S.g.speed, d.speed == null ? null : Math.round(d.speed), 'm/s'), g = reading(S.gLoad, d.g ? d.g.current.toFixed(1) : null);
  const bo = reading(S.g.boost, boost, '%'), h2 = reading(S.g.hydrogen, pct(d.h2), '%');
  if (m === 'flight' || m === 'scan') {
    const w = whereabouts(live);
    return `<div class="tl-dk">${G.svg(992, 120, G.heading(40, 26, 912, 76, d.hdg))}
      <div class="dv three">${speed}${reading(S.g.radarAlt, meters(d.ralt), 'm')}${reading(VSI_NAME, d.vsi == null ? null : d.vsi.toFixed(1), 'm/s')}${g}${bo}${h2}</div>
      <div class="dv three at">${reading(S.q.youAreHere, w ? esc(w.name) : null)}${reading(S.q.law, w?.law ? esc(w.law) : null)}<div><i>${S.q.weapons}</i><b class="${w?.armistice ? 'am' : ''}">${!w ? '—' : w.armistice ? S.q.weaponsLocked : S.q.weaponsFree}</b></div></div></div>`;
  }
  const a = d.ann, lampOf = (k, n) => `<b class="${a ? lampCls(a[k]) : ''} ${a && flashing(a[k]) ? 'fl' : ''}">${n}<small>${a ? WORD[a[k]] || '—' : S.notSent}</small></b>`;
  const sh = pct(d.shields), weak = sh == null ? null : weakFace(d), cm = countermeasures(live), hu = pct(d.hull);
  const side = m === 'guns' ? `<div class="tl-gg"><i>${FT.groupN({ n: live?.weapons?.weapons?.length ? (live.weapons.preset_index || 0) + 1 : '—' })}</i><ul>${gunRows(live)}</ul></div>`
    : `<div class="dv two">${reading(S.decoys, cm.decoy)}${reading(S.noise, cm.noise)}</div><p>${S.noMissiles}</p>`;
  return `<div class="tl-dk">${G.svg(440, 480, (sh == null ? T(230, 230, 14, S.g.shieldsNotSent, { c: C.dim, ls: 2 }) : shieldRing(d, 230, 222, 160)) + (weak ? T(230, 446, 18, S.g.weak[weak], { c: C.amber, ls: 2 }) : ''))}
    <div class="ds">${side}<div class="dv three">${reading(S.g.shields, sh, '%')}<div><i>${S.g.hull}</i><b class="${hu != null && hu < 25 ? 'rd' : hu != null && hu < 50 ? 'am' : ''}">${hu == null ? '—' : `${hu}<small>%</small>`}</b></div>${bo}${speed}${g}${h2}</div></div>
    <div class="tl-threat">${lampOf('misl', S.ann.misl)}${lampOf('hit', S.ann.hit)}</div></div>`;
}

// ---------- the plates ----------
export function scene(id) {
  if (id === 'tl-ship') {
    const host = h(`<div class="s3" data-tk="ship3d" style="left:24px;top:52px;width:1382px;height:632px">
      <div class="s3-msg"></div><div class="s3-l" data-tk="s3left"></div><div class="s3-name" data-tk="s3name"></div>
      <div class="s3-hint"><span>↻</span>${S.s3Hint}</div></div>`);
    const keys = h('<div class="s3-r"></div>');
    keys.append(onOffKey(0, 0, 200, 104, 'Power'), onOffKey(0, 116, 200, 104, 'Thrusters'), onOffKey(0, 232, 200, 104, 'Lights'), keycap(0, 348, 200, 104, 'Landing gear', { fs: 13, is: 22 }));
    host.append(keys);
    const side = plate(1818, 736, S.plate.paintGuns);
    const pl = slot(24, 44, 688, 236, 'paints', false), lo = slot(24, 292, 688, 392, 'loadout', false);
    pl.addEventListener('pointerup', e => {
      const b = e.target.closest('[data-paint]'), cls = K.tele()?.vehicle?.class_name;
      if (!b || !cls) return;
      try { localStorage.setItem('xfd-paint:' + cls, b.dataset.paint); } catch { /* private mode */ }
      K.repaint();
    });
    return [add(head(382, 1430, id), host), add(side, pl, lo)];
  }
  if (id === 'tl-instruments') return [
    add(head(382, 900, id), ...split(24, 52, 852, 632, 'air')),
    add(plate(1288, 600, S.plate.energy), slot(24, 44, 552, 470, 'energy'), slot(24, 526, 552, 160, 'modes', false)),
    add(plate(1894, 660, S.plate.caution), ackable(slot(24, 44, 612, 260, 'caution', false)), slot(24, 316, 612, 368, 'sh-hull')),
  ];
  if (id === 'tl-approach') return [
    add(head(382, 1100, id), slot(24, 52, 1052, 632, 'approach')),
    add(plate(1488, 520, S.plate.touchdown), slot(24, 44, 472, 640, 'touchdown', false),
      keysFor(472, S.tk.getReady, S.plate.touchdown, keycap(0, 0, 472, 203, 'Flight ready', { fs: 20, is: 34, lc: 'var(--ok)', lit: true }), onOffKey(0, 215, 472, 203, 'Thrusters'), keycap(0, 430, 472, 203, 'Close doors', { fs: 18, is: 30 }))),
    add(plate(2014, 540, S.plate.sinkRate), slot(24, 44, 492, K.callouts ? 504 : 640, 'sink'), ...(K.callouts ? [calloutKey(24, 560, 492, 122)] : []),
      keysFor(492, S.tk.leave, S.plate.sinkRate, keycap(0, 0, 492, 312, 'ATC request', { fs: 20, is: 34 }), keycap(0, 324, 492, 309, 'Docking request', { fs: 20, is: 34 }))),
  ];
  if (id === 'tl-systems') return [
    add(head(382, 860, id), slot(24, 52, 812, 632, 'bus', false)),
    add(plate(1248, 620, S.plate.flightControl), slot(24, 44, 572, 640, 'ifcs', false)),
    add(plate(1874, 680, S.plate.weapons), slot(24, 44, 632, 640, 'weapons', false)),
  ];
  if (id === 'tl-combat') return [
    add(head(382, 760, id), slot(24, 52, 712, 474, 'threat', false),
      ...[['Operator guns', tr('scenes.op.guns')], ['Missile mode'], ['Operator scan', tr('scenes.op.scan')], ['Operator quantum', tr('scenes.op.quantum')]]
        .map(([k, label], i) => keycap(24 + i * 181, 540, 169, 144, k, { ...(label && { label }), fs: 14, is: 28 }))),
    add(plate(1148, 700, S.plate.defence), slot(24, 44, 652, 400, 'defence'), bigCount(keycap(24, 466, 314, 220, 'Decoy', { fs: 16, is: 30 })), bigCount(keycap(362, 466, 314, 220, 'Noise', { fs: 16, is: 30 }))),
    add(plate(1854, 700, S.plate.guns), slot(24, 44, 652, 640, 'guns'), resetPeak()),
  ];
  if (id === 'tl-suit') return [
    add(head(382, 900, id), ...split(24, 52, 852, 632, 'vitals')),
    add(plate(1288, 600, S.plate.environment), slot(24, 44, 552, 470, 'env'), slot(24, 530, 552, 150, 'breath', false)),
    add(plate(1894, 660, S.plate.wallet), slot(24, 44, 612, 260, 'wallet'), slot(24, 330, 612, 144, 'where', false), slot(24, 486, 612, 198, 'earned')),
  ];
  if (id === 'tl-quantum') return [
    add(head(382, 900, id), slot(24, 52, 852, 400, 'qmode'), keycap(24, 470, 414, 214, 'NAV / SCM', { fs: 16, is: 30 }), keycap(462, 470, 414, 214, 'Quantum', { fs: 16, is: 30 })),
    add(plate(1288, 600, S.plate.fuel), slot(24, 44, 552, 640, 'fuel')),
    add(plate(1894, 660, S.whereYouAre), slot(24, 44, 612, 640, 'place')),
  ];
  if (id === 'tl-deck') return [
    add(head(382, 420, id), ...[['Operator flight', DECK_NAME.flight], ['Operator guns', DECK_NAME.guns], ['Missile mode', DECK_NAME.missiles], ['Operator scan', DECK_NAME.scan], ['Operator quantum', DECK_NAME.quantum]]
      .map(([k, label], i) => { const el = keycap(24, 52 + i * 103, 372, 93, k, { label, fs: 19, is: 26 }); el.classList.add('tl-mode'); return el; }),
      keycap(24, 572, 181, 112, 'NAV / SCM', { fs: 14, is: 24 }), keycap(215, 572, 181, 112, 'Space brake', { fs: 14, is: 24 })),
    add(plate(808, 1040, DECK_NAME.flight), slot(24, 44, 992, 640, 'deck')),
    deckPlate(),
  ];
  if (id === 'tl-turret') return [
    add(head(382, 760, id), slot(24, 52, 712, 300, 'seat', false),
      keycap(24, 366, 344, 152, 'Gyro mode', { fs: 15, is: 26 }), keycap(392, 366, 344, 152, 'Mouse mode', { fs: 15, is: 26 }),
      keycap(24, 532, 344, 152, 'Recenter turret', { fs: 15, is: 26 }), keycap(392, 532, 344, 152, 'Change position', { fs: 15, is: 26 })),
    add(plate(1148, 700, S.plate.defence), slot(24, 44, 652, 400, 'defence'), slot(24, 460, 652, 224, 'gunsmini', false)),
    add(plate(1854, 700, S.plate.remoteTurrets), keycap(24, 44, 314, 200, 'Previous turret', { fs: 15, is: 28 }), keycap(362, 44, 314, 200, 'Next turret', { fs: 15, is: 28 }),
      keycap(24, 262, 652, 170, 'Exit turret', { fs: 15, is: 28 }), slot(24, 452, 652, 232, 'tlamp', false)),
  ];
  return [];
}

// ---------- painting ----------
const lamp = (st, n, txt = '') => `<b class="${st}"><i></i>${n}${txt ? `<em>${esc(txt)}</em>` : ''}</b>`;
const NOT = (w, ht, what = S.notSent) => G.svg(w, ht, T(w / 2, ht / 2, 15, what.toUpperCase(), { c: C.dim, ls: 3 }));

const AIR = {
  hdg: d => G.heading(150, 18, 552, 64, d.hdg),
  spd: d => G.tape(26, 124, 160, 470, d.speed, { title: S.g.speed, unit: S.g.ms, ppu: 4, minor: 5, major: 25, min: 0, c: C.cyan, fmt: v => Math.round(v), side: 'left' }),
  ralt: d => G.tape(666, 124, 160, 470, d.ralt, { title: S.g.radarAlt, unit: S.g.metres, ppu: 9, minor: 1, major: 5, c: C.ok, fmt: v => (v < 100 ? v.toFixed(1) : Math.round(v)), side: 'right', ground: true }),
  vsi: d => (d.vsi == null ? T(426, 368, 15, S.g.vsiNotSent, { c: C.dim, ls: 3 }) : G.vsi(426, 368, 200, d.vsi)),
};
function energy(d) {
  const b = d.boost;
  return G.svg(552, 470,
    (b ? G.ring(146, 150, 108, pct(b.reserves) ?? 0, { title: S.g.boost, c: b.critical ? C.red : C.amber, halo: b.engaged, glow: true, sub: b.engaged ? S.g.engaged : '', fs: 44 }) : T(146, 150, 14, S.g.boostNotSent, { c: C.dim, ls: 3 })) +
    G.gmeter(406, 150, 108, d.g) +
    G.hbar(30, 382, 492, 46, d.h2 == null ? null : pct(d.h2), { title: S.g.hydrogen, c: C.cyan, n: 26 }));
}
function modes(d) {
  const m = (on, n) => lamp(on ? 'on' : '', n);
  const na = n => lamp('na', n, S.notSent);
  return `<div class="tl-lamps">${d.mode == null ? na(S.mode) : m(d.mode === 2, S.scm) + m(d.mode === 1, S.nav) + lamp(d.spooled ? 'on' : 'am', d.spooled ? S.spooled : S.spooling)}</div>
    <div class="tl-lamps">${d.landed == null ? na(S.landed) : m(d.landed, d.landed ? S.landed : S.flying)}${d.gear == null ? na(S.gear) : lamp(depCls(d.gear), S.gearDep[d.gear])}</div>`;
}
// Acknowledged warnings stay lit but stop calling for attention until a new one comes on.
let acked = '';
function caution(d) {
  // The lamps show what the game says; the two lights leave out systems that are only starting (steady.js).
  const a = d.ann, need = d.calm;
  const key = need ? ANN.map(k => need[k]).join() : '';
  const minor = anyAnn(need, [3, 4]), major = anyAnn(need, [5, 6]);
  const quiet = key === acked;
  return `<div class="tl-mc"><b class="${minor ? 'cau' : ''} ${minor && !quiet ? 'fl' : ''}" data-ack>${S.masterCaution}<small>${minor ? S.tapAck : S.allClear}</small></b><b class="${major ? 'war' : ''} ${major && !quiet ? 'fl' : ''}" data-ack>${S.masterWarning}<small>${major ? S.tapAck : S.allClear}</small></b></div>
    <div class="tl-ann">${ANN.map(k => `<b class="${a ? lampCls(a[k]) : ''} ${a && flashing(a[k]) ? 'fl' : ''}">${ANN_NAME[k]}</b>`).join('')}</div>`;
}
const secs = n => (n === 1 ? FT.sec : FT.secs)({ n });
/**
 * Two lines under the shields gauge (how fast they move, and when they'd be empty or full at that
 * rate) and under the hull (the last hit), from the game's own readings. Nothing until there are
 * enough of them.
 */
function trendLines(which, level, x, y, o = {}) {
  const big = { ls: 2.4, ...o }, small = { c: C.paint, ls: 2.4, ...o }, f0 = o.fs || 15, f1 = o.fs || 12, dy = o.dy || 26;
  const now = performance.now();
  if (level == null) return '';
  // The hull doesn't drain, it takes hits: when and how much the last one took.
  if (which === 'hu') {
    if (trend.hit == null) return '';
    const ago = Math.round((now - trend.hit) / 1000), lost = Math.max(1, Math.round(trend.lost * 100));
    return T(x, y, f0, FT.lastHit({ ago: secs(ago) }), { c: ago < 10 ? C.amber : C.muted, ...big }) + T(x, y + dy, f1, FT.hullLost({ n: lost }), small);
  }
  const r = rateOf(trend.sh);
  if (r == null) return '';
  const per = Math.abs(r * 100), rate = FT.rate({ n: per < 10 ? per.toFixed(1) : Math.round(per) });
  if (r < -0.002) return T(x, y, f0, '▼ ' + rate, { c: C.amber, ...big }) + (level > 0 ? T(x, y + dy, f1, FT.emptyIn({ time: secs(Math.max(1, Math.round(level / -r))) }), small) : '');
  if (r > 0.002) return T(x, y, f0, '▲ ' + rate, { c: C.ok, ...big }) + (level < 0.995 ? T(x, y + dy, f1, FT.fullIn({ time: secs(Math.max(1, Math.round((1 - level) / r))) }), small) : '');
  return T(x, y, f0, S.steady, { c: C.muted, ...big });
}
function shHull(d) {
  const sh = pct(d.shields), hu = pct(d.hull);
  return G.svg(612, 368, (sh == null ? T(160, 200, 14, S.g.shieldsNotSent, { c: C.dim, ls: 2 }) : G.semi(160, 210, 120, sh, { title: S.g.shields, c: C.cyan }))
    + (hu == null ? T(452, 200, 14, S.g.hullNotSent, { c: C.dim, ls: 2 }) : G.semi(452, 210, 120, hu, { title: S.g.hull, c: hu < 25 ? C.red : hu < 50 ? C.amber : C.ok }))
    + trendLines('sh', d.shields, 160, 270) + trendLines('hu', d.hull, 452, 270));
}

// Where the ship has been over the ground, and how it came down (track.js).
const track = trackOf.fresh();
let view = { up: 0, along: 0 };
// The touchdown screen holds until Follow game has handed the page back, so it never flips on the way out.
const TOUCH_SHOWN = 5500;
/** Landed, with the touchdown told: the page is for leaving now. */
const leaving = d => d.landed === true && (!track.touch || performance.now() - track.touch.at >= TOUCH_SHOWN);
function approach(d) {
  if (leaving(d)) return takeoff(d);
  const W = 1052, H = 632, gy = 500, top = 84, mx = 430, x0 = 70;
  if (d.landed) return G.svg(W, H, T(W / 2, 270, 46, S.g.touchdown, { c: C.ok, ls: 10 }) + T(W / 2, 320, 14, S.g.reportsLanded, { c: C.ok, ls: 4, op: 0.8 })
    + (track.touch?.sink == null ? '' : mono(W / 2, 400, 44, track.touch.sink.toFixed(1) + `<tspan font-size="20" fill="${C.muted}"> m/s</tspan>`, { c: C.ink })));
  const base = `<rect width="${W}" height="${H}" fill="#08202d" opacity=".5"/>`;
  if (d.ralt == null) return G.svg(W, H, base + T(W / 2, 300, 18, d.v ? S.g.noRalt : S.g.notInShip, { c: C.dim, ls: 4 }));
  const going = d.vsi != null && d.speed != null && d.vsi < -0.5 && d.speed > Math.abs(d.vsi);
  const hs = going ? Math.sqrt(d.speed ** 2 - d.vsi ** 2) : 0, secs = going ? d.ralt / -d.vsi : 0, dist = hs * secs;
  // Metres to pixels: along the path so the touchdown point fits ahead, up so the ship and the ground behind it fit.
  const along = view.along = trackOf.scale(Math.max(50, Math.min(dist * 1.3, d.ralt * 20)), view.along), px = (mx - x0) / along;
  const back = trackOf.behind(track).filter(p => p.back <= along);
  const up = view.up = trackOf.scale(Math.max(20, d.ralt * 1.08, ...back.map(p => p.ground * 1.08)), view.up), py = (gy - top) / up;
  const X = m => (mx - m * px).toFixed(1), Y = m => Math.max(top - 60, Math.min(H, gy - m * py)).toFixed(1);
  let s = base;
  for (let k = 0; k <= 5; k++) { const a = up * k / 5, y = Number(Y(a)); s += `<line x1="${x0}" x2="${W - 20}" y1="${y}" y2="${y}" stroke="#fff" stroke-opacity=".06"/>` + mono(x0 - 12, y, 14, a < 10000 ? +a.toFixed(1) : `${a / 1000}k`, { c: C.muted, a: 'end' }); }
  s += T(28, 34, 12, S.g.raltMetres, { c: C.muted, ls: 2, a: 'start' });
  const line = back.map(p => `${X(p.back)} ${Y(p.ground)}`).join('L');
  s += `<path d="M${line}L${X(back.at(-1)?.back ?? 0)} ${H}L${mx} ${H}Z" fill="url(#gx-hatch)"/><path d="M${line}" fill="none" stroke="${C.amber}" stroke-width="3"/>`
    + `<path d="M${back.slice(0, (back.findIndex(p => p.ship > up) + 1 || back.length + 1) - 1).map(p => `${X(p.back)} ${Y(p.ship)}`).join('L')}" fill="none" stroke="${C.paint}" stroke-width="2" opacity=".55"/>`
    + `<line x1="${mx}" x2="${W - 20}" y1="${gy}" y2="${gy}" stroke="${C.amber}" stroke-width="2" stroke-dasharray="4 10" opacity=".7"/>`
    + T((mx + W) / 2, gy + 74, 12, S.g.notMeasured, { c: C.muted, ls: 2 }) + `<rect x="${mx - 32 - S.g.groundBehind.length * 10}" y="${H - 44}" width="${S.g.groundBehind.length * 10 + 20}" height="30" rx="6" fill="#02080ccc"/>` + T(mx - 22, H - 29, 12, S.g.groundBehind, { c: C.amber, ls: 1, a: 'end' });
  const my = Number(Y(d.ralt));
  if (going) {
    const tx = Math.min(mx + dist * px, W - 60);
    s += `<line x1="${mx}" y1="${my}" x2="${tx}" y2="${gy}" stroke="${C.cyan}" stroke-width="3" stroke-dasharray="10 8"/><circle cx="${tx}" cy="${gy}" r="9" fill="#02080c" stroke="${C.cyan}" stroke-width="3"/>` + T(tx, gy + 30, 12, S.g.groundAt, { c: C.cyan, ls: 2, a: tx > W - 160 ? 'end' : 'middle' });
    s += `<g transform="translate(${W - 330} 70)"><rect width="300" height="280" rx="10" fill="#02080c" stroke="#ffffff18"/>`
      + T(24, 34, 12, S.g.timeToGround, { c: C.muted, ls: 3, a: 'start' }) + mono(24, 76, 40, secs.toFixed(1) + `<tspan font-size="18" fill="${C.muted}"> s</tspan>`, { c: C.amber, a: 'start' })
      + T(24, 124, 12, S.g.descentAngle, { c: C.muted, ls: 3, a: 'start' }) + mono(24, 166, 40, (Math.atan2(-d.vsi, hs) * 180 / Math.PI).toFixed(1) + '°', { c: C.cyan, a: 'start' })
      + T(24, 214, 12, S.g.groundCovered, { c: C.muted, ls: 3, a: 'start' }) + mono(24, 252, 32, Math.round(dist) + `<tspan font-size="16" fill="${C.muted}"> m</tspan>`, { c: C.ink, a: 'start' }) + '</g>';
  }
  // No blur on the marks that move: it made this page the dearest one to draw.
  s += `<line x1="${mx}" x2="${mx}" y1="${my + 16}" y2="${gy}" stroke="${C.ok}" stroke-width="2"/><circle cx="${mx}" cy="${my}" r="16" fill="#02080c" stroke="${C.ink}" stroke-width="3"/><path d="M${mx - 36} ${my}h20M${mx + 16} ${my}h20" stroke="${C.ink}" stroke-width="3"/>`;
  s += `<rect x="${mx - 60}" y="${my - 68}" width="120" height="40" rx="6" fill="#02080c" stroke="${C.ok}" stroke-width="2"/>` + mono(mx, my - 48, 24, d.ralt < 100 ? d.ralt.toFixed(1) + `<tspan font-size="13" fill="${C.muted}"> m</tspan>` : Math.round(d.ralt), { c: C.ok });
  return G.svg(W, H, s);
}
/** What is left before takeoff, on the approach glass while the ship is parked. */
function takeoff(d) {
  const { rows, left } = trackOf.takeoff(d.v, d.calm);
  const word = r => (r.k === 'lights' ? r.v.map(k => S.ann[k]).join(', ') || S.tk.clear : typeof r.v === 'number' ? `${r.v}%` : S.tk[r.v]);
  return `<div class="tl-take"><h3 class="${left ? 'am' : ''}">${left ? FT.leftToDo({ n: left }) : S.tk.ready}</h3><p>${track.touch?.sink == null ? S.touchdownLive : FT.touchedAt({ n: track.touch.sink.toFixed(1) })}</p>
    <div class="tl-check">${rows.map(r => `<b class="${r.s || 'no'}"><span><i></i>${S.tk[r.k]}</span><em>${word(r)}</em></b>`).join('')}</div></div>`;
}
/** Parked: the two side plates carry the keys for leaving. In flight: the gauges. Never under a finger. */
function leaveKeys(p, on) {
  if (p.hidden === !on || p.querySelector('.pressed')) return;
  p.hidden = !on;
  const pl = p.parentElement;
  for (const el of pl.querySelectorAll('.tl-slot, .tl-call')) el.hidden = on;
  pl.querySelector('.title').textContent = on ? p.dataset.on : p.dataset.off;
}
const keysFor = (w, on, off, ...keys) => { const el = h(`<div class="tl-leave" data-tk="leave" style="left:24px;top:48px;width:${w}px;height:633px" hidden></div>`); Object.assign(el.dataset, { on, off }); return add(el, ...keys); };
function touchdown(d) {
  const s = d.v?.flight?.settings;
  const dep = v => (v == null ? ['na', '—'] : [v === 3 ? 'on' : 'am', DEP[v]]);
  const yes = (v, a, b) => (v == null ? ['na', '—'] : [v ? 'on' : 'am', v ? a : b]);
  const pa = s?.ifcs_proximity_assist, coupled = s?.ifcs_coupled ? !!s.ifcs_coupled.enabled : null;
  // On is the switch; it stands by until something is close.
  const prox = !pa ? ['na', '—'] : pa.enabled ? ['on', pa.active ? S.active : S.standby] : ['am', S.off];
  const rows = [[S.gear, dep(d.gear)], [S.vtol, dep(d.vtol)], [S.lights, yes(d.v ? !!d.v.lights_enabled : null, S.on, S.off)], [S.proximityAssist, prox], [S.flight, yes(coupled, S.coupled, S.decoupled)], [S.state, d.landed == null ? ['na', '—'] : [d.landed ? 'on' : '', d.landed ? S.landed : S.flying]]];
  return `<div class="cap-t">${S.touchdownCheck}</div><div class="tl-check">${rows.map(([n, [c, t]]) => `<b class="${c}"><span><i></i>${n}</span><em>${t}</em></b>`).join('')}</div>`;
}
function sink(d) {
  const v = d.vsi;
  if (v == null) return NOT(492, 504);
  // Red when the ground is too close for this rate, which is also when a callout says so.
  const vv = Math.max(-20, Math.min(20, v)), cy = 270, sc = 10.5, high = sinkHigh(d), col = high ? C.red : v < -0.5 ? C.amber : v > 0.5 ? C.ok : C.paint;
  // With the landing callouts on, the heights they call stand beside the gauge, the next one lit.
  const spoken = K.callouts?.on() && !K.callouts.quiet() && K.callouts.voice(), x = spoken ? 210 : 186, vx = spoken ? 420 : 100, next = spoken ? K.callouts.next() : null;
  const ladder = !spoken ? '' : T(84, 34, 12, S.spoken, { c: C.muted, ls: 3 }) + HEIGHTS.map((n, i) => { const y = 78 + i * 52, on = n === next;
    return (on ? `<rect x="24" y="${y - 21}" width="120" height="42" rx="6" fill="#0d3442" stroke="${C.cyan}" stroke-width="2"/>` : '') + mono(84, y, 22, n, { c: on ? C.cyan : next == null || n > next ? C.dim : C.ink }); }).join('');
  return G.svg(492, 504, `<rect x="${x}" y="${cy - 216}" width="104" height="432" rx="10" fill="#071119" stroke="#ffffff14"/>`
    + [-20, -10, -5, 0, 5, 10, 20].map(t => `<line x1="${x + 104}" x2="${x + 122}" y1="${cy - t * sc}" y2="${cy - t * sc}" stroke="${C.paint}" stroke-width="2"/>` + mono(x + 130, cy - t * sc, 15, t > 0 ? '+' + t : t, { c: C.muted, a: 'start' })).join('')
    + `<rect x="${x + 9}" y="${Math.min(cy, cy - vv * sc)}" width="86" height="${Math.abs(vv * sc) || 2}" fill="${col}"/>`
    + ladder + T(spoken ? 330 : 246, 34, 12, S.g.sinkRate, { c: C.muted, ls: spoken ? 1 : 3 }) + mono(vx, cy, spoken ? 34 : 40, Math.abs(v) < 0.5 ? '0' : (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1), { c: high ? C.red : v < -0.5 ? C.amber : C.ink })
    + T(vx, cy + 40, 12, v < -0.5 ? S.g.descending : v > 0.5 ? S.g.climbing : S.g.level, { c: C.muted, ls: spoken ? 1.4 : 3 }));
}
/** What the callouts listen to (lib/callouts.js), with the same weak shield face the Combat page names. */
export function calls(live) {
  const d = flightOf(live);
  return { landed: d.landed, gear: d.gear, ralt: d.ralt, vsi: d.vsi, speed: d.speed, missile: d.ann?.misl ?? null, weak: d.shields == null ? null : weakFace(d), drive: d.v?.quantum_travel || null };
}
/** What the flight recorder keeps (lib/flights.js), out of the same readings the pages show. */
export function recorded(live, place) {
  const d = flightOf(live), vt = live?.actor?.vitals?.health;
  return { ship: d.v?.class_name || '', landed: d.landed, on: d.v?.power ? !!d.v.power.engines : null, speed: d.speed, g: d.g?.current ?? null, hull: d.hull, faces: d.faces.length ? d.faces : d.shields == null ? null : [d.shields], mode: d.mode,
    hit: d.ann?.hit ?? null, misl: d.ann?.misl ?? null, jump: d.v?.quantum_travel?.state === 4, sink: track.touch?.sink ?? null, place, health: vt?.max ? vt.current / vt.max : null, heart: live?.actor?.vitals?.heart_rate ?? null };
}
/** Landing callouts on or off, with a lamp: a switch of the console's own, so it shows its state. */
function calloutKey(x, y, w, ht) {
  const el = h(`<div class="well tl-call" data-tk="callouts" style="left:${x}px;top:${y}px;width:${w}px;height:${ht}px"><div class="cap"><span class="led"></span>${icon('speaker', 30)}<span class="lg" style="--fs:18px">${S.callouts}</span><span class="st"></span></div></div>`);
  pressable(el, { up: () => K.callouts.flip() });
  return el;
}

const POWER = ['engines', 'weapons', 'shield_generators', 'shield_emitters', 'coolers', 'life_support', 'sensors', 'gravity_generators'].map(k => [S.bus[k], k]);
function bus(d) {
  const p = d.v?.power;
  if (!p) return `<div class="tl-empty">${NOT(812, 632, d.v ? S.powerNotSent : S.notInShip)}</div>`;
  const plant = !!p.powerplants, xs = [300, 450, 600, 750], top = 92, bot = 470, busY = 330, bw = 136, bh = 96;
  let lines = `<rect width="812" height="632" rx="10" fill="#050a0e"/><path d="M216 ${busY}H${xs[3] + 20}" stroke="${plant ? C.ok : '#1c262e'}" stroke-width="6" ${plant ? 'filter="url(#gx-gl)"' : ''}/>`;
  POWER.forEach(([, k], i) => {
    const x = xs[i % 4], on = plant && !!p[k];
    lines += `<path d="M${x} ${busY}V${i < 4 ? top + bh : bot}" stroke="${on ? C.ok : '#1c262e'}" stroke-width="${on ? 4 : 3}" ${on ? 'filter="url(#gx-gl)"' : 'stroke-dasharray="6 6"'}/><circle cx="${x}" cy="${busY}" r="7" fill="${plant ? C.ok : '#1c262e'}"/>`;
  });
  lines += T(406, 600, 12, S.g.busNote, { c: C.dim, ls: 1.6 }) + T(750, 584, 10, S.g.offOrNone, { c: C.dim, ls: 1.2 });
  const brk = POWER.map(([n, k], i) => `<b class="brk ${p[k] ? 'on' : 'off'}" style="left:${xs[i % 4] - bw / 2}px;top:${i < 4 ? top : bot}px;width:${bw}px;height:${bh}px"><i></i>${n}<em>${p[k] ? S.on : S.off}</em></b>`).join('');
  return `<div class="tl-bus">${G.svg(812, 632, lines)}<b class="brk src2 ${plant ? 'on' : 'off'}" style="left:24px;top:${busY - 55}px"><i></i>${S.powerPlant}<em>${plant ? S.on : S.off}</em></b>${brk}</div>`;
}
function ifcs(d) {
  const v = d.v, s = v?.flight?.settings;
  if (!s) return NOT(572, 640, v ? S.ifcsNotSent : S.notInShip);
  // `enabled` is the switch, `active` whether it acts right now (lib/telemetry.js).
  const av = a => (!a ? 'na' : a.enabled ? 'on' : 'off');
  const assist = (n, a) => cell(n, av(a), a?.enabled && !a.active ? S.standby : '');
  const cell = (n, st, txt) => `<b class="${st}">${n}<em>${txt || (st === 'on' ? S.on : st === 'off' ? S.off : S.unavailable)}</em></b>`;
  const mode = d.mode;
  const hud = mode === 1 || mode === 2 ? ((mode === 1 ? s.advanced_hud_enabled_nav : s.advanced_hud_enabled_scm) ? 'on' : 'off') : 'na';
  return `<div class="tl-ifcs">${[
    assist(S.ifcs.coupled, s.ifcs_coupled), assist(S.ifcs.limiter, s.ifcs_speed_limiter), assist(S.ifcs.cruise, s.ifcs_cruise_mode),
    assist(S.ifcs.esp, s.ifcs_esp), assist(S.ifcs.gSafe, s.ifcs_g_safe), assist(S.ifcs.proximity, s.ifcs_proximity_assist),
    assist(S.ifcs.stability, s.ifcs_stability), assist(S.ifcs.gravity, s.ifcs_gravity_compensation), assist(S.ifcs.wind, s.ifcs_wind_compensation),
    cell(S.ifcs.hud, hud, hud === 'na' ? '—' : ''), cell(S.ifcs.lightAmp, s.flight_light_amplification ? 'on' : 'off'), cell(S.lights, v.lights_enabled ? 'on' : 'off'),
  ].join('')}</div>
  <div class="cap-t">${S.deploy}</div><div class="tl-lamps">${d.gear == null ? lamp('na', S.gear, '—') : lamp(depCls(d.gear), S.gearDep[d.gear])}${d.vtol == null ? lamp('na', S.vtol, '—') : lamp(depCls(d.vtol), S.vtolDep[d.vtol])}${d.landed == null ? lamp('na', S.state, '—') : lamp(d.landed ? 'on' : '', d.landed ? S.landed : S.flying)}</div>
  <div class="cap-t">${S.masterMode}</div><div class="tl-lamps">${mode == null ? lamp('na', S.mode, S.notSent) : lamp(mode === 1 ? 'on' : '', S.nav) + lamp(mode === 2 ? 'on' : '', S.scm) + lamp(d.spooled ? 'on' : 'am', d.spooled ? S.spooled : S.spooling)}</div>`;
}
// The game sends what's left but no capacity: bars are out of the most seen on this ship.
const mostSeen = new Map();
function seen(cls, type, n) {
  const k = `${cls}:${type}`, m = Math.max(mostSeen.get(k) || 0, n);
  mostSeen.set(k, m);
  return m;
}
function weapons(live) {
  const w = live?.weapons, cls = live?.vehicle?.class_name || '';
  if (!w) return NOT(632, 640, S.weaponsNotSent);
  const guns = (w.weapons || []).map((g, i) => `<b><span class="gs">${i + 1}</span>${FT.gunN({ n: i + 1 })}<span class="gl"><i class="${g.is_powered ? 'on' : ''}"></i>${S.power} <i class="${g.ready_to_fire ? 'on' : ''}"></i>${S.ready}</span></b>`).join('');
  const cm = Object.fromEntries((w.countermeasures || []).map(c => [c.type, c.amount]));
  const cmBox = (n, t) => {
    if (cm[t] == null) return `<div><span class="cap-t">${n}</span><div class="n dim">—</div></div>`;
    const most = seen(cls, t, cm[t]), lit = most ? Math.round(cm[t] / most * 24) : 0;
    return `<div><span class="cap-t">${n}</span><div class="n">${cm[t]}</div><div class="bar">${Array.from({ length: 24 }, (_, i) => `<i class="${i < lit ? 'l' : ''}"></i>`).join('')}</div></div>`;
  };
  const st = w.settings || {};
  return `<div class="tl-guns">${guns || `<b class="na">${S.noGuns}</b>`}</div>
    <div class="tl-lamps">${lamp(st.gimbals_locked ? 'am' : 'on', st.gimbals_locked ? S.gimbalsLocked : S.gimbalsFree)}${lamp(st.staggered_fire ? 'on' : '', st.staggered_fire ? S.staggerOn : S.staggerOff)}</div>
    <div class="cap-t">${S.countermeasures}</div><div class="tl-cm">${cmBox(S.decoys, 1)}${cmBox(S.noise, 2)}</div>
    <div class="tl-src">${S.cmNote}</div>`;
}
const WORD = { 1: S.word.nominal, 2: S.off, 3: S.word.minor, 4: S.word.minor, 5: S.word.major, 6: S.word.major };
function threat(d) {
  const a = d.ann;
  if (!a) return NOT(712, 474, d.v ? S.lightsNotSent : S.notInShip);
  const big = (k, n) => `<b class="${lampCls(a[k])} ${flashing(a[k]) ? 'fl' : ''}">${n}<small>${WORD[a[k]] || '—'}</small></b>`;
  return `<div class="tl-threat">${big('misl', S.ann.misl)}${big('hit', S.ann.hit)}</div>
    <div class="tl-ann four">${['radr', 'prox', 'shld', 'wpn'].map(k => `<b class="${lampCls(a[k])} ${flashing(a[k]) ? 'fl' : ''}">${ANN_NAME[k]}</b>`).join('')}</div>`;
}
// Shield faces in the order the game sends them; how many depends on the ship: 1 all round, 2 or 4.
const FACES = { 1: [['', 0, 179.9]], 2: [['front', 0, 86], ['back', 180, 86]], 4: [['front', 0, 40], ['back', 180, 40], ['left', 270, 40], ['right', 90, 40]] };
const WEAK = 0.5;
/** The face to turn away from the fire: under half, the weakest, and worse off than the rest. */
function weakFace(d) {
  const f = d.faces, min = Math.min(...f);
  return FACES[f.length] && f.length > 1 && d.mode !== 1 && min < WEAK && Math.max(...f) > min + 0.05 ? FACES[f.length][f.indexOf(min)][0] : null;
}
function shieldRing(d, cx, cy, r) {
  const faces = FACES[d.faces.length] ? d.faces : [d.shields], weak = weakFace(d);
  let dark = `<circle cx="${cx}" cy="${cy}" r="${r + 24}" fill="#040b10" stroke="#ffffff10" stroke-width="2"/>`, lit = '', text = '';
  FACES[faces.length].forEach(([name, at, half], i) => {
    const p = pct(faces[i]), c = name && name === weak ? C.amber : C.cyan;
    dark += `<path d="${G.arc(cx, cy, r, at - half, at + half)}" stroke="#13212b" stroke-width="22" fill="none"/>`;
    if (p) lit += `<path d="${G.arc(cx, cy, r, at - half, at - half + 2 * half * p / 100)}" stroke="${c}" stroke-width="22" fill="none"/>`;
    if (!name) return;
    const a = at * Math.PI / 180, x = cx + Math.sin(a) * (r - 48), y = cy - Math.cos(a) * (r - 40);
    text += mono(x, y - 5, 24, p, { c }) + T(x, y + 16, 10, S.g.face[name], { c: C.muted, ls: 1 });
  });
  return dark + (lit ? `<g filter="url(#gx-gl)">${lit}</g>` : '') + text
    + `<path d="M${cx} ${cy - 40}l13 38 28 22v10l-30-7-5 15h-12l-5-15-30 7v-10l28-22z" fill="#16303a" stroke="${C.ok}" stroke-width="2"/>`;
}
function defence(d) {
  const sh = pct(d.shields), hu = pct(d.hull), bo = d.boost ? pct(d.boost.reserves) : null, weak = sh == null ? null : weakFace(d);
  const o = { a: 'start', ls: 0.6, fs: 12, dy: 20 };
  const row = (y, name, v, c) => T(376, y, 13, name, { c: C.muted, ls: 3, a: 'start' }) + (v == null ? T(376, y + 38, 16, S.g.notSent, { c: C.dim, ls: 2, a: 'start' }) : mono(376, y + 40, 44, `${v}<tspan font-size="20" fill="${C.muted}"> %</tspan>`, { c, a: 'start' }));
  return G.svg(652, 400, (sh == null ? T(180, 190, 14, S.g.shieldsNotSent, { c: C.dim, ls: 2 }) : shieldRing(d, 180, 182, 132)) + (weak ? T(180, 368, 16, S.g.weak[weak], { c: C.amber, ls: 2 }) : '')
    + row(38, S.g.shields, sh, C.cyan) + trendLines('sh', d.shields, 376, 114, o)
    + row(170, S.g.hull, hu, hu < 25 ? C.red : hu < 50 ? C.amber : C.ok) + trendLines('hu', d.hull, 376, 246, o)
    + row(302, S.g.boost, bo, C.ink));
}
// The highest G so far, back to now: a game command with no key of its own, so only while the link takes it.
const RESET_PEAK = { action: 'v_ifcs_reset_gmeter_max', label: S.resetPeak };
function resetPeak() {
  const el = h(`<button class="tl-reset" data-tk="greset" hidden>${S.resetPeak}</button>`);
  pressable(el, { up: () => K.fire(RESET_PEAK, el) });
  return el;
}
/** The guns the game lists, alike ones on one row, with how many are ready. */
function gunRows(live) {
  const list = live?.weapons?.weapons || [];
  const byName = new Map();
  for (const g of list) { const k = classOf(g.name); byName.set(k, [...(byName.get(k) || []), g.is_powered && g.ready_to_fire]); }
  return [...byName].map(([cls, r]) => {
    const info = cls ? once(gunCache, cls, () => gunInfo(cls)) : null, up = r.filter(Boolean).length, all = up === r.length;
    return `<li class="${all ? 'on' : ''}"><i></i><span>${r.length > 1 ? `${r.length} × ` : ''}${esc(info?.name ? [info.name, info.size != null ? FT.size({ n: info.size }) : null].filter(Boolean).join(' · ') : cls ? plainName(cls) : S.gun)}</span><em>${all ? S.ready : `${up}/${r.length} ${S.ready}`}</em></li>`;
  }).join('') || `<li class="none">${S.gunsNotSent}</li>`;
}
/** The gun group in use with its guns, then the G load. The game lists the guns of that group only. */
function guns(d, live) {
  const w = live?.weapons, list = w?.weapons || [], st = w?.settings, at = list.length ? w.preset_index || 0 : -1;
  const val = (n, v) => `<div><i>${n}</i><b>${v}</b></div>`;
  return `<div class="tl-gg"><i>${S.gunGroup}</i><div class="grp">${Array.from({ length: Math.max(3, at + 1) }, (_, i) => `<b class="${i === at ? 'now' : ''}">${i + 1}</b>`).join('')}</div>
    <i>${S.inGroup}</i><ul>${gunRows(live)}</ul>
    <div class="row num">${val(S.gLoad, d.g ? d.g.current.toFixed(1) : '—')}${val(S.gMost, d.g ? d.g.max.toFixed(1) : '—')}</div>
    <div class="row">${val(S.gimbals, !st ? '—' : st.gimbals_locked ? S.locked : S.free)}${val(S.stagger, !st ? '—' : st.staggered_fire ? S.on : S.off)}</div></div>`;
}

const gp = g => (g && g.max > 0 && finite(g.current) ? Math.floor(Math.max(0, Math.min(1, g.current / g.max)) * 100 + 1e-6) : null);
// Vitals step, not fade: light grey while fine, amber then red past the marks beside the scale.
const STEP_C = { '': '#a9b4bf', caution: C.amber, warning: C.red };
const vc = (k, p) => STEP_C[vitalStep(k, p)];
const vring = (x, g, n, k) => (gp(g) == null ? T(x, 180, 14, FT.notSentCaps({ what: n }), { c: C.dim, ls: 2 }) : G.ring(x, 180, 112, gp(g), { title: n, c: vc(k, gp(g)), glow: true, marks: VITAL_STEPS[k] }));
const vbar = (y, g, n, k) => G.hbar(40, y, 772, 44, gp(g), { title: n, c: vc(k, gp(g)), n: 34, marks: VITAL_STEPS[k] });
// How long each lasts at the rate it falls now. Oxygen follows how hard you breathe; hunger and thirst are slow.
const needs = { oxygen: left.drain({ window: 120e3, quiet: 15e3 }), hunger: left.drain({ window: 900e3, quiet: 180e3 }), thirst: left.drain({ window: 900e3, quiet: 180e3 }) };
/** Whole minutes, seconds in the last one: more would only flicker. */
const span = s => { const m = Math.floor(s / 60); return m >= 60 ? FT.clockH({ h: Math.floor(m / 60), m: m % 60 }) : m ? FT.minutes({ m }) : FT.clockS({ s: Math.floor(s) }); };
const lowIn = (y, k) => { const s = left.until(needs[k], VITAL_STEPS[k][0] / 100); return s == null ? '' : T(808, y - 16, 13, FT.lowIn({ time: span(s) }).toUpperCase(), { c: C.muted, ls: 2, a: 'end' }); };
const VITALS = {
  health: vt => vring(150, vt.health, S.g.health, 'health'),
  oxygen: vt => {
    const s = left.until(needs.oxygen);
    return vring(426, vt.oxygen, S.g.oxygen, 'oxygen') + (s == null ? '' : T(426, 326, 13, S.g.lasts, { c: C.muted, ls: 3 }) + mono(426, 360, 32, span(s), { c: vc('oxygen', gp(vt.oxygen)) }));
  },
  heart: vt => (vt.heart_rate > 0 ? G.dial(702, 180, 112, vt.heart_rate, { min: 40, max: 200, step: 40, c: '#e4ebf1', unit: S.g.beats, title: S.g.heart, fmt: x => Math.round(x) }) : T(702, 180, 14, S.g.heartNotSent, { c: C.dim, ls: 2 })),
  needs: vt => vbar(440, vt.hunger, S.g.hunger, 'hunger') + lowIn(440, 'hunger') + vbar(548, vt.thirst, S.g.thirst, 'thirst') + lowIn(548, 'thirst'),
};
/** Each vital on its own part of the glass; the glass says so once when the game sends none. */
function vitals(live, p) {
  const vt = live?.actor?.vitals;
  if (!vt) return p === 'oxygen' ? cut('vitals', p, T(426, 316, 15, S.g.vitalsNotSent, { c: C.dim, ls: 3 })) : '';
  return cut('vitals', p, VITALS[p](vt));
}
function env(live) {
  const vt = live?.actor?.vitals, e = live?.actor?.environment;
  if (!vt && !e) return NOT(552, 470);
  const body = vt?.body_temperature && finite(vt.body_temperature.current) ? vt.body_temperature.current : null;
  const out = outside(e);
  return G.svg(552, 470, (body == null ? T(110, 240, 13, S.g.bodyNotSent, { c: C.dim, ls: 2 }) : G.thermo(110, 120, 230, body, { min: 30, max: 42, step: 2, c: STEP_C[bodyStep(body)], title: S.g.body, dp: 1, marks: [...BODY_STEPS.cold, ...BODY_STEPS.hot] }))
    + (out == null ? T(300, 240, 13, S.g.outsideNotSent, { c: C.dim, ls: 2 }) : G.thermo(300, 120, 230, out, { min: -40, max: 60, step: 20, c: C.cyan, title: S.g.outside, dp: 0 }))
    + (vt && finite(vt.gravity) ? mono(470, 150, 40, vt.gravity.toFixed(2), { c: C.ink }) + T(470, 186, 12, S.g.gravity, { c: C.muted, ls: 3 }) : ''));
}
function breath(live) {
  const e = live?.actor?.environment;
  if (!e) return `<div class="tl-mc one"><b>${S.airOutside}<small>${S.notSent}</small></b></div>`;
  return `<div class="tl-mc one"><b class="${e.breathable_atmosphere ? 'calm' : 'war'}">${e.breathable_atmosphere ? S.breathable : S.notBreathable}<small>${S.outsideHelmet}</small></b></div>`;
}
function wallet(live) {
  const b = live?.actor?.state?.uec_balance;
  return G.svg(612, 260, T(306, 60, 13, S.g.balance, { c: C.muted, ls: 4 }) + (b == null ? T(306, 140, 16, S.g.notSent, { c: C.dim, ls: 3 })
    : mono(306, 140, String(b).length > 10 ? 54 : 72, Number(b).toLocaleString(NUMS), { c: C.amber }) + T(306, 205, 16, 'aUEC', { c: C.amber, ls: 4 })));
}
/** What this session brought in and cost: the numbers of History, Money, from the start of this Game.log. */
function earned(live) {
  const m = live?.actor?.state?.uec_balance == null ? null : K.sessionMoney?.();
  const val = (x, y, size, name, v) => T(x, y, 12, name, { c: C.muted, ls: 3, a: 'start' }) + mono(x, y + size, size, v, { c: C.ink, a: 'start' });
  const n = v => v.toLocaleString(NUMS), net = m && m.earned - m.spent;
  return G.svg(612, 198, !m ? T(306, 99, 14, S.g.sessionNone, { c: C.dim, ls: 2.4 })
    : val(30, 38, 40, S.g.thisSession, `${net > 0 ? '+' : net < 0 ? '−' : ''}${n(Math.abs(net))}`) + val(30, 132, 28, S.g.earned, n(m.earned)) + val(320, 132, 28, S.g.spent, n(m.spent)));
}
function where(live) {
  const loc = live?.actor?.state?.locomotion;
  const m = (n, on) => lamp(on ? 'on' : '', n);
  return `<div class="cap-t">${S.whereYouAre}</div><div class="tl-lamps">${m(S.onFoot, loc === 1)}${m(S.eva, loc === 2)}${m(S.seated, loc === 3)}</div>
    <div class="tl-src">${S.whereNote}</div>`;
}

// ---------- quantum and fuel ----------
// How far the jump was when it began (metres), for how much of it is behind you.
let trip = null;
const jumped = left.jumps();
// Hydrogen over the last two minutes, per ship, for the burn rate.
let fuel = { ship: '', samples: [] };
const FUEL_WINDOW = 120e3, FUEL_MIN = 20e3;
// Shields and hull over the last few seconds, per ship, for which way a fight is going.
let trend = { ship: '', sh: [], hu: [], hit: null, lost: 0 };
const TREND_MS = 3000, TREND_MIN = 1000;
const sample = (arr, v, now) => {
  if (v == null) { arr.length = 0; return; }
  arr.push({ t: now, v });
  while (arr.length && now - arr[0].t > TREND_MS) arr.shift();
};
/** Change a second (fraction of full) over the window, or null while it's too short to say. */
const rateOf = arr => (arr.length < 2 || arr.at(-1).t - arr[0].t < TREND_MIN ? null : (arr.at(-1).v - arr[0].v) / ((arr.at(-1).t - arr[0].t) / 1000));
/** Which way shields are going: -1 falling, 1 rising, 0 steady, null not known. */
export function shieldTrend() { const r = rateOf(trend.sh); return r == null ? null : r < -0.002 ? -1 : r > 0.002 ? 1 : 0; }
/** Fed every update, whatever page is showing, so the timers and rates are ready. */
export function observe(live, now = performance.now()) {
  const d = flightOf(live), ship = d.v?.class_name || '';
  trackOf.follow(track, { ...d, ship }, now);
  if (ship !== trend.ship) trend = { ship, sh: [], hu: [], hit: null, lost: 0 };
  const hu0 = trend.hu.at(-1)?.v;
  // A hit is a step down; hits close together count as one.
  if (d.hull != null && hu0 != null && d.hull < hu0 - 0.0005) { trend.lost = (trend.hit != null && now - trend.hit < 1500 ? trend.lost : 0) + (hu0 - d.hull); trend.hit = now; }
  sample(trend.sh, d.shields, now);
  sample(trend.hu, d.hull, now);
  const q = d.v?.quantum_travel;
  if (q?.state !== 4) trip = null;
  else if (finite(q.remaining_distance_m)) trip = Math.max(trip || 0, q.remaining_distance_m);
  left.jump(jumped, { ship, travelling: q?.state === 4, left: finite(q?.remaining_distance_m) ? q.remaining_distance_m : null, fuel: d.qt }, now);
  const vt = live?.actor?.vitals;
  for (const k in needs) { const g = vt?.[k]; left.drop(needs[k], g && g.max > 0 && finite(g.current) ? g.current / g.max : null, now); }
  if (ship !== fuel.ship) fuel = { ship, samples: [] };
  if (d.h2 == null) { fuel.samples = []; return; }
  const prev = fuel.samples.at(-1);
  // Refuelled: start over.
  if (prev && d.h2 > prev.h + 0.002) fuel.samples = [];
  fuel.samples.push({ t: now, h: d.h2 });
  while (fuel.samples.length && now - fuel.samples[0].t > FUEL_WINDOW) fuel.samples.shift();
}
/** Hydrogen burn: null while measuring, else fraction per second (0 when steady). */
function burn() {
  const s = fuel.samples;
  if (s.length < 2 || s.at(-1).t - s[0].t < FUEL_MIN) return null;
  const n = s.length, mt = s.reduce((a, p) => a + p.t, 0) / n, mh = s.reduce((a, p) => a + p.h, 0) / n;
  let num = 0, den = 0;
  for (const p of s) { num += (p.t - mt) * (p.h - mh); den += (p.t - mt) ** 2; }
  const slope = den ? num / den * 1000 : 0;
  return slope < -1e-6 ? -slope : 0;
}
export const clock = sec => { const m = Math.floor(sec / 60), h = Math.floor(m / 60); return h ? FT.clockH({ h, m: String(m % 60).padStart(2, '0') }) : m ? FT.clockM({ m, s: String(Math.floor(sec % 60)).padStart(2, '0') }) : FT.clockS({ s: Math.floor(sec) }); };
const STEPS = [S.q.spool, S.q.calibrate, S.q.align, S.q.jump, S.q.cooldown];
/** What the drive is doing, in words. */
function driveWord(q, mode, { now, done }) {
  if (now === 3 || now === 2) return q.destination?.display_name || S.q.unnamed;
  if (now === 4) return S.q.cooling;
  if (now === 0) return S.spooling;
  if (now === 1) return S.q.calibrating;
  if (done === 2) return S.q.ready;
  if (done === 1) return S.spooled;
  return mode === 2 ? S.q.needsNav : S.q.off;
}
function qmode(d) {
  const q = d.v?.quantum_travel;
  if (!q) return `<div class="tl-q"><div class="none">${S.q.drive}<small>${d.v ? S.notSent : S.g.notInShip}</small></div></div>`;
  const st = driveStep(q, d.mode), going = st.now === 3, eta = going && finite(q.eta_seconds) ? q.eta_seconds : null;
  const m = going && finite(q.remaining_distance_m) ? q.remaining_distance_m : null;
  // The bar is the step in hand: the jump by distance, else the spool or the calibration.
  const bar = going ? (m == null || !trip ? 0 : 1 - m / trip) : st.now === 1 || st.now === 2 || st.done === 2 ? q.calibration_ratio : q.spool_ratio;
  const val = (name, v, unit, on) => `<div><i>${name}</i><b class="${on ? 'ok' : ''}">${v}${unit ? `<small>${unit}</small>` : ''}</b></div>`;
  return `<div class="tl-q"><div class="steps">${STEPS.map((n, i) => `<span class="${i === st.now ? 'now' : i < st.done ? 'done' : ''}">${n}</span>`).join('')}</div>
    <div class="to"><div><i>${going ? S.q.inJumpTo : st.now === 2 ? S.q.aligningTo : S.q.drive}</i><b>${esc(driveWord(q, d.mode, st))}</b></div>
      ${eta == null ? '' : `<div class="eta"><i>${S.q.arrivesIn}</i><b>${eta < 60 ? FT.clockS({ s: eta.toFixed(1) }) : clock(eta)}</b></div>`}</div>
    <div class="bar"><u style="transform:scaleX(${Math.max(0, Math.min(1, bar)).toFixed(3)})"></u></div>
    <div class="vals">${val(S.q.distanceLeft, m == null ? '—' : Math.round(m / 1000).toLocaleString(NUMS), m == null ? '' : 'km')}${val(S.q.spool, pct(q.spool_ratio), '%', q.spool_ratio >= 1)}${val(S.q.calibration, pct(q.calibration_ratio), '%', q.calibration_ratio >= 1)}${val(S.mode, d.mode == null ? '—' : d.mode === 1 ? S.nav : S.scm, '', d.mode === 1)}</div></div>`;
}
/** Where you are, from the system down to the place, with whose law holds and whether weapons work. */
function placePlate(d, live) {
  const w = whereabouts(live), top = G.svg(612, 104, G.heading(26, 22, 560, 70, d.hdg));
  if (!w) return `${top}<div class="tl-place"><i>${S.q.youAreHere}</i><p>${S.notSent}</p></div>`;
  const lawless = /ungoverned|lawless|unclaimed/i.test(w.law || '');
  return `${top}<div class="tl-place"><i>${S.q.youAreHere}</i><ol>${[...w.within].reverse().concat(w.name).slice(-5).map(n => `<li>${esc(n)}</li>`).join('')}</ol>
    <div class="law"><i>${S.q.law}</i><b class="${lawless ? 'am' : ''}">${esc(w.law || S.notSent)}</b><i>${S.q.weapons}</i><b class="${w.armistice ? 'am' : ''}">${w.armistice ? S.q.weaponsLocked : S.q.weaponsFree}</b></div></div>`;
}
/** Hydrogen time left on a 0 to 60 minute arc; past an hour it pins and the number says so. */
function lasts(cx, cy, r, sec) {
  const min = sec / 60, p = Math.min(100, min / 60 * 100), c = sec < 300 ? C.red : sec < 900 ? C.amber : C.cyan;
  return G.semi(cx, cy, r, p, { title: '', c }) + `<rect x="${cx - 120}" y="${cy - 52}" width="240" height="44" fill="#02080c"/>` + mono(cx, cy - 30, 34, clock(sec), { c })
    + T(cx - r, cy + 22, 12, '0', { c: C.muted }) + T(cx + r, cy + 22, 12, S.g.sixtyMinutes, { c: C.muted });
}
function fuelPlate(d) {
  const W = 552, H = 640;
  let s = G.hbar(30, 70, 492, 46, d.h2 == null ? null : pct(d.h2), { title: S.g.hydrogen, c: C.cyan, n: 26 });
  s += G.hbar(30, 190, 492, 46, d.qt == null ? null : pct(d.qt), { title: S.g.quantumFuel, c: C.cyan, n: 26 });
  // Left out with the engines off, and on ships with no quantum drive.
  if (d.qt == null && d.v) s += T(276, 270, 12, S.g.noQuantumFuel, { c: C.dim, ls: 2.4 });
  const far = left.range(jumped, d.v?.class_name, d.qt);
  if (far) s += T(30, 264, 13, S.g.range, { c: C.muted, ls: 3, a: 'start' }) + mono(522, 264, 28, FT.about({ n: left.rough(far.m / 1e9).toLocaleString(NUMS) }), { a: 'end' })
    + T(30, 290, 11, trn('tp.fromJumps', far.jumps), { c: C.muted, ls: 1.6, a: 'start' });
  s += `<rect x="30" y="310" width="492" height="300" rx="10" fill="#02080c" stroke="#ffffff16"/>` + T(276, 350, 13, S.g.hydrogenLasts, { c: C.muted, ls: 4 });
  if (d.h2 == null) s += T(276, 460, 18, d.v ? S.g.notSentShip : S.g.notInShip, { c: C.dim, ls: 3 });
  else {
    const b = burn();
    if (b == null) s += T(276, 450, 26, S.g.measuring, { c: C.muted, ls: 4 }) + T(276, 500, 13, S.g.needsReadings, { c: C.dim, ls: 2.4 });
    else if (b === 0) s += T(276, 450, 30, S.g.notBurning, { c: C.ok, ls: 4 }) + T(276, 500, 13, S.g.steadyFor, { c: C.dim, ls: 2.4 });
    else s += lasts(276, 500, 130, d.h2 / b) + T(276, 545, 13, FT.perMin({ n: (b * 6000).toFixed(1) }), { c: C.muted, ls: 2.4 });
    s += T(276, 584, 11, S.g.fromDrop, { c: C.dim, ls: 1.6 });
  }
  return G.svg(W, H, s);
}

// ---------- turret ----------
const ROLE = { 1: S.seat.pilot, 2: S.seat.gunner, 3: S.seat.crew };
const SEAT_WORDS = [[/turret/i, S.seat.turret], [/gunner/i, S.seat.gunner], [/co-?pilot/i, S.seat.copilot], [/pilot/i, S.seat.pilot], [/engineer/i, S.seat.engineer]];
/** A gunner's seat: the game's crew role, or a seat whose name says turret or gunner. */
export function isGunner(live) {
  const st = live?.actor?.state;
  return !!st && (st.crew_role === 2 || /turret|gunner/i.test(st.seat_name || ''));
}
function seatCard(live) {
  const st = live?.actor?.state;
  const word = st?.seat_name ? SEAT_WORDS.find(([re]) => re.test(st.seat_name))?.[1] : null;
  return `<div class="tl-seat"><small>${S.yourSeat}</small><b>${esc(word || ROLE[st?.crew_role] || '—')}</b><span>${esc(ROLE[st?.crew_role] ? FT.crewRole({ role: ROLE[st.crew_role] }) : S.crewRoleNotSent)}</span></div>
    <div class="tl-src">${S.seatNote}</div>`;
}
function gunsMini(live) {
  const l = live?.weapons?.weapons || [];
  if (!l.length) return G.svg(652, 224, `<rect width="652" height="224" rx="10" fill="#070b0e" stroke="#ffffff12"/>` + T(326, 112, 15, S.g.gunsNotInSeat, { c: C.dim, ls: 3 }));
  const r = l.filter(g => g.is_powered && g.ready_to_fire).length, st = live.weapons.settings || {};
  return G.svg(652, 224, `<rect width="652" height="224" rx="10" fill="#070b0e" stroke="#ffffff12"/>` + G.ring(112, 112, 86, r / l.length * 100, { title: '', c: C.ok, glow: true, sw: 14, noNum: true }) + mono(112, 108, 40, `${r}/${l.length}`, { c: C.ok })
    + T(240, 60, 13, S.g.gunsReady, { c: C.muted, ls: 3, a: 'start' })
    + l.map((g, i) => `<circle cx="${252 + i * 34}" cy="104" r="11" fill="${g.is_powered && g.ready_to_fire ? C.ok : '#2a333c'}" ${g.is_powered && g.ready_to_fire ? 'filter="url(#gx-gl)"' : ''}/>`).join('')
    + T(240, 168, 13, S.g.gimbals, { c: C.muted, ls: 3, a: 'start' }) + T(370, 168, 17, st.gimbals_locked ? S.g.locked : S.g.free, { c: C.amber, ls: 3, a: 'start' }));
}
function turretLamp(live) {
  const t = live?.turret;
  return `<div class="tl-lamps">${t ? lamp(t.light_amplification ? 'on' : '', S.lightAmp, t.light_amplification ? S.on : S.off) : lamp('na', S.lightAmp, S.notSent)}</div>`;
}

// ---------- ship in 3D ----------
const models = new Map(), paintLists = new Map(), gunCache = new Map();
/** A value fetched once per key; K.repaint() when it arrives. */
function once(map, key, get) {
  if (!map.has(key)) { map.set(key, undefined); get().then(v => { map.set(key, v ?? null); K.repaint(); }, () => map.delete(key)); }
  return map.get(key);
}
const paintOf = cls => { try { return localStorage.getItem('xfd-paint:' + cls) || ''; } catch { return ''; } };
let view3d = null;
function ship3d(el, live) {
  const v = live?.vehicle, cls = v?.class_name;
  if (!view3d || view3d.host !== el) view3d = { host: el, v: shipView(el) };
  if (!cls) { el.dataset.msg = S.notInShip; el.removeAttribute('data-fail'); el.querySelector('.s3-msg').textContent = S.notInShip; return; }
  const m = once(models, cls, () => fyModel(cls));
  if (m === undefined) { el.querySelector('.s3-msg').textContent = S.findingModel; return; }
  const d = flightOf(live), landed = d.gear === 3 || (d.gear == null && d.landed === true);
  const list = m?.paints ? once(paintLists, m.slug, () => fyPaints(m.slug)) : null;
  const pick = paintOf(cls), paint = (list || []).find(p => p.name === pick)?.tex || null;
  view3d.v.set({ url: m ? (landed ? m.landed || m.flight : m.flight || m.landed) : null, paint, shield: d.shields, hull: d.hull, power: v.power ? !!v.power.powerplants : null, landed });
}
function s3left(d) {
  const sh = pct(d.shields), hu = pct(d.hull), b = d.boost;
  const row = (n, val, c, extra = '') => val == null ? '' : `<div class="s3-co"><small>${n}</small>${`<b style="color:${c}">${val}<i>%</i>${extra}</b><span class="s3-bar"><i style="width:${val}%;background:${c}"></i></span>`}</div>`;
  return row(S.shields, sh, C.cyan) + row(S.hull, hu, hu == null ? C.ok : lvl(hu)) + row(S.boost, b ? pct(b.reserves) : null, C.amber, b?.engaged ? ' ▲' : '');
}
function s3name(live) {
  const cls = live?.vehicle?.class_name, m = cls ? models.get(cls) : null;
  if (!cls) return '';
  const d = flightOf(live), landed = d.gear === 3 || (d.gear == null && d.landed === true);
  return `<b>${esc(m?.name || cls.split('_').slice(1).join(' '))}</b><span>${esc([m?.maker, landed ? S.landedModel : S.flightModel].filter(Boolean).join(' · '))}</span>`;
}
function paintsPlate(live) {
  const cls = live?.vehicle?.class_name, m = cls ? models.get(cls) : null;
  const head = `<div class="s3-ph"><b>${S.paint}</b><span>${S.paintNote}</span></div>`;
  if (!cls) return head + `<div class="tl-src">${S.notInShipDot}</div>`;
  const list = m?.slug ? paintLists.get(m.slug) : null;
  if (!m || !list?.length) return head + `<div class="tl-src">${m === undefined || list === undefined ? S.lookingPaints : S.noPaints}</div>`;
  const pick = paintOf(cls), chip = (name, img) => `<button class="s3-pp ${pick === name ? 'sel' : ''}" data-paint="${esc(name)}">${img ? `<img src="${esc(img)}" alt="">` : '<i></i>'}<b>${esc(name || S.standard)}</b></button>`;
  return head + `<div class="s3-paints">${chip('', null)}${list.map(p => chip(p.name, p.img)).join('')}</div>`;
}
const STAT = (k, v, u = '') => `<div><small>${k}</small><b>${v == null ? '—' : v}<i>${v == null ? '' : u}</i></b></div>`;
function loadoutPlate(live) {
  const list = live?.weapons?.weapons || [];
  if (!list.length) return `<div class="s3-ph"><b>${S.guns}</b><span>${S.notSent}</span></div>`;
  const byName = new Map();
  list.forEach((g, i) => { const k = classOf(g.name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push({ ...g, n: i + 1 }); });
  let patch = null, tot = { burst: 0, sustained: 0, alpha: 0 }, rated = true;
  const cards = [...byName].map(([cls, gs]) => {
    const info = cls ? once(gunCache, cls, () => gunInfo(cls)) : null, st = info?.stats;
    if (info?.patch) patch = info.patch;
    if (st) for (const k of Object.keys(tot)) tot[k] += (st[k] || 0) * gs.length; else rated = false;
    const lamps = gs.map(g => `<span class="s3-gl"><i class="${g.is_powered ? 'on' : ''}"></i><i class="${g.ready_to_fire ? 'on' : ''}"></i>${g.n}</span>`).join('');
    return `<div class="s3-gun">${info?.img ? `<img src="${esc(info.img)}" alt="">` : '<span class="s3-noimg"></span>'}<div>
      <b>${gs.length > 1 ? gs.length + ' × ' : ''}${esc(info?.name || (cls ? plainName(cls) : S.gun))}</b><small>${esc([info?.maker, info?.size != null ? FT.size({ n: info.size }) : null].filter(Boolean).join(' · ') || cls || S.noName)}</small>
      <div class="s3-st">${STAT(S.stat.burst, st?.burst?.toFixed(1), S.stat.aSecond)}${STAT(S.stat.sustained, st?.sustained?.toFixed(1), S.stat.aSecond)}${STAT(S.stat.alpha, st?.alpha?.toFixed(1))}${STAT(S.stat.shots, st?.rpm, S.stat.aMinute)}${STAT(S.stat.range, st?.range, ' m')}</div>
      <div class="s3-lamps"><em>${S.powerReady}</em>${lamps}</div></div></div>`;
  });
  const total = rated ? `<div class="s3-tot"><span>${FT.shipTotal({ n: list.length })}</span>${STAT(S.stat.burst, tot.burst.toFixed(1), S.stat.aSecond)}${STAT(S.stat.sustained, tot.sustained.toFixed(1), S.stat.aSecond)}${STAT(S.stat.alpha, tot.alpha.toFixed(1))}</div>` : '';
  return `<div class="s3-ph"><b>${S.guns}</b><span>${S.asListed}${patch ? FT.rated({ patch: esc(patch) }) : ''}</span></div><div class="s3-guns">${cards.slice(0, 3).join('')}</div>${total}
    <div class="tl-src">${S.ratedNote}</div>`;
}

const PAINT = {
  ...Object.fromEntries(Object.keys(AIR).map(p => [`air-${p}`, d => cut('air', p, AIR[p](d))])),
  energy: (d) => energy(d), modes: (d) => modes(d), caution: (d) => caution(d), 'sh-hull': (d) => shHull(d),
  approach: (d) => approach(d), touchdown: (d) => touchdown(d), sink: (d) => sink(d),
  bus: (d) => bus(d), ifcs: (d) => ifcs(d), weapons: (d, l) => weapons(l),
  threat: (d) => threat(d), defence: (d) => defence(d), guns: (d, l) => guns(d, l),
  s3left: (d) => s3left(d), s3name: (d, l) => s3name(l), paints: (d, l) => paintsPlate(l), loadout: (d, l) => loadoutPlate(l),
  qmode: (d) => qmode(d), fuel: (d) => fuelPlate(d), place: (d, l) => placePlate(d, l),
  deck: (d, l) => deck(d, l),
  seat: (d, l) => seatCard(l), gunsmini: (d, l) => gunsMini(l), tlamp: (d, l) => turretLamp(l),
  ...Object.fromEntries(Object.keys(VITALS).map(p => [`vitals-${p}`, (d, l) => vitals(l, p)])),
  env: (d, l) => env(l), breath: (d, l) => breath(l), wallet: (d, l) => wallet(l), earned: (d, l) => earned(l), where: (d, l) => where(l),
};
/** A game-link value for a status screen on a page of yours, as text; null when not sent. */
export function fieldValue(f, live) {
  const d = flightOf(live), pc = v => (pct(v) == null ? null : pct(v) + '%');
  const n = (v, unit, dp = 0) => (v == null ? null : `${v.toFixed(dp)} ${unit}`);
  const w = live?.weapons, vt = live?.actor?.vitals;
  const cm = t => w?.countermeasures?.find(c => c.type === t)?.amount;
  switch (f) {
    case 'speed': return n(d.speed, 'm/s');
    case 'radarAlt': return d.ralt == null ? null : n(d.ralt, 'm', d.ralt < 100 ? 1 : 0);
    case 'vsi': return n(d.vsi, 'm/s', 1);
    case 'heading': return d.hdg == null ? null : String(Math.round(d.hdg) % 360).padStart(3, '0') + '°';
    case 'shields': return pc(d.shields);
    case 'hull': return pc(d.hull);
    case 'hydrogen': return pc(d.h2);
    case 'boost': return pc(d.boost?.reserves);
    case 'gforce': return d.g ? n(d.g.current, 'g', 1) : null;
    case 'mode': return d.mode == null ? null : (d.mode === 1 ? S.nav : S.scm) + (d.spooled ? '' : S.spoolingSuffix);
    case 'gunsReady': { const l = w?.weapons || []; return l.length ? `${l.filter(g => g.is_powered && g.ready_to_fire).length}/${l.length}` : null; }
    case 'decoys': return cm(1) == null ? null : String(cm(1));
    case 'noise': return cm(2) == null ? null : String(cm(2));
    case 'health': return gp(vt?.health) == null ? null : gp(vt.health) + '%';
    case 'oxygen': return gp(vt?.oxygen) == null ? null : gp(vt.oxygen) + '%';
    case 'balance': { const b = live?.actor?.state?.uec_balance; return b == null ? null : Number(b).toLocaleString(NUMS) + ' aUEC'; }
  }
  return null;
}
// ---------- your pages: game values as instruments sized to the screen you drew ----------
const PCT = { shields: d => d.shields, hull: d => d.hull, hydrogen: d => d.h2, boost: d => d.boost?.reserves, health: (d, l) => gpf(l?.actor?.vitals?.health), oxygen: (d, l) => gpf(l?.actor?.vitals?.oxygen) };
const gpf = g => (gp(g) == null ? null : gp(g) / 100);
const PCT_C = { shields: C.cyan, hydrogen: C.cyan, boost: C.amber };
const lvl = p => (p < 25 ? C.red : p < 50 ? C.amber : C.ok);
/** A moving horizontal scale: the value sits under the centre mark. */
function hTape(w, h, v, o) {
  const cx = w / 2, y = h - 8;
  let s = '';
  const span = w / o.ppu / 2;
  for (let t = Math.ceil((v - span) / o.minor) * o.minor; t <= v + span; t += o.minor) {
    if (o.min != null && t < o.min) continue;
    const x = cx + (t - v) * o.ppu, big = Math.abs(t % o.major) < 1e-6;
    s += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${y}" y2="${y - (big ? 16 : 8)}" stroke="${C.paint}" stroke-width="${big ? 2 : 1}" opacity="${big ? .9 : .5}"/>` + (big ? mono(x, y - 28, 13, t, { c: C.muted }) : '');
  }
  return s + `<rect width="${w}" height="${h}" fill="url(#gx-fadeH)"/><path d="M${cx} ${y - 18}l-8 -10h16z" fill="${o.c}"/>`;
}
/** An instrument for a game value in a w x h status screen; null for a plain readout. */
export function fieldGauge(f, live, w, h) {
  const d = flightOf(live), H = h - 30;
  const none = what => G.svg(w, H, T(w / 2, H / 2, 13, what, { c: C.dim, ls: 2 }));
  if (PCT[f]) {
    const p = pct(PCT[f](d, live));
    if (p == null) return none(S.g.notSent);
    const c = VITAL_STEPS[f] ? vc(f, p) : PCT_C[f] || lvl(p);
    if (H >= w * 0.6) { const r = Math.min(w, H) / 2 - 22; return G.svg(w, H, G.ring(w / 2, H / 2 + 4, r, p, { title: '', c, glow: true, fs: Math.max(20, r * .5), sw: Math.max(8, r * .16) })); }
    return G.svg(w, H, G.hbar(14, Math.max(8, H / 2 - 18), w - 28, Math.min(36, H - 24), p, { title: '', c, n: Math.max(8, Math.round((w - 140) / 18)) }));
  }
  switch (f) {
    case 'heading': return G.svg(w, H, G.heading(12, Math.max(4, H / 2 - 28), w - 24, Math.min(56, H - 8), d.hdg));
    case 'speed': if (d.speed == null) return none(S.g.notSent);
      return G.svg(w, H, hTape(w, H, d.speed, { ppu: Math.max(2, w / 160), minor: 10, major: 50, min: 0, c: C.cyan }) + mono(w / 2, Math.min(28, H / 3), 26, Math.round(d.speed) + `<tspan font-size="12" fill="${C.muted}"> m/s</tspan>`, { c: C.cyan }));
    case 'radarAlt': {
      if (d.ralt == null) return none(S.g.noReading);
      const x = v => 14 + Math.log10(1 + v) / 3 * (w - 28), y = H - 22;
      let s = `<rect x="14" y="${y - 6}" width="${w - 28}" height="12" rx="6" fill="#0c1a22"/><rect x="14" y="${y - 6}" width="${(x(Math.min(d.ralt, 999)) - 14).toFixed(1)}" height="12" rx="6" fill="${C.ok}" filter="url(#gx-gl)"/>`;
      for (const t of [0, 10, 100, 1000]) s += mono(x(t), y - 18, 11, t, { c: C.muted });
      return G.svg(w, H, s + mono(w / 2, Math.min(26, H / 3), 26, (d.ralt < 100 ? d.ralt.toFixed(1) : Math.round(d.ralt)) + `<tspan font-size="12" fill="${C.muted}"> m</tspan>`, { c: C.ok }));
    }
    case 'vsi': {
      if (d.vsi == null) return none(S.g.notSent);
      const cx = w / 2, y = H - 20, sc = (w / 2 - 20) / 20, v = Math.max(-20, Math.min(20, d.vsi)), col = d.vsi < -0.5 ? C.amber : d.vsi > 0.5 ? C.ok : C.paint;
      return G.svg(w, H, `<rect x="14" y="${y - 6}" width="${w - 28}" height="12" rx="6" fill="#0c1a22"/><rect x="${Math.min(cx, cx + v * sc).toFixed(1)}" y="${y - 6}" width="${Math.max(2, Math.abs(v * sc)).toFixed(1)}" height="12" fill="${col}" filter="url(#gx-gl)"/><line x1="${cx}" x2="${cx}" y1="${y - 12}" y2="${y + 12}" stroke="${C.ink}" stroke-width="2"/>`
        + T(20, y - 18, 11, S.g.down, { c: C.muted, ls: 2, a: 'start' }) + T(w - 20, y - 18, 11, S.g.up, { c: C.muted, ls: 2, a: 'end' }) + mono(cx, Math.min(26, H / 3), 26, (Math.abs(d.vsi) < 0.05 ? '0.0' : (d.vsi > 0 ? '+' : '') + d.vsi.toFixed(1)) + `<tspan font-size="12" fill="${C.muted}"> m/s</tspan>`, { c: col }));
    }
    case 'gforce': {
      if (!d.g) return none(S.g.notSent);
      if (H >= w * 0.6 && Math.min(w, H) >= 300) return G.svg(w, H, G.gmeter(w / 2, H / 2, Math.min(w, H) / 2 - 24, d.g));
      const x = v => 14 + Math.min(v, 10) / 10 * (w - 28), y = H - 22;
      return G.svg(w, H, `<rect x="14" y="${y - 6}" width="${w - 28}" height="12" rx="6" fill="#0c1a22"/><rect x="14" y="${y - 6}" width="${(x(d.g.current) - 14).toFixed(1)}" height="12" rx="6" fill="${C.amber}" filter="url(#gx-gl)"/><line x1="${x(d.g.max)}" x2="${x(d.g.max)}" y1="${y - 12}" y2="${y + 12}" stroke="${C.red}" stroke-width="3"/>`
        + mono(w / 2, Math.min(26, H / 3), 26, d.g.current.toFixed(1) + `<tspan font-size="12" fill="${C.muted}">${FT.gPeak({ n: d.g.max.toFixed(1) })}</tspan>`, { c: C.amber }));
    }
    case 'mode': return `<div class="tl-lamps fill">${d.mode == null ? lamp('na', S.mode, S.notSent) : lamp(d.mode === 1 ? 'on' : '', S.nav) + lamp(d.mode === 2 ? 'on' : '', S.scm) + lamp(d.spooled ? 'on' : 'am', d.spooled ? S.spooled : S.spooling)}</div>`;
    case 'gunsReady': {
      const l = live?.weapons?.weapons || [];
      if (!l.length) return none(S.g.notSent);
      const r = l.filter(g => g.is_powered && g.ready_to_fire).length, gap = Math.min(40, (w - 120) / l.length);
      return G.svg(w, H, mono(48, H / 2, 28, `${r}/${l.length}`, { c: C.ok }) + l.map((g, i) => `<circle cx="${110 + i * gap}" cy="${H / 2}" r="${Math.min(12, gap / 2 - 3)}" fill="${g.is_powered && g.ready_to_fire ? C.ok : '#2a333c'}" ${g.is_powered && g.ready_to_fire ? 'filter="url(#gx-gl)"' : ''}/>`).join(''));
    }
    case 'decoys': case 'noise': {
      const t = f === 'decoys' ? 1 : 2, n = live?.weapons?.countermeasures?.find(c => c.type === t)?.amount;
      if (n == null) return none(S.g.notSent);
      const most = seen(live?.vehicle?.class_name || '', t, n), segs = Math.max(6, Math.min(24, Math.round((w - 120) / 14))), lit = most ? Math.round(n / most * segs) : 0, sw = (w - 120) / segs;
      return G.svg(w, H, mono(52, H / 2, 30, n, { c: C.ink }) + Array.from({ length: segs }, (_, i) => `<rect x="${(104 + i * sw).toFixed(1)}" y="${H / 2 - 8}" width="${(sw - 3).toFixed(1)}" height="16" rx="2" fill="${i < lit ? C.cyan : '#13212b'}"/>`).join(''));
    }
  }
  return null;
}
const last = new WeakMap();
// The child elements of a piece of markup, as strings: our own markup, so counting tags is enough.
const TAG = /<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>/g;
function kids(html) {
  const out = [];
  let depth = 0, start = -1, m;
  const re = new RegExp(TAG);
  while ((m = re.exec(html))) {
    if (m[1]) { if (--depth === 0) out.push(html.slice(start, re.lastIndex)); continue; }
    if (depth === 0) start = m.index;
    if (m[3]) { if (depth === 0) out.push(html.slice(start, re.lastIndex)); } else depth++;
  }
  return out;
}
const headOf = h => h.slice(0, h.indexOf('>') + 1);
const ATTR = /([\w:-]+)="([^"]*)"/g;
const attrs = head => Object.fromEntries([...head.matchAll(ATTR)].map(m => [m[1], m[2]]));
/**
 * Changes node (drawn from was) to now, touching only what differs: a moved needle is one
 * attribute, a new number one text, and the dial face under them stays as it is. Rebuilding
 * whole plates on every update made the gauge pages cost the PC far more than a control page.
 */
function patch(node, was, now) {
  if (was === now) return;
  const hw = headOf(was), hn = headOf(now), tag = hn.match(/^<([\w-]+)/)?.[1];
  if (!tag || tag !== hw.match(/^<([\w-]+)/)?.[1] || hw.endsWith('/>') !== hn.endsWith('/>') || hn.includes('&')) { node.outerHTML = now; return; }
  if (hw !== hn) {
    const o = attrs(hw), n = attrs(hn);
    for (const k of Object.keys(o)) if (!(k in n)) node.removeAttribute(k);
    for (const [k, v] of Object.entries(n)) if (o[k] !== v) node.setAttribute(k, v);
  }
  if (hn.endsWith('/>')) return;
  const close = `</${tag}>`, iw = was.slice(hw.length, -close.length), inn = now.slice(hn.length, -close.length);
  if (iw === inn) return;
  const kw = kids(iw), kn = kids(inn);
  // Text, or text around elements: put it in whole.
  const bare = (s, k) => k.reduce((r, c) => r.replace(c, ''), s);
  if (!kn.length || kn.length !== kw.length || node.childElementCount !== kn.length || node.childNodes.length !== kn.length) {
    if (!kn.length && !inn.includes('&')) node.textContent = inn; else node.innerHTML = inn;
    return;
  }
  if (bare(inn, kn) !== bare(iw, kw)) { node.innerHTML = inn; return; }
  kn.forEach((c, i) => patch(node.children[i], kw[i], c));
}
/** Puts html into el, which shows was: only the parts that differ change when it can. */
export function refill(el, was, html) {
  if (was === html) return;
  const k = kids(html);
  if (was && k.length && k.join('') === html && kids(was).join('') === was && kids(was).length === k.length && el.childNodes.length === k.length) {
    const kw = kids(was);
    k.forEach((c, i) => patch(el.children[i], kw[i], c));
  } else el.innerHTML = html;
}
/** Fills the page's slots from a live update; slots whose drawing didn't change are left alone. */
export function paint(root, live) {
  const d = flightOf(live);
  for (const el of root.querySelectorAll('[data-tk]')) {
    const k = el.dataset.tk;
    if (k === 'ship3d') { ship3d(el, live); continue; }
    if (k === 'greset') { el.hidden = !d.g || !K.takes?.(RESET_PEAK); continue; }
    if (k === 'callouts') {
      const c = K.callouts, on = c.on(), st = !c.voice() ? S.noVoice : c.quiet() && on ? S.muted : on ? S.on : S.off;
      el.classList.toggle('on', on && !c.quiet() && c.voice());
      const t = el.querySelector('.st');
      if (t.textContent !== st) t.textContent = st;
      continue;
    }
    if (k === 'leave') { leaveKeys(el, leaving(d)); continue; }
    if (k === 'deckkeys') { swapDeck(el, deckOf(live)); continue; }
    if (k === 'pg') {
      const list = pages(live), i = list.findIndex(p => p.id === el.dataset.page);
      const t = `${i < 0 ? '—' : i + 1} / ${list.length}`;
      if (el.textContent !== t) el.innerHTML = `<b>${i < 0 ? '—' : i + 1}</b> / ${list.length}`;
      continue;
    }
    // Line breaks between tags in the templates count as text, and text makes patch() redraw the parent whole.
    const html = (PAINT[k]?.(d, live) ?? '').replace(/>\s+</g, '><'), was = last.get(el);
    if (was === html) continue;
    // The first drawing goes in whole; after that only what changed.
    refill(el, was || '', html);
    last.set(el, html);
  }
}
/** A tap on master caution or warning acknowledges what is lit now. */
export function acknowledge(live) { const a = live?.vehicle?.calm || live?.vehicle?.annunciators; acked = a ? ANN.map(k => a[k]).join() : ''; }

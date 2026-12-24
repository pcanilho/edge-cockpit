// The Verse page: the executive hangar cycle, your own timers, server status, and the
// commodity market where you are. Painted once a minute while it shows; prices and status
// come from the Rust side, which fetches them at most every 30 and 5 minutes.
import * as W from './lib/world.js';
import { h, esc, pressable, fill } from './controls.js';
import { shardName, placeName } from './lib/gamelog.js';
import { tr, trn, NUMS } from './lib/i18n.js';

let K; // app: game(), store, bridge, raise, tick, hhmm, current()
let market = null, marketErr = null, status = null, statusAt = 0, statusErr = false, loop = null;
let cm = { mode: 'here', side: 'buy', page: 0, sys: null, chip: null, letter: null, pick: null };
let dlg = null;
const MIN = 60_000;
const timers = () => K.store.get('world-timers', {});
const fmt = n => Math.round(n).toLocaleString(NUMS);
const $ = id => document.getElementById(id);
// Opening your inventory is what makes Game.log name the place you are at.
const INVENTORY = { label: 'Inventory', action: 'pc_pit_inventory', actionmap: 'player_choice', defaultKey: 'i', activation: '', press: 'tap', role: 'action', icon: 'crate' };
const invKey = (label, cls = '', off = false) => `<button class="wbtn inv ${cls}" data-inv="1" ${off ? 'disabled' : ''}><svg class="i" viewBox="0 0 24 24"><path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>${label}<small>${esc((K.keyHint(INVENTORY) || 'I').toUpperCase())}</small></button>`;

export function init(ctx) {
  K = ctx;
  dlg = h('<div class="wdlg" role="dialog" hidden><div class="wd-card"></div></div>');
  document.getElementById('stage').appendChild(dlg);
  dlg.addEventListener('pointerup', e => { if (e.target === dlg) closeDialog(); });
  armTimers();
}

// ---------- data ----------
async function loadMarket() {
  try { market = await K.bridge.worldPrices(); marketErr = null; } catch (e) { marketErr = String(e?.message || e); }
  paint();
}
async function loadStatus() {
  try { status = await K.bridge.worldStatus(); statusAt = Date.now(); statusErr = false; } catch { statusErr = true; }
  paint();
}
/** The page shows or hides: fetch while it shows, every 5 minutes (Rust keeps prices for 30). */
export function showing(on) {
  clearInterval(loop); loop = null;
  if (!on) { closeDialog(); return; }
  loadMarket(); loadStatus();
  loop = setInterval(() => { loadMarket(); loadStatus(); }, 5 * MIN);
}

// ---------- executive hangar ----------
function hangarSync() {
  const s = K.store.get('world-hangar', null), build = K.game().build?.branch || null;
  // Synced with the game closed: the first build seen after counts as the sync's.
  if (s && !s.build && build) { s.build = build; K.store.set('world-hangar', s); }
  return { s, ok: W.syncValid(s, build), build };
}
const lamps = (ls, cls = '') => `<div class="lamps ${cls}">${ls.map(l => `<i class="lamp ${l === 'g' ? 'g' : l === 'r' ? 'r' : ''}"></i>`).join('')}</div>`;
const ver = b => (b || '').replace(/^sc-alpha-/, '');

function paintHangar(el, now) {
  const { s, ok, build } = hangarSync();
  const hhmm = K.hhmm;
  let body;
  if (!ok) {
    const why = s ? `<span class="src warn"><i></i>${tr('wd.xh.updated', { build: esc(ver(build)) })}</span><span class="note warn">${tr('wd.xh.patches')}</span>`
      : `<span class="src dim"><i></i>${tr('wd.xh.notSynced')}</span><span class="note">${tr('wd.xh.tapSync')}</span>`;
    body = `${lamps(Array(5).fill('q'), 'unk')}<div class="state unk">${tr('wd.xh.notSynced')}</div><div class="xsub unk">${tr('wd.xh.timesAfter')}</div>
      <div class="cycle"><div class="bar unk"><span class="c"></span><span class="o"></span><span class="z"></span></div>${ticks()}
      <div class="rows"><div><small>${tr('wd.xh.nextOpening')}</small><b>—</b><p>${tr('wd.xh.syncToSee')}</p></div><div><small>${tr('wd.xh.afterThat')}</small><b>—</b><p>${tr('wd.xh.syncToSee')}</p></div></div></div>
      <div class="foot">${why}<span class="sp"></span></div>`;
  } else {
    const x = W.hangarAt(s.start, now);
    const state = tr(`wd.xh.phase.${x.phase}`);
    const sub = x.phase === 'open' ? tr('wd.xh.closesAt', { at: hhmm(x.ends), in: W.inMinutes(x.ends - now) })
      : x.phase === 'charging' ? tr('wd.xh.opensAt', { at: hhmm(x.ends), in: W.inMinutes(x.ends - now) })
        : tr('wd.xh.chargingAgain', { at: hhmm(x.ends) });
    const win = ([a, b], note) => `<div><small>${note[0]}</small><b>${hhmm(a)} – ${hhmm(b)}</b><p>${note[1]}</p></div>`;
    body = `<span class="t">${tr('wd.xh.nextLight', { at: hhmm(x.changes) })}</span>${lamps(x.lights)}<div class="state ${x.phase}">${state}</div><div class="xsub">${sub}</div>
      <div class="cycle"><div class="bar"><span class="c"></span><span class="o"></span><span class="z"></span><i class="now" style="left:calc(${(x.progress * 100).toFixed(1)}% - 1px)"></i></div>${ticks()}
      <div class="rows">${win(x.windows[0], [x.phase === 'charging' ? tr('wd.xh.opens') : tr('wd.xh.nextOpening'), tr('wd.xh.allGreen')])}${win(x.windows[1], [tr('wd.xh.afterThat'), tr('wd.xh.sameCycle')])}</div></div>
      <div class="foot"><span class="src"><i></i>${tr('wd.xh.syncedBy', { at: hhmm(s.at) })}</span><span class="note">${s.build ? tr('wd.xh.sameBuild', { build: esc(ver(s.build)) }) : tr('wd.xh.syncedClosed')}</span><span class="sp"></span></div>`;
  }
  if (!fill(el, `<small class="h">${tr('wd.xh.title')}</small>${body}`)) return;
  const key = h(`<div class="well key wsync"><div class="cap"><span class="led"></span><span class="lg">${tr('wd.xh.sync')}</span></div></div>`);
  pressable(key, { up: () => { K.tick('tap'); syncDialog(); } });
  el.querySelector('.foot').appendChild(key);
}
const ticks = () => `<div class="ticks"><span style="left:0">${tr('wd.xh.tick.charging')}</span><span style="left:65%">${tr('wd.xh.tick.open')}</span><span style="right:0">${tr('wd.xh.tick.reset')}</span></div>`;

function syncDialog() {
  const opts = W.LIGHT_STATES.map(s => `<button class="ls" data-s="${s.id}">${lamps(s.lights)}<span>${s.phase === 'charging' ? tr('wd.xh.greenRed', { g: s.lights.filter(l => l === 'g').length, r: s.lights.filter(l => l === 'r').length }) : s.phase === 'open' ? tr('wd.xh.green', { g: s.lights.filter(l => l === 'g').length }) : tr('wd.xh.allDark')}</span></button>`).join('');
  openDialog(`<small>${tr('wd.xh.dlgTitle')}</small><h3>${tr('wd.xh.dlgAsk')}</h3>
    <p class="wd-p">${tr('wd.xh.dlgNote')}</p>
    <div class="ls-grid">${opts}</div><div class="upd-btns"><button class="later" data-x="close">${tr('keyboard.cancel')}</button></div>`, b => {
    if (b.dataset.s) { const s = W.syncAt(b.dataset.s, Date.now()); K.store.set('world-hangar', { ...s, build: K.game().build?.branch || null }); closeDialog(); paint(); }
  });
}

// ---------- your timers ----------
function paintTimers(el, now) {
  const runs = timers();
  const keys = [];
  for (const def of W.TIMERS) {
    const run = runs[def.id], st = W.timerAt(def, run, now);
    let v, s;
    if (!st.running) { v = def.id === 'own' ? tr('wd.tm.tapSet') : tr('wd.tm.tapStart'); s = def.note; }
    else if (def.cycle) { v = st.open ? tr('wd.tm.openNow') : tr('wd.tm.opensIn', { in: W.inMinutes(st.left) }); s = st.open ? tr('wd.tm.closesAt', { at: K.hhmm(st.next) }) : tr('wd.tm.opensAt', { at: K.hhmm(st.next) }); }
    else { v = tr('wd.tm.left', { in: W.inMinutes(st.left) }); s = tr('wd.tm.readyAt', { at: K.hhmm(st.next), mins: run.mins }); }
    keys.push(`<div class="well tmr ${st.running ? 'run' : ''} ${st.open ? 'open' : ''}"><div class="cap"><span class="led"></span><span class="lg">${esc(def.name)}</span>
      <span class="v ${st.running ? '' : 'idle'}">${esc(v)}</span><span class="s">${esc(s)}</span>${st.running ? `<span class="prog"><i style="width:${Math.round(st.progress * 100)}%"></i></span>` : ''}</div></div>`);
  }
  if (!fill(el, `<small class="h">${tr('wd.tm.title')}</small><div class="tm">${keys.join('')}</div>`)) return;
  el.querySelectorAll('.tmr').forEach((key, i) => pressable(key, { up: () => { K.tick('tap'); timerTap(W.TIMERS[i], key.classList.contains('run')); } }));
}
function setTimer(id, run) {
  const all = timers();
  if (run) all[id] = run; else delete all[id];
  K.store.set('world-timers', all);
  armTimers(); paint();
}
function timerTap(def, running) {
  const start = mins => setTimer(def.id, { started: Date.now(), mins, shard: K.game().shard || null });
  if (!running && def.id !== 'own') return start(def.mins);
  const durations = def.id === 'own' ? `<div class="ls-grid mins">${W.OWN_MINUTES.map(m => `<button class="ls" data-m="${m}"><span>${m < 60 ? tr('world.min', { n: m }) : tr('world.h', { h: m / 60 })}</span></button>`).join('')}</div>` : '';
  openDialog(`<small>${tr('wd.tm.title')}</small><h3>${esc(def.name)}</h3>${def.id === 'own' ? `<p class="wd-p">${tr('wd.tm.chimes')}</p>` : ''}${durations}
    <div class="upd-btns">${running ? `<button class="later" data-x="stop">${tr('wd.tm.stop')}</button>` : ''}<button class="later" data-x="close">${tr('keyboard.cancel')}</button>${running && def.id !== 'own' ? `<button class="go" data-x="restart">${tr('wd.tm.restart')}</button>` : ''}</div>`, b => {
    if (b.dataset.m) start(Number(b.dataset.m));
    else if (b.dataset.x === 'stop') setTimer(def.id, null);
    else if (b.dataset.x === 'restart') start(def.mins);
    closeDialog();
  });
}
// One wake-up per running timer, at its end, for the chime. Nothing ticks in between.
let timeouts = [];
function armTimers() {
  timeouts.forEach(clearTimeout); timeouts = [];
  const runs = timers(), now = Date.now();
  for (const def of W.TIMERS) {
    const run = runs[def.id];
    if (!run) continue;
    // The vault door is one server's: a new server ends it.
    const shard = K.game().shard;
    if (def.cycle && run.shard && shard && shard !== run.shard) { setTimer(def.id, null); return; }
    const st = W.timerAt(def, run, now);
    if (!st.running) { if (st.done) setTimer(def.id, null); continue; }
    timeouts.push(setTimeout(() => {
      K.raise({ text: def.cycle ? tr('wd.tm.vaultOpening') : tr('wd.tm.ready', { name: def.id === 'own' ? tr('wd.tm.yours') : def.name }), tone: 'good' });
      if (!def.cycle) setTimer(def.id, null); else armTimers();
      paint();
    }, Math.min(st.next - now + 50, 2 ** 31 - 1)));
  }
}

// ---------- servers ----------
// The status page's words (cState): operational, disrupted, down, maintenance.
const STATUS = { operational: tr('wd.sv.operational'), ok: tr('wd.sv.operational'), disrupted: tr('wd.sv.disrupted'), degraded: tr('wd.sv.degraded'), down: tr('wd.sv.down'), maintenance: tr('wd.sv.maintenance'), notice: tr('wd.sv.notice') };
function paintServers(el) {
  const fresh = status && Date.now() - statusAt < 15 * MIN;
  const rows = (status?.services?.length ? status.services : [{ name: 'Platform' }, { name: 'Persistent Universe' }, { name: 'Arena Commander' }])
    .map(s => `<li>${esc(s.name)}<span class="${fresh ? esc(s.status) : 'unk'}"><i></i>${fresh ? esc(STATUS[s.status] || s.status) : tr('wd.sv.notChecked')}</span></li>`).join('');
  const g = K.game(), sh = shardName(g.shard);
  const me = sh ? `<b>${esc([sh.region, sh.n && tr('wd.sv.shard', { n: sh.n })].filter(Boolean).join(' · '))}</b><p>${g.lag ? tr('wd.sv.lag', { s: Math.round(g.lag.len || 0) }) : tr('wd.sv.noLag')}</p>` : `<b class="none">${tr('wd.sv.notJoined')}</b><p>${tr('wd.sv.whenJoin')}</p>`;
  fill(el, `<small class="h">${tr('wd.sv.title')}</small><ul>${rows}</ul><div class="me"><small>${tr('wd.sv.yours')}</small>${me}</div>
    <div class="chk">${fresh ? tr('wd.sv.checked', { at: K.hhmm(statusAt) }) : statusAt ? tr('wd.sv.offline', { at: K.hhmm(statusAt) }) : statusErr ? tr('wd.sv.unreachable') : tr('wd.sv.checking')}</div>`);
}

// ---------- commodities ----------
function where() {
  const g = K.game(), loc = K.location();
  const i = market ? W.placeFor(market, loc.id, loc.sys || g.system) : -1;
  return { i, loc, sys: i >= 0 ? market.places[i].system : W.SYSTEMS.includes(g.system) ? g.system : null };
}
const seg = (items, cur, attr) => `<span class="seg">${items.map(([v, l]) => `<button data-${attr}="${v}" class="${v === cur ? 'cur' : ''}">${l}</button>`).join('')}</span>`;

/** Writes the market's markup into head, body and foot ({ innerHTML } each); paint() shows it. */
function paintMarket(head, body, foot, now) {
  const w = where();
  const sys = cm.mode === 'find' || cm.mode === 'ship' ? (cm.sys || w.sys || 'Stanton') : w.sys;
  const src = !market ? `<b>${marketErr ? tr('wd.cm.noPrices') : tr('wd.cm.fromUex')}</b>${marketErr ? tr('wd.cm.noUex') : tr('wd.cm.loading')}`
    : market.offline ? `<b>${tr('wd.cm.offline')}</b>${tr('wd.cm.savedAt', { at: K.hhmm(market.fetched), ago: W.inMinutes(now - market.fetched) })}`
      : `<b>${tr('wd.cm.fromUex')}</b>${tr('wd.cm.fetched', { at: K.hhmm(market.fetched) })}`;
  head.innerHTML = seg([['here', tr('wd.cm.here')], ['nearby', tr('wd.cm.nearby')], ['find', tr('wd.cm.find')], ['ship', tr('wd.ys.mode')]], cm.mode, 'mode')
    + (cm.mode === 'find' || cm.mode === 'ship' ? seg(W.SYSTEMS.map(s => [s, s]), sys, 'sys') : seg([['buy', tr('wd.cm.buyHere')], ['sell', tr('wd.cm.sellHere')]], cm.side, 'side'))
    + `<div class="upd">${src}</div>`;
  foot.innerHTML = '';
  if (!market) { body.innerHTML = `<div class="cm-off"><b>${marketErr ? tr('wd.cm.noPricesYet') : tr('wd.cm.loadingPrices')}</b><p>${marketErr ? tr('wd.cm.uexDown') : tr('wd.cm.byPlayers')}</p></div>`; return; }
  if (cm.mode === 'find') return paintFind(body, foot, sys, now);
  if (cm.mode === 'ship') return paintShip(body, foot, sys, now);
  const unknown = w.i < 0;
  if (unknown && w.loc.id) {
    body.innerHTML = `<div class="cm-off"><b>${tr('wd.cm.noTerminal', { place: esc(placeName(w.loc.id)) })}</b><p>${tr('wd.cm.noTerminalNote')}</p></div>`;
    return;
  }
  const sysHere = W.SYSTEMS.includes(K.game().system) ? K.game().system : 'Stanton';
  const at = unknown ? [] : cm.mode === 'nearby' ? W.nearby(market, w.i) : [w.i];
  const p = unknown ? { system: sysHere, name: '' } : market.places[w.i];
  const rows = unknown ? W.routes(market, sysHere) : W.tradeRows(market, at, cm.side, p.system);
  const pages = Math.max(1, Math.ceil(rows.length / W.ROWS));
  cm.page = Math.min(cm.page, pages - 1);
  const shown = rows.slice(cm.page * W.ROWS, (cm.page + 1) * W.ROWS);
  const place = j => esc(market.places[j].name);
  const cell = (x, withPlace, l) => {
    if (!x) return `<td class="none" data-l="${esc(l)}"><b>—</b><p>${tr('wd.cm.noReport')}</p></td>`;
    const a = W.age(x.at, now), stock = W.stockText(x);
    return `<td class="${a.old ? 'old' : ''}" data-l="${esc(l)}"><b>${fmt(x.price)} <span class="age">· ${a.text}</span></b><p>${[withPlace && place(x.place), stock && `<span class="stk ${stock.low ? 'low' : ''}">${stock.text}</span>`].filter(Boolean).join(' · ')}</p></td>`;
  };
  const near = cm.mode === 'nearby' || unknown;
  const hereLabel = unknown ? tr('wd.cm.cheapestIn', { sys: p.system }) : cm.side === 'buy' ? (near ? tr('wd.cm.cheapestNearby') : tr('wd.cm.buyHere')) : (near ? tr('wd.cm.bestNearby') : tr('wd.cm.sellHere'));
  const otherLabel = unknown ? tr('wd.cm.bestSellIn', { sys: p.system }) : cm.side === 'buy' ? tr('wd.cm.bestSellIn', { sys: p.system }) : tr('wd.cm.cheapestBuyIn', { sys: p.system });
  const body0 = shown.map(r => `<tr data-c="${esc(r.name)}"><td class="n">${esc(r.name)}</td>${cell(r.here, near, hereLabel)}${cell(r.other, true, otherLabel)}<td class="r p ${r.profit < 0 ? 'neg' : ''}">${r.profit === null ? '—' : (r.profit > 0 ? '+' : '') + fmt(r.profit)}</td></tr>`).join('');
  const what = near ? tr('wd.cm.around', { place: esc(p.planet || p.name) }) : '';
  const since = w.loc.at ? (w.loc.moved ? tr('wd.cm.seenAt', { at: K.hhmm(w.loc.at) }) : tr('wd.cm.fromLogAt', { at: K.hhmm(w.loc.at) })) : '';
  const seated = K.game().seated;
  const strip = unknown ? `<div class="cm-at unknown"><svg class="i pin" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg><b>${tr('wd.cm.unknown')}</b><span>${seated ? tr('wd.cm.stepOut') : tr('wd.cm.locateNote')}</span>${invKey(tr('wd.cm.locate'), 'small', seated)}</div>`
    : null;
  body.innerHTML = (strip ? strip + `<div class="cm-sub">${tr('wd.cm.bestTrades', { sys: esc(p.system) })}</div>` : `<div class="cm-at ${w.loc.moved ? 'moved' : ''}"><b>${near ? tr('wd.cm.places', { n: at.length, what }) : esc(p.name)}</b><span>${near ? esc(p.system) : esc([p.moon, p.planet, p.system].filter(Boolean).join(' · '))}${since}</span>${w.loc.moved ? `<em>${tr('wd.cm.travelled')}</em>${invKey(tr('wd.cm.locate'), 'small', K.game().seated)}` : ''}</div>`)
    + (rows.length ? `<table class="${unknown ? 'short' : ''}"><thead><tr><th class="c1">${tr('wd.cm.commodity')}</th><th class="c2">${hereLabel}</th><th class="c3">${otherLabel}</th><th class="r">${tr('wd.cm.profit')}</th></tr></thead><tbody>${body0}</tbody></table>`
      : `<div class="cm-off in"><b>${tr(`wd.cm.nothing.${cm.side}`)}</b><p>${tr('wd.cm.tryOther', { other: cm.side === 'buy' ? tr('wd.cm.sellHere') : tr('wd.cm.buyHere') })}</p></div>`);
  foot.innerHTML = `<div class="lab">${tr('wd.cm.lab')}<br>${tr('wd.cm.labOld')} ${tr('wd.cm.labTap')}</div>${pages > 1 ? pager(pages) : ''}`;
}
const pager = pages => `<div class="pager wpg"><button class="pg" data-pg="-1" aria-label="${tr('wd.prev')}">‹</button><span><b>${cm.page + 1}</b> / ${pages}</span><button class="pg" data-pg="1" aria-label="${tr('wd.next')}">›</button></div>`;

// Your ship: runs sized to the ship you fly, what your balance buys (from the game link) and the stock.
function paintShip(body, foot, sys, now) {
  const ship = K.ship?.() || null, hold = W.holdOf(market, ship), balance = K.balance?.() ?? null;
  const off = (b, p) => { body.innerHTML = `<div class="cm-off"><b>${b}</b><p>${p}</p></div>`; };
  if (!ship) return off(tr('wd.ys.noShip'), tr('wd.ys.noShipNote'));
  if (hold === null) return off(tr('wd.ys.noHold', { ship: esc(ship) }), tr('wd.ys.noHoldNote'));
  if (hold === 0) return off(tr('wd.ys.zeroHold', { ship: esc(ship) }), tr('wd.ys.zeroHoldNote'));
  const rows = W.shipRoutes(market, sys, hold, balance);
  const pages = Math.max(1, Math.ceil(rows.length / W.ROWS));
  cm.page = Math.min(cm.page, pages - 1);
  const shown = rows.slice(cm.page * W.ROWS, (cm.page + 1) * W.ROWS);
  const cell = (x, l) => {
    const a = W.age(x.at, now);
    return `<td class="${a.old ? 'old' : ''}" data-l="${esc(l)}"><b>${fmt(x.price)} <span class="age">· ${a.text}</span></b><p>${esc(market.places[x.place].name)}</p></td>`;
  };
  const why = r => r.limit === 'hold' ? tr('wd.ys.fullHold') : r.limit === 'balance' ? tr('wd.ys.balanceBuys', { load: fmt(r.load), hold: fmt(hold) }) : tr('world.scuInStock', { n: fmt(r.load) });
  const buyAt = tr('wd.ys.buyAt'), sellAt = tr('wd.ys.sellAt'), load = tr('wd.ys.load');
  const row = r => `<tr data-c="${esc(r.name)}"><td class="n">${esc(r.name)}</td>${cell(r.buy, buyAt)}${cell(r.sell, sellAt)}<td class="ld" data-l="${esc(load)}"><b>${tr('wd.ys.scu', { n: fmt(r.load) })}</b><p>${why(r)}</p></td><td class="r p">+${fmt(r.run)}</td></tr>`;
  const bal = balance == null ? tr('wd.ys.noBalance') : tr('wd.ys.balance', { n: fmt(balance) });
  body.innerHTML = `<div class="cm-at"><b>${esc(ship)}</b><span>${tr('wd.ys.line', { hold: fmt(hold), bal, sys: esc(sys) })}</span></div>`
    + (rows.length ? `<table class="ys"><thead><tr><th class="c1">${tr('wd.cm.commodity')}</th><th class="c2">${buyAt}</th><th class="c3">${sellAt}</th><th class="c4">${load}</th><th class="r">${tr('wd.ys.profit')}</th></tr></thead><tbody>${shown.map(row).join('')}</tbody></table>`
      : `<div class="cm-off in"><b>${tr('wd.ys.noRun', { sys: esc(sys) })}</b><p>${balance === 0 ? tr('wd.ys.broke') : tr('wd.ys.noPays')}</p></div>`);
  foot.innerHTML = `<div class="lab">${tr('wd.ys.lab')}<br>${tr('wd.ys.lab2')} ${tr('wd.cm.labTap')}</div>${pages > 1 ? pager(pages) : ''}`;
}

function paintFind(body, foot, sys, now) {
  if (cm.pick) {
    const t = W.whereTo(market, cm.pick, sys);
    const list = (xs, empty) => xs.length ? xs.map(x => {
      const p = market.places[x.place], a = W.age(x.at, now);
      return `<li class="${a.old ? 'old' : ''}"><b>${fmt(x.price)}</b><span>${esc(p.name)}<small>${esc([p.moon, p.planet].filter(Boolean).join(' · ') || p.system)} · ${a.text}</small></span></li>`;
    }).join('') : `<li class="empty">${empty}</li>`;
    body.innerHTML = `<div class="cm-at"><b>${esc(cm.pick)}</b><span>${esc(sys)} · ${esc(market.kinds?.[cm.pick] || '')}</span></div>
      <div class="wt"><div><small>${tr('wd.cm.cheapestToBuy')}</small><ol>${list(t.buy, tr('wd.cm.nobodySells'))}</ol></div><div><small>${tr('wd.cm.bestToSell')}</small><ol>${list(t.sell, tr('wd.cm.nobodyBuys'))}</ol></div></div>`;
    foot.innerHTML = `<div class="lab">${tr('wd.cm.lab')}<br>${tr('wd.cm.labOld')}</div><button class="wbtn" data-chart="1">${tr('wd.cm.showOnChart')}</button><button class="wbtn" data-back="1">${tr('wd.cm.allCommodities')}</button>`;
    return;
  }
  const names = W.findList(market, sys, { chip: cm.chip, letter: cm.letter });
  const have = new Set(W.letters(market, sys, cm.chip));
  const per = 20, pages = Math.max(1, Math.ceil(names.length / per));
  cm.page = Math.min(cm.page, pages - 1);
  body.innerHTML = `<div class="chips">${[['', tr('wd.cm.all')], ...W.KIND_CHIPS.map(([c]) => [c, tr(`wd.chip.${c}`)])].map(([v, l]) => `<button data-chip="${v}" class="${(cm.chip || '') === v ? 'cur' : ''}">${l}</button>`).join('')}</div>
    <div class="az">${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(l => `<button data-l="${esc(l)}" class="${cm.letter === l ? 'cur' : ''}" ${have.has(l) ? '' : 'disabled'}>${l}</button>`).join('')}</div>
    <div class="names">${names.slice(cm.page * per, (cm.page + 1) * per).map(n => `<button data-c="${esc(n)}">${esc(n)}</button>`).join('') || `<p class="empty">${tr('wd.cm.nothingInSystem')}</p>`}</div>`;
  foot.innerHTML = `<div class="lab">${trn('wd.cm.count', names.length, { sys: esc(sys) })}<br>${tr('wd.cm.pickKind')}</div>${pages > 1 ? pager(pages) : ''}`;
}

function marketTap(e) {
  const b = e.target.closest('button, tr[data-c]');
  if (!b || b.disabled) return;
  K.tick('tap');
  const d = b.dataset;
  if (d.mode) { cm = { ...cm, mode: d.mode, page: 0, pick: null }; }
  else if (d.side) { cm = { ...cm, side: d.side, page: 0 }; }
  else if (d.sys) { cm = { ...cm, sys: d.sys, page: 0, pick: null, letter: null }; }
  else if (d.pg) { cm.page = Math.max(0, cm.page + Number(d.pg)); }
  else if (d.chip !== undefined) { cm = { ...cm, chip: d.chip || null, letter: null, page: 0 }; }
  else if (d.l) { cm = { ...cm, letter: cm.letter === d.l ? null : d.l, page: 0 }; }
  else if (d.back) { cm.pick = null; }
  else if (d.chart) { K.showOnChart?.(cm.pick); return; }
  else if (d.inv) { locate(b); return; }
  else if (d.c) { if (cm.mode !== 'find') cm = { ...cm, mode: 'find', sys: cm.mode === 'ship' ? cm.sys || where().sys : where().sys }; cm.pick = d.c; }
  else return;
  paint();
}

// Locate: open the inventory, and close it again once Game.log has named the place. In a seat the
// same key toggles thrusters, so it only goes on foot; if no line comes, the second press never goes.
let locating = null;
async function locate(node) {
  const g = K.game();
  if (g.seated || g.menu || locating) return;
  const was = K.location().at;
  if (!(await K.fire(INVENTORY, node))) return;
  locating = { was, until: setTimeout(() => { locating = null; }, 4000) };
}
function located() {
  if (!locating || K.location().at === locating.was) return;
  clearTimeout(locating.until); locating = null;
  setTimeout(() => K.fire(INVENTORY), 400);
}

// ---------- dialog ----------
let onPick = null;
function openDialog(html, pick) {
  dlg.querySelector('.wd-card').innerHTML = html;
  onPick = pick; dlg.hidden = false;
}
function closeDialog() { if (dlg) dlg.hidden = true; onPick = null; }

// ---------- painting ----------
let bound = false;
export function paint() {
  if (!K || K.current() !== 'world' || !$('wd-xh')) return;
  if (!bound) {
    bound = true;
    for (const id of ['wd-cmhead', 'wd-cm', 'wd-cmfoot']) $(id).addEventListener('pointerup', marketTap);
    dlg.addEventListener('pointerup', e => {
      const b = e.target.closest('button');
      if (!b) return;
      K.tick('tap');
      if (b.dataset.x === 'close') closeDialog(); else onPick?.(b);
    });
  }
  const now = Date.now();
  paintHangar($('wd-xh'), now);
  paintTimers($('wd-tm'), now);
  paintServers($('wd-sv'));
  const parts = ['wd-cmhead', 'wd-cm', 'wd-cmfoot'], html = parts.map(() => ({ innerHTML: '' }));
  paintMarket(...html, now);
  parts.forEach((id, i) => fill($(id), html[i].innerHTML));
  K.painted?.([$('wd-xh'), $('wd-cm'), $('wd-cmhead'), $('wd-cmfoot')]);
}
/** After new Game.log lines: a new server ends the vault timer, a new place changes Here. */
export function onLog() { if (K) { located(); armTimers(); paint(); } }

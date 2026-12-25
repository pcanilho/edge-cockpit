// The welcome screen: where the console runs, which ship pages to start with, how to let the
// game share its state (telemetry), and where to make it yours, with a phone or tablet paired on the spot. New installs see it on every start
// until "Don't show this again"; Settings › General opens it any time. It is loaded only when it
// shows and taken out of the page when it closes: no timers or animation while it's away.
// Nothing changes until Done; Skip changes nothing.
import { tr } from './lib/i18n.js';

let ctx = null, root = null, state = null, qrTimer = 0, teleSeen = '';
const STEPS = 4;

const EDGE = d => d.width === 2560 && d.height === 720;
const SHIP_ICONS = { 'light-fighter': 'crosshair', 'heavy-fighter': 'crosshair', 'multi-crew': 'person', mining: 'pickaxe', salvage: 'claw', cargo: 'crate', medical: 'medical', ground: 'gear', flight: 'ship', mfd: 'gauge' };

/**
 * Opens the welcome screen. c: { parent, esc, icon, pressable, tick, toast, store, swipe, shipPages, pageName, ownPages,
 * displays, setDisplay, phonesView, phonesEnable, tele() -> { set, cls, chip, note }, teleOn(), apply({ kind, pages }), closed() }.
 */
export async function open(c) {
  if (root) return;
  ctx = c;
  const d = await c.displays().catch(() => null);
  const v = await c.phonesView().catch(() => null);
  const edge = d?.list?.find(EDGE);
  const shown = c.shipPages();
  c.store.set('phonesOnlyAsked', true);
  // Settings may have changed it since the welcome screen last asked.
  const kept = d?.phones_only ? 'phone' : c.store.get('screenKind', null);
  state = {
    step: 1, d, v,
    kind: kept === 'edge' || kept === 'monitor' || (kept === 'phone' && d?.phones_only !== false) ? kept : edge || !d?.list?.length ? 'edge' : 'monitor',
    edgeFound: !!edge,
    extra: !!v?.enabled,
    mode: shown.length === c.swipe.length ? 'every' : shown.length ? 'pick' : 'blank',
    picked: new Set(shown.length ? shown : c.swipe),
    hide: c.store.get('welcome', true) === false,
  };
  root = document.createElement('div');
  root.className = 'wc';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-labelledby', 'wc-title');
  c.parent.appendChild(root);
  paint();
}

function close(done) {
  clearInterval(qrTimer); qrTimer = 0;
  root?.remove(); root = null;
  const s = state; state = null;
  if (done) ctx.apply({ kind: s.kind, phonesOnly: s.d?.phones_only, pages: s.mode === 'every' ? ctx.swipe : s.mode === 'pick' ? ctx.swipe.filter(p => s.picked.has(p)) : [] });
  ctx.closed();
}

function go(step) {
  const s = state;
  if (s.step === 1 && step === 2) {
    ctx.store.set('screenKind', s.kind);
    // The switch is what you asked for: Devices turn on or off to match when you go on.
    if (s.kind === 'phone') s.extra = true;
    if (s.extra !== !!s.v?.enabled) {
      ctx.phonesEnable(s.extra).then(() => ctx.phonesView()).then(v => { if (state) { state.v = v; if (state.step === 4) paint(); } }).catch(() => {});
    }
    // The Edge: let the console find its touchscreen again, if it was sent elsewhere.
    if (s.kind === 'edge' && s.edgeFound && s.d?.picked && !EDGE(s.d.list.find(x => x.id === s.d.picked) || {})) ctx.setDisplay(null);
  }
  if (s.step === 2 && step > 2 && s.mode === 'pick' && !s.picked.size) { ctx.tick('arm'); ctx.toast(tr('welcome.pickOne')); return; }
  ctx.tick('page');
  s.step = step;
  paint();
}

function paint() {
  const s = state, { esc, icon } = ctx;
  clearInterval(qrTimer); qrTimer = 0;
  const head = t => `<div class="wc-head"><h3 id="wc-title"><small>${esc(tr('welcome.eyebrow', { n: s.step, total: STEPS }))}</small>${esc(t)}</h3><div class="wc-prog">${[1, 2, 3, 4].map(i => `<i class="${i <= s.step ? 'on' : ''}"></i>`).join('')}</div></div>`;
  const radio = '<span class="wc-radio"></span>';
  let body = '';
  if (s.step === 1) {
    const disp = s.kind === 'monitor' && s.d?.list?.length > 1
      ? `<span class="wc-disps">${s.d.list.map(x => `<button data-disp="${esc(x.id)}" class="${(s.d.picked ?? s.d.current) === x.id ? 'cur' : ''}">${esc(x.name)}</button>`).join('')}</span>` : '';
    const tile = (k, pic, b, p, extra = '') => `<div class="wc-tile${s.kind === k ? ' cur' : ''}" data-kind="${k}" role="button">${radio}${extra}<span class="wc-pic">${pic}</span><b>${esc(b)}</b>${k === 'monitor' && disp ? disp : `<p>${esc(p)}</p>`}</div>`;
    body = `${head(tr('welcome.where'))}<div class="wc-body wc-s1">
      ${tile('edge', '<span class="wc-scr edge"><i></i><i></i><i></i><i></i><i></i></span>', tr('welcome.edge'), tr('welcome.edgeNote'), s.edgeFound ? `<span class="wc-badge"><i></i>${esc(tr('welcome.found'))}</span>` : '')}
      ${tile('monitor', '<span class="wc-scr mon"><i></i><i></i><i></i><i></i></span>', tr('welcome.monitor'), tr('welcome.monitorNote'))}
      ${tile('phone', '<span class="wc-scr ph"><i></i><i></i></span>', tr('welcome.phone'), tr('welcome.phoneNote'))}
      <div class="wc-extra">${icon('phone', 40)}<span class="wc-txt"><b>${esc(tr('welcome.extra'))}</b><p>${esc(tr('welcome.extraNote'))}</p></span>
        <button class="wc-sw${s.extra || s.kind === 'phone' ? ' on' : ''}" data-a="extra">${esc(tr('welcome.addOne'))}<span></span></button></div>
    </div>`;
  } else if (s.step === 2) {
    const row = (k, b, p) => `<button class="wc-row${s.mode === k ? ' cur' : ''}" data-mode="${k}">${radio}<span class="wc-txt"><b>${esc(b)}</b><p>${esc(p)}</p></span></button>`;
    const lit = id => (s.mode === 'every' || (s.mode === 'pick' && s.picked.has(id)));
    const n = s.mode === 'every' ? ctx.swipe.length : s.mode === 'pick' ? s.picked.size : 0;
    body = `${head(tr('welcome.pages'))}<div class="wc-body wc-s2"><div class="wc-col">
      ${row('every', tr('welcome.every'), tr('welcome.everyNote'))}${row('pick', tr('welcome.pick'), tr('welcome.pickNote'))}${row('blank', tr('welcome.blank'), tr('welcome.blankNote'))}</div>
      <div class="wc-panel${s.mode === 'blank' ? ' dim' : ''}"><h4>${esc(tr('welcome.tapFly'))}<span>${esc(tr('welcome.chosen', { n, total: ctx.swipe.length }))}</span></h4>
        <div class="wc-chips">${ctx.swipe.map(id => `<button class="wc-chip${lit(id) ? ' on' : ''}" data-page="${id}">${icon(SHIP_ICONS[id] || 'ship', 34)}<span>${esc(ctx.pageName(id))}</span></button>`).join('')}</div>
        <p class="wc-fine">${esc(s.mode === 'blank' ? tr('welcome.blankPanel') : tr('welcome.always'))}</p></div>
    </div>`;
  } else if (s.step === 3) {
    const t = ctx.tele();
    teleSeen = JSON.stringify(t);
    const step = (n, b, p, btn = '') => `<div class="wc-step"><span class="wc-n${n === 1 && t.set ? ' done' : ''}">${n}</span><span class="wc-txt"><b>${esc(b)}</b><p>${esc(p)}</p></span>${btn}</div>`;
    const on = t.set ? `<span class="wc-on">${esc(tr('common.on'))}</span>` : `<button class="wc-btn" data-a="tele">${esc(tr('settings.link.turnOn'))}</button>`;
    body = `${head(tr('welcome.tele'))}<div class="wc-body wc-s3t"><div class="wc-steps">
      ${step(1, tr('settings.link.turnOn'), tr('welcome.teleOnNote'), on)}${step(2, tr('welcome.teleRestart'), tr('welcome.teleRestartNote'))}${step(3, tr('welcome.teleSpawn'), tr('welcome.teleSpawnNote'))}</div>
      <div class="wc-link"><small>${esc(tr('settings.tab.link'))}</small><span class="chip ${t.cls}"><i></i><span>${esc(t.chip)}</span></span><b>${esc(t.note)}</b><p>${esc(tr('welcome.teleWhy'))}</p></div></div>`;
  } else {
    const v = s.v;
    const dev = v?.enabled
      ? `<span class="wc-qr">${v.qr || ''}</span><span class="wc-txt"><small>${esc(tr('welcome.devAdd'))}</small><b>${esc(v.qr ? tr('welcome.devScan') : tr('phones.noNetwork'))}</b><p>${esc(tr('welcome.devNote'))}</p><span class="wc-code">${v.code ? esc(`${v.code.slice(0, 3)} ${v.code.slice(3)}`) : '––– –––'}</span></span>`
      : `<span class="wc-qr off">${icon('phone', 72)}</span><span class="wc-txt"><small>${esc(tr('welcome.devAdd'))}</small><b>${esc(tr('welcome.extra'))}</b><p>${esc(tr('welcome.devOffNote'))}</p><button class="wc-btn" data-a="devices">${esc(tr('welcome.devTurnOn'))}</button></span>`;
    const tip = (ic, b, p) => `<div class="wc-tip"><span class="wc-ic">${ic}</span><span class="wc-txt"><b>${esc(b)}</b><p>${esc(p)}</p></span></div>`;
    body = `${head(tr('welcome.yours'))}<div class="wc-body wc-s3"><div class="wc-dev">${dev}</div><div class="wc-tips">
      ${tip(icon('hand', 34), tr('welcome.key'), tr('welcome.keyNote'))}${tip('<span class="wc-plus">+</span>', tr('welcome.build'), tr('welcome.buildNote'))}${tip(icon('bulb', 34), tr('welcome.screen'), tr('welcome.screenNote'))}</div></div>`;
    // The pairing code changes every two minutes: keep it current while it shows.
    if (v?.enabled) qrTimer = setInterval(() => ctx.phonesView().then(nv => { if (state?.step === 4 && nv && (nv.code !== state.v?.code || nv.qr !== state.v?.qr)) { state.v = nv; paint(); } }).catch(() => {}), 5000);
  }
  const foot = `<div class="wc-foot"><button class="wc-dont${s.hide ? ' on' : ''}" data-a="dont"><i></i>${esc(tr('welcome.dontShow'))}</button>
    ${s.step < STEPS ? `<button class="ghost" data-a="skip">${esc(tr('welcome.skip'))}</button>` : ''}${s.step > 1 ? `<button data-a="back">${esc(tr('welcome.back'))}</button>` : ''}
    <button class="go" data-a="next">${esc(s.step < STEPS ? tr('welcome.next') : tr('common.done'))}</button></div>`;
  root.innerHTML = `<div class="wc-card">${body}${foot}</div>`;
  wire();
}

function wire() {
  const s = state, { pressable, tick } = ctx;
  const on = (sel, f) => root.querySelectorAll(sel).forEach(b => pressable(b, { up: () => f(b) }));
  on('[data-kind]', b => { tick('toggle'); s.kind = b.dataset.kind; paint(); });
  // A tap on a display is not a tap on its tile.
  root.querySelectorAll('[data-disp]').forEach(b => b.addEventListener('pointerup', e => e.stopPropagation()));
  on('[data-disp]', b => { tick('toggle'); ctx.setDisplay(b.dataset.disp).then(() => ctx.displays()).then(d => { if (state) { state.d = d; paint(); } }).catch(() => {}); });
  on('[data-mode]', b => { tick('toggle'); s.mode = b.dataset.mode; if (s.mode === 'pick' && !s.picked.size) s.picked = new Set(ctx.swipe); paint(); });
  on('[data-page]', b => {
    tick('toggle');
    const id = b.dataset.page;
    if (s.mode !== 'pick') { s.picked = new Set(s.mode === 'every' ? ctx.swipe : []); s.mode = 'pick'; }
    if (s.picked.has(id)) s.picked.delete(id); else s.picked.add(id);
    paint();
  });
  on('[data-a]', b => {
    const a = b.dataset.a;
    if (a === 'extra') { tick('toggle'); if (s.kind !== 'phone') s.extra = !s.extra; paint(); }
    else if (a === 'devices') { tick('toggle'); s.extra = true; ctx.phonesEnable(true).then(() => ctx.phonesView()).then(v => { if (state) { state.v = v; paint(); } }).catch(() => {}); }
    else if (a === 'dont') { tick('toggle'); s.hide = !s.hide; ctx.store.set('welcome', !s.hide); paint(); }
    else if (a === 'skip') { tick('tap'); close(false); }
    else if (a === 'back') go(s.step - 1);
    else if (a === 'tele') { tick('toggle'); ctx.teleOn().then(() => { if (state?.step === 3) paint(); }); }
    else if (a === 'next') { if (s.step < STEPS) go(s.step + 1); else { tick('tap'); close(true); } }
  });
}

/** The game link changed: the telemetry step shows it, repainted only when its words change. */
export function refresh() {
  if (state?.step === 3 && JSON.stringify(ctx.tele()) !== teleSeen) paint();
}

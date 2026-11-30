// Decode signature on the console: the key, the readout and the phone screen. A tap asks the PC
// for one read of the scan chip (src-tauri/src/scan.rs); the answer goes to every screen. Nothing
// runs between taps: no timer, no capture, and the readout repaints only when an answer arrives.
import { esc, h, icon, pressable } from './controls.js';
import { view, addRecent, addFind, bestSell } from './lib/signature.js';
import { tr, trf, DATES, NUMS } from './lib/i18n.js';

const tauri = () => window.__TAURI__;
let ctx = { kind: () => null, place: () => null, system: () => null, market: () => Promise.resolve(null), tick: () => {} };
let last = null, busy = false, price = null;
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(`xfd-sig-${k}`)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(`xfd-sig-${k}`, JSON.stringify(v)); } catch { /* private mode: not kept */ } };
let recent = load('recent', []);

export const finds = () => load('finds', []);

/** ctx: kind() (the context's kind), place(), system(), market() (UEX prices), tick(sound), keepFinds (this PC). */
export function init(c) {
  ctx = { ...ctx, ...c };
  tauri()?.event.listen('scan', e => receive(e.payload));
}

const ICON = '<svg class="i" viewBox="0 0 24 24" style="width:var(--is,24px);height:var(--is,24px)"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M9 9.5 12.5 8.5 15 11 14 15 10 15.5 8.5 12.5Z"/></svg>';
const ROCK = '<svg viewBox="0 0 16 16"><path d="M4 2.5 10.5 2 14 6.5 12.5 12.5 6 14 2 9.5Z"/></svg>';
const num = n => Number(n).toLocaleString(NUMS);
const hhmm = t => new Date(t).toLocaleTimeString(DATES, { hour: '2-digit', minute: '2-digit', hour12: false });
const MANY = trf('sig.many');

async function decode() {
  if (busy) return;
  busy = true; paint();
  try {
    const r = tauri() ? await tauri().core.invoke('scan_decode') : await (window.xfdTestScan?.() ?? Promise.resolve(null));
    // In the app the same answer also arrives as an event; take it once.
    if (r && r.at !== last?.at) receive(r);
  } catch { /* no link: the key just lets go */ } finally { busy = false; paint(); }
}

function receive(r) {
  if (!r || r.at === last?.at) return;
  last = r;
  const kind = ctx.kind();
  recent = addRecent(recent, r, kind);
  save('recent', recent);
  if (ctx.keepFinds) save('finds', addFind(finds(), r, kind, ctx.place()));
  price = null;
  const v = view(r, kind);
  if (v.state === 'value' && v.fits[0].kind === 'ship') {
    const name = v.fits[0].name;
    ctx.market().then(m => { if (last === r) { price = bestSell(m, name, ctx.system()); paint(); } }, () => {});
  }
  ctx.tick(v.state === 'value' ? 'toggle' : 'tap');
  paint();
}

/** The Decode signature key. `compact`: the answer shows on the key itself (no readout beside it). */
export function key(x, y, w, ht, { compact = false, fs = 13 } = {}) {
  const el = h(`<div class="well key fam-sys sig-key ${compact ? 'compact' : ''}" style="${w ? `left:${x}px;top:${y}px;width:${w}px;height:${ht}px;` : ''}--lc:var(--cyan)">
    <div class="cap">${ICON}<span class="lg" style="--fs:${fs}px">${tr('sig.decode')}</span><span class="st sig-st"></span><span class="bar"><i></i></span></div></div>`);
  pressable(el, { up: () => decode(), cancel: () => {} });
  paintKey(el);
  return el;
}

/** The readout beside the key. */
export const readout = (x, y, w, ht) => {
  const el = h(`<div class="screen sig-scr" style="left:${x}px;top:${y}px;width:${w}px;height:${ht}px"></div>`);
  paintScreen(el);
  return el;
};

function paintKey(el) {
  const st = el.querySelector('.sig-st');
  el.classList.toggle('busy', busy);
  if (busy) { st.textContent = tr('sig.reading'); return; }
  if (!el.classList.contains('compact')) { st.textContent = tr('sig.oneShot'); return; }
  const v = view(last, ctx.kind());
  st.innerHTML = v.state === 'value' ? `<b>${esc(`${v.fits[0].count} × ${v.fits[0].name}`)}</b>${v.fits.length > 1 ? `<i>${esc(MANY({ n: v.fits.length }))}</i>` : `<i>${num(v.value)}</i>`}`
    : v.state === 'idle' ? esc(tr('sig.oneShot')) : `<em>${esc(tr(`sig.${v.state}`))}</em>`;
}

const rocks = n => `<span class="rocks">${ROCK.repeat(Math.min(n, 8))}</span>`;
/** The readout's inside for the last answer. */
export function screenHtml() {
  const v = view(last, ctx.kind());
  const head = `<div class="br"></div><div class="t"><span>${tr('sig.title')}</span><i></i><span>${v.at ? hhmm(v.at) : ''}</span></div>`;
  if (v.state === 'idle') return `${head}<div class="dash">--,---</div><div class="hint">${esc(tr('sig.idle'))}<br>${esc(tr('sig.idleNote'))}</div>`;
  if (v.state !== 'value') return `${head}<div class="warn">${esc(tr(`sig.${v.state}`))}</div><div class="hint lo">${esc(tr(`sig.${v.state}Note`))}</div>`;
  const [a, b] = v.fits, row = (f, alt) => `<div class="row ${alt ? 'alt' : ''} ${f.name.length > 10 ? 'long' : ''}"><span class="n">${f.count}</span><span class="x">×</span><span class="m">${esc(f.name)}</span>${rocks(f.count)}</div>`;
  const eq = `<div class="eq"><b>${num(v.value)}</b>${b ? '' : ` = ${num(a.each)} × ${a.count}`}</div>`;
  const foot = b ? `<div class="k">${esc(MANY({ n: v.fits.length }))}</div>`
    : price ? `<div class="price"><b>${num(Math.round(price.price))} aUEC</b> ${esc(tr('sig.sells', { place: price.place }))}</div>`
      : `<div class="k"><span class="tag">${esc(tr(`sig.kind.${a.kind}`))}</span>${esc(a.kind === 'ground' ? tr('sig.sizeOnly') : tr('sig.one'))}</div>`;
  return `${head}${eq}${row(a)}${b ? `<div class="or">${tr('sig.or')}</div>${row(b, true)}` : ''}${foot}`;
}
function paintScreen(el) {
  el.innerHTML = screenHtml();
  el.dataset.sig = view(last, ctx.kind()).state;
}

/** The phone screen a device shows when set to Signature. */
export function phoneScreen() {
  const el = h(`<div class="sig-phone"><div class="screen sig-scr big"></div><div class="sig-pkey"></div>
    <div class="placard">${tr('sig.recent')}</div><div class="sig-list"></div><p class="sig-credit">${tr('sig.credit')}</p></div>`);
  el.querySelector('.sig-pkey').replaceWith(key(0, 0, 0, 0, { fs: 20 }));
  paintPhone(el);
  return el;
}
function paintPhone(el) {
  paintScreen(el.querySelector('.sig-scr'));
  el.querySelector('.sig-list').innerHTML = recent.length
    ? recent.slice(0, 5).map(r => `<div><span>${hhmm(r.at)}</span><span class="n">${num(r.value)}</span><b>${esc(`${r.count} × ${r.name}`)}</b></div>`).join('')
    : `<div class="none">${tr('sig.noRecent')}</div>`;
}

/** Repaints every key, readout and phone screen showing (only when an answer or a press changes them). */
export function paint() {
  for (const el of document.querySelectorAll('.sig-key')) paintKey(el);
  for (const el of document.querySelectorAll('.sig-phone')) paintPhone(el);
  for (const el of document.querySelectorAll('.sig-scr:not(.big)')) paintScreen(el);
}

/** For the UI tests and mocks: an answer as if the PC had read one. */
export const testReceive = r => receive(r);

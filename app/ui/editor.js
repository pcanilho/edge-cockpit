// The page editor: change a page of yours on the console itself. The controls palette takes
// the status display's place; drag a control onto a plate, tap one for its card, drag it to
// move, drag its corner to resize. Every change autosaves as a draft and can be undone; Done
// saves the page. Keys are picked with the same picker as everywhere, which refuses what the
// rules don't allow (a switch without set-on/set-off binds, an eject key without a cover).
import { TYPES, GRID, WIDTHS, PLATE_H, SPACE, GAP, FIELDS, cleanPage, refuse, unset, MAX_STEPS, GAPS } from './lib/custom.js';
import { esc, h } from './controls.js';
import { previewPlate } from './phone.js';
import { tr, trn } from './lib/i18n.js';

let ctx = null; // { K, keys, store, tick, toast, scale, preview(spec), save(spec), remove(id), pageName(id), openPicker(o), bound(label, base) }
let spec = null, undo = [], sel = null, trying = false, open = false, phoneOn = false, phoneView = 0, phonePlate = 0;
let ui = {};

export const isOpen = () => open;
export const init = c => { ctx = c; };

const snap = n => Math.round(n / GRID) * GRID;
const clone = o => JSON.parse(JSON.stringify(o));
const draftKey = id => `draft:${id}`;
const $c = () => document.getElementById('console');
const platesEl = () => [...$c().querySelectorAll(':scope > .plate')];

// Palette: what you can drag onto a plate, at the size it lands.
const G = {
  key: '<rect x="5" y="6" width="14" height="12" rx="2"/>',
  wide: '<rect x="3" y="8" width="18" height="9" rx="2"/>',
  rocker: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 12h16"/>',
  round: '<circle cx="12" cy="12" r="7"/>',
  switch: '<rect x="9" y="3" width="6" height="18" rx="2"/><circle cx="12" cy="8" r="2"/>',
  onoffkey: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M12 6v12"/>',
  rotary: '<circle cx="12" cy="13" r="7"/><path d="M12 13l3-5"/>',
  slider: '<path d="M12 3v18"/><rect x="8" y="10" width="8" height="4" rx="1"/>',
  guard: '<rect x="5" y="9" width="14" height="10" rx="2"/><path d="M8 9V6a4 4 0 0 1 8 0v3"/>',
  slide: '<rect x="3" y="8" width="18" height="8" rx="4"/><circle cx="7" cy="12" r="2"/>',
  screen: '<rect x="3" y="5" width="18" height="12" rx="1"/><path d="M7 10h6M7 13h9"/>',
  label: '<path d="M5 12h14"/>',
  placard: '<rect x="4" y="9" width="16" height="6" rx="1"/>',
  plate: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 2"/>',
  seq: '<path d="M4 7h7M4 12h10M4 17h13"/><path d="M17 5l3 2-3 2"/>',
};
const PALETTE = [
  ['keys', [['key', 'key', 'key', 96, 96], ['key', 'wideKey', 'wide', 192, 96], ['rocker', 'rocker', 'rocker', 192, 96], ['round', 'round', 'round', 112, 112], ['seq', 'seq', 'seq', 192, 112]]],
  ['switches', [['switch', 'switch', 'switch', 84, 196], ['onoffkey', 'onoffkey', 'onoffkey', 160, 96], ['rotary', 'rotary', 'rotary', 192, 192]]],
  ['safety', [['slider', 'slider', 'slider', 112, 320], ['guard', 'guard', 'guard', 192, 96], ['slide', 'slide', 'slide', 272, 96]]],
  ['displays', [['screen', 'screen', 'screen', 272, 112], ['label', 'label', 'label', 128, 32], ['placard', 'placard', 'placard', 128, 32], ['plate', 'blankPlate', 'plate', 450, 0]]],
].map(([g, tiles]) => [tr(`ed.pal.${g}`), tiles.map(([t, name, ...rest]) => [t, TYPES[name]?.name ?? tr(`ed.pal.${name}`), ...rest])]);
const glyph = g => `<svg class="i" viewBox="0 0 24 24" style="width:22px;height:22px">${G[g]}</svg>`;

/** Opens the editor on a page of yours (already showing). Resumes an unsaved draft. */
export function openEditor(id, saved) {
  if (open || !saved) return;
  const draft = ctx.store.get(draftKey(id), null);
  spec = (draft && cleanPage(draft)) || clone(saved);
  undo = []; sel = null; trying = false; open = true;
  build();
  paint();
  if (draft) ctx.toast(tr('ed.draftBack'));
}

function close() {
  open = false; trying = false; ctx.K.dry = false;
  for (const el of Object.values(ui)) el?.remove?.();
  ui = {};
  document.getElementById('stage').classList.remove('editing', 'ed-try');
  $c().removeEventListener('pointerdown', down, true);
  ['pointerup', 'pointercancel', 'click'].forEach(t => $c().removeEventListener(t, swallow, true));
  const id = spec.id;
  spec = null; sel = null;
  ctx.preview(null, id);
}

// ---------- the editor's own parts ----------
function build() {
  const stage = document.getElementById('stage');
  stage.classList.add('editing');
  // Palette, over the status display.
  ui.pal = h(`<div class="ed-pal"><h3>${tr('ed.controls')}</h3><p>${tr('ed.snap', { grid: GRID })}</p>${PALETTE.map(([g, tiles]) => `<h4>${g}</h4><div class="ed-tiles">${tiles.map(([t, name, gl, w, ht]) =>
    `<div class="ed-tile" role="button" data-t="${t}" data-w="${w}" data-h="${ht}" data-name="${esc(name)}">${glyph(gl)}<span>${esc(name)}</span></div>`).join('')}</div>`).join('')}</div>`);
  document.getElementById('status').appendChild(ui.pal);
  ui.pal.addEventListener('pointerdown', paletteDrag);
  // Bar: name, undo, size, try it, delete, done.
  ui.bar = h(`<div class="arrange-bar ed-bar"><span class="ed-name" role="button"></span><small class="ed-from"></small>
    <button data-a="undo">${tr('ed.undo')}</button><span class="ed-seg"><button data-a="fit">${tr('ed.fit')}</button><button data-a="actual">${tr('ed.actual')}</button></span>
    <button data-a="ships">${tr('ed.useFor')}</button><button data-a="phone">${tr('ed.phone')}</button><button data-a="try">${tr('ed.try')}</button><button data-a="share">${tr('ed.share')}</button><button data-a="delete">${tr('ed.delete')}</button><button data-a="done" class="primary">${tr('common.done')}</button></div>`);
  stage.appendChild(ui.bar);
  ui.bar.addEventListener('pointerup', barTap);
  ui.note = h('<div class="ed-note" hidden></div>');
  stage.appendChild(ui.note);
  ui.card = h('<div class="ed-card" hidden></div>');
  stage.appendChild(ui.card);
  ui.card.addEventListener('pointerup', cardTap);
  $c().addEventListener('pointerdown', down, true);
  ['pointerup', 'pointercancel', 'click'].forEach(t => $c().addEventListener(t, swallow, true));
}

// ---------- phone preview: the plate as a phone in portrait shows it ----------
const PHONE = { w: 393, h: 852, top: 44, rail: 64, s: 0.78 };
function phone(plates) {
  ui.phone?.remove(); ui.phone = null;
  if (!phoneOn) return;
  if (sel) phonePlate = sel.p;
  const plate = plates[Math.min(phonePlate, plates.length - 1)];
  if (!plate) return;
  const aw = PHONE.w - 12, ah = PHONE.h - PHONE.top - PHONE.rail - 8;
  const box = h(`<div class="ed-phone"><div class="ed-ph-screen"><div class="ed-ph-top"></div><div class="ed-ph-area"></div><div class="ed-ph-rail"></div></div></div>`);
  Object.assign(box.style, { width: `${PHONE.w * PHONE.s}px`, height: `${PHONE.h * PHONE.s}px` });
  Object.assign(box.querySelector('.ed-ph-screen').style, { width: `${PHONE.w}px`, height: `${PHONE.h}px`, scale: PHONE.s });
  // On the right, unless that hides the plate you're on.
  const right = plate.offsetLeft + plate.offsetWidth > 2560 - PHONE.w * PHONE.s - 40;
  box.style.left = right ? '390px' : `${2560 - PHONE.w * PHONE.s - 20}px`;
  document.getElementById('stage').appendChild(box);
  ui.phone = box;
  const area = box.querySelector('.ed-ph-area');
  Object.assign(area.style, { left: '6px', top: `${PHONE.top}px`, width: `${aw}px`, height: `${ah}px` });
  const views = previewPlate(plate, aw, ah, area);
  phoneView = Math.min(phoneView, views.length - 1);
  views.forEach((v, i) => {
    v.el.classList.remove('ed-psel', 'ed-drop');
    v.el.querySelectorAll('.ed-sel, .ed-handle, .ed-guide').forEach(e => { e.classList.remove('ed-sel'); if (!e.classList.length || e.matches('.ed-handle, .ed-guide')) e.remove(); });
    Object.assign(v.el.style, { scale: v.scale, transformOrigin: '0 0', position: 'absolute', display: i === phoneView ? '' : 'none' });
  });
  box.querySelector('.ed-ph-top').textContent = trn('ed.views', views.length, { title: plate.querySelector(':scope > .title')?.textContent.trim() || (plate.querySelector(':scope > .rtitle') ? spec.name : tr('ed.plate')) });
  const rail = box.querySelector('.ed-ph-rail');
  views.forEach((v, i) => {
    const b = h(`<button class="${i === phoneView ? 'cur' : ''}">${i + 1}</button>`);
    b.addEventListener('pointerup', () => { phoneView = i; ctx.tick('tap'); phone(platesEl()); });
    rail.appendChild(b);
  });
}

// ---------- use for: ships this page replaces the ship page of ----------
let shipGroup = null;
function ships() {
  if (ui.ships) { ui.ships.remove(); ui.ships = null; return; }
  const { groups, current } = ctx.ships();
  shipGroup = groups.find(g => g.name === ctx.pageName(spec.from))?.id || groups.find(g => g.ships.some(x => x.cls === current?.cls))?.id || groups[0]?.id;
  ui.ships = h('<div class="ed-ships"></div>');
  ui.ships.addEventListener('pointerup', e => {
    const b = e.target.closest('button');
    if (!b) return;
    ctx.tick('tap');
    if (b.dataset.g) { shipGroup = b.dataset.g; paintShips(); return; }
    if (b.dataset.close !== undefined) { ui.ships.remove(); ui.ships = null; return; }
    const cls = b.dataset.cls;
    if (cls) commit(sp => { sp.ships = sp.ships.includes(cls) ? sp.ships.filter(x => x !== cls) : [...sp.ships, cls].slice(0, 12); });
  });
  document.getElementById('stage').appendChild(ui.ships);
  paintShips();
}
function paintShips() {
  const { groups, current, name } = ctx.ships();
  const chip = (cls, n) => `<button data-cls="${esc(cls)}" class="${spec.ships.includes(cls) ? 'cur' : ''}">${esc(n)}</button>`;
  const g = groups.find(x => x.id === shipGroup);
  const others = spec.ships.filter(c => !g?.ships.some(x => x.cls === c));
  ui.ships.innerHTML = `<header><h3>${tr('ed.ships.title', { name: esc(spec.name) })}</h3><button data-close class="primary">${tr('common.done')}</button></header>
    <p>${tr('ed.ships.note', { n: esc(String(spec.ships.length)) })}</p>
    ${current ? `<h4>${tr('ed.ships.now')}</h4><div class="ed-chips">${chip(current.cls, current.name)}</div>` : ''}
    ${others.length ? `<h4>${tr('ed.ships.picked')}</h4><div class="ed-chips">${others.map(c => chip(c, name(c))).join('')}</div>` : ''}
    <h4>${tr('ed.ships.byPage')}</h4><div class="ed-chips ed-groups">${groups.map(x => `<button data-g="${esc(x.id)}" class="${x.id === shipGroup ? 'cur' : ''}">${esc(x.name)}</button>`).join('')}</div>
    <div class="ed-chips ed-shiplist">${(g?.ships || []).map(x => chip(x.cls, x.name)).join('')}</div>`;
}

let deleting = 0;
function barTap(e) {
  const b = e.target.closest('button, .ed-name');
  if (!b) return;
  const a = b.dataset.a;
  ctx.tick('tap');
  if (b.matches('.ed-name')) return type(tr('ed.pageName'), spec.name, 24, v => commit(s => { s.name = v || s.name; }));
  if (a === 'undo' && undo.length) { spec = JSON.parse(undo.pop()); saveDraft(); paint(); }
  if (a === 'fit' || a === 'actual') commit(s => { s.size = a; });
  if (a === 'ships') return ships();
  if (a === 'share') return ctx.share(spec);
  if (a === 'phone') { phoneOn = !phoneOn; phoneView = 0; paint(); }
  if (a === 'try') { trying = !trying; ctx.K.dry = trying; sel = trying ? null : sel; paint(); }
  if (a === 'delete') {
    if (Date.now() - deleting < 3000) { ctx.store.set(draftKey(spec.id), null); const id = spec.id; open = false; closeQuiet(); ctx.remove(id); return; }
    deleting = Date.now();
    b.textContent = tr('ed.tapAgain');
    setTimeout(() => { if (b.isConnected) b.textContent = tr('ed.delete'); }, 3000);
  }
  if (a === 'done') done();
}
function closeQuiet() {
  for (const el of Object.values(ui)) el?.remove?.();
  ui = {}; ctx.K.dry = false; trying = false;
  document.getElementById('stage').classList.remove('editing', 'ed-try');
  $c().removeEventListener('pointerdown', down, true);
  ['pointerup', 'pointercancel', 'click'].forEach(t => $c().removeEventListener(t, swallow, true));
  spec = null; sel = null;
}

function done() {
  const problems = check();
  if (problems.length) { note(problems[0], 'bad'); ctx.tick('error'); return; }
  const saved = ctx.save(spec);
  if (!saved) { note(tr('ed.notSaved'), 'bad'); return; }
  ctx.store.set(draftKey(spec.id), null);
  ctx.toast(tr('ed.saved', { name: saved.name }));
  close();
}

/** What stops a save: controls without keys, labels that don't fit. */
function check() {
  const out = [];
  const empty = spec.plates.reduce((n, p) => n + p.add.filter(unset).length, 0);
  if (empty) out.push(trn('ed.noKey', empty));
  const over = $c().querySelectorAll('.ed-overlap').length;
  if (over) out.push(trn('ed.overlap', over));
  const cut = $c().querySelectorAll('.ed-nofit').length;
  if (cut) out.push(trn('ed.noFit', cut));
  return out;
}

function note(text, cls = '') {
  if (!ui.note) return;
  ui.note.hidden = !text;
  ui.note.className = `ed-note ${cls}`;
  ui.note.textContent = text || '';
}

// ---------- changes ----------
function commit(fn) {
  undo.push(JSON.stringify(spec));
  if (undo.length > 60) undo.shift();
  const next = clone(spec);
  fn(next);
  spec = cleanPage(next) || spec;
  saveDraft();
  paint();
}
const saveDraft = () => ctx.store.set(draftKey(spec.id), spec);

/** Redraws the page from the draft, then marks it up for editing. */
function paint() {
  ctx.preview(spec);
  const stage = document.getElementById('stage');
  stage.classList.toggle('ed-try', trying);
  const plates = platesEl();
  // Labels that don't fit their control.
  // Your controls, and stock ones you moved; untouched stock controls are checked by the stock tests.
  const moved = new Set(spec.plates.flatMap((pl, i) => Object.keys(pl.edits.move).map(id => `${i}|${id}`)));
  for (const el of $c().querySelectorAll('[data-add], [data-cid]')) {
    if (el.dataset.cid && !moved.has(`${platesEl().indexOf(el.parentElement)}|${el.dataset.cid}`)) continue;
    const box = el.getBoundingClientRect();
    const leaves = [el, ...el.querySelectorAll('*')].filter(t => !t.children.length && t.textContent.trim() && t.offsetWidth);
    const bad = leaves.some(t => {
      const r = t.getBoundingClientRect();
      return t.scrollWidth > t.clientWidth + 1 && getComputedStyle(t).overflow !== 'visible'
        || r.right > box.right + 2 || r.left < box.left - 2 || r.bottom > box.bottom + 2;
    });
    el.classList.toggle('ed-nofit', bad);
  }
  // Controls that overlap another (yours, or stock ones you moved, against everything on the plate).
  for (const pl of plates) {
    const all = [...pl.querySelectorAll(':scope > [data-add], :scope > [data-cid]')].map(e => ({ e, r: e.getBoundingClientRect() })).filter(o => o.r.width);
    for (const o of all) {
      const mine = o.e.dataset.add !== undefined || moved.has(`${plates.indexOf(pl)}|${o.e.dataset.cid}`);
      o.e.classList.toggle('ed-overlap', mine && all.some(q => q !== o && q.r.left < o.r.right - 1 && o.r.left < q.r.right - 1 && q.r.top < o.r.bottom - 1 && o.r.top < q.r.bottom - 1));
    }
  }
  // The selection.
  const el = selected(plates);
  if (sel && !el && !sel.plate) sel = null;
  el?.classList.add('ed-sel');
  if (el && sel.add !== undefined && !TYPES[item().t]?.fixed) el.appendChild(h('<i class="ed-handle"></i>'));
  if (sel?.plate) plates[sel.p]?.classList.add('ed-psel');
  // Bar state.
  ui.bar.querySelector('.ed-name').textContent = spec.name;
  ui.bar.querySelector('.ed-from').textContent = spec.from ? tr('ed.from', { name: ctx.pageName(spec.from) || spec.from }) : '';
  ui.bar.querySelector('[data-a="undo"]').disabled = !undo.length;
  const size = spec.size || ctx.size();
  ui.bar.querySelectorAll('.ed-seg button').forEach(b => b.classList.toggle('cur', b.dataset.a === size));
  ui.bar.querySelector('[data-a="try"]').classList.toggle('cur', trying);
  ui.bar.querySelector('[data-a="phone"]').classList.toggle('cur', phoneOn);
  ui.bar.querySelector('[data-a="ships"]').textContent = spec.ships.length ? tr('ed.useForN', { n: spec.ships.length }) : tr('ed.useFor');
  if (ui.ships) paintShips();
  phone(plates);
  const problems = check();
  note(trying ? tr('ed.tryNote') : problems[0] || '', trying ? 'info' : problems.length ? 'warn' : '');
  card(el);
}

function selected(plates = platesEl()) {
  if (!sel) return null;
  const p = plates[sel.p];
  if (!p) return null;
  if (sel.add !== undefined) return p.querySelector(`:scope > [data-add="${sel.add}"]`);
  if (sel.cid) return [...p.querySelectorAll(':scope > [data-cid]')].find(e => e.dataset.cid === sel.cid) || null;
  return null;
}
const item = () => spec.plates[sel.p]?.add[sel.add];

// ---------- pointer: select, move, resize ----------
function swallow(e) { if (open && !trying) e.stopPropagation(); }

function down(e) {
  if (!open || trying) return;
  e.stopPropagation();
  const plate = e.target.closest('#console > .plate');
  if (!plate) { sel = null; paint(); return; }
  const p = platesEl().indexOf(plate);
  const handle = e.target.closest('.ed-handle');
  const el = e.target.closest('[data-add], [data-cid]');
  if (handle && sel?.add !== undefined) return resize(e, p);
  if (!el || el.parentElement !== plate) { sel = { p, plate: true }; ctx.tick('tap'); paint(); return; }
  sel = el.dataset.add !== undefined ? { p, add: +el.dataset.add } : { p, cid: el.dataset.cid };
  ctx.tick('tap');
  paint();
  move(e, p);
}

function boxOf(p, el) {
  if (sel.add !== undefined) { const it = item(); return [it.x, it.y, it.w, it.h]; }
  return spec.plates[p].edits.move[sel.cid] || [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight];
}

function move(e, p) {
  const el = selected();
  if (!el) return;
  const [bx, by, bw, bh] = boxOf(p, el);
  const s = ctx.scale(), x0 = e.clientX, y0 = e.clientY;
  let moved = false, nx = bx, ny = by;
  const plate = el.parentElement, pw = plate.offsetWidth;
  const mv = ev => {
    const dx = (ev.clientX - x0) / s, dy = (ev.clientY - y0) / s;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 6) return;
    if (!moved) { moved = true; ui.card.hidden = true; el.classList.add('ed-lift'); }
    const free = sel.add !== undefined;  // a control of yours may leave for another plate
    nx = snap(bx + dx); ny = snap(by + dy);
    if (!free) { nx = Math.max(0, Math.min(pw - bw, nx)); ny = Math.max(0, Math.min(PLATE_H - bh, ny)); }
    el.style.translate = `${nx - bx}px ${ny - by}px`;
    guides(plate, el, nx, ny, bw, bh);
  };
  const up = ev => {
    removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
    plate.querySelectorAll('.ed-guide').forEach(g => g.remove());
    if (!moved) return;
    el.style.translate = '';
    if (sel.add !== undefined) {
      const to = plateAt(ev.clientX, ev.clientY);
      const q = to ? platesEl().indexOf(to) : p;
      if (q !== p && q >= 0) {
        const r = to.getBoundingClientRect(), grabX = (x0 - el.getBoundingClientRect().left) / s, grabY = (y0 - el.getBoundingClientRect().top) / s;
        const it = item();
        const tx = snap((ev.clientX - r.left) / s - grabX), ty = snap((ev.clientY - r.top) / s - grabY);
        commit(sp => { sp.plates[p].add.splice(sel.add, 1); sp.plates[q].add.push({ ...it, x: tx, y: ty }); });
        sel = { p: q, add: spec.plates[q].add.length - 1 };
        paint();
      } else commit(sp => Object.assign(sp.plates[p].add[sel.add], { x: nx, y: ny }));
    } else commit(sp => { sp.plates[p].edits.move[sel.cid] = [nx, ny, bw, bh]; });
    ctx.tick('detent');
  };
  // Capture: the console swallows pointerup while editing, so its controls never fire.
  addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
}

function resize(e, p) {
  const el = selected();
  const it = item();
  const t = TYPES[it.t];
  const s = ctx.scale(), x0 = e.clientX, y0 = e.clientY;
  let nw = it.w, nh = it.h;
  const plate = el.parentElement;
  const mv = ev => {
    nw = Math.max(t.min[0], Math.min(plate.offsetWidth - it.x - GRID, snap(it.w + (ev.clientX - x0) / s)));
    nh = Math.max(t.min[1], Math.min(PLATE_H - it.y - GRID, snap(it.h + (ev.clientY - y0) / s)));
    el.style.width = `${nw}px`; el.style.height = `${nh}px`;
    note(`${nw} × ${nh}`, 'info');
  };
  const up = () => {
    removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
    if (nw !== it.w || nh !== it.h) commit(sp => Object.assign(sp.plates[p].add[sel.add], { w: nw, h: nh })); else paint();
  };
  // Capture: the console swallows pointerup while editing, so its controls never fire.
  addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
}

/** Lines across the plate where the moving control lines up with another. */
function guides(plate, el, x, y, w, ht) {
  plate.querySelectorAll('.ed-guide').forEach(g => g.remove());
  const xs = new Set(), ys = new Set();
  for (const o of plate.querySelectorAll(':scope > [data-add], :scope > [data-cid]')) {
    if (o === el) continue;
    const ox = [o.offsetLeft, o.offsetLeft + o.offsetWidth, o.offsetLeft + o.offsetWidth / 2];
    const oy = [o.offsetTop, o.offsetTop + o.offsetHeight, o.offsetTop + o.offsetHeight / 2];
    for (const a of [x, x + w, x + w / 2]) for (const b of ox) if (Math.abs(a - b) <= 2) xs.add(b);
    for (const a of [y, y + ht, y + ht / 2]) for (const b of oy) if (Math.abs(a - b) <= 2) ys.add(b);
  }
  for (const v of xs) plate.appendChild(h(`<i class="ed-guide v" style="left:${v}px"></i>`));
  for (const v of ys) plate.appendChild(h(`<i class="ed-guide h" style="top:${v}px"></i>`));
}

const plateAt = (x, y) => document.elementsFromPoint(x, y).map(e => e.closest?.('#console > .plate')).find(Boolean) || null;

// ---------- palette ----------
function paletteDrag(e) {
  const tile = e.target.closest('.ed-tile');
  if (!tile || trying) return;
  e.preventDefault();
  const { t, name } = tile.dataset;
  const w = +tile.dataset.w, ht = +tile.dataset.h;
  const s = ctx.scale();
  const ghost = h(`<div class="ed-ghost">${esc(name)}</div>`);
  Object.assign(ghost.style, { width: `${w * s}px`, height: `${(ht || 160) * s}px` });
  let started = false;
  const x0 = e.clientX, y0 = e.clientY;
  const mv = ev => {
    if (!started && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 8) return;
    if (!started) { started = true; document.body.appendChild(ghost); ctx.tick('detent'); }
    ghost.style.left = `${ev.clientX - w * s / 2}px`; ghost.style.top = `${ev.clientY - (ht || 160) * s / 2}px`;
    platesEl().forEach(p => p.classList.toggle('ed-drop', p === plateAt(ev.clientX, ev.clientY)));
  };
  const up = ev => {
    removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
    ghost.remove();
    platesEl().forEach(p => p.classList.remove('ed-drop'));
    if (!started) { note(tr('ed.dragHint', { name: name.toLowerCase() }), 'info'); return; }
    const to = plateAt(ev.clientX, ev.clientY);
    if (!to) return;
    const q = platesEl().indexOf(to);
    if (t === 'plate') return addPlate(q, ev.clientX < to.getBoundingClientRect().left + to.getBoundingClientRect().width / 2);
    const r = to.getBoundingClientRect();
    const x = snap((ev.clientX - r.left) / s - w / 2), y = snap((ev.clientY - r.top) / s - ht / 2);
    const it = { t, x, y, w, h: ht };
    if (t === 'label' || t === 'placard') it.text = tr('custom.type.label');
    if (t === 'screen') it.field = 'location';
    commit(sp => { sp.plates[q].add.push(it); });
    sel = { p: q, add: spec.plates[q].add.length - 1 };
    paint();
    if (unset(item())) pick();
  };
  // Capture: the console swallows pointerup while editing, so its controls never fire.
  addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
}

function used(sp = spec) { return sp.plates.reduce((n, p) => n + p.w + GAP, 0) - GAP; }

function addPlate(at, before) {
  const room = SPACE - used() - GAP;
  const w = [WIDTHS.role, WIDTHS.flight, WIDTHS.power, WIDTHS.gear].find(v => v <= room);
  if (!w) { note(tr('ed.noRoom'), 'warn'); ctx.tick('error'); return; }
  const i = before ? at : at + 1;
  commit(sp => { sp.plates.splice(i, 0, { w, title: tr('ed.plate'), add: [] }); });
  sel = { p: i, plate: true };
  paint();
}

// ---------- the card for the selection ----------
function card(el) {
  const c = ui.card;
  if (!sel || trying) { c.hidden = true; return; }
  const p = platesEl()[sel.p];
  const target = el || p;
  if (!target) { c.hidden = true; return; }
  const rows = [];
  let title = '';
  // Everything that goes into the card is escaped, numbers too: a draft comes back from storage.
  const btn = (a, t, cls = '') => `<button data-a="${esc(a)}" class="${esc(cls)}">${esc(t)}</button>`;
  const n = v => esc(String(Math.round(Number(v)) || 0));
  if (sel.add !== undefined) {
    const it = item();
    const t = TYPES[it.t];
    title = t.name;
    const keyRow = (slot, label, value, base = false) => {
      const bound = value ? ctx.bound(value, base) : true;
      rows.push(`<div class="ed-row ${value ? '' : 'empty'}"><span><small>${esc(label)}</small><b>${esc(value || tr('ed.noneYet'))}</b>${bound ? '' : `<em class="amber">${tr('ed.notBound')}</em>`}</span>${btn(`pick:${slot}`, value ? tr('ed.change') : tr('ed.pick'), 'link')}</div>`);
    };
    if (t.takes === 'tap' || t.takes === 'danger') keyRow('key', tr('ed.row.key'), it.key);
    if (t.takes === 'set') keyRow('key', tr('ed.row.switches'), it.key, true);
    if (t.takes === 'pair') { keyRow('a', it.t === 'slider' ? tr('ed.row.up') : tr('ed.row.leftUp'), it.a); keyRow('b', it.t === 'slider' ? tr('ed.row.down') : tr('ed.row.rightDown'), it.b); }
    if (t.takes === 'positions') {
      const pos = it.positions || [];
      pos.forEach((q, i) => keyRow(`pos${i}`, tr('ed.row.position', { n: i + 1 }), q.key));
      if (pos.length < 4) rows.push(`<div class="ed-row">${btn('addpos', tr('ed.addPosition'), 'link')}</div>`);
    }
    if (t.takes === 'steps') {
      const steps = it.steps || [];
      steps.forEach((st, i) => { keyRow(`step${i}`, tr('ed.row.step', { n: i + 1 }), st.key); rows[rows.length - 1] = rows.at(-1).replace('class="ed-row', 'class="ed-row step'); });
      rows.push(`<div class="ed-row">${steps.length < MAX_STEPS ? btn('addstep', tr('ed.addStep'), 'link') : ''}${steps.length ? btn('dropstep', tr('ed.dropStep'), 'link') : ''}</div>`);
      rows.push(`<div class="ed-row col"><small>${tr('ed.row.between')}</small><span class="ed-chips">${GAPS.map(g => `<button data-a="gap:${n(g)}" class="${(it.gap || GAPS[0]) === g ? 'cur' : ''}">${g < 1000 ? tr('ed.ms', { n: n(g) }) : tr('ed.s', { n: n(g / 1000) })}</button>`).join('')}</span></div>`);
      rows.push(`<div class="ed-row"><span><small>${tr('ed.row.label')}</small><b>${esc(it.label || tr('custom.type.seq'))}</b></span>${btn('label', tr('ed.edit'), 'link')}</div>`);
    }
    if (t.takes === 'text') rows.push(`<div class="ed-row"><span><small>${tr('ed.row.text')}</small><b>${esc(it.text || '')}</b></span>${btn('text', tr('ed.edit'), 'link')}</div>`);
    if (t.takes === 'field') rows.push(`<div class="ed-row col"><small>${tr('ed.row.shows')}</small><span class="ed-chips">${Object.entries(FIELDS).map(([f, name]) => `<button data-a="field:${esc(f)}" class="${it.field === f ? 'cur' : ''}">${esc(name)}</button>`).join('')}</span></div>`);
    if (['tap', 'set', 'danger'].includes(t.takes) && it.key) rows.push(`<div class="ed-row"><span><small>${tr('ed.row.label')}</small><b>${esc(it.label || tr('ed.keysOwn', { key: it.key }))}</b></span>${it.label ? btn('unlabel', tr('ed.reset'), 'link') : ''}${btn('label', tr('ed.edit'), 'link')}</div>`);
    rows.push(`<div class="ed-row"><span><small>${tr('ed.row.size')}</small><b>${t.fixed ? tr('ed.sizeFixed', { w: n(t.min[0]), h: n(t.min[1]) }) : tr('ed.sizeDrag', { w: n(it.w), h: n(it.h) })}</b></span></div>`);
    rows.push(`<div class="ed-acts">${btn('dup', tr('ed.duplicate'))}${btn('remove', tr('ed.remove'), 'bad')}</div>`);
  } else if (sel.cid) {
    title = tr('ed.stockControl');
    const moved = !!spec.plates[sel.p].edits.move[sel.cid];
    rows.push(`<div class="ed-row"><span><small>${esc(sel.cid.replace(/^\d+:/, '') || tr('ed.control'))}</small><b>${tr('ed.fromStock', { plate: esc(tr(`ed.stockIn.${spec.plates[sel.p].stock}`)) })}</b></span></div>`);
    rows.push(`<div class="ed-acts">${moved ? btn('unmove', tr('ed.backToPlace')) : ''}${btn('hide', tr('ed.remove'), 'bad')}</div>`);
  } else {
    const pl = spec.plates[sel.p];
    title = pl.stock ? tr(`ed.stockPlate.${pl.stock}`) : tr('ed.yourPlate');
    if (!pl.stock) {
      rows.push(`<div class="ed-row"><span><small>${tr('ed.row.title')}</small><b>${esc(pl.title || tr('ed.none'))}</b></span>${btn('ptitle', tr('ed.edit'), 'link')}</div>`);
      const room = SPACE - used() + pl.w;
      rows.push(`<div class="ed-row col"><small>${tr('ed.row.width')}</small><span class="ed-chips">${Object.values(WIDTHS).sort((a, b) => a - b).map(w =>
        `<button data-a="w:${n(w)}" class="${pl.w === w ? 'cur' : ''}" ${w > room ? 'disabled' : ''}>${n(w)}</button>`).join('')}</span></div>`);
    } else {
      const count = pl.edits.hide.length + Object.keys(pl.edits.move).length;
      if (count) rows.push(`<div class="ed-row"><span><small>${tr('ed.row.changes')}</small><b>${tr('ed.changes', { hidden: n(pl.edits.hide.length), moved: n(Object.keys(pl.edits.move).length) })}</b></span>${btn('restock', tr('ed.backToStock'), 'link')}</div>`);
    }
    rows.push(`<div class="ed-acts">${sel.p > 0 ? btn('left', tr('ed.moveLeft')) : ''}${sel.p < spec.plates.length - 1 ? btn('right', tr('ed.moveRight')) : ''}${spec.plates.length > 1 ? btn('premove', tr('ed.removePlate'), 'bad') : ''}</div>`);
  }
  c.innerHTML = `<h4>${esc(title)}</h4>${rows.join('')}`;
  c.hidden = false;
  // Beside the selection, inside the stage.
  const stage = document.getElementById('stage').getBoundingClientRect(), s = ctx.scale();
  const r = target.getBoundingClientRect();
  const cw = 360, chh = c.offsetHeight;
  let x = (r.right - stage.left) / s + 16;
  if (x + cw > 2550) x = (r.left - stage.left) / s - cw - 16;
  if (sel.plate) x = (r.left - stage.left) / s + Math.max(16, (r.width / s - cw) / 2);
  const y = Math.max(70, Math.min(720 - chh - 10, (r.top - stage.top) / s + (sel.plate ? 70 : 0)));
  c.style.left = `${Math.max(390, x)}px`; c.style.top = `${y}px`;
}

function cardTap(e) {
  const a = e.target.closest('button')?.dataset.a;
  if (!a) return;
  ctx.tick('tap');
  const p = sel.p;
  if (a.startsWith('pick:')) return pick(a.slice(5));
  if (a === 'addstep') { commit(sp => { (sp.plates[p].add[sel.add].steps ||= []).push({ key: '' }); }); return pick(`step${(item().steps || []).length - 1}`); }
  if (a === 'dropstep') return commit(sp => { sp.plates[p].add[sel.add].steps?.pop(); });
  if (a.startsWith('gap:')) return commit(sp => { sp.plates[p].add[sel.add].gap = +a.slice(4); });
  if (a === 'addpos') return commit(sp => { (sp.plates[p].add[sel.add].positions ||= []).push({ label: '', key: '' }); });
  if (a.startsWith('field:')) return commit(sp => { sp.plates[p].add[sel.add].field = a.slice(6); });
  if (a === 'text') return type(tr('ed.row.text'), item().text, 24, v => commit(sp => { sp.plates[p].add[sel.add].text = v; }));
  if (a === 'label') return type(tr('ed.row.label'), item().label || item().key || (item().t === 'seq' ? tr('custom.type.seq') : ''), 24, v => commit(sp => { sp.plates[p].add[sel.add].label = v === item().key ? '' : v; }));
  if (a === 'unlabel') return commit(sp => { sp.plates[p].add[sel.add].label = ''; });
  if (a === 'dup') {
    const it = item();
    commit(sp => { sp.plates[p].add.push({ ...clone(it), x: it.x + GRID * 2, y: it.y + GRID * 2 }); });
    sel = { p, add: spec.plates[p].add.length - 1 };
    return paint();
  }
  if (a === 'remove') { const n = sel.add; sel = { p, plate: true }; return commit(sp => { sp.plates[p].add.splice(n, 1); }); }
  if (a === 'hide') { const id = sel.cid; sel = { p, plate: true }; return commit(sp => { sp.plates[p].edits.hide.push(id); delete sp.plates[p].edits.move[id]; }); }
  if (a === 'unmove') return commit(sp => { delete sp.plates[p].edits.move[sel.cid]; });
  if (a === 'restock') return commit(sp => { sp.plates[p].edits = { hide: [], move: {} }; });
  if (a === 'ptitle') return type(tr('ed.plateTitle'), spec.plates[p].title, 24, v => commit(sp => { sp.plates[p].title = v; }));
  if (a.startsWith('w:')) return commit(sp => { sp.plates[p].w = +a.slice(2); });
  if (a === 'left' || a === 'right') {
    const q = a === 'left' ? p - 1 : p + 1;
    commit(sp => { const [pl] = sp.plates.splice(p, 1); sp.plates.splice(q, 0, pl); });
    sel = { p: q, plate: true };
    return paint();
  }
  if (a === 'premove') { sel = null; return commit(sp => { sp.plates.splice(p, 1); }); }
}

/** Picks a key for the selected control, through the console's key picker. */
function pick(slot = 'key') {
  const it = item();
  if (!it) return;
  const t = TYPES[it.t];
  // A new sequence: its first empty step, then the next until it has two.
  if (t.takes === 'steps' && slot === 'key') {
    const i = (it.steps || []).findIndex(st => !st.key);
    slot = `step${i >= 0 ? i : (it.steps || []).length}`;
  }
  const pos = slot.startsWith('pos') ? +slot.slice(3) : -1;
  const step = slot.startsWith('step') ? +slot.slice(4) : -1;
  const now = pos >= 0 ? it.positions[pos]?.key : step >= 0 ? it.steps?.[step]?.key : it[slot];
  const { p, add } = sel;
  ctx.openPicker({
    title: tr('ed.pickTitle', { name: t.name, what: t.takes === 'set' ? tr('ed.what.switches') : t.takes === 'pair' ? (slot === 'a' ? tr('ed.what.first') : tr('ed.what.second')) : step >= 0 ? tr('ed.what.step', { n: step + 1 }) : tr('ed.what.key') }),
    now, base: t.takes === 'set',
    refuse: label => refuse(it.t, label, ctx.keys),
    onPick: label => { commit(sp => {
      const x = sp.plates[p].add[add];
      if (pos >= 0) x.positions[pos] = { label: x.positions[pos].label || '', key: label };
      else if (step >= 0) (x.steps ||= [])[step] = { key: label };
      else x[slot] = label;
    }); if (step >= 0 && unset(item())) setTimeout(() => pick(), 0); },
  });
}

// ---------- typing, on the console's own keyboard (the game keeps focus) ----------
function type(title, value, max, done) {
  let v = value || '';
  ui.kb?.remove();
  const kb = h(`<div class="ed-kbw"><h4>${esc(title)}</h4><div class="ed-in"><span></span><i></i></div><div class="ed-kb"></div></div>`);
  const show = () => { kb.querySelector('.ed-in span').textContent = v; };
  const rows = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL-', 'ZXCVBNM+&/'];
  let shift = true;
  const keys = kb.querySelector('.ed-kb');
  const key = (t, fn, cls = '') => { const b = h(`<button class="${cls}">${esc(t)}</button>`); b.addEventListener('pointerup', () => { ctx.tick('tap'); fn(); show(); paintCase(); }); return b; };
  const paintCase = () => keys.querySelectorAll('button.c').forEach(b => { b.textContent = shift ? b.dataset.c.toUpperCase() : b.dataset.c.toLowerCase(); });
  for (const r of rows) for (const ch of r) {
    const b = key(ch, () => { if (v.length < max) v += shift ? ch.toUpperCase() : ch.toLowerCase(); if (/[a-z]/i.test(ch)) shift = false; }, /[A-Z]/.test(ch) ? 'c' : '');
    b.dataset.c = ch;
    keys.appendChild(b);
  }
  keys.append(key(tr('keyboard.shift'), () => { shift = !shift; }, 'w'), key(tr('keyboard.space'), () => { if (v.length < max) { v += ' '; shift = false; } }, 'space'), key('⌫', () => { v = v.slice(0, -1); }, 'w'),
    key(tr('keyboard.cancel'), () => { kb.remove(); ui.kb = null; }, 'w'), key(tr('common.done'), () => { kb.remove(); ui.kb = null; done(v.trim()); }, 'w primary'));
  document.getElementById('stage').appendChild(kb);
  ui.kb = kb;
  show(); paintCase();
}

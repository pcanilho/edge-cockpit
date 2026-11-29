// Every word the console shows comes from a strings table: locales/en.js for now, the only
// language. tr('key') returns the text, with {name} filled from vars. Look text up when a screen
// is built or a setting changes, never per telemetry frame; for text that is filled per frame,
// trf('key') compiles the template once and returns a function that is as cheap as a template
// literal. Tables of words built when a module loads (names, lamp labels) are looked up then too,
// so a language must be chosen before the modules load.
import en from '../locales/en.js';

export const LANG = 'en';
const PLURALS = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);
const rules = new Intl.PluralRules(LANG), ordinals = new Intl.PluralRules(LANG, { type: 'ordinal' });

/** Nested tables to flat 'a.b.c' keys. A leaf is a string, or a plural object ({ one, other }). */
function flatten(o, pre = '', out = new Map()) {
  for (const [k, v] of Object.entries(o)) {
    const key = pre + k;
    if (typeof v === 'string') out.set(key, v);
    else if (v && typeof v === 'object' && 'other' in v && Object.keys(v).every(x => PLURALS.has(x))) out.set(key, v);
    else if (v && typeof v === 'object') flatten(v, key + '.', out);
  }
  return out;
}
const table = flatten(en);

/** Every key in the table (for the tests). */
export const keys = () => [...table.keys()];

function raw(key) {
  const s = table.get(key);
  if (s === undefined) { console.warn(`i18n: no text for ${key}`); return key; }
  return s;
}
const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

/** The text for a key, with {name} filled from vars. */
export function tr(key, vars) {
  const s = raw(key);
  return fill(typeof s === 'string' ? s : s.other, vars);
}

/** The text for a count: the key's one/other form for n, with {n} and vars filled. */
export function trn(key, n, vars) {
  const s = raw(key);
  const form = typeof s === 'string' ? s : (s[rules.select(n)] ?? s.other);
  return fill(form, { n, ...vars });
}

/** The text for a place in order (1st, 2nd): the key's one/two/few/other ordinal form for n. */
export function tro(key, n, vars) {
  const s = raw(key);
  const form = typeof s === 'string' ? s : (s[ordinals.select(n)] ?? s.other);
  return fill(form, { n, ...vars });
}

/**
 * Every text under a prefix as a plain object, looked up once: const S = group('tele'), then
 * S.notSent per frame costs no lookup. Nested keys nest; a count's text is its 'other' form.
 */
export function group(prefix) {
  const out = {};
  for (const [k, v] of table) {
    if (!k.startsWith(prefix + '.')) continue;
    const path = k.slice(prefix.length + 1).split('.');
    let o = out;
    for (const p of path.slice(0, -1)) o = o[p] ||= {};
    o[path.at(-1)] = typeof v === 'string' ? v : v.other;
  }
  return out;
}

/** A template compiled once: returns vars => text, for text filled per frame. */
export function trf(key) {
  const s = raw(key);
  const parts = (typeof s === 'string' ? s : s.other).split(/\{(\w+)\}/);
  if (parts.length === 1) return () => parts[0];
  return vars => {
    let out = parts[0];
    for (let i = 1; i < parts.length; i += 2) out += vars[parts[i]] + parts[i + 1];
    return out;
  };
}

/**
 * Fills the static page: data-i18n sets an element's first text node (its child elements stay),
 * data-i18n-html its markup (only for our own strings with <b>), and data-i18n-aria-label or
 * data-i18n-title that attribute. On the document it also sets the stylesheet's words (css.*).
 */
export function applyDom(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const text = tr(el.dataset.i18n);
    const node = [...el.childNodes].find(n => n.nodeType === 3);
    if (node) node.nodeValue = text;
    else el.prepend(text);
  }
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = tr(el.dataset.i18nHtml);
  for (const el of root.querySelectorAll('[data-i18n-aria-label]')) el.setAttribute('aria-label', tr(el.dataset.i18nAriaLabel));
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.setAttribute('title', tr(el.dataset.i18nTitle));
  // Words the stylesheet draws (content: var(--t-name)) come from the css.* keys.
  if (root === document) for (const [k, v] of Object.entries(group('css'))) document.documentElement.style.setProperty(`--t-${k}`, JSON.stringify(v));
}

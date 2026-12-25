import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { keys, tr, trn, tro, trf, group } from '../ui/lib/i18n.js';

// Every text key the UI asks for is in the strings table, and every key in the table is used.
const UI = new URL('../ui/', import.meta.url);
const files = [...readdirSync(UI).filter(f => f.endsWith('.js')).map(f => new URL(f, UI)),
  ...readdirSync(new URL('lib/', UI)).filter(f => f.endsWith('.js') && f !== 'i18n.js').map(f => new URL(`lib/${f}`, UI))];
const src = files.map(f => readFileSync(f, 'utf8')).join('\n');
const html = readFileSync(new URL('index.html', UI), 'utf8');
const css = readFileSync(new URL('app.css', UI), 'utf8');
const all = new Set(keys());

test('every key the UI asks for has English text', () => {
  const asked = new Set();
  for (const [, k] of src.matchAll(/\btr[nof]?\(\s*'([\w.]+)'/g)) asked.add(k);
  for (const [, k] of html.matchAll(/data-i18n(?:-[\w-]+)?="([\w.]+)"/g)) asked.add(k);
  for (const [, k] of css.matchAll(/var\(--t-(\w+)\)/g)) asked.add(`css.${k}`);
  const missing = [...asked].filter(k => !all.has(k));
  assert.deepEqual(missing, []);
  // Dynamic keys (tr(`a.b.${x}`), group('a'), words({...}, 'a')) need at least one key under them.
  const prefixes = [...src.matchAll(/\btr[nof]?\(`([\w.]+)\.\$\{/g), ...src.matchAll(/\bgroup\('([\w.]+)'\)/g), ...src.matchAll(/\btextsOf\([^;]*?, '([\w.]+)'\)/g)].map(m => m[1]);
  for (const p of prefixes) assert.ok([...all].some(k => k.startsWith(p + '.')), `no keys under ${p}`);
});

test('every English text is used', () => {
  const used = k => (k.startsWith('linux.') && all.has(k.slice(6))) || src.includes(`'${k}'`) || html.includes(`"${k}"`) || (k.startsWith('css.') && css.includes(`var(--t-${k.slice(4)})`));
  const prefixes = [...src.matchAll(/`([\w.]+)\.\$\{/g), ...src.matchAll(/\bgroup\('([\w.]+)'\)/g), ...src.matchAll(/\btextsOf\([^;]*?, '([\w.]+)'\)/g)].map(m => m[1] + '.');
  const unused = [...all].filter(k => !used(k) && !prefixes.some(p => k.startsWith(p)));
  assert.deepEqual(unused, []);
});

test('lookups fill names, counts and places in order', () => {
  assert.equal(tr('ed.saved', { name: 'Hauler' }), 'Hauler saved');
  assert.equal(trn('ed.noKey', 1), '1 control has no key yet. Pick one or remove it');
  assert.equal(trn('ed.noKey', 3), '3 controls have no key yet. Pick one or remove them');
  assert.match(tro('hangar.place', 2), /2nd/);
  assert.match(tro('hangar.place', 23), /23rd/);
  assert.equal(trf('ed.saved')({ name: 'Hauler' }), 'Hauler saved');
  assert.equal(group('tp.ann').pwr, 'Power');
});

test('on Linux no text speaks of Windows or its paths', async () => {
  globalThis.location = { search: '?linux' };
  const linux = await import('../ui/lib/i18n.js?linux');
  assert.equal(linux.tr('settings.general.autostart'), 'Start when I sign in');
  assert.match(linux.tr('settings.about.reportNote'), /Documents\/Edge Cockpit\/report\.txt/);
  assert.deepEqual(linux.keys().filter(k => /Windows|\\/.test(linux.tr(k))), []);
});

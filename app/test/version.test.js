import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Every file that carries the app's version agrees, and none is behind the newest CHANGELOG
// release: a dependency bump cut from an old branch must not roll the version back.
const read = f => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

test('one app version everywhere, not behind the changelog', () => {
  const lock = JSON.parse(read('app/package-lock.json'));
  const cargoLock = read('app/src-tauri/Cargo.lock').match(/name = "edge-cockpit"\nversion = "([^"]+)"/)?.[1];
  const found = {
    'tauri.conf.json': JSON.parse(read('app/src-tauri/tauri.conf.json')).version,
    'package.json': JSON.parse(read('app/package.json')).version,
    'package-lock.json': lock.version,
    'package-lock.json packages[""]': lock.packages[''].version,
    'Cargo.toml': read('app/src-tauri/Cargo.toml').match(/^version = "([^"]+)"/m)?.[1],
    'Cargo.lock': cargoLock,
  };
  const v = found['tauri.conf.json'];
  for (const [file, got] of Object.entries(found)) assert.equal(got, v, `${file} says ${got}, tauri.conf.json says ${v}`);
  const released = [...read('CHANGELOG.md').matchAll(/^## (\d+\.\d+\.\d+)$/gm)].map(m => m[1]).sort(cmp).at(-1);
  assert.ok(cmp(v, released) >= 0, `app version ${v} is behind the newest CHANGELOG release ${released}`);
});

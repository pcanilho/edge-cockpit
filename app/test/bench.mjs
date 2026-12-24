// Measures what the console costs while the game link is live, on two builds of the UI side by side.
// Both see the same flight, 20 updates a second, page by page and in turns, so the speed of the
// machine cancels out. Two kinds of numbers come back per page:
//   counted  - DOM changes, layouts, 3D redraws: the same on every machine, so small limits hold
//   timed    - CPU time of the page and of the drawing behind it: noisy, so only a big jump counts
// A page over a timed limit is measured again before it fails. The limits are in bench-compare.mjs.
//   node test/bench.mjs <base ui dir> <head ui dir> [--rounds 3] [--pages a,b] [--json file]
// PW_CHROMIUM picks another Chromium than Playwright's own.
// Set PERF_CHANGE=1 to report without failing (a PR that means to spend more).
import { createServer } from 'node:http';
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { LIMITS, MEMORY, compare, leaks, median } from './bench-compare.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const arg = (name, or) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : or);
const [baseDir, headDir] = process.argv.slice(2, 4).map(d => resolve(d));
const ROUNDS = +arg('--rounds', 3), UPDATES = 30, EVERY_MS = 50;
const FX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = f => JSON.parse(readFileSync(join(FX, f), 'utf8'));
const FRAMES = fixture('telemetry-5.0.json');
const WORLD = { chart: fixture('world-chart.json'), prices: fixture('world-market.json'), status: null };

// The pages a pilot looks at while the link is live, the 3D ones included. alert is Flight with an
// alert flashing across it; the other pages are measured once every alert is over.
const PAGES = ['tl-ship', 'tl-instruments', 'tl-approach', 'tl-systems', 'tl-combat', 'tl-suit', 'tl-quantum', 'tl-deck', 'tl-turret', 'flight', 'heavy-fighter', 'mining', 'chart', 'onfoot', 'alert']
  .filter(id => !arg('--pages') || arg('--pages').split(',').includes(id));

/** A stand-in ship for the 3D page, so nothing is downloaded: 24 smooth hull parts, 74,000 triangles. */
function shipModel() {
  const SEG = 48, RINGS = 32, PARTS = 24, pos = [], idx = [];
  for (let r = 0; r <= RINGS; r++) for (let s = 0; s <= SEG; s++) {
    const a = Math.PI * r / RINGS, b = 2 * Math.PI * s / SEG;
    pos.push(Math.sin(a) * Math.cos(b), Math.cos(a) * 0.4, Math.sin(a) * Math.sin(b) * 2);
  }
  for (let r = 0; r < RINGS; r++) for (let s = 0; s < SEG; s++) {
    const i = r * (SEG + 1) + s;
    idx.push(i, i + 1, i + SEG + 1, i + 1, i + SEG + 2, i + SEG + 1);
  }
  const P = Buffer.from(new Float32Array(pos).buffer), I = Buffer.from(new Uint16Array(idx).buffer), n = pos.length / 3;
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [...Array(PARTS).keys()] }],
    nodes: [...Array(PARTS)].map((_, i) => ({ mesh: 0, translation: [(i % 6) * 2 - 5, 0, Math.floor(i / 6) * 4 - 6] })),
    materials: [{ name: 'hull', pbrMetallicRoughness: { baseColorFactor: [0.5, 0.55, 0.6, 1], metallicFactor: 0.4, roughnessFactor: 0.6 } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 0 }, indices: 1, material: 0 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min: [-1, -0.4, -2], max: [1, 0.4, 2] }, { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: P.length }, { buffer: 0, byteOffset: P.length, byteLength: I.length }],
    buffers: [{ byteLength: P.length + I.length, uri: `data:application/octet-stream;base64,${Buffer.concat([P, I]).toString('base64')}` }],
  };
  return JSON.stringify(doc);
}
const MODEL = shipModel();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.xml': 'text/xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const serve = dir => new Promise(ok => {
  const s = createServer(async (req, res) => {
    const path = join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    try { const d = await readFile(path); res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' }); res.end(d); }
    catch { res.writeHead(404); res.end(); }
  }).listen(0, () => ok(s));
});

/** CPU seconds used so far by this browser's page and graphics processes, all threads. */
async function cpu(cdp) {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  let sum = 0;
  for (const p of processInfo) {
    if (p.type !== 'renderer' && p.type !== 'GPU') continue;
    // Linux keeps nanoseconds per thread; elsewhere Chromium's own figure moves in 10 ms steps.
    try { for (const t of readdirSync(`/proc/${p.id}/task`)) sum += +readFileSync(`/proc/${p.id}/task/${t}/schedstat`, 'utf8').split(' ')[0] / 1e9; }
    catch { sum += p.cpuTime; }
  }
  return sum;
}

/** One build in its own browser, ready to be measured page by page. */
async function start(dir, name) {
  const server = await serve(dir), browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const ctx = await browser.newContext({ viewport: { width: 2560, height: 720 }, deviceScaleFactor: 1, locale: 'en-US' });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.route(/^https?:\/\/(?!localhost)/, r => {
    const u = r.request().url(), headers = { 'access-control-allow-origin': '*' };
    if (/bench\.gltf$/.test(u)) return r.fulfill({ body: MODEL, contentType: 'model/gltf+json', headers });
    if (/v1\/models\/[a-z0-9-]+$/.test(u)) return r.fulfill({ json: { slug: 'bench', name: 'Bench', manufacturer: { name: 'Bench' }, hasPaints: false, media: { holoTexturedLite: { url: 'https://api.fleetyards.net/bench.gltf' } } }, headers });
    return r.abort();
  });
  await page.addInitScript(world => {
    window.xfdTestWorld = world;
    const n = window.__n = { dom: 0, gl: 0 };
    // Each change, and each element that came with it: a part rebuilt whole counts in full.
    new MutationObserver(l => { for (const m of l) { n.dom++; for (const e of m.addedNodes) n.dom += e.querySelectorAll?.('*').length || 0; } }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    // three.js clears once per render: a clear is a redraw of the 3D view.
    const clear = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function (...a) { n.gl++; return clear.apply(this, a); };
  }, WORLD);
  await page.goto(`http://localhost:${server.address().port}/index.html?demo=ship`);
  await page.waitForSelector('body[data-ready]');
  await page.evaluate(() => document.fonts.ready);
  // At Area 18, so the system chart has a place to show.
  await page.evaluate(() => window.xfd.feed(['<RequestLocationInventory> Player[pilot] requested inventory for Location[Stanton3_Area18]']));
  const cdp = await ctx.newCDPSession(page), root = await browser.newBrowserCDPSession();
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));

  /** Plays the flight on a page: what each update cost. */
  async function run(what) {
    const alert = what === 'alert', id = alert ? 'flight' : what;
    const live = structuredClone(id === 'onfoot' ? FRAMES.onfoot : FRAMES.cruise);
    if (id === 'tl-turret') Object.assign(live.actor.state, { crew_role: 2 });
    // The flight: every reading a page shows moves the way it does in a fight near the ground.
    const play = ([live, updates, every, hold, alert]) => new Promise(done => {
      if (alert) window.xfd.raise({ text: 'Bench', tone: 'warn' });
      let i = 0;
      const step = () => {
        const l = structuredClone(live), v = l.vehicle, k = hold ? 0 : i;
        if (v) {
          Object.assign(v.flight.instruments, { speed: 180 + 60 * Math.sin(k / 9), radar_altitude: 900 + 40 * Math.sin(k / 12), vertical_speed_indicator: 6 * Math.sin(k / 5), heading: (90 + k * 1.1) % 360, g_meter: { current: 1.5 + Math.sin(k / 7), max: 4 }, hydrogen_fuel: 0.9 - k / 2000 });
          Object.assign(v.flight.instruments.boost, { reserves: 0.6 + 0.3 * Math.cos(k / 8), engaged: Math.floor(k / 20) % 2 === 1 });
          v.shields = { level: 0.6 + 0.3 * Math.sin(k / 8), faces: [0.6 + 0.3 * Math.sin(k / 8)] };
          v.health = 1 - k / 400;
          v.quantum_travel.calibration_ratio = (k % 50) / 50;
        }
        Object.assign(l.actor.vitals, { heart_rate: 75 + 10 * Math.sin(k / 6) });
        window.xfd.telemetry({ link: 'live', port: 2942, actions: [], live: l });
        if (++i < updates) setTimeout(step, every); else setTimeout(done, every);
      };
      step();
    });
    await page.evaluate(play, [live, 1, 50, true]);
    await page.evaluate(id => window.xfd.show(id), id);
    if (await page.evaluate(() => window.xfd.current()) !== id) return null; // this build has no such page
    if (id === 'tl-ship') await page.waitForFunction(() => document.querySelector('.s3-canvas')?.width > 300 && !document.querySelector('.s3').dataset.msg, null, { timeout: 30_000 });
    if (id === 'chart') await page.waitForSelector('#sc-host canvas');
    // Once through unmeasured, so both builds are compiled and drawn before the clock starts.
    await page.evaluate(play, [live, 12, EVERY_MS, false]);
    // Whose law applies counts once it has held for a second, and leaving armistice raises an alert that
    // flashes the whole console: let it come, then end. Lamps that flash for good stay.
    await page.waitForTimeout(700);
    await page.evaluate(play, [live, 1, EVERY_MS, false]);
    await page.waitForFunction(() => !document.querySelector('.banner.show') && document.getAnimations().every(a => a.effect.getComputedTiming().endTime === Infinity), null, { timeout: 15_000 });
    const take = async () => ({ m: await metrics(), c: await cpu(root), n: await page.evaluate(() => ({ ...window.__n })) });
    const a = await take();
    await page.evaluate(play, [live, UPDATES, EVERY_MS, false, alert]);
    const b = await take();
    const at = await page.evaluate(() => window.xfd.current());
    if (at !== id) throw new Error(`${name}: ${id} turned into ${at} during the flight`);
    const per = x => x / UPDATES;
    return { dom: per(b.n.dom - a.n.dom), layouts: per(b.m.LayoutCount - a.m.LayoutCount), styles: per(b.m.RecalcStyleCount - a.m.RecalcStyleCount), redraws: per(b.n.gl - a.n.gl),
      main: per(b.m.TaskDuration - a.m.TaskDuration) * 1000, cpu: per(b.c - a.c) * 1000 };
  }
  /** What stays in memory once everything unused is collected. */
  async function memory() {
    await page.evaluate(() => window.xfd.show('flight'));
    await cdp.send('HeapProfiler.collectGarbage');
    const m = await metrics();
    return { heap: m.JSHeapUsedSize / 1048576, nodes: m.Nodes, listeners: m.JSEventListeners };
  }
  return { run, memory, errors, close: async () => { await browser.close(); server.close(); } };
}

if (!baseDir || !headDir) { console.error('usage: node test/bench.mjs <base ui dir> <head ui dir> [--rounds n] [--pages a,b] [--json file]'); process.exit(2); }
const builds = { base: await start(baseDir, 'base'), head: await start(headDir, 'head') };
const got = Object.fromEntries(PAGES.map(id => [id, { base: [], head: [] }])), mem = { base: [], head: [] };
const skipped = new Set();
/** Measures pages on both builds, one after the other, swapping who goes first. */
async function round(ids, r) {
  for (const [i, id] of ids.entries()) for (const b of (r + i) % 2 ? ['head', 'base'] : ['base', 'head']) {
    const m = await builds[b].run(id);
    if (m) got[id][b].push(m); else skipped.add(id);
  }
}
for (let r = 0; r < ROUNDS; r++) {
  await round(PAGES.filter(id => !skipped.has(id)), r);
  for (const b of ['base', 'head']) mem[b].push(await builds[b].memory());
}
const ids = PAGES.filter(id => !skipped.has(id));
const judge = id => compare(got[id].base, got[id].head);
// A busy runner can slow one build for a while: a page over a timed limit gets as many runs again.
const again = ids.filter(id => judge(id).some(p => p.timed));
for (let r = 0; r < ROUNDS && again.length; r++) await round(again, r);

const num = v => (v >= 1000 ? String(Math.round(v)) : v < 10 ? v.toFixed(2) : v.toFixed(1));
const failed = [];
for (const id of ids) for (const p of judge(id)) failed.push(`${id}: ${p.name} per update went from ${num(p.base)} to ${num(p.head)} (limit ${num(p.limit)})`);
for (const p of compare(mem.base.slice(-1), mem.head.slice(-1), MEMORY)) failed.push(`memory: ${p.name} went from ${num(p.base)} to ${num(p.head)} (limit ${num(p.limit)})`);
for (const p of leaks(mem.head)) failed.push(`memory: ${p.name} grew from ${p.first} to ${p.last} by visiting the same pages again`);
const errors = Object.values(builds).flatMap(b => b.errors);
for (const b of Object.values(builds)) await b.close();

const cols = Object.entries(LIMITS);
const cell = (id, k) => { const [a, b] = ['base', 'head'].map(x => median(got[id][x].map(r => r[k]))); return `${num(a)} → ${num(b)}`; };
const table = [`| Per update | ${cols.map(([, l]) => l.name).join(' | ')} |`, `|---|${cols.map(() => '--:').join('|')}|`,
  ...ids.map(id => `| ${id} | ${cols.map(([k]) => cell(id, k)).join(' | ')} |`), '',
  `Memory: ${Object.entries(MEMORY).map(([k, l]) => `${l.name} ${num(mem.base.at(-1)[k])} → ${num(mem.head.at(-1)[k])}`).join(', ')}.`,
  ...(skipped.size ? [`Not on both builds, so not compared: ${[...skipped].join(', ')}.`] : []),
  ...(again.length ? [`Measured twice: ${again.join(', ')}.`] : [])];
const verdict = errors.length ? ['The console threw errors:', ...errors.slice(0, 5)] : failed.length ? ['Costs more than the base:', ...failed] : ['No page costs more than the base.'];
console.log([...table, '', ...verdict].join('\n'));
if (arg('--json')) writeFileSync(arg('--json'), JSON.stringify({ got, mem }, null, 1));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['### Cost of each page, base → this PR', '', ...table, '', ...verdict.map((v, i) => (i ? `- ${v}` : v + '\n')), ''].join('\n'));
if (errors.length) process.exit(1);
if (failed.length && process.env.PERF_CHANGE === '1') console.log('\nPERF_CHANGE is set: reported, not failed.');
else if (failed.length) { console.error('\nIf the cost is meant, label the PR perf-change.'); process.exit(1); }

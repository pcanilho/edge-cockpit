// The last minute before a loss, drawn once when it is opened (see lib/flights.js for what it holds).
import { esc } from './controls.js';
import { tr } from './lib/i18n.js';

const INK = '#aab4bd', MUTED = '#8f9ba7', AMBER = '#ffb547', RED = '#ff5a4f', CYAN = '#5cc8e6';
const text = (x, y, t, { c = MUTED, a = 'start', s = 14, f = 'var(--body)' } = {}) => `<text x="${x}" y="${y}" fill="${c}" text-anchor="${a}" style="font:500 ${s}px ${f}">${esc(t)}</text>`;
const FACES = { 2: ['front', 'back'], 4: ['front', 'back', 'left', 'right'] };
const MARK = { missile: AMBER, hit: RED, nav: CYAN, scm: CYAN };

/** `l` as flights.lost() made it: time in tenths of a second before the end, and one column a reading. `narrow` fits a phone. */
export function lastMinuteChart(l, narrow = false) {
  const [W, X0, X1] = narrow ? [420, 124, 326] : [960, 150, 830];
  const x = t => X0 + (t + 600) / 600 * (X1 - X0), n = l.t.length;
  let s = '', y = 6;
  const label = (k, h, v) => { s += (k ? text(X0 - 16, y + h / 2 + 5, tr(`hist.last.${k}`), { a: 'end' }) : '') + text(X1 + 16, y + h / 2 + 5, v, { c: INK, s: 16, f: 'var(--mono)' }) + `<line x1="${X0}" x2="${X1}" y1="${y + h}" y2="${y + h}" stroke="#ffffff16"/>`; };
  // A line breaks where the game sent nothing.
  const line = (k, h, min, max, unit) => {
    const col = l[k];
    if (!col?.some(v => v != null)) return;
    let d = '', pen = false;
    col.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(l.t[i]).toFixed(1)} ${(y + h - (v - min) / Math.max(1e-6, max - min) * h).toFixed(1)}`; pen = true; });
    s += `<path d="${d}" fill="none" stroke="${INK}" stroke-width="2"/>`;
    const end = col.findLast(v => v != null);
    label(k, h, `${k === 'g' ? end.toFixed(1) : Math.round(end)}${unit}`);
    y += h + 16;
  };
  const top = col => Math.max(1, ...(col || []).filter(v => v != null));
  if (l.ship) {
    // Shields: a bar for each sample, one row for each face the ship sends, amber from half and red from a quarter.
    const faces = Math.max(0, ...(l.sh || []).map(f => f?.length || 0));
    if (faces) {
      const h = faces > 2 ? 72 : 52, fh = h / faces;
      for (let f = 0; f < faces; f++) for (let i = 0; i < n; i++) {
        const v = l.sh[i]?.[f], w = (i + 1 < n ? x(l.t[i + 1]) - x(l.t[i]) : 2.5) - .6;
        if (v) { const bh = (fh - 3) * v / 100; s += `<rect x="${x(l.t[i]).toFixed(1)}" y="${(y + fh * (f + 1) - bh).toFixed(1)}" width="${Math.max(.8, w).toFixed(1)}" height="${bh.toFixed(1)}" fill="${v < 25 ? RED : v < 50 ? AMBER : INK}"/>`; }
      }
      // Each face by its name, as on the Combat page.
      const names = FACES[faces];
      names?.forEach((f, i) => { s += text(X0 - 16, y + fh * (i + 1) - 5, tr(`hist.last.face.${f}`), { a: 'end', s: 13 }); });
      label(names ? '' : 'sh', h, `${Math.round((l.sh.findLast(v => v) || []).reduce((a, v) => a + (v || 0), 0) / faces)} %`);
      y += h + 16;
    }
    line('hu', 48, 0, 100, ' %');
    line('v', 48, 0, top(l.v), ' m/s');
    const g = (l.g || []).filter(v => v != null);
    line('g', 48, Math.min(0, ...g), top(l.g), ' G');
  } else { line('he', 96, 0, 100, ' %'); line('hr', 96, 40, Math.max(120, top(l.hr)), ''); }
  // Marks: a line through everything, named under it. Names that would touch go on a second row, the rest stay lines.
  const ends = [-Infinity, -Infinity];
  let marks = '';
  for (const m of l.marks) {
    const mx = x(m.t), name = tr(`hist.last.mark.${m.k}`), half = name.length * 4 + 6, row = ends.findIndex(e => mx - half > e);
    marks += `<line x1="${mx.toFixed(1)}" x2="${mx.toFixed(1)}" y1="2" y2="${y - 8}" stroke="${MARK[m.k]}" stroke-width="2" stroke-dasharray="3 5"/>`;
    if (row >= 0) { marks += text(mx, y + 8 + row * 17, name, { c: MARK[m.k], a: 'middle', s: 13 }); ends[row] = mx + half; }
  }
  y += 44;
  for (const t of narrow ? [-600, -300, 0] : [-600, -450, -300, -150, 0]) s += text(x(t), y, `${t / 10} s`, { a: 'middle', s: 13, f: 'var(--mono)' });
  return `<svg viewBox="0 0 ${W} ${y + 8}" aria-hidden="true">${s}${marks}</svg>`;
}

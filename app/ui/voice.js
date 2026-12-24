// The voice behind the callouts: a Windows voice in the console's language, through the web view's
// own speech. Only voices on this PC count: one that sends the words elsewhere is never used.
import { Queue, listen, fresh, nextHeight } from './lib/callouts.js';
import { tr, LANG } from './lib/i18n.js';

const speech = globalThis.speechSynthesis;
const FACE = { front: tr('co.weak.front'), back: tr('co.weak.back'), left: tr('co.weak.left'), right: tr('co.weak.right') };
const SAY = { missile: tr('co.missile'), sink: tr('co.sink'), gearUp: tr('co.gearUp'), gearDown: tr('co.gearDown'), arriving: tr('co.arriving'), arrived: tr('co.arrived') };
const words = c => (c.kind === 'height' ? String(c.n) : c.kind === 'weak' ? FACE[c.face] : SAY[c.kind]);

let voice = null, state = fresh(), wanted = () => [], onVoice = () => {}, said = 0, kinds = '';
function pick() {
  const all = (speech?.getVoices() || []).filter(v => v.localService), want = LANG.toLowerCase(), base = want.slice(0, 2), of = v => v.lang.toLowerCase().replace('_', '-');
  const mine = all.filter(v => of(v).startsWith(base));
  const next = mine.find(v => of(v) === want) || mine.find(v => v.default) || mine[0] || null;
  if (next === voice) return;
  voice = next;
  onVoice();
}
/** Whether Windows has a voice for the console's language. */
export const hasVoice = () => !!voice;

const queue = new Queue(c => speak(words(c)), () => { said++; speech.cancel(); });
function speak(text) {
  const u = new SpeechSynthesisUtterance(text), id = ++said;
  Object.assign(u, { voice, lang: voice.lang, rate: 1.15 });
  // The end of a callout that was cut short says nothing about the one that cut it.
  u.onend = u.onerror = () => { if (id === said) queue.done(performance.now()); };
  speech.speak(u);
}

/** `groups()` gives the callouts wanted now (none while muted); `changed` runs when the voice comes or goes. */
export function init(groups, changed) {
  wanted = groups; onVoice = changed;
  pick();
  speech?.addEventListener?.('voiceschanged', pick);
}
/** One telemetry update (see lib/callouts.js), whatever page is showing. */
export function hear(d) {
  const now = performance.now(), on = wanted();
  if (!on.length || !voice) { if (state.at) { state = fresh(); queue.clear(); } return; }
  // A kind just switched on speaks up about what is already going on.
  if (on.join() !== kinds) { kinds = on.join(); state = { ...state, told: {} }; }
  const r = listen(state, d, now);
  state = r.state;
  for (const c of r.calls) if (on.includes(c.group)) queue.add(c, now);
}
/** Says that callouts are on, to hear that they work, unless there is already something to say. */
export function test() { if (voice && !queue.now) speak(tr('co.on')); }
export function hush() { queue.clear(); }
/** The height called next, for the ladder on Approach. */
export const next = () => nextHeight(state);

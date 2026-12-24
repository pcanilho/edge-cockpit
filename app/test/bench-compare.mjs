// What test/bench.mjs lets through: the limits, and the comparison of two builds against them.

/** Per page. A build fails when it costs more than the base times `times`, plus `plus`.
 *  Counted numbers repeat to a few hundredths, so their limits are tight. The timed ones wander by
 *  5 % (`main` more: it is small), so only a jump well past that counts. */
export const LIMITS = {
  dom: { name: 'DOM changes', times: 1.1, plus: 1 },
  layouts: { name: 'layouts', times: 1.1, plus: 0.3 },
  redraws: { name: '3D redraws', times: 1.1, plus: 0.1 },
  main: { name: 'page ms', times: 1.35, plus: 1.5, timed: true },
  cpu: { name: 'CPU ms', times: 1.25, plus: 2, timed: true },
};
/** For the whole console, after every page was open. */
export const MEMORY = {
  heap: { name: 'JS heap MB', times: 1.15, plus: 1 },
  nodes: { name: 'elements in memory', times: 1.15, plus: 300 },
  listeners: { name: 'event listeners', times: 1.15, plus: 100 },
};
/** Visiting every page again may add this much and no more; anything past it is a leak. */
export const LEAK = { nodes: 100, listeners: 20 };

export const median = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** The numbers of head that are over the limit: [{ key, name, timed, base, head }]. base and head are lists of runs. */
export function compare(base, head, limits = LIMITS) {
  return Object.entries(limits).map(([key, l]) => ({ key, name: l.name, timed: !!l.timed, limit: median(base.map(r => r[key])) * l.times + l.plus, base: median(base.map(r => r[key])), head: median(head.map(r => r[key])) }))
    .filter(r => r.head > r.limit);
}

/** What a build keeps after each round of visits, when it should have come back to the same: [{ name, first, last }]. */
export function leaks(rounds) {
  return Object.entries(LEAK).map(([key, most]) => ({ key, name: MEMORY[key].name, first: rounds[0][key], last: rounds.at(-1)[key], most })).filter(r => r.last - r.first > r.most);
}

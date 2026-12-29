// What stays and what goes is not one member's call: each gives every idea a weight and a priority without seeing the others'
// numbers, and sabha only adds up.

// The weight counts twice as much as the priority, and they are added, not multiplied. In a simulation of three judges who are
// sometimes strict, wrong or fond of their own ideas that gave more right decisions than multiplying. Taking the median,
// leaving out the author's own vote or asking how sure they are did not: with three judges every vote is needed.
export const MOST = 10;
const ENOUGH = 5;
const CLOSE = 0.7;                          // this near to the limit a decision is little better than a coin
const worth = (weight, priority) => (weight ? MOST * ((2 / 3) * (weight / 5) + (1 / 3) * ((priority - 1) / 2)) : 0); // no use, no points
const tenth = (n) => Math.round(10 * n) / 10;

/** The ideas to weigh, with short names: the features of a plan (the last word on each), or the points of a check. */
export function ideas(events, points) {
  if (points) return events.filter((e) => ['FIX', 'IDEA'].includes(e.verb) && !e.person).map((e, i) => ({ id: `P${i + 1}`, who: e.who, text: e.text }));
  const found = new Map();
  for (const e of events) {
    if (e.verb !== 'FEAT' || e.person) continue;
    const key = e.text.split(':')[0].trim().toLowerCase();
    found.set(key, { who: found.get(key)?.who ?? e.who, text: e.text });
  }
  return [...found.values()].map((f, i) => ({ id: `F${i + 1}`, ...f }));
}

/** Everybody gets the ideas in an order of their own, as what stands first is easily liked more. */
export const weighStep = (list, points) => `WEIGH THE IDEAS. ${points ? 'These points came out of the check. What stays is fixed once, then YOU get the result.' : 'These are the parts of the plan. What stays gets built.'} Everybody weighs all of them at the same
moment, and the numbers are added up: nobody decides alone. Answer at once from what you know, without tools or research.
${list.map((f) => [Math.random(), `  ${f.id}: ${f.text}`]).sort((a, b) => a[0] - b[0]).map(([, l]) => l).join('\n')}
Judge the idea, not whose it is or where it stands in the list. One line for each, your own too, by the same measure:
  WEIGH>all ${list[0].id} 4x2 reason in at most 8 words
First number, the weight: how much better the result gets for YOU. 0 it gets worse or does not matter, 3 it helps, 5 it makes the result.
Second number, the priority: 1 could be in, 2 should be in, 3 must be in. Use the whole scale: if all is a must, nothing is chosen.`;

/** Adds up. An idea nobody weighed stays, as nobody spoke against it. */
export function weigh(list, events) {
  return list.map((f) => {
    const by = {};
    for (const e of events) {
      const m = e.verb === 'WEIGH' && /^([FP]\d+)\b[\s:]*([0-5])\s*[x×*]\s*([1-3])\b/i.exec(e.text);
      if (m && m[1].toUpperCase() === f.id) by[e.who] = tenth(worth(+m[2], +m[3]));
    }
    const all = Object.values(by);
    const score = all.length ? tenth(all.reduce((a, b) => a + b, 0) / all.length) : null;
    return { ...f, by: Object.fromEntries(Object.entries(by).sort()), score, stays: score === null || score >= ENOUGH, close: score !== null && Math.abs(score - ENOUGH) < CLOSE };
  }).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

const line = (f) => `${f.id} ${f.text} [${f.score ?? 'not weighed'}${f.close ? ', close call' : ''}]`;
export const outcome = (list) => ['stays', 'left out'].map((name, k) => [name, list.filter((f) => f.stays === !k)]).filter(([, some]) => some.length)
  .map(([name, some]) => `${name}: ${some.map(line).join(' | ')}`).join('. ');

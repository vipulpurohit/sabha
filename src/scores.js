// What each exact model and effort level turned out to be good at, measured from finished sessions.
// Every row comes from a session log, so nothing is stored twice. Rows hold no prompts, names, folders or exact times.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOME, ids, read } from './store.js';

export const KINDS = ['code', 'debug', 'test', 'review', 'research', 'plan', 'design', 'writing', 'data', 'media', 'talk', 'other'];
export const kindOf = (word) => (KINDS.includes(word) ? word : 'other');

/** One row for each finished task, and one for each member's part in a discussion that needed no tasks. */
export function rows(events) {
  const month = new Date(events[0]?.at ?? Date.now()).toISOString().slice(0, 7);
  const who = {};                                   // member id → the exact model and level of its latest turn
  const all = [];
  let goal = [];                                    // the rows of the current goal, which the person's overall rating is about
  const task = (e) => all.findLast((r) => r.task === e.task);
  const add = (r) => { all.push(r); goal.push(r); return r; };
  for (const e of events) {
    if (e.verb === 'STEP' && e.goal) goal = [];
    else if (e.verb === 'TURN') who[e.agent] = { cli: e.cli, model: e.model ?? 'default', level: e.level ?? 'default' };
    else if (e.verb === 'TASK') add({ task: e.task, kind: kindOf(e.kind), id: e.to, edit: !!e.edit, reviews: [], rates: [] });
    else if (e.verb === 'MOVE') Object.assign(task(e) ?? {}, { id: e.to });
    else if (e.verb === 'DONE' || e.verb === 'STUCK') Object.assign(task(e) ?? {}, { result: e.verb === 'DONE' ? 'done' : 'stuck', by: who[e.who] });
    else if (e.verb === 'REVIEW') task(e)?.reviews.push(e.ok);
    else if (e.verb === 'RATE' && e.person) for (const r of e.task ? [task(e)] : goal) { if (r) r.person = e.score; }
    else if (e.verb === 'RATE' && who[e.who]) {
      const row = e.task ? task(e) : goal.find((r) => r.kind === 'talk' && r.id === e.to) ?? add({ kind: 'talk', id: e.to, by: who[e.to], result: 'done', rates: [] });
      row?.rates.push({ ...who[e.who], score: e.score });
    }
  }
  return all.filter((r) => r.result && r.by).map((r) => ({ month, kind: r.kind, ...r.by, result: r.result,
    ...(r.reviews?.length ? { reviews: r.reviews.length, passed: r.reviews[0] } : {}), peers: r.rates, ...(r.person ? { person: r.person } : {}) }));
}

export const mine = () => ids().flatMap((id) => rows(read(id)));

/** Rows other people shared: files that came with sabha (scores/) and files put in ~/.sabha/shared. */
export function shared() {
  return [path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scores'), path.join(HOME, 'shared')].filter((d) => fs.existsSync(d))
    .flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(d, f)))
    .flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)).flatMap((line) => {
      try {
        const r = JSON.parse(line);
        return KINDS.includes(r.kind) && [r.cli, r.model, r.level].every((x) => typeof x === 'string' && x.length < 80) && Array.isArray(r.peers) ? [r] : [];
      } catch {
        return [];
      }
    });
}

/** 1 to 5. The person's own rating wins; else the colleagues' average; a task it could not do counts 1. */
export function score(row) {
  if (row.person) return row.person;
  if (row.result === 'stuck') return 1;
  const given = row.peers.map((p) => p.score).filter((s) => s >= 1 && s <= 5);
  return given.length ? given.reduce((a, b) => a + b, 0) / given.length : null;
}

/** model@level → {kinds: {code: {mean, n}}, mean, n, edits, passed}, best first. */
export function table(all) {
  const by = new Map();
  for (const r of all) {
    const s = score(r);
    if (s === null) continue;
    const key = `${r.cli}/${r.model}@${r.level}`;
    if (!by.has(key)) by.set(key, { key, cli: r.cli, model: r.model, level: r.level, kinds: {}, sum: 0, n: 0, edits: 0, passed: 0 });
    const m = by.get(key);
    const k = (m.kinds[r.kind] ??= { sum: 0, n: 0 });
    k.sum += s; k.n++; m.sum += s; m.n++;
    if (r.reviews) { m.edits++; if (r.passed) m.passed++; }
  }
  for (const m of by.values()) {
    m.mean = m.sum / m.n;
    for (const k of Object.values(m.kinds)) k.mean = k.sum / k.n;
  }
  return [...by.values()].sort((a, b) => b.mean - a.mean || b.n - a.n);
}

/** The exact model behind each name that was asked for ("sonnet", or nothing for a tool's own choice), as last reported. */
export function exactNames() {
  const names = {};
  for (const id of ids()) for (const e of read(id)) if (e.verb === 'TURN' && e.model) names[`${e.cli}/${e.asked ?? ''}`] ??= e.model;
  return names;
}

/** The results of a member's model: at its level, else at any. */
export function results(member, tab, names) {
  const model = names[`${member.cli}/${member.model ?? ''}`] ?? member.model ?? 'default';
  const same = tab.filter((t) => t.cli === member.cli && t.model === model);
  return same.find((t) => t.level === (member.level ?? 'default')) ?? same[0];
}

/** One line for the prompts, so that the vote and the plan rest on results and not on reputation. */
export function record(member, tab, names) {
  const m = results(member, tab, names);
  if (!m) return 'no results yet';
  const kinds = Object.entries(m.kinds).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `${k} ${v.mean.toFixed(1)} (${v.n})`);
  return `${kinds.join(', ')}${m.edits ? `; ${m.passed} of ${m.edits} changes passed review first time` : ''}${m.level === (member.level ?? 'default') ? '' : ` [measured at ${m.level} effort]`}`;
}

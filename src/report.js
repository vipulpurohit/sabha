// Two files made from the log alone, so they cost no tokens: the report (what the person asked for) and the insights (how the
// team worked, and what wasted tokens, held somebody up or hurt the result).
import fs from 'node:fs';
import path from 'node:path';
import { dir, read, readNote } from './store.js';
import { definition } from './sutra.js';

const day = (at) => new Date(at).toLocaleString('sv').slice(0, 16);
export const reportName = (id) => `report-${id}.md`;

/** What the lead told the person, turn by turn: one turn may hold several lines, and a question that is theirs to decide. */
export function results(events) {
  const found = [];
  for (const [i, e] of events.entries()) {
    if (e.verb !== 'TURN') continue;
    const rest = events.slice(i + 1);
    const lines = rest.slice(0, rest.findIndex((l) => l.who !== e.agent) >>> 0);
    const says = lines.filter((l) => l.verb === 'SAY');
    if (says.length) found.push({ at: e.at, says: says.map((l) => l.text), asks: lines.filter((l) => l.verb === 'ASK' && l.to === 'you').map((l) => l.text), see: lines.find((l) => l.see)?.see });
  }
  return found;
}

/** Every result of a session, the newest first, in one file in its folder. Gives the path, or nothing when there is no result yet. */
export function saveReport(id, cwd) {
  const events = read(id);
  const terms = Object.fromEntries(events.map(definition).filter(Boolean));
  const plain = (t) => t.replace(/\$[\w-]+/g, (w) => terms[w] ?? w);
  const parts = results(events).reverse().map(({ at, says, asks, see }) => {
    let detail = '';
    try {
      detail = see ? `\n${plain(readNote(id, see)).trim()}\n` : '';
    } catch { /* the note was deleted; the lines above it still stand */ }
    return `${day(at)}\n\n${says.map((t) => `**${plain(t)}**\n`).join('\n')}${asks.map((t) => `\n**To decide:** ${plain(t)}\n`).join('')}${detail}`;
  });
  if (!parts.length) return;
  const goal = events.find((e) => e.verb === 'MSG')?.text.split('\n')[0] ?? id;
  const file = path.join(cwd, reportName(id));
  fs.writeFileSync(file, `# ${goal}\n\n_Written by sabha, session ${id}. It is written again after every result, so keep changes of your own in a copy._\n\n${
    parts.map((p, i) => `## ${i ? 'Earlier result' : 'Result'}, ${p}`).join('\n')}\n---\nAll notes of the team: ${dir(id, 'notes')}\n`);
  return file;
}

const STEP = { open: 'First thoughts', cross: 'Discussion', plan: 'Planning', work: 'Work', score: 'Rating each other' };
const time = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);
const short = (n) => (n < 1000 ? String(n) : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`);
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const sum = (list, get) => list.reduce((a, x) => a + (get(x) ?? 0), 0);

const complete = (e) => e.tokens && !e.unmetered && !e.spansGap;
const partial = (list) => list.filter((e) => e.tokens && !complete(e)).length;

/** What the log shows about the way of working. Every problem is measured, not guessed; tips are the members' own words. */
export function insights(events) {
  const tasks = new Map();
  const turns = [];
  let step;
  for (const e of events) {
    const t = tasks.get(e.task);
    if (e.verb === 'STEP') step = e.step;
    else if (e.verb === 'TASK') tasks.set(e.task, { id: e.task, to: e.to, found: [], rates: [] });
    else if (e.verb === 'TURN' || e.verb === 'LOST') turns.push({ ...e, what: e.spansGap ? 'Across turns' : e.aside ? 'Answers to you' : t ? (t.to !== e.agent ? 'Reviews' : t.found.length ? 'Fixes' : 'Work') : STEP[step] ?? 'Answers to you' });
    else if (t && e.verb === 'REVIEW') t.found.push(e.found ?? 0);
    else if (t && e.verb === 'MOVE') t.to = e.to;
    else if (t && e.verb === 'RATE') t.rates.push(e);
  }
  const problems = [];
  const lost = (why) => turns.filter((e) => e.verb === 'LOST' && e.why === why);
  const byMember = (list) => Map.groupBy(list, (e) => e.agent);
  for (const t of tasks.values()) {
    const open = t.found.at(-1);
    if (t.found.filter(Boolean).length > 1) {
      problems.push(`Tokens: #${t.id} went through ${count(t.found.length, 'review')}, which found ${t.found.join(', ')} defects${open ? `; the last ${open} were not checked again` : ''}. A clearer test of when it is done, or a smaller task, saves rounds.`);
    } else if (open) problems.push(`Result: #${t.id} was closed with ${count(open, 'review point')} open.`);
    const mean = sum(t.rates, (r) => r.score) / t.rates.length;
    if (mean <= 2.5) problems.push(`Result: #${t.id} by ${t.to} was rated ${mean.toFixed(1)} of 5: ${t.rates.map((r) => r.text).filter(Boolean).join(' / ')}`);
  }
  const used = (e) => (complete(e) ? e.tokens.in + e.tokens.out : 0);
  const all = sum(turns, used);
  const checks = sum(turns.filter((e) => ['Reviews', 'Fixes'].includes(e.what)), used);
  if (checks > all / 2) problems.push(`Tokens: reviews and fixes took ${Math.round((100 * checks) / all)}% of measured uncached input and output tokens (${short(checks)} of ${short(all)}) (${turns.filter(complete).length} of ${turns.length} turns metered).`);
  for (const [who, list] of byMember(turns)) {
    const large = list.filter((e) => complete(e) && e.tokens.in > 20_000);
    if (large.length) problems.push(`Tokens: ${who} used over 20k uncached input tokens in ${count(large.length, 'turn')} (${short(sum(large, (e) => e.tokens.in))} combined).`);
  }
  if (lost('interrupted').length) problems.push(`Sync: ${count(lost('interrupted').length, 'turn')} had to start again because of a message, after ${time(sum(lost('interrupted'), (e) => e.ms))} of work.`);
  for (const [who, list] of byMember(lost('error'))) problems.push(`Sync: ${who} failed ${count(list.length, 'time')}: ${list.at(-1).error}`);
  for (const [who, list] of byMember(turns.filter((e) => e.refused))) {
    problems.push(`Tokens: ${who} reached ${count(sum(list, (e) => e.refused), 'time')} for a tool it may not use. Give it work that needs none, or say so in the task.`);
  }
  for (const e of events) {
    if (e.verb === 'STUCK') problems.push(`Result: #${e.task} was not done: ${e.text}`);
    const wasted = e.verb === 'DROP' && turns.filter((t) => t.task === e.task && t.n < e.n);        // dropped before anybody began is just a better plan
    if (wasted?.length) problems.push(`Tokens: #${e.task} was dropped after ${count(wasted.length, 'turn')}: ${e.text}`);
    if (e.verb === 'ASK' && turns.some((t) => t.agent === e.to) && !turns.some((t) => t.agent === e.to && t.n > e.n)) problems.push(`Sync: ${e.to} never got to answer ${e.who}: ${e.text}`);
  }
  return { problems, tips: events.filter((e) => e.verb === 'TIP').map((e) => `${e.who}: ${e.text}`), turns };
}

/** The part of the log from the last request of the person, or from the one before it. */
export function request(events, back = 0) {
  const starts = events.filter((e) => e.verb === 'STEP' && e.goal).map((e) => e.n);
  const from = starts.at(-1 - back);
  return from ? events.filter((e) => e.n >= from && !(back && e.n >= starts.at(-back))) : [];
}

export function insightsText(id) {
  const events = read(id);
  const { problems, tips, turns } = insights(events);
  const table = (title, key) => [`| ${title} | Turns | Time | Uncached input | Cached input | Output | Total tokens | Metered turns | Refusal retries |`, '|---|---|---|---|---|---|---|---|---|',
    ...[...Map.groupBy(turns, (e) => e[key]), ['Total', turns]].map(([name, list]) => {
      const known = list.filter((e) => e.tokens);
      const tokens = (k) => (known.length ? short(sum(known, (e) => e.tokens[k])) : '–');
      const total = known.length ? short(sum(known, ({ tokens: t }) => t.in + t.cached + t.out)) : '–';
      const retries = list.filter((e) => Number.isInteger(e.refusalRetries) || e.attempts).map((e) => (Number.isInteger(e.refusalRetries) ? e.refusalRetries : e.attempts - 1));
      return `| ${name} | ${list.length} | ${list.some((e) => e.ms) ? time(sum(list, (e) => e.ms)) : '–'} | ${tokens('in')} | ${tokens('cached')} | ${tokens('out')} | ${total} | ${list.filter(complete).length}/${list.length}${partial(list) ? ` (+${partial(list)} incomplete)` : ''} | ${retries.length ? sum(retries, (n) => n) : '–'} |`;
    })];
  const versions = [...new Set(events.map((e) => e.version).filter(Boolean))];
  return [`# How the team worked: ${id}`, '', `_From the log, ${day(events.at(-1).at)}${versions.length ? `, sabha ${versions.join(', ')}` : ''}. Log: ${dir(id, 'log.jsonl')}_`, '',
    '## To improve', '', ...(problems.length ? problems.map((p) => `- ${p}`) : ['Nothing stands out.']), '',
    ...(tips.length ? ['## What the members say', '', ...tips.map((t) => `- ${t}`), ''] : []),
    '## Where time and tokens went', '', 'Totals include cached input and available partial readings. Metered turns and review shares count only complete readings. Across turns groups usage spanning gaps. Turns include failed and interrupted runs. Older logs may omit retries.', '', ...table('Kind of work', 'what'), '', ...table('Member', 'agent'), ''].join('\n');
}

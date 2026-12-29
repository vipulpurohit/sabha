// Two files made from the log alone, so they cost no tokens: the report (what the person asked for) and the insights (how the
// team worked, and what wasted tokens, held somebody up or hurt the result).
import fs from 'node:fs';
import path from 'node:path';
import { dir, read, readNote } from './store.js';
import { decide, definition } from './sutra.js';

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

/** The decisions in short, each with what it replaced. */
export const decisions = (decided) => [...decided.values()].map((d) => `${d.topic ? `${d.topic}: ` : ''}${d.text}${d.was.length ? ` (changed; before: ${d.was.at(-1)})` : ''}`);

/** The same from a part of the log. */
function decidedIn(events) {
  const decided = new Map();
  for (const e of events) if (e.verb === 'DEC') decide(decided, e);
  return decisions(decided);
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
    // what was decided for the request that this result answers
    const upto = events.findIndex((e) => e.verb === 'TURN' && e.at === at);
    const until = events.findIndex((e, i) => i > upto && e.verb === 'STEP');
    const before = events.slice(0, until < 0 ? undefined : until);
    const chosen = decidedIn(request(before));
    if (chosen.length) detail = `\n### What was decided\n\n${chosen.map((d) => `- ${plain(d)}`).join('\n')}\n${detail}`;
    const weighed = request(before).filter((e) => e.verb === 'WEIGHED').flatMap((e) => e.ideas);
    if (weighed.length) detail += `\n### How the ideas were weighed\n\nPoints from each member, for weight and priority together; the average decides.\n\n${weighed.map((f) => `- ${f.stays ? 'In' : 'Left out'}, ${f.score ?? 'not weighed'}${f.close ? ' (close call)' : ''}: ${plain(f.text)} (${Object.entries(f.by).map(([w, n]) => `${w} ${n}`).join(', ')})`).join('\n')}\n`;
    return `${day(at)}\n\n${says.map((t) => `**${plain(t)}**\n`).join('\n')}${asks.map((t) => `\n**To decide:** ${plain(t)}\n`).join('')}${detail}`;
  });
  if (!parts.length) return;
  const goal = events.find((e) => e.verb === 'MSG')?.text.split('\n')[0] ?? id;
  const file = path.join(cwd, reportName(id));
  fs.writeFileSync(file, `# ${goal}\n\n_Written by sabha, session ${id}. It is written again after every result, so keep changes of your own in a copy._\n\n${
    parts.map((p, i) => `## ${i ? 'Earlier result' : 'Result'}, ${p}`).join('\n')}\n---\nAll notes of the team: ${dir(id, 'notes')}\n`);
  return file;
}

const STEP = { draft: 'Spec', improve: 'Improving the spec', plan: 'Planning', work: 'Work', weigh: 'Weighing', look: 'Reviews', finish: 'Fixes and report', open: 'First thoughts', cross: 'Discussion', score: 'Rating each other' };
const time = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);
const short = (n) => (n < 1000 ? String(n) : n < 1e6 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`);
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const sum = (list, get) => list.reduce((a, x) => a + (get(x) ?? 0), 0);

const complete = (e) => e.tokens && !e.unmetered && !e.spansGap;
const partial = (list) => list.filter((e) => e.tokens && !complete(e)).length;

/** Work done a second time: fixes after a review, and tasks given out after the first ones were finished. */
const rework = (e) => e.what.startsWith('Fixes') || (e.what === 'Work' && e.works > 1);

/** The last request in numbers, to compare teams, versions and single tools with each other. */
export function metrics(events) {
  const part = request(events);
  const { turns } = insights(part);
  const many = (...verbs) => part.filter((e) => verbs.includes(e.verb) && !e.person).length;
  const tokens = (list) => {
    const t = Object.fromEntries(['in', 'cached', 'out'].map((k) => [k, sum(list, (e) => e.tokens?.[k])]));
    return { ...t, total: t.in + t.cached + t.out };
  };
  const phase = (e) => (rework(e) ? 'rework' : e.what === 'Work' ? 'making' : e.what === 'Rating each other' ? 'rating' : e.what === 'Reviews' || (['Planning', 'Weighing'].includes(e.what) && e.works) ? 'checking' : 'thinking');
  const seconds = {};
  const steps = part.filter((e) => e.verb === 'STEP');
  steps.forEach((e, i) => { if (e.step !== 'wait') seconds[e.step] = Math.round((seconds[e.step] ?? 0) + ((steps[i + 1] ?? part.at(-1)).at - e.at) / 1000); });
  const group = (key) => Object.fromEntries([...Map.groupBy(turns, key)].map(([k, list]) => [k, { turns: list.length, seconds: Math.round(sum(list, (e) => e.ms) / 1000), ...tokens(list) }]));
  const edits = part.filter((e) => e.verb === 'TASK' && e.edit);
  const mean = (list) => (list.length ? Math.round((10 * sum(list, (e) => e.score)) / list.length) / 10 : null);
  const rates = part.filter((e) => e.verb === 'RATE');
  return {
    version: part.find((e) => e.version)?.version, seconds, turns: turns.length, notMeasured: turns.filter((e) => !complete(e)).length, tokens: tokens(turns),
    phases: group(phase), members: group((e) => e.agent),
    lookups: sum(turns, (e) => e.looked), ideas: { weighed: sum(part.filter((e) => e.verb === 'WEIGHED'), (e) => e.ideas.length), stay: sum(part.filter((e) => e.verb === 'WEIGHED'), (e) => e.ideas.filter((f) => f.stays).length) }, questions: part.filter((e) => e.verb === 'ASK' && e.to === 'you').length, objections: many('NO'), decisions: many('DEC'),
    changed: [...part.filter((e) => e.verb === 'DEC').reduce((m, e) => decide(m, e) ?? m, new Map()).values()].reduce((a, d) => a + d.was.length, 0),
    tasks: many('TASK'), makers: new Set(edits.map((e) => e.to)).size, reviews: many('REVIEW'), defects: sum(part.filter((e) => e.verb === 'REVIEW'), (e) => e.found),
    interrupted: turns.filter((e) => e.why === 'interrupted').length, failed: turns.filter((e) => e.why === 'error').length,
    score: { team: mean(rates.filter((e) => !e.person)), person: mean(rates.filter((e) => e.person)) },
  };
}

/** What the log shows about the way of working. Every problem is measured, not guessed; tips are the members' own words. */
export function insights(events) {
  const tasks = new Map();
  const turns = [];
  let step, works = 0;
  for (const e of events) {
    const t = tasks.get(e.task);
    if (e.verb === 'STEP') {
      step = e.step;
      if (step === 'work') works++;
    }
    else if (e.verb === 'TASK') tasks.set(e.task, { id: e.task, to: e.to, found: [], rates: [] });
    else if (e.verb === 'TURN' || e.verb === 'LOST') turns.push({ ...e, works, what: e.spansGap ? 'Across turns' : e.aside ? 'Answers to you' : t ? (t.to !== e.agent ? 'Reviews' : t.found.length ? 'Fixes' : 'Work') : STEP[step] ?? 'Answers to you' });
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
    } else if (open && !turns.some((e) => e.what === STEP.finish)) problems.push(`Result: #${t.id} was closed with ${count(open, 'review point')} open.`);
    const mean = sum(t.rates, (r) => r.score) / t.rates.length;
    if (mean <= 2.5) problems.push(`Result: #${t.id} by ${t.to} was rated ${mean.toFixed(1)} of 5: ${t.rates.map((r) => r.text).filter(Boolean).join(' / ')}`);
  }
  const used = (e) => (complete(e) ? e.tokens.in + e.tokens.out : 0);
  const all = sum(turns, used);
  const checks = sum(turns.filter((e) => /^(Reviews|Fixes)/.test(e.what)), used);
  if (checks > all / 2) problems.push(`Tokens: reviews and fixes took ${Math.round((100 * checks) / all)}% of measured uncached input and output tokens (${short(checks)} of ${short(all)}) (${turns.filter(complete).length} of ${turns.length} turns metered).`);
  for (const [who, list] of byMember(turns)) {
    const large = list.filter((e) => complete(e) && e.tokens.in > 20_000);
    if (large.length) problems.push(`Tokens: ${who} used over 20k uncached input tokens in ${count(large.length, 'turn')} (${short(sum(large, (e) => e.tokens.in))} combined).`);
  }
  const again = sum(turns.filter(rework), used);
  if (again > all / 3) problems.push(`Tokens: ${Math.round((100 * again) / all)}% of measured uncached input and output went into making things again. More research and a clearer brief before the work saves that.`);
  if (events.some((e) => e.verb === 'STEP' && ['improve', 'cross'].includes(e.step)) && turns.some((e) => e.what === 'Work') && !sum(turns, (e) => e.looked)) problems.push('Result: the team planned without looking anything up on the web.');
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
  const m = metrics(events);
  const share = (name) => { const t = (p) => p.in + p.out; const whole = sum(Object.values(m.phases), t); return whole && m.phases[name] ? `${Math.round((100 * t(m.phases[name])) / whole)}%` : '0%'; };
  const versions = [...new Set(events.map((e) => e.version).filter(Boolean))];
  return [`# How the team worked: ${id}`, '', `_From the log, ${day(events.at(-1).at)}${versions.length ? `, sabha ${versions.join(', ')}` : ''}. Log: ${dir(id, 'log.jsonl')}_`, '',
    '## To improve', '', ...(problems.length ? problems.map((p) => `- ${p}`) : ['Nothing stands out.']), '',
    ...(tips.length ? ['## What the members say', '', ...tips.map((t) => `- ${t}`), ''] : []),
    '## The last request in numbers', '',
    `- Uncached tokens: ${['thinking', 'making', 'checking', 'rework', 'rating'].map((p) => `${p} ${share(p)}`).join(', ')}`,
    `- Thinking: ${m.lookups} web lookups, ${m.ideas.weighed} ideas weighed, ${m.ideas.stay} stayed, ${m.questions} questions to you, ${m.objections} objections, ${m.decisions} decisions, ${m.changed} of them changed later`,
    `- Making: ${m.tasks} tasks, ${m.makers} makers of files, ${m.reviews} reviews with ${m.defects} points to fix`,
    `- Score: ${m.score.team ?? '–'} by the team, ${m.score.person ?? '–'} by you (sabha rate)`, '',
    '## Where time and tokens went', '', 'Totals include cached input and available partial readings. Metered turns and review shares count only complete readings. Across turns groups usage spanning gaps. Turns include failed and interrupted runs. Older logs may omit retries.', '', ...table('Kind of work', 'what'), '', ...table('Member', 'agent'), ''].join('\n');
}

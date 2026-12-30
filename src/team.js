// The team at work on one session, one after the other: the first drafts the spec → the second improves it → the third corrects it and
// builds → everybody checks the result once → one fixes and reports. There is one check and one fix, never a second round. What goes into
// the plan and into the fix is weighed by all. When the request can mean two things, they ask the person before anything else.
// Everything is read back from the log, so a session that was stopped, or whose runner died, goes on where it was.
import fs from 'node:fs';
import path from 'node:path';
import pkg from '../package.json' with { type: 'json' };
import { baseline, usage } from './usage.js';
import { ALL_LEVELS, atLevel, available, LEVELS, run, team, usual } from './agents.js';
import { KNOWN } from './models.js';
import { insights, insightsText, request, saveReport } from './report.js';
import { exactNames, KINDS, kindOf, mine, record, results, shared, table } from './scores.js';
import { config, diary, dir, HOME, lock, post, read, readNote, unlock, writeLive, writeNote } from './store.js';
import { snapshot, changeSummary, lookStep } from './review.js';
import { page, pictures } from './look.js';
import { fileSummary } from './search.js';
import { ideas, MOST, outcome, weigh, weighStep } from './weigh.js';
import { decide, definition, GRAMMAR, parse, write } from './sutra.js';

const GAVE_UP = 30_000;                                                      // whoever says so soon that it cannot be done has not tried
const WAVES = 6;                    // how often the lead may hand out more work for one request
const TALK = ['IDEA', 'FACT', 'ASK', 'ANS', 'OK', 'NO', 'DEF'];
const SAMPLE = 'If YOU left something open, choose a believable sample, finish the job with it and tell YOU what is made up. Never leave blanks.';
const PACE = `Work fast. Do at the same time what does not depend on each other. No command may take longer than 2 minutes, and all
fetching of a turn together no longer than 3: then sabha stops you, as the others wait. A source that is slow or
refuses you gets no third try: take another, or do without. Fetch only what you will use.`;
export const SETTINGS = {
  team: 'who takes part: a list of cli, cli/model or cli/model@level',
  lead: 'the member that drafts, and at the end fixes and reports',
  order: 'who drafts, who improves, who builds, and who fixes and reports at the end, such as codex,gemini,claude,codex',
  level: 'one level for every AI without its own model or effort: low, mid, high, xhigh; auto = the first one says how hard the task is; own = as each tool is set',
  talk: 'yes = only discuss, change no files',
  auto: 'yes = start work without asking you anything: neither questions nor your approval of the plan',
  score: 'no = do not rate each other\'s work',
  wishes: 'how the team should work, in your own words',
};

/** Where a session stands, from its log. */
export function fold(events) {
  const s = { step: 'wait', stepAt: 0, round: 0, wave: 0, set: {}, lead: null, tasks: new Map(), threads: {}, seen: {}, turns: {}, spoke: {}, out: {}, heard: 0, defs: {}, said: [], asked: null, aside: null, made: new Set(), goalAt: 0, question: null, decided: new Map(), line: [], final: null, asks: null, points: false, power: null, judged: null, agreed: null, halt: null, path: [] };
  for (const e of events) {
    e.made?.forEach((f) => s.made.add(f));
    if (e.verb === 'START') Object.assign(s, { cwd: e.cwd, root: e.root, at: e.at });
    else if (e.verb === 'FOLDER') Object.assign(s, { cwd: e.cwd, root: e.root, threads: {}, made: new Set(e.brought) }); // some tools keep a conversation per folder, so all start anew from the log
    else if (e.verb === 'STEP') {
      Object.assign(s, { step: e.step, stepAt: e.n, round: e.round ?? 0, wave: e.wave ?? 0, heard: e.upto ?? s.heard });
      Object.assign(s, { asks: e.asks ?? null, points: !!e.points, halt: null });
      s.path = e.goal ? [e.step] : [...s.path, e.points ? 'judge' : e.step];     // the way of this request; judge: the weighing after the check
      if (['open', 'draft'].includes(e.step)) s.opened = true;           // open: before 0.4.0
      s.about = e.asked;
      s.begins = !!e.goal;
      if (e.goal) Object.assign(s, { goalAt: e.n, decided: new Map(), judged: null, agreed: null });
      if (e.step === 'plan') s.asked = null;
      if (e.step === 'wait') s.approved = false;
    } else if (e.verb === 'TURN') {
      s.threads[e.agent + (e.apart ? ' apart' : '')] = { id: e.thread, seen: e.seen };
      s.aside = e.aside ? e.agent : null;
      s.seen[e.agent] = e.seen;
      s.spoke[e.agent] = e.n;
      delete s.out[e.agent];
      s.turns[e.agent] = (s.turns[e.agent] ?? 0) + 1;
      if (s.step === 'finish' || (['draft', 'plan'].includes(s.step) && e.agent === s.lead)) s.heard = Math.max(s.heard, e.seen); // the lead has read what the person said
    } else if (['STOP', 'ERROR'].includes(e.verb)) s.halt = e.verb;
    else if (e.verb === 'OUT') s.out[e.agent] = e.text;
    else if (e.verb === 'HEARD') s.heard = e.upto;
    else if (e.verb === 'SET') {
      s.set[e.key] = e.value;
      if (e.key === 'lead') s.lead = e.value === 'vote' ? null : e.value;
      if (e.key === 'order' && e.value) s.lead = e.value.split(',')[0].trim();
    } else if (e.verb === 'LEAD') Object.assign(s, { lead: e.to, line: e.line ?? s.line, final: e.final ?? s.final });
    else if (e.verb === 'LEVEL') s.power = e;
    else if (e.verb === 'SIZE') {
      const [, level, why] = /^(low|mid|medium|high|xhigh)\b[\s:,.–-]*(.*)$/i.exec(e.text) ?? [];
      if (level) s.agreed = null;
      if (level) s.judged = { n: e.n, level: level.toLowerCase().replace('medium', 'mid'), why };
    } else if (e.verb === 'APPROVE') Object.assign(s, { approved: true, agreed: e.level ?? null });
    else if (e.verb === 'MSG') {
      s.said.push(e);
      if (e.who === 'you') s.question = null;
    } else if (e.verb === 'ASK' && e.to === 'you') s.question = e.who;
    else if (e.verb === 'DEC') decide(s.decided, e);
    else if (e.verb === 'SAY') for (const t of s.tasks.values()) t.closed = t.passed === false;
    else if (e.verb === 'TASK') s.tasks.set(e.task, { ...e, id: e.task, after: e.after ?? [], status: 'todo' });
    else if (s.tasks.has(e.task)) {
      const t = s.tasks.get(e.task);
      if (e.verb === 'DONE') Object.assign(t, { status: 'done', result: e.text, doneAt: e.n });
      if (e.verb === 'STUCK') Object.assign(t, { status: 'stuck', result: e.text });
      if (e.verb === 'DROP') t.status = 'dropped';
      if (e.verb === 'MOVE') t.to = e.to;
      if (e.verb === 'REVIEW') Object.assign(t, { passed: e.ok, checkedBy: e.by });
    }
    // what a member asks of a colleague while it answers the person: nobody has a turn to do it, so the lead must give it out
    if (s.aside && s.aside === e.who && ['ASK', 'IDEA'].includes(e.verb) && !['all', 'you', e.who].includes(e.to)) s.asked = { n: e.n, who: e.who, to: e.to };
    const def = definition(e);
    if (def) s.defs[def[0]] = def[1];
  }
  s.fresh = s.said.filter((e) => e.n > s.heard && !(s.seen[e.to] >= e.n)); // a message to one member needs only that member
  return s;
}

/** A setting: what was said in this session, else the usual choice from the config. */
export const setting = (s, key, cfg = config()) => s.set[key] ?? cfg[key];

/** The level for all, if there is one. */
const levelFor = (s, cfg) => ((level) => (level === 'own' ? undefined : level))(setting(s, 'level', cfg));

/** With auto: a level the team thinks the task needs and that costs the person much. It waits for their yes, and until then all stay at mid. */
export const proposal = (s, cfg = config()) => (levelFor(s, cfg) === 'auto' && !s.agreed && ['high', 'xhigh'].includes(s.judged?.level) ? s.judged : null);

/** The members of a session, with the models and efforts of its level. */
export const membersOf = (s, cfg, clis) => team(setting(s, 'team', cfg), clis, levelFor(s, cfg) ? s.power?.models : {});
const yes = (v) => /^(yes|true|on|1)$/i.test(String(v ?? ''));

export function checkSetting(key, value, clis) {
  if (!Object.hasOwn(SETTINGS, key)) throw new Error(`There is no setting "${key}". Settings: ${Object.keys(SETTINGS).join(', ')}`);
  if (key === 'team') team(value, clis);
  if (key === 'order' && !/^[\w-]+(\s*,\s*[\w-]+){0,3}$/.test(value)) throw new Error('order is a list of at most 4 members: who drafts, improves, builds, and fixes at the end; such as codex,gemini,claude,codex');
  if (key === 'level' && !ALL_LEVELS.includes(value)) throw new Error(`level is one of ${ALL_LEVELS.join(', ')}`);
  if (['talk', 'auto', 'score'].includes(key) && !/^(yes|no)$/.test(value)) throw new Error(`${key} is yes or no`);
}

const describe = (m, tab, names) => `- ${m.id}: ${m.name}, model ${m.model ?? 'its default'}, effort ${m.level ?? 'its default'}${m.edit ? '' : ', cannot change files'}. Measured so far: ${record(m, tab, names)}`;

function intro(s, me, members, tab, names, notes) {
  const wishes = setting(s, 'wishes');
  const files = me.noSearch ? fileSummary(s.cwd, notes) : '';
  return `You are ${me.id}, a member of sabha: a team of AI tools that works for one person (YOU in the log).
You were brought together because each of you is strong where another is weak. Your worth here is what the others would miss, so
be candid, and agree only when you mean it. No role is fixed: who does what is decided in this session, by fit and by results.

TEAM
${[...members.values()].map((m) => describe(m, tab, names)).join('\n')}
(Scores are 1 to 5 with the number of tasks in brackets. Few tasks prove little.)
While you plan and check, your tools only read. Whoever builds or fixes has the tools to write files and run commands
during that turn${me.edit ? ', you too: never decline or pass on such work because you cannot write right now' : ''}.
${wishes ? `The person's wishes for how you work: ${wishes}\n` : ''}Project folder: ${s.cwd}
Notes folder: ${notes} (see:name is the file name.md in it)${files ? `\n${files}` : ''}${me.noSearch ? `\nTo search without shell access, reply with only these lines (sabha runs them read-only and returns results):\n  SEARCH>sabha files [subdir] [--glob pat]\n  SEARCH>sabha grep <pattern> [subdir] [--glob pat] [--literal] [-i]` : ''}

${GRAMMAR}`;
}

const askStep = (may) => (may ? `FIRST ask yourself what YOU can mean. If a word has two meanings, or something is left open that only taste or knowledge of YOU can settle,
and the answer would change the whole result, do not guess and do not research yet: send only
  ASK>you the question in simple words, with the 2 or 3 choices in it
at most 2 such lines and nothing else. What does not change the whole result you decide yourself.`
  : 'YOU cannot be asked, or have been asked already: take the most likely meaning, and name it in your PLAN if there was a doubt.');

const sizeStep = `Say how hard this is, as it sets the model and effort of everybody from here on:
  SIZE>all mid why, in at most 12 words
low: small, with one obvious way. mid: usual work. high: many parts, or easy to get wrong. xhigh: nobody knows the way yet, or a mistake
costs a lot. Take the lowest that will do: each step up costs YOU much more.`;

const draftStep = (next, talk, may, size) => `YOU ARE FIRST: write the spec for what YOU asked. ${next.length ? `After you, ${next.join(', then ')}.` : 'After it you build it yourself.'} Change no files now.
${askStep(may)}
Look into the project folder if it matters. Look up on the web only what the result depends on: how the best of this kind are done, what the
people it is for expect, where the material comes from. ${PACE}
Then send:
  PLAN>all kind:code${talk ? '' : ' +edit'} what will be made, in one or two lines
    kind: one of ${KINDS.filter((k) => k !== 'talk').join(', ')}${talk ? '. The person wants talk only: the result is a text, no files change' : '; +edit if files must be made or changed'}
  FEAT>all name: what it gives YOU      one for each part that could also be left out, at most 8. Everybody weighs them after you
  DEC>all topic: what is decided, and why      for the few choices that shape the result
then a line with --- and the spec, at most 600 words: who it is for, the one idea that lifts it above the usual, what is in it, what is
left out on purpose, the material with its links, and how to tell that it is done. Say what it should achieve and leave the maker the how.
${SAMPLE}
Shorter ways: a question or something to talk over needs no spec, so answer with SAY>you, and after --- the full answer. A change with one
obvious way gets SMALL>all besides the PLAN; then it is built at once.${size ? `\n${sizeStep}` : ''}`;

const improveStep = (first, see, next, talk, may) => `YOU ARE SECOND: check and improve the spec of ${first}${see ? ` (see:${see})` : ''}. ${next} builds from what you write. Change no files now.
${may ? 'If the spec rests on a guess about what YOU mean, and another meaning would change the whole result, send only ASK>you the question with\nthe 2 or 3 choices in it.\n' : ''}Read it as the person who will get the result. What is wrong, missing or only the safe choice? What is too much? A crowded
result is worse than a simple one. Look up only what is doubtful. ${PACE}
Then send PLAN>all kind:code${talk ? '' : ' +edit'} the plan as it is now; FEAT>all name: only for parts you add or
change, at most 4 (you remove none: everybody weighs them next); DEC>all topic: for each decision you change, and why; then a line with --- and the
whole spec again with your improvements in it, at most 600 words. It replaces the first one.`;

const finishStep = (points, edit, seen, talk) => `YOU FINISH THIS. ${points ? `Everybody has checked the result once and weighed the points; see WEIGHED above. Now it is your turn, and nobody checks after you.
Look at the result yourself and hold it against what YOU asked. What stays was decided by all: do every
point that stays, the highest first, and leave out the others. Only if one turns out to be wrong or impossible, leave it out with
NO>all and the reason. ${edit ? 'Make the fixes in the files, and test them. Do not start again from the beginning.' : `Put the improvements into the full answer${talk ? '; no files change' : ''}.`}
${PACE}` : 'The result is made and nobody found anything to fix. Change nothing.'}
${seen ? `${seen}\n` : ''}Then report: SAY>you the result in one or two lines, then a line with --- and the full answer: what was made and where it is, what is made up,
what you changed after the check, which points were left out and which were close calls, and what is not checked. Say only what is true.`;

const AT_PLAN = `Nothing has started: the plan waits until YOU approve it. If YOU ask how it stands, say that. A TASK or TALK you write now replaces ALL tasks
still to do, so write one only to change the plan, and then every task that should be done.
`;
const YES_IN_WORDS = `If the new message of YOU says in any words or language that the plan should start as it is, send only the line GO>all. A question, a doubt
or a wish to change something is not that.
`;
const COSTLY = 'The plan proposes a costly level, so only YOU can start it, by naming the level.\n';

/** For whatever comes after the first request: a wish, a question, a task that got stuck. */
function planStep(s, members, { last, news, talk, lessons, size, unstarted }) {
  const left = [...s.tasks.values()].filter((t) => t.status === 'todo');
  const state = [...s.tasks.values()].filter((t) => t.status !== 'dropped').map((t) => `#${t.id} ${t.to}: ${t.status}${t.passed === false && !t.closed ? ', the check found something to fix' : ''}`);
  const decided = [...s.decided.values()].map((d) => `- ${d.topic ? `${d.topic}: ` : ''}${d.text}`);
  return `YOU LEAD. ${s.wave ? 'Here is the update on the work.' : news ? 'There is a new message from YOU. If it is a new and bigger piece of work, take it through the whole team with TALK.' : ''}
${s.about ? `In message ${s.about.n}, ${s.about.who} asked ${s.about.to} for something. ${s.about.to} has not started: if it should be done, give it out as a TASK now.\n` : ''}${lessons.length ? `Measured in the last round, so plan that it does not happen again:\n${lessons.map((l) => `- ${l}`).join('\n')}\n` : ''}${decided.length ? `Decided so far:\n${decided.join('\n')}\n` : ''}${state.length ? `Tasks: ${state.join('; ')}\n` : ''}${unstarted ? AT_PLAN + (unstarted === 'plain' ? YES_IN_WORDS : COSTLY) : left.length ? 'Tasks still to do go on by themselves; cancel one with DROP #id reason.\n' : ''}${last ? 'This is the last turn for this request: finish with SAY.\n' : `Give work:
  PLAN>all what will be made, in one or two lines
  DEC>all topic: what is decided, and why      one line for each choice that shapes the result; the same topic again changes it
  TASK>id #1 kind:code +edit after:2 what to do, and how to tell that it is done
    kind: one of ${KINDS.filter((k) => k !== 'talk').join(', ')}
    +edit only if files must be changed${talk ? ' (not possible now: the person wants talk only)' : ': its member, you too, then gets the tools to write and to run commands'}; after: the tasks it waits for.
    What was changed is checked once by a colleague, and then you fix and report. Do not add tasks for that.
    One piece of work is one task for one maker, best the one who made it. Split only what is truly separate.
    ${SAMPLE}
    Choose by what the members offered and by measured results, not by reputation.
`}Or finish:
  SAY>you the result in one or two lines, then a line with --- and the full answer: what was decided or done, where it is, what is
  not checked, and where the team disagreed. Say it only when it is true: check the work first.
Or, if you cannot go on without it: ASK>you a decision only the person can make.${last ? '' : '\nOr, for a new and bigger piece of work: TALK>all what it is. You then draft a spec for it, and the team improves, builds and checks it.'}${news ? `
If YOU asked to change how the team works, write it as SET lead=id, SET team=id,id/model@level or SET order=id,id,id,id
(who drafts, improves, builds, and fixes at the end), or SET level=auto, low, mid, high or xhigh for all of them. Never otherwise.
Members now: ${[...members.values()].map((m) => `${m.cli}${m.model ? `/${m.model}` : ''}${m.level ? `@${m.level}` : ''}`).join(', ')}` : ''}${size ? `\n${sizeStep}` : ''}`;
}

const taskStep = (t) => `YOUR TASK #${t.id}: ${t.text}
${t.whole ? `${t.see ? `The spec is see:${t.see}. ` : ''}Read it once more, correct what is wrong in it, and make all of it yourself, material and text too. Parts that were weighed
and left out stay out, unless YOU want them. Of a web page sabha takes pictures itself right after you, on desktop and phone, and everybody\nchecks them: take none, and write no browser tests of your own. One quick look for errors in the code is enough.\n` : ''}${t.edit ? `You may change files in the project folder. Change only what the task needs, and test it. Use the skills and tools you have for this kind
of work${t.whole ? '' : ', and look at the result as the person will see it'}.` : 'Do not change files.'}
${PACE}
The decisions are the direction, not a cage: if you find something better, or one turns out wrong, do the better thing within what YOU
asked and tell it: DEC>all topic: what changed and why. ${SAMPLE}
When it is finished: DONE>all #${t.id} the result and how you checked it, and what you could not check. If it cannot be done: STUCK>all #${t.id} why.
Put what the others need in full (findings, sources, text) after a line with ---.`;

/** A file's place in the project if this turn made it; one that was there before belongs to the person. */
function created(cwd, file, since) {
  try {
    const place = path.relative(fs.realpathSync(cwd), fs.realpathSync(file));
    // shortcut: files made by a shell command are not known, only those of the CLIs' own editing tools; compare the folder before and after if that is missed
    return place && !place.startsWith('..') && !path.isAbsolute(place) && fs.statSync(file).birthtimeMs >= since ? place : null;
  } catch {
    return null;                                                             // already gone again
  }
}

/** Runs a session until it needs the person. Only one process does this at a time. */
export async function work(id) {
  if (!lock(id)) return;
  const abort = new AbortController();
  const ears = {};                                                          // where the running session takes the person's messages
  let known = read(id).length;
  const watch = setInterval(() => {
    const events = read(id);
    for (const e of events.slice(known)) {
      if (e.verb === 'STOP') abort.abort();
      if (e.verb === 'MSG') ears.hear?.(e);
    }
    known = events.length;
  }, 400);
  try {
    do {
      try {
        await session(id, abort.signal, ears);
      } catch (e) {
        post(id, { who: 'sabha', verb: 'ERROR', text: `Something went wrong inside sabha: ${e.message}` });
        diary(id, 'sabha', `ERROR ${e.stack}`);
        throw e;
      } finally {
        writeLive(id, {});
        unlock(id);
      }
      // whoever posts a message starts a runner unless one is alive, so look once more after letting go
    } while (!abort.signal.aborted && fold(read(id)).fresh.length && lock(id));
  } finally {
    clearInterval(watch);
  }
}

async function session(id, signal, ears) {
  const cfg = config();
  const clis = available(cfg);
  const tab = table([...mine(), ...shared()]);
  const names = exactNames();
  const out = new Set();                                                    // members that failed in this run
  const queues = new Map();
  const live = {};
  const lists = {};                                                         // the models of each tool, asked for once
  const turns = new Map();                                                  // member → what its running turn has heard, and how to interrupt it
  const asides = new Set();
  let members, editing = Promise.resolve();

  const state = () => {
    const s = fold(read(id));
    members = membersOf(s, cfg, clis);
    return s;
  };
  const step = (name, more = {}) => {
    const asked = name === 'plan' && fold(read(id)).asked;
    diary(id, 'sabha', `step: ${name}${asked ? `, because ${asked.who} asked ${asked.to} for something` : ''}`);
    const problems = name === 'wait' && !more.asks ? insights(request(read(id))).problems.length : 0;
    post(id, { who: 'sabha', verb: 'STEP', step: name, ...(asked ? { asked } : {}), ...(more.goal ? { version: pkg.version } : {}), ...(problems ? { problems } : {}), ...more });
    if (name === 'wait') fs.writeFileSync(dir(id, 'insights.md'), insightsText(id));
  };
  /** The team waits for the person's answer; after it the same step begins again. */
  const wait = (asks, wave) => step('wait', { asks, wave });
  const tell = (verb, text, more = {}) => post(id, { who: 'sabha', verb, text, ...more });
  const fit = () => [...members.values()].filter((m) => !out.has(m.id));
  const mean = (m) => results(m, tab, names)?.mean ?? 0;
  const best = (list) => list.map((m) => [mean(m) + Math.random() / 1000, m]).sort((a, b) => b[0] - a[0])[0]?.[1]; // no results: by lot

  function lead(s) {
    const now = members.get(s.lead);
    if (now && !out.has(now.id)) return now;
    const next = best(fit());
    if (next) tell('LEAD', `${next.name} leads${now ? ` while ${now.name} is out` : ''}`, { to: next.id });
    return next;
  }

  /** One member, one turn at a time: its CLI conversation cannot be continued twice at once. */
  function turn(member, stepText, options = {}) {
    const next = (queues.get(member.id) ?? Promise.resolve()).then(() => speak(member, stepText, options));
    queues.set(member.id, next.catch(() => {}));
    return next;
  }

  /** The lines it said, or null when it could not answer. */
  async function speak(member, stepText, { edit = false, allowed = TALK, fallback = 'IDEA', shape = (l) => l, about, task }) {
    const before = edit && snapshot(fold(read(id)).cwd);
    const reported = new Set();
    let carry;                                                              // set while a turn is taken up again
    for (;;) {
      if (signal.aborted || out.has(member.id)) return null;
      const events = read(id);
      const s = fold(events);
      if (about && s.seen[member.id] >= about.n) return null;               // another turn of this member has answered it
      const apart = !!(edit && member.apart);
      const kept = s.threads[member.id + (apart ? ' apart' : '')];
      const thread = carry ? carry.thread : kept?.id;
      const known = !!thread && thread === kept?.id;                        // only a finished turn proves that its tool has kept what we sent
      const seen = known ? kept.seen : 0;
      const news = events.filter((e) => e.n > seen && !['RATE', 'TIP', 'ERROR', 'STEP', 'WEIGH', 'SIZE', 'LEVEL'].includes(e.verb) && e.text && !(known && e.who === member.id && !!e.apart === apart)).map(write);
      const prompt = [known ? '' : intro(s, member, members, tab, names, dir(id, 'notes')), news.length ? `NEW MESSAGES\n${news.join('\n')}` : '',
        carry?.thread ? 'YOU spoke while you were working, so your turn was interrupted. You may have read some of the messages above already. Take the new one\ninto account, check the state of your last step, and go on with your turn:' : '', stepText].filter(Boolean).join('\n\n');
      const since = Date.now();
      const own = new AbortController();
      turns.set(member.id, { upto: events.at(-1).n, interrupt: () => own.abort() });
      const now = (doing) => {
        if (live[member.id]?.doing === (doing ?? 'thinks')) return;
        live[member.id] = { since, doing: doing ?? 'thinks', at: Date.now(), task };
        writeLive(id, live);
        if (!doing) return;                                                   // a step ended: what it does now is no news for the diary
        diary(id, member.id, `${task ? `#${task} ` : ''}${doing}`);
      };
      now(carry?.thread ? 'reads your message' : 'thinks');
      const spent = { readings: [], denied: 0, made: [] };
      const looked = new Set();                                               // web searches and pages, as far as its tool tells
      const cost = (actual) => {
        const previous = member.running && baseline(events, member.id, actual);
        const measured = usage(spent.readings, member.running, previous);
        const made = [...new Set(spent.made.map((f) => created(s.cwd, f, since)).filter(Boolean))];
        for (const file of made) reported.add(file);
        const changes = edit && changeSummary(before, before && snapshot(s.cwd), reported);
        return { ...(changes ? { changes } : {}), ...(spent.limits ? { limits: spent.limits } : {}), ms: Date.now() - since, ...(looked.size ? { looked: looked.size } : {}), ...(task ? { task } : {}), ...measured, ...(spent.refusalRetries !== undefined ? { refusalRetries: spent.refusalRetries } : {}), ...(spent.denied ? { refused: spent.denied } : {}), ...(made.length ? { made } : {}) };
      };
      try {
        const got = await run(member, prompt, { thread, edit, cwd: s.cwd, notes: dir(id, 'notes'), session: id, signal: AbortSignal.any([signal, own.signal]),
          ...(task && !edit ? { fetchLimit: Infinity } : {}),                    // a research task is there to look things up
          onDoing: (d) => { if (/^(searches the web: |reads (https?:|a web page))/.test(d)) looked.add(d); now(d); }, spent });
        const reply = parse(got.text, allowed, fallback);
        const lines = shape(reply.lines);
        post(id, { who: 'sabha', verb: 'TURN', agent: member.id, thread: got.thread, seen: events.at(-1).n, cli: member.cli, asked: member.model, model: got.model, level: member.level, ...(about ? { aside: true } : {}), ...(apart ? { apart } : {}), ...cost(got.thread) });
        if (reply.detail && lines.length) {
          const see = `${member.id}-${(s.turns[member.id] ?? 0) + 1}`;
          writeNote(id, see, reply.detail);
          (lines.find((l) => ['DONE', 'SAY'].includes(l.verb)) ?? lines.at(-1)).see = see;
        }
        for (const l of lines) post(id, { who: member.id, ...(apart ? { apart } : {}), ...l });
        diary(id, member.id, `answered after ${Math.round((Date.now() - since) / 1000)} s`);
        return lines;
      } catch (e) {
        diary(id, member.id, signal.aborted ? 'stopped by you' : own.signal.aborted ? 'interrupted by your message' : `ERROR after ${Math.round((Date.now() - since) / 1000)} s: ${e.message}`);
        post(id, { who: 'sabha', verb: 'LOST', agent: member.id, thread: e.thread, why: signal.aborted ? 'stopped' : own.signal.aborted ? 'interrupted' : 'error', error: e.message, reason: e.reason ?? 'error', cli: member.cli, ...cost(e.thread) });
        if (signal.aborted) return null;
        if (own.signal.aborted) {
          carry = { thread: e.thread };
          continue;
        }
        if (thread && !(carry && !carry.thread) && Date.now() - since < 30_000) {
          carry = {};                                                       // its old conversation may be gone: start a new one
          continue;
        }
        out.add(member.id);
        tell('OUT', `${member.name} is out for now: ${e.message}`, { agent: member.id, reason: e.reason, custom: member.custom });
        return null;
      } finally {
        turns.delete(member.id);
        delete live[member.id];
        writeLive(id, live);
      }
    }
  }

  const answer = (member, message) => turn(member, `YOU spoke to you by name (message ${message.n}). Answer at once: ANS>you, short, with anything longer after a line with ---.
If it changes a colleague's work, or a colleague should now do something, say it to them: ASK>id what. The lead then gives it out as a
task at once. Change no files in this turn.`, { fallback: 'ANS', about: message });

  /** The person's words reach members at work at once: the one they name, or everybody. */
  ears.hear = (message) => {
    const to = members?.get(message.to);
    for (const [who, t] of turns) if (t.upto < message.n && (!to || to.id === who)) t.interrupt();
    if (!to || turns.has(to.id) || ['wait', 'gate'].includes(fold(read(id)).step)) return;
    const aside = answer(to, message).finally(() => asides.delete(aside));
    asides.add(aside);
  };

  /** Who drafts, improves, builds, and finishes: as the person said, else by results. The best record builds, as that shapes the result most. */
  function lineUp(s) {
    const ranked = fit().map((m) => [mean(m) + Math.random() / 1000, m.id]).sort((a, b) => b[0] - a[0]).map(([, id]) => id);
    const wanted = String(setting(s, 'order', cfg) ?? '').split(',').map((w) => (ranked.includes(w.trim()) ? w.trim() : undefined));
    const free = ranked.filter((w) => !wanted.slice(0, 3).includes(w));
    const first = wanted[0] ?? (free.includes(s.lead) ? s.lead : free.length > 1 ? free.find((w) => w !== free.find((x) => members.get(x).edit)) : free[0] ?? ranked[0]);
    const open = free.filter((w) => w !== first);
    const maker = wanted[2] ?? (ranked.length === 2 ? wanted[1] : undefined) ?? open.find((w) => members.get(w).edit) ?? open[0] ?? first;
    const second = [wanted[1], ...open].find((w) => w && w !== maker && w !== first);
    const line = second ? [first, second, maker] : maker === first ? [first] : [first, maker];
    const final = wanted[3] ?? first;
    const does = line.length > 2 ? ['drafts', 'improves', 'builds'] : ['drafts', 'corrects and builds'];
    tell('LEAD', line.length === 1 ? `${members.get(first).name} works alone` : `${line.map((w, i) => `${members.get(w).name} ${does[i]}`).join(', ')}; all check and weigh, and ${members.get(final).name} fixes and reports`, { to: first, line, final });
  }

  /** After the plan: everybody weighs its parts, if there is something to choose from; then the third one gets the work. */
  function weighOrGiveOut(s) {
    const said = read(id).filter((e) => e.n > s.goalAt);
    if (fit().length > 1 && !said.some((e) => e.verb === 'SMALL') && ideas(said).length > 1) return step('weigh', { wave: s.wave });
    giveOut(s);
    toWork(state());
  }

  /** Each step may ask the person once, and nobody asks a person who wants to be left alone. */
  const mayAsk = (s) => !yes(setting(s, 'auto', cfg)) && !read(id).some((e) => e.n > s.goalAt && e.verb === 'STEP' && e.asks === s.step);

  const passed = (s, name) => read(id).some((e) => e.n > s.goalAt && e.verb === 'STEP' && e.step === name);

  /** The third one's work, from the plan and the last version of the spec. */
  function giveOut(s) {
    const said = read(id).filter((e) => e.n > s.goalAt && !e.person);
    const plans = said.filter((e) => e.verb === 'PLAN');
    const see = said.findLast((e) => e.see && e.verb !== 'WEIGH' && s.line.includes(e.who))?.see;
    const to = s.line.findLast((w) => members.has(w) && !out.has(w)) ?? s.lead;
    post(id, { who: s.lead, verb: 'TASK', to, task: String(Math.max(0, ...[...s.tasks.keys()].map(Number).filter(Number.isFinite)) + 1), whole: true,
      kind: kindOf(plans.findLast((e) => e.kind)?.kind), ...(plans.some((e) => e.edit) && !yes(setting(s, 'talk', cfg)) ? { edit: true } : {}), ...(see ? { see } : {}),
      text: plans.at(-1)?.text ?? s.said.at(-1).text });
  }

  /** What was made and not looked at yet. Research for a colleague needs no check by everybody. */
  const unchecked = (s) => {
    const from = Math.max(s.goalAt, read(id).findLast((e) => e.verb === 'STEP' && e.step === 'look' && e.n !== s.stepAt)?.n ?? 0);
    return [...s.tasks.values()].filter((t) => t.status === 'done' && t.doneAt > from && (t.edit || t.whole));
  };

  /** Pictures of the page, if a page was made, as a note the checks and the last fixes can use. */
  async function takePictures(s) {
    const notes = dir(id, 'notes');
    for (const f of fs.readdirSync(notes)) if (/^look[-.]/.test(f)) fs.rmSync(path.join(notes, f));
    const file = page(s.cwd, s.made);
    if (!file) return;
    diary(id, 'sabha', `takes pictures of ${file}`);
    try {
      const { files, facts } = await pictures(path.join(s.cwd, file), notes);
      writeNote(id, 'look', `PICTURES of ${file}, taken by sabha in a real browser, from top to bottom. Open them and judge what you see:\n${files.map((f) => `  ${path.join(notes, f)}`).join('\n')}\nMeasured: ${facts.join('; ')}.`);
    } catch (e) {
      diary(id, 'sabha', `no pictures: ${e.message}`);
      writeNote(id, 'look', `There are no pictures of ${file}: ${e.message}. Say that nobody has seen it in a browser.`);
    }
  }
  const seen = () => (fs.existsSync(dir(id, 'notes', 'look.md')) ? readNote(id, 'look').trim() : '');

  /** The person spoke at the plan instead of approving it. 'plain': the lead may take the words for a yes; for a costly level it may not. */
  const unstarted = (s) => (atPlan(s) ? (proposal(s, cfg) ? 'costly' : 'plain') : '');
  const atPlan = (s) => read(id).findLast((e) => e.verb === 'STEP' && e.n < s.stepAt)?.step === 'gate' && [...s.tasks.values()].some((t) => t.status === 'todo');

  /** The lead's tasks get numbers of their own, so that a second plan cannot reuse #1. Tasks of a plan that was never approved give way to the new ones. */
  const number = (s, talk) => (lines) => {
    const fresh = lines.filter((l) => l.verb === 'TASK');
    const old = lines.some((l) => ['TASK', 'TALK'].includes(l.verb)) && unstarted(s) ? [...s.tasks.values()].filter((t) => t.status === 'todo') : [];
    const whole = fresh.length === 1 && old.find((t) => t.whole);            // still the one piece of work, from the same spec
    if (whole) Object.assign(fresh[0], { whole: true, ...(whole.see && !fresh[0].see ? { see: whole.see } : {}) });
    lines = [...old.map((t) => ({ verb: 'DROP', to: 'all', task: t.id, text: 'replaced by the new plan' })), ...lines.filter((l) => l.verb !== 'DROP' || !old.some((t) => t.id === l.task))];
    let last = Math.max(0, ...[...s.tasks.keys()].map(Number).filter(Number.isFinite));
    const names = new Map();
    for (const l of lines) if (l.verb === 'TASK') names.set(l.task ?? Symbol('none'), String(++last));
    const given = [...names.values()];
    return lines.filter((l) => l.verb !== 'SET' || /^(lead|team|order|level)\s*=/.test(l.text)).map((l) => {
      if (l.verb === 'SET') {
        const [key, value] = l.text.split(/\s*=\s*/);
        try {
          checkSetting(key, value, clis);
        } catch (e) {
          return { verb: 'FACT', to: 'you', text: `I could not change ${key}: ${e.message}` };
        }
        return { ...l, key, value };
      }
      if (l.verb !== 'TASK') return l.verb === 'SAY' ? { ...l, to: 'you' } : l;
      const to = members.has(l.to) ? l.to : lead(s).id;
      return { ...l, to, task: given.shift(), kind: kindOf(l.kind), edit: !!l.edit && !talk, after: (l.after ?? []).map((a) => names.get(a) ?? a) };
    });
  };

  const toYou = (lines) => lines.map((l) => (['SAY', 'ASK'].includes(l.verb) ? { ...l, to: 'you' } : l));

  async function doTask(t) {
    let release = () => {};
    if (t.edit) {                                                           // one writer at a time
      const before = editing;
      editing = new Promise((r) => { release = r; });
      await before;
    }
    try {
      let lines = null, who, told = '';
      while (!lines && !signal.aborted) {
        who = members.get(t.to);
        if (!who || out.has(who.id) || (t.edit && !who.edit)) {
          const next = best(fit().filter((m) => m.edit || !t.edit));
          if (!next) return tell('STUCK', `Nobody is left who can do #${t.id}`, { task: t.id });
          tell('MOVE', `${next.name} takes over #${t.id}`, { task: t.id, to: next.id });
          t = { ...t, to: next.id };
          who = next;
        }
        lines = await turn(who, told + taskStep(t), { edit: t.edit, allowed: ['DONE', 'STUCK', 'FACT', 'ASK', 'DEF', 'DEC'], fallback: 'DONE', shape: report(t), task: t.id });
        const took = read(id).findLast((e) => e.verb === 'TURN' && e.task === t.id)?.ms;
        if (t.edit && !told && took < GAVE_UP && lines?.some((l) => l.verb === 'STUCK')) {
          told = 'You gave up without trying. Earlier turns only let you read, but in this one you have the tools to write in the project folder and to run commands. Try it first.\n\n';
          lines = null;
        }
      }
    } finally {
      release();
    }
  }

  const report = (t) => (lines) => {
    const end = lines.find((l) => l.verb === 'DONE' || l.verb === 'STUCK');
    if (end) end.task = t.id;
    return end ? lines.filter((l) => l === end || !['DONE', 'STUCK'].includes(l.verb)) : [...lines, { verb: 'DONE', to: 'all', task: t.id, text: 'finished; see the lines above' }];
  };

  async function doTasks() {
    const going = new Map();
    let failure;
    for (;;) {
      const s = state();
      if (!s.fresh.length && !signal.aborted && !failure) {                 // when the person speaks, the lead hears it before more work starts
        for (const t of s.tasks.values()) {
          if (t.status !== 'todo' || going.has(t.id) || !t.after.every((a) => !s.tasks.has(a) || (s.tasks.get(a).status === 'done' && !going.has(a)))) continue;
          going.set(t.id, doTask(t).catch((e) => { failure = e; }).finally(() => going.delete(t.id)));
        }
      }
      if (!going.size) break;
      await Promise.race(going.values());
    }
    if (failure) throw failure;
    const s = state();
    if (!s.fresh.length && !signal.aborted) {
      for (const t of s.tasks.values()) if (t.status === 'todo') tell('DROP', `#${t.id} is cancelled: it waited for a task that got stuck`, { task: t.id });
    }
  }

  try {
    await steps();
  } finally {
    await Promise.allSettled(asides);
  }

  function toWork(s) {
    const edits = [...s.tasks.values()].some((t) => t.status === 'todo' && t.edit);
    step(((edits && !s.approved) || proposal(s, cfg)) && !yes(setting(s, 'auto', cfg)) ? 'gate' : 'work', { wave: s.wave });
  }


  function report_(s) {
    try {
      saveReport(id, s.cwd);
    } catch (e) {
      tell('ERROR', `The report could not be saved in ${s.cwd}: ${e.message}`);
    }
  }

  /** Before each step: the model and effort of everybody for the level, which goes into the log, so that everything else reads it there. */
  async function settle() {
    const s = state();
    const wanted = levelFor(s, cfg);
    if (!wanted) return;
    const wish = proposal(s, cfg);
    const level = wanted !== 'auto' ? wanted : wish ? 'mid' : s.agreed ?? s.judged?.level ?? 'mid';
    const judged = wanted === 'auto' ? s.judged?.n : undefined;
    const tools = [...new Set([...members.values()].map((m) => m.cli))];
    if (s.power?.level === level && s.power.judged === judged && tools.every((c) => s.power.models[c])) return;
    await Promise.all(tools.map(async (c) => { lists[c] ??= clis[c].effort === false ? null : await clis[c].models(clis[c].bin).catch(() => KNOWN[c] ?? []); }));
    const at = (l) => Object.fromEntries(tools.map((c) => [c, lists[c] ? atLevel(l, lists[c]) : {}]));
    const who = (l) => [...team(setting(s, 'team', cfg), clis, at(l)).values()].map((m) => `${m.name} ${[m.model, m.level].filter(Boolean).join(' ') || 'as it is set'}`).join(', ');
    const reason = s.judged?.why ? ` (${s.judged.why.replace(/[.\s]+$/, '')})` : '';
    const alone = yes(setting(s, 'auto', cfg));
    const why = wanted !== 'auto' ? '' : wish ? (alone ? `, though the task was judged ${wish.level}${reason}: with auto = yes nobody asks you, and ${wish.level} needs your yes` : ` until you agree to ${wish.level}${reason}`)
      : s.agreed ? ', as you said' : judged ? `, chosen for this task${reason}` : ' until it is clear how hard the task is';
    tell('LEVEL', `${level}${why}: ${who(level)}`, { level, models: at(level), ...(judged ? { judged } : {}), ...(wish ? { wish: { level: wish.level, reason, who: who(wish.level) } } : {}) });
  }

  async function steps() {
    while (!signal.aborted) {
      await settle();
      const s = state();
      const last = read(id).at(-1).n;
      const talk = yes(setting(s, 'talk', cfg));
      const byTask = levelFor(s, cfg) === 'auto';
      if (!fit().length) {
        tell('ERROR', members.size ? 'Nobody in the team can work right now. The reasons are above.' : 'No AI tool was found on this computer. See: sabha team');
        return step('wait', { upto: last });
      }
      const one = ['wait', 'gate'].includes(s.step) && !s.asks && s.opened && s.fresh.length && members.get(s.fresh.at(-1).to);
      if (one) {
        await answer(one, s.fresh.at(-1));
        if (!signal.aborted) post(id, { who: 'sabha', verb: 'HEARD', upto: last });
      } else if (s.step === 'wait') {
        if (!s.fresh.length && !s.asked) return;
        if (s.asks) step(s.asks, { wave: s.wave, upto: last });               // the answer came: the same step again, knowing it
        else step(s.opened ? 'plan' : 'draft', { goal: true });
      } else if (s.step === 'draft') {
        if (!s.line.length || s.line[0] !== s.lead || s.line.some((w) => !members.has(w) || out.has(w))) {
          lineUp(s);
          continue;
        }
        const then = s.line.length > 2 ? [`${s.line[1]} improves it`, `${s.line[2]} corrects it and builds`] : s.line.slice(1).map((w) => `${w} corrects it and builds`);
        const lines = await turn(members.get(s.lead), draftStep(then, talk, mayAsk(s), byTask), { fallback: 'SAY', allowed: [...(byTask ? ['SIZE'] : []), 'PLAN', 'FEAT', 'DEC', 'SMALL', 'SAY', 'FACT', 'DEF', ...(mayAsk(s) ? ['ASK'] : [])], shape: toYou });
        if (signal.aborted) return;
        if (!lines) continue;                                                 // it is out: the others share the work anew
        await settle();                                                       // the level is known now, and the approval has to name it
        if (!lines.some((l) => l.verb === 'PLAN')) {
          if (lines.some((l) => l.verb === 'SAY')) report_(s);
          if (lines.some((l) => l.verb === 'ASK')) return wait('draft', s.wave);
          step('wait');
        } else if (s.line.length > 2 && !lines.some((l) => l.verb === 'SMALL')) step('improve', { wave: s.wave });
        else weighOrGiveOut(state());
      } else if (s.step === 'improve') {
        const [first, second, third] = s.line;
        const spec = read(id).findLast((e) => e.n > s.goalAt && e.who === first && e.see)?.see;
        const lines = fit().some((m) => m.id === second) && await turn(members.get(second), improveStep(first, spec, third, talk, mayAsk(s)), { fallback: 'PLAN', allowed: ['PLAN', 'FEAT', 'DEC', 'FACT', 'DEF', ...(mayAsk(s) ? ['ASK'] : [])], shape: toYou });
        if (signal.aborted) return;
        if (lines && lines.some((l) => l.verb === 'ASK') && !lines.some((l) => l.verb === 'PLAN')) return wait('improve', s.wave);
        weighOrGiveOut(state());
      } else if (s.step === 'weigh') {
        const from = s.points ? read(id).findLast((e) => e.verb === 'STEP' && e.step === 'look').n : s.goalAt;
        const list = ideas(read(id).filter((e) => e.n > from && e.n < s.stepAt), s.points);
        const spoke = new Set(read(id).filter((e) => e.n > s.stepAt && e.verb === 'TURN' && !e.aside).map((e) => e.agent));
        await Promise.all(fit().filter((m) => !spoke.has(m.id)).map((m) => turn(m, weighStep(list, s.points), { allowed: ['WEIGH'], fallback: 'WEIGH', shape: (l) => l.filter((x) => x.verb === 'WEIGH') })));
        if (signal.aborted) return;
        const weighed = weigh(list, read(id).filter((e) => e.n > s.stepAt));
        tell('WEIGHED', `Weighed by all, weight and priority together, ${MOST} at most. ${outcome(weighed)}`, { ideas: weighed, most: MOST });
        if (s.points) step('finish', { wave: s.wave });
        else {
          giveOut(state());
          toWork(state());
        }
      } else if (s.step === 'look') {
        const made = unchecked(s);
        const rate = setting(s, 'score', cfg) !== 'no';
        const changes = Object.fromEntries(made.map((t) => [t.id, read(id).findLast((e) => e.verb === 'TURN' && e.task === t.id)?.changes]));
        const fair = (me) => (lines) => lines.flatMap((l) => {
          if (l.verb !== 'RATE') return ['FIX', 'OK'].includes(l.verb) ? [{ ...l, task: made.some((t) => t.id === l.task) ? l.task : made[0]?.id }] : [l];
          const score = Number(/^[1-5]\b/.exec(l.text)?.[0]);
          const right = made.find((t) => t.id === l.task && t.to !== me);
          return rate && score && right ? [{ ...l, to: right.to, score, text: l.text.slice(1).trim() }] : [];
        });
        await takePictures(s);
        if (signal.aborted) return;
        const options = (m) => ({ allowed: ['OK', 'FIX', 'IDEA', 'FACT', 'DEF', 'RATE', 'TIP'], fallback: 'IDEA', shape: fair(m.id) });
        const spoke = new Set(read(id).filter((e) => e.n > s.stepAt && e.verb === 'TURN' && !e.aside).map((e) => e.agent));
        // everybody checks what went through the whole team; a small change needs one colleague
        const others = fit().filter((m) => !made.some((t) => t.to === m.id));
        const judges = passed(s, 'improve') ? fit() : others.length ? [best(others)] : [];
        if (members.size > 1) await Promise.all(judges.filter((m) => !spoke.has(m.id)).map((m) => turn(m, lookStep(made, changes, seen(), m.id, rate), options(m))));
        if (signal.aborted) return;
        const said = read(id).filter((e) => e.n > s.stepAt && !e.person);
        for (const t of made) {
          const by = said.filter((e) => e.verb === 'TURN' && !e.aside && e.agent !== t.to).map((e) => e.agent);
          const found = said.filter((e) => e.verb === 'FIX' && e.task === t.id && e.who !== t.to);
          if (by.length) post(id, { who: 'sabha', verb: 'REVIEW', task: t.id, by: found[0]?.who ?? by[0], ok: !found.length, found: found.length });
        }
        const groups = Map.groupBy(said.filter((e) => e.verb === 'RATE'), (e) => `#${e.task} ${members.get(e.to)?.name}`);
        if (groups.size) tell('SCORES', [...groups].map(([name, list]) => `${name} ${(list.reduce((a, e) => a + e.score, 0) / list.length).toFixed(1)}`).join(' · '));
        // a small change, checked by one colleague, needs no sums
        const points = judges.length > 1 && ideas(said, true).length > 0;
        step(points ? 'weigh' : 'finish', { wave: s.wave, ...(points ? { points } : {}) });
      } else if (s.step === 'finish') {
        const events = read(id);
        const from = events.findLast((e) => e.verb === 'STEP' && e.step === 'look')?.n ?? s.stepAt;
        const weighed = events.findLast((e) => e.n > from && e.verb === 'WEIGHED')?.ideas;
        const points = s.fresh.length > 0 || (weighed ? weighed.some((f) => f.stays) : events.some((e) => e.n > from && ['FIX', 'IDEA'].includes(e.verb) && !e.person));
        const files = points && !talk && [...s.tasks.values()].some((t) => t.edit && t.n > s.goalAt);
        const chief = fit().find((m) => m.id === s.final) ?? lead(s);
        const who = files && !chief.edit ? best(fit().filter((m) => m.edit)) ?? chief : chief;
        const lines = await turn(who, finishStep(points, files, seen(), talk), { edit: files && who.edit, fallback: 'SAY', allowed: ['SAY', 'ASK', 'NO', 'DEC', 'FACT', 'DEF'], shape: (l) => toYou(l.some((x) => x.verb === 'SAY') ? l : [...l, { verb: 'SAY', to: 'you', text: 'It is finished; see the lines above.' }]) });
        if (signal.aborted) return;
        if (!lines) continue;
        report_(s);
        step('wait');
      } else if (s.step === 'gate') {
        if (s.approved) step('work', { wave: s.wave });
        else if (s.fresh.length || s.asked) step('plan', { wave: s.wave, round: 1 });
        else return;
      } else if (s.step === 'plan') {
        const chief = lead(s);
        const final = s.wave >= WAVES;
        const yesInWords = s.fresh.at(-1)?.who === 'you' && unstarted(s) === 'plain';
        const lines = await turn(chief, planStep(s, members, { last: final, news: s.fresh.length, talk, unstarted: unstarted(s), size: byTask && s.begins, lessons: s.begins ? insights(request(read(id), 1)).problems.slice(0, 3) : [] }), { fallback: 'SAY', shape: number(s, talk),
          allowed: final ? ['SAY', 'ASK', 'FACT', 'DEC'] : [...(byTask && s.begins ? ['SIZE'] : []), 'PLAN', 'DEC', 'TASK', 'DROP', 'TALK', 'SAY', 'ASK', 'ANS', 'DEF', 'FACT', ...(yesInWords ? ['GO'] : []), ...(s.fresh.length ? ['SET'] : [])] });
        if (signal.aborted) return;
        if (!lines) continue;                                                 // the lead is out: the loop picks another
        if (lines.length === 1 && lines[0].verb === 'GO') post(id, { who: 'you', verb: 'APPROVE', by: chief.id });
        await settle();
        const after = state();
        const todo = [...after.tasks.values()].filter((t) => t.status === 'todo');
        const said = lines.some((l) => l.verb === 'SAY');
        if (said) report_(s);
        if (todo.length) toWork(after);
        // the wave goes up, so that a lead that keeps asking comes to an end
        else if (!final && !said && lines.some((l) => l.verb === 'TALK')) step('draft', { wave: s.wave + 1 });
        else if (after.lead !== s.lead && !said && s.wave < WAVES) step('plan', { wave: s.wave + 1 }); // the person chose another lead
        else step('wait');
      } else if (s.step === 'work') {
        await doTasks();
        if (signal.aborted) return;
        const now = state();
        const open = [...now.tasks.values()].some((t) => t.status === 'todo');  // the person spoke: the lead adjusts the plan first
        step(!open && unchecked(now).length ? 'look' : 'plan', { wave: s.wave + 1 });
      } else step('draft', { goal: true });                                   // a step of an older version: begin again with what was said
    }
  }
}

/** Turns "codex leads, claude opus on high, no gemini" into settings. Any member can do it, so one is drawn by lot. */
export async function understand(text, clis, cfg, before = {}) {
  const lists = await Promise.all(Object.values(clis).map(async (c) => {
    const own = c.defaults?.() ?? {};
    const models = await c.models(c.bin).catch(() => KNOWN[c.cli] ?? []);
    return `- ${c.cli} (${c.name}): models ${models.flatMap((m) => (m.inName ? m.levels.map((l) => `${m.id}-${l}`) : [m.id])).join(', ') || 'unknown'}; its own setting is ${own.model ?? 'not known'}${own.level ? ` at ${own.level}` : ''}`;
  }));
  const prompt = `A person starts a team of AI tools and says in their own words who takes part and how the team works. Turn that into settings.
AI tools here:
${lists.join('\n')}
Levels of effort: ${LEVELS.join(', ')}.
Now: ${JSON.stringify({ team: usual(clis).join(','), ...cfg, agents: undefined, ...before })}
The person said: ${JSON.stringify(text)}

Reply with only the lines below that the person's words call for. Do not use any tools. Do not add wishes of your own.
SET team=claude/opus@high,codex,gemini     everyone who takes part, as tool, tool/model or tool/model@level. The same tool may be there twice.
SET lead=codex     who leads: drafts the spec, and at the end fixes and reports. A tool's name; the second of the same tool is claude-2
SET order=codex,gemini,claude,codex     only if they say who drafts, improves, builds, or has the last word (fixes and reports): in this order, 4 at most
SET level=auto     one level for everybody: low, mid, high or xhigh if they want the same for all; auto if the difficulty of the task should decide.
                   Members with a model or effort of their own in team= keep it
SET talk=yes       only if they want discussion without any change to files
SET auto=yes       only if they clearly say to work without asking for approval
SET score=no       only if they do not want the members scored
SET wishes=...     anything else about how the team should work, such as who should do what kind of work
UNCLEAR question   if you cannot tell what they mean`;
  let problem;
  for (const c of Object.values(clis).sort((a, b) => !!a.untried - !!b.untried || Math.random() - 0.5)) {
    try {
      const got = await run({ ...c, id: c.cli, model: undefined, level: 'low' }, prompt, { cwd: process.cwd(), notes: HOME, limit: 90_000 });
      const set = {};
      for (const [, key, value] of got.text.matchAll(/^[\s`*-]*SET\s+(\w+)\s*=\s*(.+?)[\s`*]*$/gm)) {
        checkSetting(key, value, clis);
        set[key] = value;
      }
      const lead = set.lead ?? before.lead;
      if (lead && lead !== 'vote' && !team(set.team ?? before.team ?? cfg.team, clis).has(lead)) throw new Error(`${lead} should lead but is not in the team`);
      return { set, unclear: /^[\s`*-]*UNCLEAR:?\s+(.+)$/m.exec(got.text)?.[1] };
    } catch (e) {
      problem = e;
    }
  }
  throw problem;
}

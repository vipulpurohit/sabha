// The team at work on one session: research and proposals → for and against → a vote on the direction → the lead's plan → the others
// check it → tasks with peer review → result → scores. A small job goes from the first thoughts straight to the plan.
// Everything is read back from the log, so a session that was stopped, or whose runner died, goes on where it was.
import fs from 'node:fs';
import path from 'node:path';
import pkg from '../package.json' with { type: 'json' };
import { baseline, usage } from './usage.js';
import { available, run, team } from './agents.js';
import { insights, insightsText, request, saveReport } from './report.js';
import { exactNames, KINDS, kindOf, mine, record, results, shared, table } from './scores.js';
import { config, diary, dir, HOME, lock, post, read, unlock, writeLive, writeNote } from './store.js';
import { snapshot, changeSummary, reviewStep } from './review.js';
import { fileSummary } from './search.js';
import { decide, definition, GRAMMAR, parse, write } from './sutra.js';

const WAVES = 6;                    // how often the lead may hand out more work for one request
const REVIEWS = 3;                  // review, fix, review, fix, review; then the lead decides
const TALK = ['IDEA', 'FACT', 'ASK', 'ANS', 'OK', 'NO', 'DEF'];
const SAMPLE = 'If YOU left something open, choose a believable sample, finish the job with it and tell YOU what is made up. Never leave blanks.';
export const SETTINGS = {
  team: 'who takes part: a list of cli, cli/model or cli/model@level',
  lead: 'a member\'s id, or "vote"',
  rounds: 'at most this many rounds of discussion; 0 = quick, without discussion, vote on the direction and check of the plan',
  talk: 'yes = only discuss, change no files',
  auto: 'yes = start work without asking you to approve the plan',
  score: 'no = skip the scoring at the end',
  wishes: 'how the team should work, in your own words',
};

/** Where a session stands, from its log. */
export function fold(events) {
  const s = { step: 'wait', stepAt: 0, round: 0, wave: 0, set: {}, lead: null, tasks: new Map(), threads: {}, seen: {}, turns: {}, spoke: {}, out: {}, heard: 0, defs: {}, said: [], asked: null, aside: null, made: new Set(), goalAt: 0, question: null, decided: new Map() };
  for (const e of events) {
    e.made?.forEach((f) => s.made.add(f));
    if (e.verb === 'START') Object.assign(s, { cwd: e.cwd, root: e.root, at: e.at });
    else if (e.verb === 'FOLDER') Object.assign(s, { cwd: e.cwd, root: e.root, threads: {}, made: new Set(e.brought) }); // some tools keep a conversation per folder, so all start anew from the log
    else if (e.verb === 'STEP') {
      Object.assign(s, { step: e.step, stepAt: e.n, round: e.round ?? 0, wave: e.wave ?? 0, heard: e.upto ?? s.heard });
      if (e.step === 'open') s.opened = true;
      s.about = e.asked;
      s.begins = !!e.goal;
      s.checked = !!e.checked;
      if (e.goal) Object.assign(s, { goalAt: e.n, decided: new Map() });
      if (e.step === 'plan') s.asked = null;
      if (e.step === 'wait') s.approved = false;
    } else if (e.verb === 'TURN') {
      s.threads[e.agent + (e.apart ? ' apart' : '')] = { id: e.thread, seen: e.seen };
      s.aside = e.aside ? e.agent : null;
      s.seen[e.agent] = e.seen;
      s.spoke[e.agent] = e.n;
      delete s.out[e.agent];
      s.turns[e.agent] = (s.turns[e.agent] ?? 0) + 1;
      if (s.step === 'plan' && e.agent === s.lead) s.heard = Math.max(s.heard, e.seen); // the lead has read what the person said
    } else if (e.verb === 'OUT') s.out[e.agent] = e.text;
    else if (e.verb === 'HEARD') s.heard = e.upto;
    else if (e.verb === 'SET') {
      s.set[e.key] = e.value;
      if (e.key === 'lead') s.lead = e.value === 'vote' ? null : e.value;
    } else if (e.verb === 'LEAD') s.lead = e.to;
    else if (e.verb === 'APPROVE') s.approved = true;
    else if (e.verb === 'MSG') {
      s.said.push(e);
      if (e.who === 'you') s.question = null;
    } else if (e.verb === 'ASK' && e.to === 'you') s.question = e.who;
    else if (e.verb === 'DEC') decide(s.decided, e);
    else if (e.verb === 'SAY') for (const t of s.tasks.values()) t.closed = t.passed === false;
    else if (e.verb === 'TASK') s.tasks.set(e.task, { ...e, id: e.task, after: e.after ?? [], status: 'todo' });
    else if (s.tasks.has(e.task)) {
      const t = s.tasks.get(e.task);
      if (e.verb === 'DONE') Object.assign(t, { status: 'done', result: e.text });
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
const yes = (v) => /^(yes|true|on|1)$/i.test(String(v ?? ''));

export function checkSetting(key, value, clis) {
  if (!Object.hasOwn(SETTINGS, key)) throw new Error(`There is no setting "${key}". Settings: ${Object.keys(SETTINGS).join(', ')}`);
  if (key === 'team') team(value, clis);
  if (key === 'rounds' && !/^[0-9]$/.test(value)) throw new Error('rounds is a number from 0 to 9');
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
While you talk, plan and review, your tools only read. Whoever gets a task marked +edit has the tools to write files and run commands
during that task${me.edit ? ', you too: never decline or pass on such work because you cannot write right now' : ''}.
${wishes ? `The person's wishes for how you work: ${wishes}\n` : ''}Project folder: ${s.cwd}
Notes folder: ${notes} (see:name is the file name.md in it)${files ? `\n${files}` : ''}${me.noSearch ? `\nTo search without shell access, reply with only these lines (sabha runs them read-only and returns results):\n  SEARCH>sabha files [subdir] [--glob pat]\n  SEARCH>sabha grep <pattern> [subdir] [--glob pat] [--literal] [-i]` : ''}

${GRAMMAR}`;
}

const openStep = (vote) => `FIRST THOUGHTS on what YOU asked. The others answer at the same moment; you cannot see them yet, and that is on purpose.
Change nothing. Take the time this needs: what is found now does not have to be built twice.
1. RESEARCH. Look into the project folder if it matters. Then look on the web: how the best examples of this are made, what the people
   it is for expect, and what could be used (pictures, data, libraries, with their licences). Open the sources, do not go by memory.
   FACT>all for each finding that should shape the work, with its link.
2. PROPOSE. PROP>all the best result you can imagine for this, as one whole, in about 40 words: the idea, what lifts it above the usual,
   what it needs. Be bold and concrete. Details, material and sources go after a line with ---.
A small job (a question, or a change with one obvious way) needs neither: say SMALL>all with your answer or that one way instead.
ASK a colleague what you need from them. Then
  CAN>all what you would do best in this job, and what somebody else should rather do${vote ? `
  VOTE>id reason       the colleague who should lead this job; not yourself` : ''}`;

const CROSS = `CROSS-QUESTIONS. Answer every ASK to you. Then weigh each colleague's proposal against what YOU asked:
  WEIGH>id for: its strongest point; against: its weakest; better if: what would lift it
An idea with a problem is not dead. Before you say NO, look for a way to make it work, on the web too, and say what you tried; what is
only left out makes the result poorer. Check claims that matter instead of trusting them. Add what everybody has missed. If you now see
something better than your own proposal, send a new PROP>all that takes over the best of the others. Change nothing.
If there is nothing to add, one OK line is enough.`;

const chooseStep = (proposals, me) => `CHOOSE THE DIRECTION. Which proposal is the best base for what YOU asked? Judge by the result it leads to, not by who wrote it or by
what is easiest. The latest of each:
${proposals.map((p) => `  ${p.who}: ${p.text}${p.see ? ` see:${p.see}` : ''}`).join('\n')}
PICK>id reason           ${proposals.some((p) => p.who === me) ? 'one of them, not your own' : 'one of them'}
IDEA>all what it must take over from the others, if anything`;

const CHECK = `CHECK THE PLAN, before anything is made. Read it and its note as the person who will get the result.
- Is it the best the team can do, or only the safe version? What good idea or finding got lost on the way, and was the reason good?
- Is each decision still right after all that was said and found? What is missing or left blank?
- Can its maker start with it: is the material named, and is it clear when it is done?
OK>all if it stands. Else one line for each change that is worth its cost, at most 3: NO>all or IDEA>all what to change, and to what.`;

function planStep(s, members, { last, news, talk, lessons }) {
  const left = [...s.tasks.values()].filter((t) => t.status === 'todo');
  const state = [...s.tasks.values()].filter((t) => t.status !== 'dropped').map((t) => `#${t.id} ${t.to}: ${t.status}${t.passed === false ? ', review still wants a fix' : t.passed ? ', review passed' : ''}`);
  const decided = [...s.decided.values()].map((d) => `- ${d.topic ? `${d.topic}: ` : ''}${d.text}`);
  return `YOU LEAD. ${s.checked ? 'The team checked your plan; its points are above. Take over what makes the result better, and answer the rest with NO and the reason. Change a\ndecision with DEC, a task with DROP and a new TASK. Tasks you do not touch start as they are.' : s.wave === 0 && s.round === 0 && news ? 'There is a new message from YOU, and only you were asked so far. If it is a new and bigger piece of work, let the others be heard first with TALK.' : s.wave && !s.round ? 'Here is the update on the work.' : s.about && !s.round ? '' : 'The discussion is over: weigh it and decide.'}
${s.about ? `In message ${s.about.n}, ${s.about.who} asked ${s.about.to} for something. ${s.about.to} has not started: if it should be done, give it out as a TASK now.\n` : ''}${lessons.length ? `Measured in the last round, so plan that it does not happen again:\n${lessons.map((l) => `- ${l}`).join('\n')}\n` : ''}${decided.length ? `Decided so far:\n${decided.join('\n')}\n` : ''}${s.wave && !s.round ? `Look at the result yourself, as the person will see it, and hold it against what YOU asked. Does each decision still hold after what was
learnt? If not, change it with DEC. If the result falls clearly short, give one task with all improvements to the member who made it, as
it knows the work. Do not polish what is good.\n` : ''}${state.length ? `Tasks: ${state.join('; ')}\n` : ''}${left.length ? 'Tasks still to do go on by themselves; cancel one with DROP #id reason.\n' : ''}${last ? 'This is the last turn for this request: finish with SAY.\n' : `Give work:
  PLAN>all what will be made, in one or two lines
  DEC>all topic: what is decided, and why      one line for each choice that shapes the result; the same topic again changes it
  TASK>id #1 kind:code +edit review:id after:2 what to do, and how to tell that it is done
    kind: one of ${KINDS.filter((k) => k !== 'talk').join(', ')}
    +edit only if files must be changed${talk ? ' (not possible now: the person wants talk only)' : ': its member, you too, then gets the tools to write and to run commands'}; review: who checks it, never the one who does it; after: the tasks it waits for.
    A task with +edit is always reviewed by somebody else, so do not add a second task for that.
    Tasks without after run at the same time, but edits go one by one. You may take some yourself.
    What must feel like one piece (a page, a program, a text) is one task for one maker, from the first line to the last improvement.
    Split only what is truly separate. After a line with --- write the brief for the maker: what excellent looks like here, the ideas to
    take over from everybody, the material found with its links. Leave the maker room to find something better.
    ${SAMPLE}
    Choose by what the members offered and by measured results, not by reputation.
`}Or finish:
  SAY>you the result in one or two lines, then a line with --- and the full answer: what was decided or done, where it is, what is
  not checked, and where the team disagreed. Say it only when it is true: check the work first.
Or, if you cannot go on without it: ASK>you a decision only the person can make.${last ? '' : '\nOr, if the others should be heard first: TALK>all the question.'}${news ? `
If YOU asked to change how the team works, write it as SET lead=id, SET team=id,id/model@level or SET rounds=2. Never otherwise.
Members now: ${[...members.values()].map((m) => `${m.cli}${m.model ? `/${m.model}` : ''}${m.level ? `@${m.level}` : ''}`).join(', ')}` : ''}`;
}

const taskStep = (t) => `YOUR TASK #${t.id}: ${t.text}
${t.edit ? `You may change files in the project folder. Change only what the task needs, and test it. Use the skills and tools you have for this kind
of work, and look at the result as the person will see it. Give downloads and servers a time limit.` : 'Do not change files.'}
The decisions are the direction, not a cage: if you find something better, or one turns out wrong, do the better thing within what YOU
asked and tell it: DEC>all topic: what changed and why. ${SAMPLE}
When it is finished: DONE>all #${t.id} the result and how you checked it, and what you could not check. If it cannot be done: STUCK>all #${t.id} why.
Put what the others need in full (findings, sources, text) after a line with ---.`;

const fixStep = (t, judge) => `The review by ${judge} wants fixes on your task #${t.id}. Fix what is right and test it. Where the review is wrong, say NO>${judge} with the
proof. Then DONE>all #${t.id} what changed.`;

const rateStep = (tasks, members, me) => `SCORES. They decide who gets which work next time, so be exact and fair; the names do not matter.
${tasks.length ? `Rate each task below that is not yours: RATE>id #task score reason\n${tasks.map((t) => `  #${t.id} by ${t.to}: ${t.text}`).join('\n')}`
    : `Rate what each colleague added to the discussion: RATE>id score reason\n  ${[...members.keys()].filter((id) => id !== me).join(', ')}`}
Score: 1 wrong or useless, 2 weak, 3 does the job, 4 good, 5 could hardly be better. Reason in at most 10 words.
Then, only if the way of working cost you time or tokens or hurt the result (a tool refused, something missing or sent twice, a needless
step), one line: TIP>all what happened and what would have helped.`;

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
  const turns = new Map();                                                  // member → what its running turn has heard, and how to interrupt it
  const asides = new Set();
  let members, editing = Promise.resolve();

  const state = () => {
    const s = fold(read(id));
    members = team(setting(s, 'team', cfg), clis);
    return s;
  };
  const step = (name, more = {}) => {
    const asked = name === 'plan' && fold(read(id)).asked;
    diary(id, 'sabha', `step: ${name}${asked ? `, because ${asked.who} asked ${asked.to} for something` : ''}`);
    const problems = name === 'wait' ? insights(request(read(id))).problems.length : 0;
    post(id, { who: 'sabha', verb: 'STEP', step: name, ...(asked ? { asked } : {}), ...(more.goal ? { version: pkg.version } : {}), ...(problems ? { problems } : {}), ...more });
    if (name === 'wait') fs.writeFileSync(dir(id, 'insights.md'), insightsText(id));
  };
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
  async function speak(member, stepText, { edit = false, allowed = TALK, fallback = 'IDEA', shape = (l) => l, about, task, stage }) {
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
      const news = events.filter((e) => e.n > seen && !['RATE', 'TIP', 'ERROR', 'STEP'].includes(e.verb) && e.text && !(known && e.who === member.id && !!e.apart === apart)).map(write);
      const prompt = [known ? '' : intro(s, member, members, tab, names, dir(id, 'notes')), news.length ? `NEW MESSAGES\n${news.join('\n')}` : '',
        carry?.thread ? 'YOU spoke while you were working, so your turn was interrupted. You may have read some of the messages above already. Take the new one\ninto account, check the state of your last step, and go on with your turn:' : '', stepText].filter(Boolean).join('\n\n');
      const since = Date.now();
      const own = new AbortController();
      turns.set(member.id, { upto: events.at(-1).n, interrupt: () => own.abort() });
      const now = (doing) => {
        if (live[member.id]?.doing === doing) return;
        live[member.id] = { since, doing, task, stage };
        writeLive(id, live);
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

  /** Everybody at the same time; after a restart only those who have not spoken in this step. */
  function everyone(s, stepText, options) {
    const spoke = new Set(read(id).filter((e) => e.n > s.stepAt && e.verb === 'TURN' && !e.aside).map((e) => e.agent));
    return Promise.all(fit().filter((m) => !spoke.has(m.id)).map((m) => turn(m, typeof stepText === 'function' ? stepText(m) : stepText, options)));
  }

  function elect(s) {
    const votes = new Map();
    for (const e of read(id)) {
      if (e.n > s.stepAt && e.verb === 'VOTE' && members.has(e.to) && e.to !== e.who && !out.has(e.to)) votes.set(e.to, (votes.get(e.to) ?? 0) + 1);
    }
    const most = Math.max(0, ...votes.values());
    const first = best(fit().filter((m) => (votes.get(m.id) ?? 0) === most));
    if (!first) return;
    const tie = [...votes.values()].filter((v) => v === most).length > 1;
    tell('LEAD', members.size === 1 ? `${first.name} works alone` : `${first.name} leads: ${most} of ${members.size} votes${tie ? (mean(first) ? ', the tie went to the better record' : ', the tie was drawn by lot') : ''}`, { to: first.id });
  }

  /** The latest proposal of each member for this request. */
  const proposals = (s) => [...new Map(read(id).filter((e) => e.n > s.goalAt && e.verb === 'PROP').map((e) => [e.who, e])).values()];
  const passed = (s, name) => read(id).some((e) => e.n > s.goalAt && e.verb === 'STEP' && e.step === name);

  /** More than half decides. Without that the lead does, after weighing for and against. */
  function chosen(s) {
    const options = new Set(proposals(s).map((p) => p.who));
    const votes = new Map(read(id).filter((e) => e.n > s.stepAt && e.verb === 'PICK' && options.has(e.to) && e.to !== e.who).map((e) => [e.who, e.to]));
    const [first] = [...Map.groupBy(votes.values(), (to) => to)].sort((a, b) => b[1].length - a[1].length);
    const name = (who) => members.get(who)?.name ?? who;
    if (first?.[1].length > votes.size / 2) tell('CHOSEN', `${name(first[0])}'s proposal is the base: ${first[1].length} of ${votes.size} votes`, { to: first[0] });
    else tell('CHOSEN', 'No proposal has a majority. The lead weighs for and against, decides, and says why with DEC');
  }

  /** The lead's tasks get numbers of their own, so that a second plan cannot reuse #1. */
  const number = (s, talk) => (lines) => {
    let last = Math.max(0, ...[...s.tasks.keys()].map(Number).filter(Number.isFinite));
    const names = new Map();
    for (const l of lines) if (l.verb === 'TASK') names.set(l.task ?? Symbol('none'), String(++last));
    const given = [...names.values()];
    return lines.filter((l) => l.verb !== 'SET' || /^(lead|team|rounds)\s*=/.test(l.text)).map((l) => {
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

  async function doTask(t) {
    let release = () => {};
    if (t.edit) {                                                           // one writer at a time, until its review is over
      const before = editing;
      editing = new Promise((r) => { release = r; });
      await before;
    }
    try {
      let lines = null, who;
      while (!lines && !signal.aborted) {
        who = members.get(t.to);
        if (!who || out.has(who.id) || (t.edit && !who.edit)) {
          const next = best(fit().filter((m) => m.edit || !t.edit));
          if (!next) return tell('STUCK', `Nobody is left who can do #${t.id}`, { task: t.id });
          tell('MOVE', `${next.name} takes over #${t.id}`, { task: t.id, to: next.id });
          t = { ...t, to: next.id };
          who = next;
        }
        lines = await turn(who, taskStep(t), { stage: 'work', edit: t.edit, allowed: ['DONE', 'STUCK', 'FACT', 'ASK', 'DEF', 'DEC'], fallback: 'DONE', shape: report(t), task: t.id });
      }
      if (!lines || lines.some((l) => l.verb === 'STUCK') || !(t.edit || t.review)) return;
      for (let round = 1; round <= REVIEWS; round++) {
        const others = fit().filter((m) => m.id !== who.id);
        const judge = others.find((m) => m.id === t.review) ?? best(others);
        const last = read(id).findLast((e) => e.verb === 'TURN' && e.task === t.id && e.agent === who.id);
        const verdict = judge && await turn(judge, reviewStep(t, who.id, round, last?.changes), { stage: 'review', allowed: ['OK', 'FIX', 'FACT', 'DEF'], fallback: 'FACT', task: t.id,
          shape: (ls) => ls.map((l) => (['OK', 'FIX'].includes(l.verb) ? { ...l, task: t.id } : l)) });
        const found = verdict?.filter((l) => l.verb === 'FIX').length;
        if (!verdict || (!found && !verdict.some((l) => l.verb === 'OK'))) return;
        post(id, { who: 'sabha', verb: 'REVIEW', task: t.id, by: judge.id, ok: !found, found });
        if (!found || round === REVIEWS) return;
        if (!await turn(who, fixStep(t, judge.id), { stage: 'fix', edit: t.edit, allowed: ['DONE', 'STUCK', 'NO', 'FACT', 'DEF', 'DEC'], fallback: 'DONE', shape: report(t), task: t.id })) return;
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
    step(edits && !s.approved && !yes(setting(s, 'auto', cfg)) ? 'gate' : 'work', { wave: s.wave });
  }

  async function steps() {
    while (!signal.aborted) {
      const s = state();
      const last = read(id).at(-1).n;
      const talk = yes(setting(s, 'talk', cfg));
      if (!fit().length) {
        tell('ERROR', members.size ? 'Nobody in the team can work right now. The reasons are above.' : 'No AI tool was found on this computer. See: sabha team');
        return step('wait', { upto: last });
      }
      const one = ['wait', 'gate'].includes(s.step) && s.opened && s.fresh.length && members.get(s.fresh.at(-1).to);
      if (one) {
        await answer(one, s.fresh.at(-1));
        if (!signal.aborted) post(id, { who: 'sabha', verb: 'HEARD', upto: last });
      } else if (s.step === 'wait') {
        if (!s.fresh.length && !s.asked) return;
        step(s.opened ? 'plan' : 'open', { goal: true });
      } else if (s.step === 'open') {
        const vote = !members.has(s.lead) && members.size > 1;
        await everyone(s, openStep(vote), { allowed: [...TALK, 'PROP', 'SMALL', 'CAN', 'VOTE'] });
        if (signal.aborted) return;
        if (!members.has(s.lead)) elect(s);
        const small = new Set(read(id).filter((e) => e.n > s.stepAt && e.verb === 'SMALL').map((e) => e.who)).size > fit().length / 2;
        step(!small && fit().length > 1 && Number(setting(s, 'rounds', cfg) ?? 2) > 0 ? 'cross' : 'plan', { round: 1 });
      } else if (s.step === 'cross') {
        await everyone(s, CROSS, { allowed: [...TALK, 'WEIGH', 'PROP'] });
        if (signal.aborted) return;
        const open = read(id).some((e) => e.n > s.stepAt && ['ASK', 'NO'].includes(e.verb));
        const more = open && s.round < Number(setting(s, 'rounds', cfg) ?? 2);
        // with two members each could only pick the other, so there the lead decides after for and against
        const vote = fit().length > 2 && proposals(s).length > 1 && !passed(s, 'choose');
        step(more ? 'cross' : vote ? 'choose' : 'plan', { wave: s.wave, round: s.round + 1 });
      } else if (s.step === 'choose') {
        await everyone(s, (m) => chooseStep(proposals(s), m.id), { allowed: ['PICK', 'IDEA', 'FACT', 'DEF'] });
        if (signal.aborted) return;
        chosen(s);
        step('plan', { wave: s.wave, round: s.round });
      } else if (s.step === 'check') {
        await Promise.all(fit().filter((m) => m.id !== s.lead && !read(id).some((e) => e.n > s.stepAt && e.verb === 'TURN' && !e.aside && e.agent === m.id))
          .map((m) => turn(m, CHECK, { allowed: ['OK', 'NO', 'IDEA', 'FACT', 'ASK', 'DEF'], fallback: 'OK' })));
        if (signal.aborted) return;
        const points = read(id).some((e) => e.n > s.stepAt && !e.person && ['NO', 'IDEA', 'ASK'].includes(e.verb));
        if (points || state().fresh.length) step('plan', { wave: s.wave, round: s.round + 1, checked: true });
        else toWork(state());
      } else if (s.step === 'gate') {
        if (s.approved) step('work', { wave: s.wave });
        else if (s.fresh.length || s.asked) step('plan', { wave: s.wave, round: 1 });
        else return;
      } else if (s.step === 'plan') {
        const chief = lead(s);
        const final = s.wave >= WAVES;
        const lines = await turn(chief, planStep(s, members, { last: final, news: s.fresh.length, talk, lessons: s.begins ? insights(request(read(id), 1)).problems.slice(0, 3) : [] }), { fallback: 'SAY', shape: number(s, talk),
          allowed: final ? ['SAY', 'ASK', 'FACT', 'DEC'] : ['PLAN', 'DEC', ...(s.checked ? ['OK', 'NO'] : []), 'TASK', 'DROP', 'TALK', 'SAY', 'ASK', 'ANS', 'DEF', 'FACT', ...(s.fresh.length ? ['SET'] : [])] });
        if (signal.aborted) return;
        if (!lines) continue;                                                 // the lead is out: the loop picks another
        const after = state();
        const todo = [...after.tasks.values()].filter((t) => t.status === 'todo');
        const said = lines.some((l) => l.verb === 'SAY');
        if (said) {
          try {
            saveReport(id, s.cwd);
          } catch (e) {
            tell('ERROR', `The report could not be saved in ${s.cwd}: ${e.message}`);
          }
        }
        // a plan that came out of a discussion is checked once by the others, before anything is made
        if (todo.length && !said && !s.wave && fit().length > 1 && passed(s, 'cross') && !passed(s, 'check')) step('check', { wave: s.wave, round: s.round });
        else if (todo.length) toWork(after);
        // the wave goes up, so that a lead that keeps asking comes to an end
        else if (!final && fit().length > 1 && lines.some((l) => l.verb === 'TALK' || (l.verb === 'ASK' && !said && l.to !== chief.id && members.has(l.to)))) step('cross', { wave: s.wave + 1, round: 1 });
        else if (after.lead !== s.lead && !said && s.wave < WAVES) step('plan', { wave: s.wave + 1 }); // the person chose another lead
        else step(said && members.size > 1 && setting(after, 'score', cfg) !== 'no' && (s.wave || s.round) ? 'score' : 'wait');
      } else if (s.step === 'work') {
        await doTasks();
        if (!signal.aborted) step('plan', { wave: s.wave + 1 });
      } else if (s.step === 'score') {
        const from = read(id).findLast((e) => e.verb === 'STEP' && e.goal)?.n ?? 0;
        const done = [...s.tasks.values()].filter((t) => t.n > from && ['done', 'stuck'].includes(t.status));
        const fair = (me) => (lines) => lines.flatMap((l) => {
          if (l.verb === 'TIP') return [l];
          const score = Number(/^[1-5]\b/.exec(l.text)?.[0]);
          const right = done.length ? done.find((t) => t.id === l.task && t.to !== me) : members.has(l.to) && l.to !== me;
          return l.verb === 'RATE' && score && right ? [{ ...l, to: done.length ? right.to : l.to, score, text: l.text.slice(1).trim() }] : [];
        });
        await Promise.all(fit().filter((m) => !done.length || done.some((t) => t.to !== m.id))
          .map((m) => turn(m, rateStep(done.filter((t) => t.to !== m.id), members, m.id), { allowed: ['RATE', 'TIP'], fallback: 'IDEA', shape: fair(m.id) })));
        if (signal.aborted) return;
        const given = read(id).filter((e) => e.n > s.stepAt && e.verb === 'RATE' && !e.person);
        const mark = (list) => (list.reduce((a, e) => a + e.score, 0) / list.length).toFixed(1);
        const groups = Map.groupBy(given, (e) => `${e.task ? `#${e.task} ` : ''}${members.get(e.to)?.name}`);
        if (groups.size) tell('SCORES', [...groups].map(([name, list]) => `${name} ${mark(list)}`).join(' · '));
        step('wait');
      }
    }
  }
}

/** Turns "codex leads, claude opus on high, no gemini" into settings. Any member can do it, so one is drawn by lot. */
export async function understand(text, clis, cfg, before = {}) {
  const lists = await Promise.all(Object.values(clis).map(async (c) => {
    const own = c.defaults?.() ?? {};
    const models = await c.models(c.bin).catch(() => []);
    return `- ${c.cli} (${c.name}): models ${models.join(', ') || 'unknown'}; its own setting is ${own.model ?? 'not known'}${own.level ? ` at ${own.level}` : ''}`;
  }));
  const prompt = `A person starts a team of AI tools and says in their own words who takes part and how the team works. Turn that into settings.
AI tools here:
${lists.join('\n')}
Levels of effort: low, medium, high, xhigh, max.
Now: ${JSON.stringify({ team: Object.keys(clis).join(','), lead: 'vote', ...cfg, agents: undefined, ...before })}
The person said: ${JSON.stringify(text)}

Reply with only the lines below that the person's words call for. Do not use any tools. Do not add wishes of your own.
SET team=claude/opus@high,codex,gemini     everyone who takes part, as tool, tool/model or tool/model@level. The same tool may be there twice.
SET lead=codex     a tool's name (the second of the same tool is claude-2), or vote if they should choose the lead themselves
SET rounds=2       rounds of cross-questions, 0 to 9
SET talk=yes       only if they want discussion without any change to files
SET auto=yes       only if they clearly say to work without asking for approval
SET score=no       only if they do not want the members scored
SET wishes=...     anything else about how the team should work, such as who should do what kind of work
UNCLEAR question   if you cannot tell what they mean`;
  let problem;
  for (const c of Object.values(clis).sort(() => Math.random() - 0.5)) {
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

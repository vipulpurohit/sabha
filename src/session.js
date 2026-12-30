// What a person, or a tool on their behalf, can do with a session from anywhere: speak, approve, stop, ask how it stands.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { available } from './agents.js';
import { decisions, insights, reportName, request, results } from './report.js';
import { config, dir, HOME, ids, post, projectRoot, read, readLive, running } from './store.js';
import { fold, membersOf, proposal } from './team.js';
import { write } from './sutra.js';

// A plain yes is understood here, at once and for free. Whatever else is said at a plan goes to the lead, who also knows a yes in other words.
const YES = /^(ok|okay|okey|k|y|yes|yeah|yep|yup|ya|sure|fine|good|great|perfect|nice|cool|agreed?|approved?|accept(ed)?|confirm(ed)?|go|start|begin|continue|proceed|carry|build|done|lgtm|haa?n?|theek|thik|chalo|karo|shuru|👍|✅)$/u;
const FILLER = /^(ahead|on|do|it|this|that|the|plan|all|now|please|pls|thanks|thank|you|looks|sounds|to|me|let'?s|with|and|then|working|building|hai|ji|kar|bhai|team)$/;
export function saysYes(text) {
  const words = text.toLowerCase().replace(/\ufe0f/g, '').split(/[\s.,!]+/).filter(Boolean);
  return words.length > 0 && words.length <= 7 && words.some((w) => YES.test(w)) && words.every((w) => YES.test(w) || FILLER.test(w)) && !/^do you/i.test(text.trim());
}
const STOP = /^(stop|ruko)( (all|everything|everyone|now))?[.! ]*$/i;
export const STEPS = { draft: 'Writing the spec', improve: 'Improving the spec', weigh: 'Weighing the ideas', gate: 'Waiting for your approval', work: 'Doing the tasks', look: 'Checking the result', finish: 'Fixing and reporting', plan: 'Planning', wait: 'Your turn',
  open: 'First thoughts', cross: 'Discussion', score: 'Rating each other' };  // the last three: sessions from before 0.4.0

export function stand(id) {
  const on = !!running(id);                                                 // before the log: what a team writes just before it ends is not missed
  const s = fold(read(id));
  s.id = id;
  s.running = on;
  s.stopped = !s.running && !['wait', 'gate'].includes(s.step);
  s.open = s.running || s.step !== 'wait' || !!s.asks;
  s.goal = s.said[0]?.text ?? '';
  return s;
}

/** The members with their colours, also for a session whose tools are no longer on this computer. */
export function faces(s, cfg = config()) {
  try {
    return membersOf(s, cfg, available(cfg));
  } catch {
    return new Map();
  }
}

/** Starts the one runner of a session. It works in the background, so that closing a terminal does not end the work. */
export async function start(id) {
  if (running(id)) return;
  const log = fs.openSync(dir(id, 'runner.log'), 'a');
  const script = /\$bunfs|~BUN/.test(process.argv[1]) ? [] : [process.argv[1]]; // a single-file build is its own script
  spawn(process.execPath, [...script, '__work', id], { cwd: HOME, env: { ...process.env, SABHA_RUNNER: id }, detached: true, windowsHide: true, stdio: ['ignore', log, log] }).unref();
  fs.closeSync(log);
  const last = read(id).length;
  for (let i = 0; i < 100; i++) {
    if (running(id) || read(id).length > last) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`The team did not start. ${fs.readFileSync(dir(id, 'runner.log'), 'utf8').trim().split('\n').slice(-3).join(' ')}`);
}

/** Says something in a session. At the plan, "ok" from the person approves it; "stop" stops the work, and gives false if there is none. */
export async function say(id, text, who = 'you') {
  if (who === 'you' && STOP.test(text.trim())) return stop(id);
  const s = stand(id);
  if (who === 'you' && s.step === 'gate') {
    const wish = proposal(s);
    const level = wish && /^(?:(?:ok(?:ay)?|yes|start|go|begin|continue|use|take|at|with|on|it|ahead)[ ,]+)*(low|mid|medium|high|xhigh)(?: level)?(?: please)?[.! ]*$/i.exec(text.trim())?.[1].toLowerCase().replace('medium', 'mid');
    if (level || saysYes(text)) return approve(id, level ?? wish?.level);
  }
  const to = /^@([\w-]+)[\s,:]+/.exec(text);
  const name = to?.[1].toLowerCase();
  const known = name === 'all' || (name && faces(s).has(name));
  post(id, { who, person: true, verb: 'MSG', ...(known && name !== 'all' ? { to: name } : {}), text: known ? text.slice(to[0].length) : text });
  await start(id);
}

/** What an expensive level means, for the moment the person decides; nothing when none is proposed. */
export function warning(s, wish = proposal(s) && s.power?.wish) {
  return wish ? `The team thinks this task needs level ${wish.level}${wish.reason}: ${wish.who}. That uses your limits much faster than mid.` : '';
}

/** The plan may start; with a costly level proposed, only when the person has said which level. */
export async function approve(id, level) {
  const s = stand(id);
  if (s.step !== 'gate') throw new Error(`Session ${id} has no plan waiting for approval`);
  if (!level && proposal(s)) throw new Error(`${warning(s)}\nSay which level: sabha say ${id} ${s.judged.level}, or sabha say ${id} mid`);
  post(id, { who: 'you', person: true, verb: 'APPROVE', ...(level ? { level } : {}) });
  await start(id);
}

export function stop(id) {
  if (!running(id)) return false;
  post(id, { who: 'you', person: true, verb: 'STOP' });
  return true;
}

/** From now on the session works in another folder. The files the team made come along; everything else stays where it is. */
export function move(id, cwd) {
  const s = stand(id);
  if (s.cwd === cwd) throw new Error(`Session ${id} already works in ${cwd}. Go to the new folder first, then move it.`);
  if (s.running) throw new Error(`The team is at work in ${s.cwd}. Stop it first: sabha stop ${id}`);
  const brought = [], left = [];
  for (const file of [...s.made, reportName(id)]) {
    const [from, to] = [path.join(s.cwd, file), path.join(cwd, file)];
    if (!fs.existsSync(from)) continue;
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);                 // never over a file that is already there; and it works between disks
      fs.unlinkSync(from);
      brought.push(file);
    } catch {
      left.push(file);
    }
  }
  const names = (list) => list.slice(0, 20).join(', ') + (list.length > 20 ? ` and ${list.length - 20} more` : '');
  post(id, { who: 'sabha', verb: 'FOLDER', cwd, root: projectRoot(cwd), brought: brought.filter((f) => f !== reportName(id)),
    text: `YOU moved this session to ${cwd}. Work there from now on. ${brought.length ? `These files came along: ${names(brought)}. ` : ''}Everything else is still in ${s.cwd}.` });
  return [`${id} now works in ${cwd}.`, ...(brought.length ? [`Files that came along: ${names(brought)}`] : []),
    ...(left.length ? [`Not moved, because the new folder has its own or it could not be written: ${names(left)}. They are still in ${s.cwd}`] : []), `Go on: sabha join ${id}`].join('\n');
}

export function rate(id, score, task) {
  if (!/^[1-5]$/.test(String(score))) throw new Error('A score is 1 to 5');
  if (task && !stand(id).tasks.has(task)) throw new Error(`Session ${id} has no task #${task}`);
  post(id, { who: 'you', person: true, verb: 'RATE', to: 'all', score: Number(score), ...(task ? { task } : {}) });
}

const ago = (at) => ((m) => (m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`))(Math.round((Date.now() - at) / 60_000));
export const clock = (since) => ((t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`)(Math.max(0, Math.round((Date.now() - since) / 1000)));
/** What a member does, and for how long if one single thing takes long: then the person sees what everybody waits for. */
export const doingNow = (l) => `${l.doing}${Date.now() - l.at > 60_000 ? `, ${clock(l.at)} for this step` : ''}`;
const first = (text, n = 90) => ((t) => (t.length > n ? t.slice(0, n - 1) + '…' : t))(text.replace(/\s+/g, ' '));
/** The team has asked and is only about to end: it is the person's turn already. */
const atWork = (s) => s.running && !((s.step === 'gate' || (s.step === 'wait' && s.asks)) && !s.fresh.length);
/** How the session stands, in one word: running, approval, answer, paused, stopped, error or done. */
export function condition(s, everybody = [...faces(s).keys()]) {
  if (atWork(s)) return 'running';
  if (s.step === 'gate') return 'approval';
  if (everybody.length && everybody.every((m) => s.out[m])) return 'error';
  if (s.stopped) return s.halt === 'STOP' ? 'paused' : s.halt === 'ERROR' ? 'error' : 'stopped';
  return s.asks || s.question ? 'answer' : 'done';
}
export const phase = (s) => (s.stopped ? `stopped at: ${STEPS[s.step]}` : atWork(s) ? `working: ${STEPS[s.step]}` : s.step === 'gate' ? 'waiting for your approval' : s.asks ? 'waiting for your answer' : 'completed');

export function list() {
  return ids().map((id) => {
    const events = read(id);
    const s = stand(id);
    const now = condition(s);
    const state = { running: 'working', approval: 'you', answer: s.asks ? 'you' : 'finished', done: 'finished' }[now] ?? now;
    return { id, state, phase: phase(s), at: events.at(-1).at, ago: ago(events.at(-1).at), goal: first(s.goal, 300), cwd: s.cwd, gone: !fs.existsSync(s.cwd) };
  });
}

/** The sessions of the project this folder is in, newest first. */
export const here = (cwd) => ((root) => ids().map(stand).filter((s) => s.root === root))(projectRoot(cwd));

/** How a session stands, for a person or for any tool that is asked about it. */
export function status(id) {
  const events = read(id);
  const s = stand(id);
  const members = faces(s);
  const live = Object.entries(readLive(id)).map(([m, l]) => `  ${m}: ${doingNow(l)} (${clock(l.since)})`);
  const tasks = [...s.tasks.values()].map((t) => `  #${t.id} ${t.to} [${t.status}${t.passed ? ', check passed' : t.passed === false ? (t.closed ? ', fixed after the check' : ', the check found something to fix') : ''}] ${first(t.result ?? t.text, 160)}`);
  const answer = results(events).at(-1);
  const { problems } = insights(request(events));
  return [
    `Session ${id}: ${phase(s)}. Last news ${ago(events.at(-1).at)}.`,
    `Goal: ${first(s.goal, 400)}`,
    `Folder: ${s.cwd}`,
    `Team: ${[...members.values()].map((m) => `${m.name} (${m.model ?? 'default model'}, ${m.level ?? 'default'} effort${m.id === s.lead ? ', lead' : ''})`).join('; ')}`,
    ...(s.step === 'gate' && warning(s) ? [`${warning(s)} Ask the person which: "${s.judged.level}" or "mid".`] : []),
    ...(live.length ? ['Right now:', ...live] : []),
    ...(s.decided.size ? ['Decided:', ...decisions(s.decided).map((d) => `  ${first(d, 240)}`)] : []),
    ...(s.asks ? ['Asked you:', ...events.filter((e) => e.verb === 'ASK' && e.to === 'you').slice(-2).map((e) => `  ${first(e.text, 400)}`), `Answer with: sabha say ${id} "..."`] : []),
    ...(tasks.length ? ['Tasks:', ...tasks] : []),
    ...(answer ? [`Latest result, ${ago(answer.at)}${s.running && s.step !== 'wait' ? ' (the team is working on a newer one)' : ''}: ${[...answer.says, ...answer.asks].join(' ')}`] : []),
    ...(fs.existsSync(path.join(s.cwd, reportName(id))) ? [`Full report: ${path.join(s.cwd, reportName(id))}`] : answer?.see ? [`Full text: sabha show ${id} ${answer.see}`] : []),
    ...(problems.length ? [`How the team worked: ${problems.length} ${problems.length === 1 ? 'point' : 'points'} to improve, see: sabha insights ${id}`] : []),
    'Latest messages:', ...events.filter((e) => (e.text || e.verb === 'MSG') && !['RATE', 'TIP'].includes(e.verb)).slice(-10).map((e) => `  ${first(write(e), 260)}`),
    `This work already has its session: join it instead of starting it again. Watch and speak: sabha join ${id}. One message: sabha say ${id} "..."`,
  ].join('\n');
}

// What a person, or a tool on their behalf, can do with a session from anywhere: speak, approve, stop, ask how it stands.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { available, team } from './agents.js';
import { config, dir, HOME, ids, post, projectRoot, read, readLive, running } from './store.js';
import { fold, setting } from './team.js';
import { write } from './sutra.js';

const YES = /^(ok(ay)?|y(es)?|approved?|go( ahead)?|start|haan?|theek hai)[.! ]*$/i;
const STOP = /^(stop|ruko)( (all|everything|everyone|now))?[.! ]*$/i;
export const STEPS = { open: 'First thoughts', cross: 'Cross-questions', plan: 'The lead decides', gate: 'Waiting for your approval', work: 'Work', score: 'Scores', wait: 'Your turn' };

export function stand(id) {
  const s = fold(read(id));
  s.id = id;
  s.running = !!running(id);
  s.stopped = !s.running && !['wait', 'gate'].includes(s.step);
  s.open = s.running || s.step !== 'wait';
  s.goal = s.said[0]?.text ?? '';
  return s;
}

/** The members with their colours, also for a session whose tools are no longer on this computer. */
export function faces(s, cfg = config()) {
  try {
    return team(setting(s, 'team', cfg), available(cfg));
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
  if (who === 'you' && s.step === 'gate' && YES.test(text.trim())) return approve(id);
  const to = /^@([\w-]+)[\s,:]+/.exec(text);
  const name = to?.[1].toLowerCase();
  const known = name === 'all' || (name && faces(s).has(name));
  post(id, { who, person: true, verb: 'MSG', ...(known && name !== 'all' ? { to: name } : {}), text: known ? text.slice(to[0].length) : text });
  await start(id);
}

export async function approve(id) {
  if (stand(id).step !== 'gate') throw new Error(`Session ${id} has no plan waiting for approval`);
  post(id, { who: 'you', person: true, verb: 'APPROVE' });
  await start(id);
}

export function stop(id) {
  if (!running(id)) return false;
  post(id, { who: 'you', person: true, verb: 'STOP' });
  return true;
}

/** From now on the session works in another folder. What was said and noted stays with it; files stay where they are. */
export function move(id, cwd) {
  const from = stand(id).cwd;
  if (from === cwd) throw new Error(`Session ${id} already works in ${cwd}. Go to the new folder first, then move it.`);
  if (running(id)) throw new Error(`The team is at work in ${from}. Stop it first: sabha stop ${id}`);
  post(id, { who: 'sabha', verb: 'FOLDER', cwd, root: projectRoot(cwd), text: `YOU moved this session to ${cwd}. Work there from now on. Files made before are still in ${from}.` });
}

export function rate(id, score, task) {
  if (!/^[1-5]$/.test(String(score))) throw new Error('A score is 1 to 5');
  if (task && !stand(id).tasks.has(task)) throw new Error(`Session ${id} has no task #${task}`);
  post(id, { who: 'you', person: true, verb: 'RATE', to: 'all', score: Number(score), ...(task ? { task } : {}) });
}

const ago = (at) => ((m) => (m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`))(Math.round((Date.now() - at) / 60_000));
export const clock = (since) => ((t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`)(Math.max(0, Math.round((Date.now() - since) / 1000)));
const first = (text, n = 90) => ((t) => (t.length > n ? t.slice(0, n - 1) + '…' : t))(text.replace(/\s+/g, ' '));
export const phase = (s) => (s.stopped ? `stopped at: ${STEPS[s.step]}` : s.running ? `working: ${STEPS[s.step]}` : s.step === 'gate' ? 'waiting for your approval' : 'finished, waiting for you');

export function list() {
  return ids().map((id) => {
    const events = read(id);
    const s = stand(id);
    return { id, open: s.open, root: s.root, text: `${id.padEnd(12)} ${phase(s).padEnd(34)} ${ago(events.at(-1).at).padEnd(12)} ${first(s.goal, 60)}\n${' '.repeat(13)}${s.cwd}` };
  });
}

/** The sessions of the project this folder is in, newest first. */
export const here = (cwd) => ((root) => ids().map(stand).filter((s) => s.root === root))(projectRoot(cwd));

/** How a session stands, for a person or for any tool that is asked about it. */
export function status(id) {
  const events = read(id);
  const s = stand(id);
  const members = faces(s);
  const live = Object.entries(readLive(id)).map(([m, l]) => `  ${m}: ${l.doing} (${clock(l.since)})`);
  const tasks = [...s.tasks.values()].map((t) => `  #${t.id} ${t.to} [${t.status}${t.passed ? ', review passed' : t.passed === false ? ', review wants a fix' : ''}] ${first(t.result ?? t.text, 160)}`);
  const answer = events.findLast((e) => e.verb === 'SAY');
  return [
    `Session ${id}: ${phase(s)}. Last news ${ago(events.at(-1).at)}.`,
    `Goal: ${first(s.goal, 400)}`,
    `Folder: ${s.cwd}`,
    `Team: ${[...members.values()].map((m) => `${m.name} (${m.model ?? 'default model'}, ${m.level ?? 'default'} effort${m.id === s.lead ? ', lead' : ''})`).join('; ')}`,
    ...(live.length ? ['Right now:', ...live] : []),
    ...(tasks.length ? ['Tasks:', ...tasks] : []),
    ...(answer ? [`Latest result: ${answer.text}${answer.see ? ` (full text: sabha show ${id} ${answer.see})` : ''}`] : []),
    'Latest messages:', ...events.filter((e) => (e.text || e.verb === 'MSG') && e.verb !== 'RATE').slice(-10).map((e) => `  ${first(write(e), 260)}`),
    `This work already has its session: join it instead of starting it again. Watch and speak: sabha join ${id}. One message: sabha say ${id} "..."`,
  ].join('\n');
}

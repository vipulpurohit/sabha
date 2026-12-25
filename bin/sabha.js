#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { available, inspectAgents, missing, team } from '../src/agents.js';
import * as chart from '../src/chart.js';
import { guest, serve } from '../src/mcp.js';
import { close, expand, open } from '../src/input.js';
import { exactNames, mine, record, shared, table } from '../src/scores.js';
import { approve, here, list, move, rate, say, stand, start, status, stop } from '../src/session.js';
import { usageHistory } from '../src/usage.js';
import { insightsText, metrics, saveReport } from '../src/report.js';
import { config, create, dir, HOME, ids, post, read, readDiary, readNote, saveConfig } from '../src/store.js';
import { grepFiles, listFiles } from '../src/search.js';
import { checkSetting, fold, SETTINGS, understand, work } from '../src/team.js';
import { attach, bold, dim, ink } from '../src/view.js';

const USAGE = `
sabha lets Claude, Codex and Gemini work on one task together. You say what you want. One drafts
the plan, one improves it, one builds, all check the result, and you get a report.

${bold('START')}
  sabha                          run it in your project folder; it asks what you want

${bold('WHILE THEY WORK')}, just type and press Enter
  use Hindi for the buttons      tell everyone
  @codex why did you do that?    ask only Codex
  ok                             yes, start this plan
  stop                           stop the work

${bold('COME BACK LATER')}: every task gets a name, such as lotus-16
  sabha ls                       show all tasks and their names
  sabha join lotus-16            open one again
  sabha report lotus-16          save the result as a file in the project folder

All other commands: ${bold('sabha help more')}
`;
const MORE = `
${bold('ONE TASK')}
  sabha new                      start another task in the same folder
  sabha status lotus-16          how it stands, in short
  sabha say lotus-16 "..."       send a message without opening it
  sabha stop lotus-16            stop the work
  sabha move lotus-16            go on with it in the folder you are in now; the files the team made come along
  sabha usage lotus-16 [agent]   token totals and run history
  sabha log lotus-16             what each agent did and when, with errors
  sabha metrics lotus-16         the numbers behind it as JSON; "all" gives one line for each task
  sabha insights lotus-16        what went wrong in the teamwork, and what it cost; "all" shows every task
  sabha show lotus-16 claude-2   one note of an agent in full
  sabha files [subdir]           list project files safely (scoped to session when set)
  sabha grep <pat> [subdir]      search project text safely (--glob, --literal, -i, --limit)
  sabha rate lotus-16 4          give the result 1 to 5 points; add #2 for task 2 only

${bold('YOUR TEAM')}
  sabha team                     the AI tools found on this computer
  sabha set "codex leads, claude opus on high"     what to use every time, in your own words
  sabha chart                    which AI is good at what; --html file makes a page of it
  sabha share, sabha import      give your scores to others, or add theirs: no prompts, names or folders

${bold('FOR SCRIPTS AND OTHER TOOLS')}
  sabha "what you want" --team claude/opus@high,codex --lead codex --yes
    --team                       members, each with model and effort (low, medium, high, xhigh, max) if you like
    --lead codex                 who drafts the plan, and at the end fixes and reports
    --order codex,gemini,claude  who drafts, who improves and who builds; else sabha goes by their scores
    --talk                       only discuss, change no files
    --yes                        start without asking you to approve the plan
  sabha set lead=codex           the same for every time: ${Object.keys(SETTINGS).join(', ')}
  sabha mcp                      lets desktop apps ask about your tasks

sabha ${pkg.version}`;

const tty = process.stdin.isTTY && process.stdout.isTTY;
const say_ = (text) => console.log(text);
const need = (value, what) => {
  if (!value) throw new Error(`${what} is missing. See: sabha help`);
  return value;
};

/** Asks until there is an answer, or once when nothing is needed. Ctrl-C leaves. */
async function ask(question, optional) {
  const rl = readline.createInterface({ input: open(), output: process.stdout, terminal: true });
  rl.on('SIGINT', () => { rl.close(); close(); process.stdout.write('\n'); process.exit(130); });
  try {
    for (;;) {
      if (question) say_(question);
      const answer = expand(await rl.question(ink(75)('› '))).trim();
      if (answer || optional) return answer;
    }
  } finally {
    rl.close();
    close();
  }
}

const roster = (members, lead) => [...members.values()].map((m) => `  ${ink(m.color)(`${m.mark} ${m.name}`)} ${dim(`${m.model ?? 'its default model'} · ${m.level ?? 'its default effort'}`)}${m.id === lead ? bold('  ★ leads') : ''}`).join('\n');
const chosen = (set, clis) => [roster(team(set.team, clis), set.lead), !set.order && team(set.team, clis).size > 1 ? dim('  Who drafts, improves and builds: by their scores so far.') : '',
  set.wishes ? `  ${set.wishes}` : '', ...['order', 'talk', 'auto', 'score'].filter((k) => set[k]).map((k) => dim(`  ${k} = ${set[k]}: ${SETTINGS[k]}`))].filter(Boolean).join('\n');

/** Asks, in plain language, who takes part and who leads. */
async function setUp(clis, cfg, set) {
  const usual = { ...cfg, agents: undefined, ...set };
  let question = `\n${bold('The team')}\n${chosen(usual, clis)}\n\n${bold('Press Enter to start with this team.')} Or say what you want instead, for example: claude builds, no gemini`;
  for (;;) {
    const answer = await ask(question, true);
    if (!answer) return set;
    say_(dim('  One moment …'));
    const got = await understand(answer, clis, cfg, set).catch((e) => ({ set: {}, unclear: `That did not work: ${e.message}` }));
    Object.assign(set, got.set);
    question = `\n${chosen({ ...usual, ...set }, clis)}\n${got.unclear ? `\n${got.unclear}` : ''}\nPress Enter to start, or say what should change.`;
  }
}

async function begin(text, flags, fresh) {
  if (!fresh) {
    const [latest] = here(process.cwd()).filter((s) => s.said.length);
    if (latest?.open) {
      say_(dim(`${latest.id} is already open in this project, so you join it. For different work: sabha new`));
      if (text) await say(latest.id, text);
      return attach(latest.id);
    }
    if (latest && tty) {
      const go = await ask(`${bold(latest.id)} worked here on: ${latest.goal.replace(/\s+/g, ' ').slice(0, 100)}\nGo on with it? ${text ? 'y = yes, Enter = new session' : 'Enter = yes, n = new session'}`, true);
      if (text ? /^y/i.test(go) : !/^n/i.test(go)) {
        if (text) await say(latest.id, text);
        return attach(latest.id);
      }
    }
  }
  const cfg = config();
  const clis = available(cfg);
  if (!Object.keys(clis).length) throw new Error(`No AI tool was found on this computer. Install at least one, better two:\n${missing(clis).map((m) => `  ${m.name}: ${m.install}`).join('\n')}`);
  const set = Object.fromEntries(Object.entries({ team: flags.team, lead: flags.lead, order: flags.order, talk: flags.talk && 'yes', auto: flags.yes && 'yes' }).filter(([, v]) => v));
  for (const [key, value] of Object.entries(set)) checkSetting(key, value, clis);
  if (!text) {
    if (!tty) throw new Error('Say what the team should work on: sabha "your idea"');
    text = await ask(`\n${bold('What should the team work on?')}`);
  }
  if (tty && !flags.team && !flags.lead && !flags.order) await setUp(clis, cfg, set);
  const members = team(set.team ?? cfg.team, clis);
  if (set.lead && set.lead !== 'vote' && !members.has(set.lead)) throw new Error(`${set.lead} should lead but is not in the team: ${[...members.keys()].join(', ')}`);
  for (const w of (set.order ?? cfg.order ?? '').split(',').map((x) => x.trim()).filter(Boolean)) if (!members.has(w)) throw new Error(`${w} is in the order but not in the team: ${[...members.keys()].join(', ')}`);
  const id = create(process.cwd());
  // the usual choices are written down too, so that a later change of them does not change this session
  for (const key of Object.keys(SETTINGS)) if (set[key] ?? cfg[key]) post(id, { who: 'you', person: true, verb: 'SET', key, value: set[key] ?? cfg[key], start: true });
  post(id, { who: 'you', person: true, verb: 'MSG', text });
  await start(id);
  return attach(id);
}

async function configure(args) {
  const cfg = config();
  const clis = available(cfg);
  const text = need(args.join(' '), 'What to set');
  const exact = args.every((a) => /^\w+=/.test(a));
  const set = exact ? Object.fromEntries(args.map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)])) : (await understand(text, clis, cfg)).set;
  if (!Object.keys(set).length) throw new Error('I could not make a setting of that. Exact form: sabha set lead=codex');
  for (const [key, value] of Object.entries(set)) {
    if (value) checkSetting(key, value, clis);
    if (value) cfg[key] = value;
    else delete cfg[key];                                                    // "sabha set lead=" takes a choice back
  }
  saveConfig(cfg);
  say_(`Your usual choices:\n${chosen(cfg, clis)}`);
}

function showTeam() {
  const cfg = config();
  const { found: clis, skipped } = inspectAgents(cfg);
  for (const s of skipped) say_(dim(`! ${s.id} skipped: ${s.reason}`));
  const tab = table([...mine(), ...shared()]);
  try {
    for (const m of team(cfg.team, clis).values()) say_(`${ink(m.color)(`${m.mark} ${m.name}`)}  ${m.model ?? 'its default model'} · ${m.level ?? 'its default effort'}\n  ${dim(record(m, tab, exactNames()))}`);
  } catch (e) {
    say_(e.message);
    process.exitCode = 1;
  }
  for (const m of missing(clis)) say_(dim(`○ ${m.name} is not here: ${m.install}`));
}

function searchRoots(flags) {
  if (process.env.SABHA_MEMBER) {
    const id = need(process.env.SABHA_IN, 'Session scope');
    if (flags.session && flags.session !== id) throw new Error(`You are locked to session ${id} and cannot search ${flags.session}`);
    return [{ path: fold(read(id)).cwd, label: '' }, { path: dir(id, 'notes'), label: 'notes' }];
  }
  if (flags.session) return [{ path: fold(read(flags.session)).cwd, label: '' }, { path: dir(flags.session, 'notes'), label: 'notes' }];
  return [{ path: process.cwd(), label: '' }];
}

function showFiles(rest, flags) {
  const { files, truncated } = listFiles(searchRoots(flags), { dir: rest[0], glob: flags.glob, limit: flags.limit });
  say_(files.length ? [...files, ...(truncated ? ['… (truncated; narrow with subdir or --glob)'] : [])].join('\n') : 'No matching files.');
}

function showGrep(rest, flags) {
  const pattern = need(rest[0], 'The search pattern');
  const { matches, truncated } = grepFiles(searchRoots(flags), pattern, { dir: rest[1], glob: flags.glob, literal: flags.literal, ignoreCase: flags['ignore-case'], limit: flags.limit });
  say_(matches.length ? [...matches.map((m) => `${m.file}:${m.line}: ${m.text}`), ...(truncated ? ['… (truncated; narrow with subdir, --glob or --limit)'] : [])].join('\n') : 'No matches.');
}

function makeChart(file) {
  const tab = table([...mine(), ...shared()]);
  if (file === undefined || !tab.length) return say_(chart.text(tab));
  fs.writeFileSync(file, chart.html(tab));
  say_(path.resolve(file));
}

function share(file = `sabha-scores-${crypto.randomBytes(4).toString('hex')}.jsonl`) {
  const rows = mine().filter((r) => r.peers.length || r.person || r.result === 'stuck');
  if (!rows.length) throw new Error('There are no scores to share yet');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  say_(`${rows.length} scores are in ${path.resolve(file)}. Each line holds the month, kind of work, model, effort and scores; no prompts, names or folders.\nNothing was sent. To add it to the common collection, put the file into the scores/ folder of the sabha repository.`);
}

function bring(file) {
  fs.mkdirSync(path.join(HOME, 'shared'), { recursive: true });
  fs.copyFileSync(file, path.join(HOME, 'shared', path.basename(file).replace(/(\.jsonl)?$/, '.jsonl')));
  say_('Added. See: sabha chart');
}

const latest = (id) => id ?? need(here(process.cwd())[0]?.id, 'The session id');

async function main() {
  const { values: flags, positionals: [command, ...rest] } = parseArgs({ allowPositionals: true, options: {
    team: { type: 'string' }, lead: { type: 'string' }, order: { type: 'string' }, talk: { type: 'boolean' }, yes: { type: 'boolean', short: 'y' },
    glob: { type: 'string' }, limit: { type: 'string' }, literal: { type: 'boolean' }, 'ignore-case': { type: 'boolean', short: 'i' }, session: { type: 'string' },
    as: { type: 'string' }, html: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  if (flags.help || command === 'help') return say_(rest[0] === 'more' ? MORE : USAGE);
  if (flags.version) return say_(pkg.version);
  if (command === '__work') return work(rest[0]);
  if (process.env.SABHA_RUNNER) throw new Error('A background team cannot start sessions'); // or one mistake here could start teams without end
  if (process.env.SABHA_MEMBER && !['status', 'show', 'ls', 'files', 'grep'].includes(command)) throw new Error('You are a member of a sabha session. Speak in your reply; only the person starts, approves or changes sessions.');
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  switch (command) {
    case 'ls': return say_(list().map((s) => s.text).join('\n') || 'There are no sessions yet. Start one: sabha "your idea"');
    case 'join': status(need(rest[0], 'The session id')); return attach(rest[0]);
    case 'status': return say_(status(latest(rest[0])));
    case 'say': return say_(await say(need(rest[0], 'The session id'), need(rest.slice(1).join(' '), 'What to say'), flags.as ? guest(flags.as) : 'you') === false ? 'Nothing is running there.' : `Said in ${rest[0]}. Follow it: sabha join ${rest[0]}`);
    case 'approve': return approve(need(rest[0], 'The session id'));
    case 'show': return say_(readNote(need(rest[0], 'The session id'), need(rest[1], 'The note name')));
    case 'files': return showFiles(rest, flags);
    case 'grep': return showGrep(rest, flags);
    case 'stop': return say_(stop(need(rest[0], 'The session id')) ? `Stopping ${rest[0]}. Go on later: sabha join ${rest[0]}` : 'Nothing is running there.');
    case 'move': return say_(move(need(rest[0], 'The session id'), process.cwd()));
    case 'report': return say_(need(saveReport(latest(rest[0]), stand(latest(rest[0])).cwd), 'A result of the team'));
    case 'metrics': return say_(rest[0] === 'all' ? ids().map((id) => JSON.stringify({ id, ...metrics(read(id)) })).join('\n') : JSON.stringify({ id: latest(rest[0]), ...metrics(read(latest(rest[0]))) }, null, 2));
    case 'insights': return say_((rest[0] === 'all' ? ids() : [latest(rest[0])]).map(insightsText).join('\n'));
    case 'usage': return say_(usageHistory(read(latest(rest[0])), rest[1]).join('\n'));
    case 'log': return say_(readDiary(latest(rest[0])));
    case 'mcp': return serve(pkg.version);
    case 'team': return showTeam();
    case 'set': return configure(rest);
    case 'chart': return makeChart(flags.html);
    case 'rate': rate(need(rest[0], 'The session id'), rest[1], rest[2]?.replace('#', '')); return say_('Thank you. See: sabha chart');
    case 'share': return share(rest[0]);
    case 'import': return bring(need(rest[0], 'The file'));
    case 'new': return begin(rest.join(' '), flags, true);
    default: return begin([command, ...rest].filter(Boolean).join(' '), flags, false);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});

#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { available, missing, team } from '../src/agents.js';
import * as chart from '../src/chart.js';
import { guest, serve } from '../src/mcp.js';
import { close, expand, open } from '../src/input.js';
import { exactNames, mine, record, shared, table } from '../src/scores.js';
import { approve, here, list, move, rate, say, start, status, stop } from '../src/session.js';
import { config, create, HOME, post, readDiary, readNote, saveConfig } from '../src/store.js';
import { checkSetting, SETTINGS, understand, work } from '../src/team.js';
import { attach, bold, dim, ink } from '../src/view.js';

const USAGE = `sabha ${pkg.version}: one prompt, a whole team of AI tools.

  sabha                          start in this folder, or go on with the session that is open here
  sabha "your idea"              the same, with the idea already said
  sabha new ["your idea"]        a new session even if one is open here

Sessions (one piece of work = one session; any terminal or AI tool can join it by its id)
  sabha ls                       all sessions
  sabha join <id>                watch and speak
  sabha status [id]              how it stands, as plain text
  sabha say <id> "text"          say one thing; "@codex text" speaks to one member; "ok" approves a plan
  sabha show <id> <note>         the full text behind a line, such as claude-2
  sabha stop <id>                stop the work
  sabha move <id>                let it go on in this folder instead; files made before stay where they are
  sabha log [id]                 who did what when, with every error
  sabha mcp                      serve the sessions to desktop apps that speak MCP

Team
  sabha team                     who is on this computer, their models and results
  sabha set "codex leads, claude opus on high"     your usual choices, in your own words
  sabha set lead=codex           or exactly: ${Object.keys(SETTINGS).join(', ')}

Strengths
  sabha chart [--html file]      which model at which effort is good at what
  sabha rate <id> <1-5> [#task]  your own score for the result or for one task
  sabha share [file]             your scores as a file for others: no prompts, names or folders
  sabha import <file>            add scores that somebody shared

Options for a new session
  --team claude/opus@high,codex  members, with model and effort level (low, medium, high, xhigh, max)
  --lead codex | vote            who leads
  --rounds 2                     rounds of cross-questions
  --talk                         only discuss, change no files
  --yes                          start work without asking you to approve the plan`;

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
const chosen = (set, clis) => [roster(team(set.team, clis), set.lead), (set.lead ?? 'vote') === 'vote' && team(set.team, clis).size > 1 ? dim('  The team votes for its lead.') : '',
  set.wishes ? `  ${set.wishes}` : '', ...['talk', 'auto', 'rounds', 'score'].filter((k) => set[k]).map((k) => dim(`  ${k} = ${set[k]}: ${SETTINGS[k]}`))].filter(Boolean).join('\n');

/** Asks, in plain language, who takes part and who leads. */
async function setUp(clis, cfg, set) {
  const usual = { ...cfg, agents: undefined, ...set };
  let question = `\n${bold('The team')}\n${chosen(usual, clis)}\n\nWho takes part, who leads, which model, how hard should each think, who should do what?\nSay it in your own words, or press Enter to go with the team above.`;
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
  const set = Object.fromEntries(Object.entries({ team: flags.team, lead: flags.lead, rounds: flags.rounds, talk: flags.talk && 'yes', auto: flags.yes && 'yes' }).filter(([, v]) => v));
  for (const [key, value] of Object.entries(set)) checkSetting(key, value, clis);
  if (!text) {
    if (!tty) throw new Error('Say what the team should work on: sabha "your idea"');
    text = await ask(`\n${bold('What should the team work on?')}`);
  }
  if (tty && !flags.team && !flags.lead) await setUp(clis, cfg, set);
  const members = team(set.team ?? cfg.team, clis);
  if (set.lead && set.lead !== 'vote' && !members.has(set.lead)) throw new Error(`${set.lead} should lead but is not in the team: ${[...members.keys()].join(', ')}`);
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
  const clis = available(cfg);
  const tab = table([...mine(), ...shared()]);
  for (const m of team(cfg.team, clis).values()) say_(`${ink(m.color)(`${m.mark} ${m.name}`)}  ${m.model ?? 'its default model'} · ${m.level ?? 'its default effort'}\n  ${dim(record(m, tab, exactNames()))}`);
  for (const m of missing(clis)) say_(dim(`○ ${m.name} is not here: ${m.install}`));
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

async function main() {
  const { values: flags, positionals: [command, ...rest] } = parseArgs({ allowPositionals: true, options: {
    team: { type: 'string' }, lead: { type: 'string' }, rounds: { type: 'string' }, talk: { type: 'boolean' }, yes: { type: 'boolean', short: 'y' },
    as: { type: 'string' }, html: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  if (flags.help || command === 'help') return say_(USAGE);
  if (flags.version) return say_(pkg.version);
  if (command === '__work') return work(rest[0]);
  if (process.env.SABHA_RUNNER) throw new Error('A background team cannot start sessions'); // or one mistake here could start teams without end
  if (process.env.SABHA_MEMBER && !['status', 'show', 'ls'].includes(command)) throw new Error('You are a member of a sabha session. Speak in your reply; only the person starts, approves or changes sessions.');
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  switch (command) {
    case 'ls': return say_(list().map((s) => s.text).join('\n') || 'There are no sessions yet. Start one: sabha "your idea"');
    case 'join': status(need(rest[0], 'The session id')); return attach(rest[0]);
    case 'status': return say_(status(rest[0] ?? need(here(process.cwd())[0]?.id, 'The session id')));
    case 'say': return say_(await say(need(rest[0], 'The session id'), need(rest.slice(1).join(' '), 'What to say'), flags.as ? guest(flags.as) : 'you') === false ? 'Nothing is running there.' : `Said in ${rest[0]}. Follow it: sabha join ${rest[0]}`);
    case 'approve': return approve(need(rest[0], 'The session id'));
    case 'show': return say_(readNote(need(rest[0], 'The session id'), need(rest[1], 'The note name')));
    case 'stop': return say_(stop(need(rest[0], 'The session id')) ? `Stopping ${rest[0]}. Go on later: sabha join ${rest[0]}` : 'Nothing is running there.');
    case 'move': move(need(rest[0], 'The session id'), process.cwd()); return say_(`${rest[0]} now works in ${process.cwd()}. Go on: sabha join ${rest[0]}`);
    case 'log': return say_(readDiary(rest[0] ?? need(here(process.cwd())[0]?.id, 'The session id')));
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

#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { available, inspectAgents, missing, parseMember, team, unconnected } from '../src/agents.js';
import * as chart from '../src/chart.js';
import { guest, serve } from '../src/mcp.js';
import { close, expand, open } from '../src/input.js';
import { exactNames, mine, record, shared, table } from '../src/scores.js';
import { KNOWN } from '../src/models.js';
import { home, modelPicker, run, sessionPicker, sessionTable, setModel, setModels, STATES, teamPicker, teamRows, teamSpec, chooser } from '../src/pick.js';
import { approve, faces, here, list, move, rate, say, stand, start, status, stop } from '../src/session.js';
import { sessionUsage, usageHistory } from '../src/usage.js';
import { insightsText, metrics, saveReport } from '../src/report.js';
import { config, create, dir, HOME, ids, post, read, readDiary, readNote, saveConfig } from '../src/store.js';
import { grepFiles, listFiles } from '../src/search.js';
import { checkSetting, fold, SETTINGS, understand, work } from '../src/team.js';
import { attach, bold, dim, fit, ink, usagePanel, wrap } from '../src/view.js';

const USAGE = `
sabha lets Claude, Codex and Gemini work on one task together. You say what you want. One drafts
the plan, one improves it, one builds, all check the result, and you get a report.

${bold('START')}
  sabha                          run it in your project folder; it asks what you want
  sabha --folder ~/my-project    the same from anywhere; the files go into that folder

${bold('WHILE THEY WORK')}, just type and press Enter
  use Hindi for the buttons      tell everyone
  @codex why did you do that?    ask only Codex
  ok                             yes, start this plan
  stop                           stop the work

${bold('COME BACK LATER')}: every task gets a name, such as lotus-16
  sabha ls                       all your tasks and how they stand; choose one with the arrow keys
  sabha join lotus-16            open one again
  sabha report lotus-16          save the result as a file in the project folder

All other commands: ${bold('sabha help more')}
`;
const MORE = `
${bold('ONE TASK')}; without a name it takes the latest one in this folder, or lets you choose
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
  sabha team                     choose who takes part, with which model and effort; shows how much of each limit is used
  sabha set "codex leads, claude opus on high"     what to use every time, in your own words
  sabha chart                    which AI is good at what; --html file makes a page of it
  sabha share, sabha import      give your scores to others, or add theirs: no prompts, names or folders

${bold('FOR SCRIPTS AND OTHER TOOLS')}
  sabha "what you want" --team claude/opus@high,codex --lead codex --yes
    --team                       members, each with model and effort (low, medium, high, xhigh, max) if you like
    --level auto                 one level for all: low, mid, high, xhigh; auto goes by how hard the task is and asks you
                                 before high or xhigh; own as each is set
    --lead codex                 who drafts the plan, and at the end fixes and reports
    --order codex,gemini,claude,codex
                                 who drafts, improves, builds, and has the last word; else sabha goes by their scores
    --folder ~/my-project        where the team works and puts its files; else the folder you are in. Short: -C
    --talk                       only discuss, change no files
    --yes                        start without asking you anything, neither questions nor approval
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

const roster = (members, lead, level) => [...members.values()].map((m) => `  ${ink(m.color)(`${m.mark} ${m.name}`)} ${dim(level && level !== 'own' && m.free ? `level ${level}` : `${m.model ?? 'its default model'} · ${m.level ?? 'its default effort'}`)}${m.id === lead ? bold('  ★ leads') : ''}`).join('\n');
const rules = (set) => [set.lead && `${set.lead} leads.`, set.order ? `Order: ${set.order.split(',').map((w) => w.trim()).join(' → ')}.` : !set.lead && 'Who drafts, improves and builds: by their scores so far.', set.wishes,
  ...['talk', 'auto', 'score'].filter((k) => set[k]).map((k) => `${k} = ${set[k]}: ${SETTINGS[k]}.`)].filter(Boolean).join(' ');
const chosen = (set, clis) => `${roster(team(set.team, clis), set.lead, set.level)}\n${dim(`  ${rules(set)}`)}`;

/**
 * Who takes part, with which model and effort, chosen with the arrow keys. Changes `set`; with `usual` it is for every time.
 * Resolves to false when the person leaves.
 */
async function chooseTeam(clis, cfg, set, usual) {
  const all = () => ({ ...cfg, ...set });
  const own = (cli) => clis[cli].defaults?.() ?? {};
  const every = { level: 'own', own };
  const tab = table([...mine(), ...shared()]);
  let rows, view, from, note = '';
  const load = () => {
    const before = rows;
    const spec = all().team;
    rows = teamRows(spec, clis, parseMember);
    every.level = all().level || 'own';
    for (const r of rows) {
      if (!spec && every.level === 'own') Object.assign(r, own(r.cli));                                      // shows what the tool itself is set to
      const old = before?.find((b) => b.cli === r.cli);
      const def = clis[r.cli];
      Object.assign(r, { models: old?.models ?? (def.effort === false ? undefined : KNOWN[r.cli]), own: old?.own, limits: old?.limits });
      if (!old) def.own?.(def.bin).then((o) => { rows.filter((x) => x.cli === r.cli).forEach((x) => { x.own = o; }); view?.again?.(); }, () => {});
      if (!old) clis[r.cli].models(clis[r.cli].bin).then((m) => { rows.filter((x) => x.cli === r.cli).forEach((x) => setModels(x, m)); view?.again?.(); }, () => {});
      if (!r.limits) clis[r.cli].pollLimits?.(clis[r.cli].bin).then((l) => { rows.filter((x) => x.cli === r.cli).forEach((x) => { x.limits = l; }); view?.again?.(); }, () => {});
    }
  };
  load();
  const keep = () => {
    const spec = teamSpec(rows);
    if (spec !== start_) set.team = spec;
    if (every.level !== (all().level || 'own')) set.level = every.level;
    const names = [...team(all().team, clis).keys()];
    if (all().lead && all().lead !== 'vote' && !names.includes(all().lead)) set.lead = '';     // who is out has no part any more
    if (all().order?.split(',').some((w) => !names.includes(w.trim()))) set.order = '';
  };
  let start_ = teamSpec(rows);
  for (;;) {
    view = teamPicker(rows, clis, { from, all: every, also: unconnected(cfg), title: usual ? 'Your usual team' : 'Who works on this?', folder: usual ? '' : home(process.cwd()), note: () => note || dim(rules(all())),
      foot: usual ? `${bold('Enter')} save   ${bold('W')} in your own words   ${bold('Esc')} leave` : `${bold('Enter')} start   ${bold('S')} start and keep this team   ${bold('W')} in your own words   ${bold('Esc')} leave`,
      record: (r) => record({ cli: r.cli, id: r.cli, model: r.model, level: r.level }, tab, exactNames()).replace(/ \[.*/, '') });
    const got = await run(view);
    if (!got) return false;
    if (got.do === 'model') {
      from = got.row;
      const m = await run(modelPicker(got.row, clis[got.row.cli]));
      if (m) setModel(got.row, m).on = true;
      continue;
    }
    keep();
    if (got.do === 'words') {
      const answer = await ask(`\n${bold('Say it in your own words')}, for example: claude builds, codex drafts, gemini has the last word\n${dim('Enter alone goes back.')}`, true);
      note = '';
      if (!answer) continue;
      say_(dim('  One moment …'));
      const said = await understand(answer, clis, cfg, set).catch((e) => ({ set: {}, unclear: `That did not work: ${e.message}` }));
      Object.assign(set, said.set);
      note = said.unclear ? ink(179)(said.unclear) : '';
      load();
      start_ = teamSpec(rows);
      continue;
    }
    if (usual || got.do === 'save') saveUsual(cfg, set);
    return true;
  }
}

function saveUsual(cfg, set) {
  for (const [key, value] of Object.entries(set)) {
    if (value) cfg[key] = value;
    else delete cfg[key];                                                    // "sabha set lead=" takes a choice back
  }
  saveConfig(cfg);
}

/** The session a command is for: the one named, else the latest here, else one from the list. */
async function pickSession(id, { title = 'Which task?', foot = 'Enter choose', only = () => true, here: nearby = true } = {}) {
  if (id) return id;
  const near = nearby && here(process.cwd())[0]?.id;
  if (near) return near;
  const rows = () => list().filter(only);
  if (!tty) return need(undefined, 'The session id');
  if (!rows().length) throw new Error('There is no such task. All tasks: sabha ls');
  return await run(sessionPicker(rows, title, foot)) ?? process.exit(0);
}

async function showSessions() {
  if (!list().length) return say_('There are no tasks yet. Start one: sabha "your idea"');
  if (!tty) return say_(sessionTable(list()));
  const id = await run(sessionPicker(list, 'Your tasks', 'Enter open'));
  return id ? attach(id) : undefined;
}

/** The text for other tools, made for the eye when a person reads it: in colour, wrapped, and without the talk among the members. */
function readable(id, text) {
  if (!tty) return text;
  const [, ...lines] = text.split('\nLatest messages:')[0].split('\n');
  const { state, phase, ago } = list().find((r) => r.id === id);
  const s = STATES[state];
  return ['', `${bold(id)}   ${ink(s.color)(`${s.mark} ${s.word}`)}${phase === s.word.toLowerCase() ? '' : dim(`   ${phase}`)}${dim(`   last news ${ago}`)}`, '',
    ...lines.flatMap((l) => wrap(l.trimStart(), l.startsWith(' ') ? '    ' : '  ', /^ */.exec(l)[0])).map((l) => l.replace(/^[A-Z][\w ,]*:/, (m) => ink(75)(m))),
    '', dim(`Open it: sabha join ${id}`), ''].join('\n');
}

async function showUsage(id, agent) {
  const events = read(id);
  if (!tty) return say_(usageHistory(events, agent).join('\n'));
  const members = faces(stand(id));
  process.stdout.write(dim('Asking each AI how much of its limit is used …'));
  const live = new Map(await Promise.all([...members.values()].map(async (m) => [m.id, await m.pollLimits?.(m.bin)])));
  process.stdout.write('\r\x1b[K');
  say_(`\n${usagePanel(sessionUsage(events, members.keys(), Date.now(), live), (process.stdout.columns || 100) - 1, 99).join('\n')}\n`);
  const lines = usageHistory(events, agent);
  say_(lines.slice(lines.indexOf('') + 1).join('\n'));                      // the sums are in the table already
}

const homeDir = fs.realpathSync(os.homedir());
/** A folder with the person's own things in it: the home folder, everything above it, and the usual places in it. */
const personal = (cwd) => cwd === homeDir || homeDir.startsWith(cwd.endsWith(path.sep) ? cwd : cwd + path.sep) || ['Desktop', 'Documents', 'Downloads'].some((d) => cwd === path.join(homeDir, d));

/** The folder as the person wrote it; ~ in quotes is not opened by the shell. */
const asPath = (text) => path.resolve(text.trim().replace(/^~(?=$|[\\/])/, os.homedir()));

function goTo(folder) {
  const to = asPath(folder);
  if (!fs.existsSync(to)) throw new Error(`There is no folder ${to}. Create it first: mkdir -p "${to}"`);
  process.chdir(to);
}

/** Before new work starts among the person's own things. Resolves to false when they leave, and to 'moved' for another folder. */
async function rightFolder() {
  const cwd = process.cwd();
  const why = `${home(cwd)} is not a project folder. The team would put its files there and could read everything in it.`;
  if (!tty) throw new Error(`${why}\nGo to your project folder first, or name it: sabha --folder ~/my-project "your idea"`);
  const options = [['other', 'Use a project folder', 'you type which one; it is made if it does not exist'], ['here', 'Work here anyway', home(cwd)]];
  const got = await run(chooser({ title: () => `${ink(179)('▲')} ${bold(why)}`, search: false, items: () => options.map(([value, name, about]) => ({ value, line: () => `${name.padEnd(26)}${dim(about)}` })) }));
  if (got !== 'other') return got === 'here';
  const to = asPath(await ask(`\n${bold('Which folder?')} ${dim('for example ~/projects/bike-shop')}`));
  fs.mkdirSync(to, { recursive: true });
  process.chdir(to);
  return 'moved';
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
      const options = [['go', `Go on with ${latest.id}`, latest.goal.replace(/\s+/g, ' ')], ['new', 'Start a new task', text]];
      const go = await run(chooser({ title: () => bold('The team has already worked in this folder'), at: text ? 'new' : 'go', search: false,
        items: () => options.map(([value, name, about]) => ({ value, line: (w) => fit(`${name.padEnd(26)}${dim(about)}`, w) })) }));
      if (!go) return;
      if (go === 'go') {
        if (text) await say(latest.id, text);
        return attach(latest.id);
      }
    }
  }
  if (personal(process.cwd())) {
    if (flags.folder) say_(ink(179)(`▲ ${home(process.cwd())} is not a project folder: the team can read everything in it.`));
    else {
      const right = await rightFolder();
      if (!right) return;
      if (right === 'moved') return begin(text, flags, fresh);
    }
  }
  const cfg = config();
  const clis = available(cfg);
  if (!Object.keys(clis).length) throw new Error(`No AI tool was found on this computer. Install at least one, better two:\n${missing(clis).map((m) => `  ${m.name}: ${m.install}`).join('\n')}`);
  const set = Object.fromEntries(Object.entries({ team: flags.team, lead: flags.lead, order: flags.order, level: flags.level, talk: flags.talk && 'yes', auto: flags.yes && 'yes' }).filter(([, v]) => v));
  for (const [key, value] of Object.entries(set)) checkSetting(key, value, clis);
  if (!text) {
    if (!tty) throw new Error('Say what the team should work on: sabha "your idea"');
    text = await ask(`\n${bold('What should the team work on?')}`);
  }
  if (tty && !flags.team && !flags.lead && !flags.order && !flags.level && !await chooseTeam(clis, cfg, set)) return;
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
  for (const [key, value] of Object.entries(set)) if (value) checkSetting(key, value, clis);
  saveUsual(cfg, set);
  say_(`Your usual choices:\n${chosen(cfg, clis)}`);
}

async function showTeam() {
  const cfg = config();
  const { found: clis, skipped } = inspectAgents(cfg);
  for (const s of skipped) say_(dim(`! ${s.id} skipped: ${s.reason}`));
  if (tty && Object.keys(clis).length) {
    for (const m of missing(clis)) say_(dim(`○ ${m.name} is not here: ${m.install}`));
    if (await chooseTeam(clis, cfg, {}, true)) say_(`Your usual team:\n${chosen(cfg, clis)}`);
    return;
  }
  const tab = table([...mine(), ...shared()]);
  try {
    for (const m of team(cfg.team, clis).values()) say_(`${ink(m.color)(`${m.mark} ${m.name}`)}  ${m.model ?? 'its default model'} · ${m.level ?? 'its default effort'}\n  ${dim(record(m, tab, exactNames()))}`);
  } catch (e) {
    say_(e.message);
    process.exitCode = 1;
  }
  if (cfg.level) say_(`Level for all: ${cfg.level}`);
  if (unconnected(cfg).length) say_(dim(`○ Also here, not connected to sabha: ${unconnected(cfg).join(', ')}`));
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
    team: { type: 'string' }, lead: { type: 'string' }, order: { type: 'string' }, talk: { type: 'boolean' }, yes: { type: 'boolean', short: 'y' }, folder: { type: 'string', short: 'C' }, level: { type: 'string' },
    glob: { type: 'string' }, limit: { type: 'string' }, literal: { type: 'boolean' }, 'ignore-case': { type: 'boolean', short: 'i' }, session: { type: 'string' },
    as: { type: 'string' }, html: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  if (flags.help || command === 'help') return say_(rest[0] === 'more' ? MORE : USAGE);
  if (flags.version) return say_(pkg.version);
  if (command === '__work') return work(rest[0]);
  if (process.env.SABHA_RUNNER) throw new Error('A background team cannot start sessions'); // or one mistake here could start teams without end
  if (process.env.SABHA_MEMBER && !['status', 'show', 'ls', 'files', 'grep'].includes(command)) throw new Error('You are a member of a sabha session. Speak in your reply; only the person starts, approves or changes sessions.');
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  if (flags.folder !== undefined) goTo(flags.folder);
  switch (command) {
    case 'ls': return showSessions();
    case 'join': { const id = await pickSession(rest[0], { title: 'Which task do you want to open?', foot: 'Enter open', here: false }); status(id); return attach(id); }
    case 'status': { const id = await pickSession(rest[0]); return say_(readable(id, status(id))); }
    case 'say': return say_(await say(need(rest[0], 'The session id'), need(rest.slice(1).join(' '), 'What to say'), flags.as ? guest(flags.as) : 'you') === false ? 'Nothing is running there.' : `Said in ${rest[0]}. Follow it: sabha join ${rest[0]}`);
    case 'approve': return approve(await pickSession(rest[0], { title: 'Which plan do you approve?', foot: 'Enter approve', here: false, only: (r) => r.state === 'you' }));
    case 'show': return say_(readNote(need(rest[0], 'The session id'), need(rest[1], 'The note name')));
    case 'files': return showFiles(rest, flags);
    case 'grep': return showGrep(rest, flags);
    case 'stop': { const id = await pickSession(rest[0], { title: 'Which task do you want to stop?', foot: 'Enter stop it', here: false, only: (r) => r.state === 'working' }); return say_(stop(id) ? `Stopping ${id}. Go on later: sabha join ${id}` : 'Nothing is running there.'); }
    case 'move': return say_(move(await pickSession(rest[0], { title: 'Which task should go on in this folder?', foot: 'Enter move it here', here: false }), process.cwd()));
    case 'report': { const id = await pickSession(rest[0]); return say_(need(saveReport(id, stand(id).cwd), 'A result of the team')); }
    case 'metrics': return say_(rest[0] === 'all' ? ids().map((id) => JSON.stringify({ id, ...metrics(read(id)) })).join('\n') : JSON.stringify({ id: latest(rest[0]), ...metrics(read(latest(rest[0]))) }, null, 2));
    case 'insights': return say_((rest[0] === 'all' ? ids() : [await pickSession(rest[0])]).map(insightsText).join('\n'));
    case 'usage': return showUsage(await pickSession(rest[0]), rest[1]);
    case 'log': return say_(readDiary(await pickSession(rest[0])));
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

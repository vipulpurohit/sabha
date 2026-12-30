// What the person sees: one coloured line per thought, and at the bottom who is doing what right now. Detail stays in notes.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { close, expand, open } from './input.js';
import { formatReset, parseLimitError, sessionUsage, usageHistory } from './usage.js';
import { decisions, insightsText, reportName, results, saveReport } from './report.js';
import { config, post, read, readDiary, readLive, readNote } from './store.js';
import { clock, condition, doingNow, faces, phase, rate, say, stand, start, status, STEPS, stop, warning } from './session.js';
import { definition, VERBS } from './sutra.js';
import { checkSetting, fold, proposal, SETTINGS } from './team.js';
import { available } from './agents.js';

const plain = process.env.NO_COLOR || (!process.stdout.isTTY && !process.env.FORCE_COLOR);
const sgr = (code) => (text) => (plain ? text : `\x1b[${code}m${text}\x1b[0m`);
export const dim = sgr('2');
export const bold = sgr('1');
export const ink = (color) => sgr(`38;5;${color}`);
const YOU = 75;

const WIDE = /\p{Extended_Pictographic}|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uff00-\uff60]/gu;
export const wide = (s) => ((t) => [...t].length + (t.match(WIDE)?.length ?? 0))(s.replace(/\x1b\[[\d;]*m/g, '').replace(/[\p{Mn}\p{Me}\p{Cf}]/gu, ''));
export const pad = (s, n) => s + ' '.repeat(Math.max(1, n - wide(s)));

/** Wraps to the width; every line after the first starts with the indent. */
export function wrap(text, indent, first = indent, width = Math.min(process.stdout.columns || 100, 120) - 1) {
  const lines = [];
  let line = first;
  let empty = true;
  for (const word of text.split(/\s+/)) {
    if (!empty && wide(line) + 1 + wide(word) > width) {
      lines.push(line);
      line = indent;
      empty = true;
    }
    line += (empty ? '' : ' ') + word;
    empty = false;
  }
  return [...lines, line];
}

const face = (id, members) => {
  if (id === 'you') return ink(YOU)('You');
  const m = members.get(id);
  return m ? ink(m.color)(`${m.mark} ${m.name}`) : ink(250)(`○ ${id}`);
};
const line = (title) => dim(`── ${title} ${'─'.repeat(Math.max(0, Math.min(process.stdout.columns || 100, 120) - title.length - 5))}`);

/** Without the team's shorthand: terms in full, names instead of message numbers, and no brackets that hold only such numbers. */
const inWords = (t, { members, events, defs }) => t.replace(/ ?\((?:\^\d+(?:, | and )?)+\)/g, '').replace(/\$[\w-]+/g, (w) => defs[w] ?? w).replace(/\^(\d+)/g, (_, n) => ((o) => (o ? `(${members.get(o.who)?.name ?? o.who})` : ''))(events[n - 1]));

/** A message as it was typed; of a long one only the start. */
function message(text, indent, first) {
  const lines = text.split('\n').filter((t) => t.trim()).flatMap((t, i) => wrap(t.trim(), indent, i ? indent : first));
  return lines.length > 5 ? [...lines.slice(0, 4), `${indent}… ${lines.length - 4} more lines, all sent`] : lines;
}

/**
 * What the person said or did: a blue band over the whole width, which also divides one request from the next. White on blue
 * reads well on dark and light terminals, so nothing has to be known about the terminal. Codex and Gemini mark it in the same way.
 */
function mine(text) {
  const lines = message(text, ' '.repeat(7), ' You › ');
  return ['', ...(plain ? lines : lines.map((l) => `\x1b[48;5;24;38;5;255m${l.replace(/^ You ›/, '\x1b[1m$&\x1b[22m')}\x1b[K\x1b[0m`)), ''];
}

/** The width of the column with the names, no wider than the longest one needs. */
const column = (members) => Math.max(...[...members.keys()].map((m) => wide(face(m, members)))) + 2;

/** One line, cut to the width. */
export function fit(s, width = (process.stdout.columns || 80) - 1) {
  if (wide(s) <= width) return s;
  let line = '', n = 0;
  for (const part of s.split(/(\x1b\[[\d;]*m)/)) {
    if (part.startsWith('\x1b')) line += part;
    else for (const c of part) {
      if (n >= width) break;
      n += wide(c);
      line += n < width ? c : '…';
      if (n >= width) n = width;
    }
  }
  return line;
}

const ALERT = 179, GOOD = 114;
const alert = (text) => bold(ink(ALERT)(text));
/** The words for each condition of a session, always in the same place above the input line. */
export const LABELS = { running: ['●', 'RUNNING', 25, 255], approval: ['▲', 'YOUR APPROVAL IS NEEDED', 214, 16], answer: ['?', 'YOUR ANSWER IS NEEDED', 214, 16], paused: ['‖', 'PAUSED', 97, 255],
  stopped: ['■', 'STOPPED', 160, 255], error: ['✗', 'ERROR', 160, 255], done: ['✓', 'COMPLETED', 28, 255] };
const chip = (text, back, front) => `\x1b[48;5;${back};38;5;${front};1m ${text} \x1b[0m`;
const label = (c) => { const [mark, word, back, front] = LABELS[c]; return chip(`${mark} ${word}`, back, front); };

/** The way of a request from plan to fix: what is done, where it is now, what was not needed, what comes. */
const WAY = [['draft', 'Plan'], ['improve', 'Improve'], ['weigh', 'Weigh'], ['gate', 'Approve'], ['work', 'Build'], ['look', 'Check'], ['finish', 'Fix']];
export function way(s, c) {
  const last = s.path.findLast((p) => p !== 'wait');
  const at = c === 'done' ? WAY.length : last === 'plan' ? (s.path.includes('work') ? 4 : 0) : WAY.findIndex(([k]) => k === ({ judge: 'look', open: 'draft', cross: 'improve', score: 'look' }[last] ?? last));
  const been = new Set(s.path.map((p) => (p === 'judge' ? 'look' : p)));
  return WAY.map(([k, name], i) => (i === at ? ink({ running: YOU, approval: 214, answer: 214, paused: 141 }[c] ?? DANGER)(bold(`${LABELS[c][0]} ${name}`)) : i > at ? dim(`· ${name}`) : been.has(k) ? `${ink(GOOD)('✓')} ${name}` : dim(`– ${name}`))).join('  ');
}

/** A frame around what the person has to decide. */
export function card(c, lines, width) {
  const w = Math.min(width, 100), edge = ink(214);
  const title = label(c);
  return [`${edge('╭─')}${title}${edge(`${'─'.repeat(Math.max(0, w - 3 - wide(title)))}╮`)}`, ...['', ...lines, ''].map((l) => `${edge('│')}${pad(fit(`  ${l}`, w - 3), w - 2)}${edge('│')}`), edge(`╰${'─'.repeat(w - 2)}╯`)];
}
const key = (word) => chip(word, 238, 255);

/** At the plan: the warning about a level that costs much, if the team proposes one. */
function costly(gate, events) {
  const wish = events.findLast((x) => x.n < gate.n && x.verb === 'LEVEL')?.wish;
  return wish ? ['', ...wrap(warning(null, wish), '  ', alert('▲ ')), `  Type ${bold('ok')} to start at ${wish.level}, or ${bold('mid')} to start at mid.`] : [];
}

/**
 * What the person needs and no more: their own words, one line for each turn, whatever needs them, the plan and the result.
 * `events` holds whole turns; everything that is left out here is in render(), which /more and other programs get.
 */
export function brief(events, ctx) {
  const lines = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const title = e.verb === 'STEP' && (e.step === 'cross' && e.round > 1 ? '' : { ...STEPS, work: 'Work', plan: '', gate: '', wait: '', score: '' }[e.step]);
    if (title) lines.push('', bold(title));
    if (e.verb === 'STEP' && e.step === 'gate') lines.push(...costly(e, ctx.events));
    if (['STEP', 'REVIEW', 'SCORES'].includes(e.verb)) continue;
    if (e.verb !== 'TURN') {
      lines.push(...render(e, ctx));
      continue;
    }
    const said = [];
    while (events[i + 1]?.who === e.agent && !events[i + 1].person) said.push(events[++i]);
    lines.push(...turn(e.agent, said, ctx));
  }
  return lines;
}

function recipient(e, events) {
  if (e.to && e.to !== 'all' && e.to !== e.who) return e.to;
  return e.re?.map((n) => events[n - 1]?.who).find((w) => w && w !== e.who && w !== 'sabha');
}

/** Shorten noisy usage/quota limit errors to a single line with the reset time when present. */
export function shortOut(text, who) {
  const hit = parseLimitError(text);
  if (!hit) return text;
  const reset = hit.until ? (hit.until.startsWith('in ') ? ` Next reset ${hit.until}.` : ` Next reset at ${hit.until}.`) : '';
  return who ? `${who}: Usage limit reached.${reset}` : `Usage limit reached.${reset}`;
}

export function recovery(e) {
  if (e.reason === 'timeout' || /\b(?:timed out|ETIMEDOUT)\b/i.test(e.text)) return 'Split the task into smaller steps and retry the unfinished part.';
  if (e.reason === 'spawn') return 'Check the command and permissions with sabha team.';
  if (e.reason === 'refused') return 'Check which tools this task allows. See /log.';
  if (e.reason === 'empty') return e.custom ? 'Check the CLI output format and text mapping in config.json.' : 'Check /log and verify the CLI returns a response.';
  if (/usage limit|quota|rate limit|\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?: code)?)[: ]+429\b/i.test(e.text)) return 'Wait for the limit to reset or choose another agent.';
  if (/login|log in|authentication|unauthorized|\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?: code)?)[: ]+401\b/i.test(e.text)) return 'Sign in to the agent CLI, then retry.';
  return 'Check /log for the failed command before retrying.';
}

// Derive the goal from the current request and the handoff from live work, including after rejoining.
export function headline(s, live, members, width) {
  const name = (id) => members.get(id)?.name ?? id;
  const tasks = Object.entries(live).filter(([, l]) => s.tasks.has(l.task));
  const [actor, job] = tasks[0] ?? [];
  const task = s.tasks.get(job?.task);
  const goal = s.said.findLast((e) => e.who === 'you' && e.n <= s.goalAt)?.text
    ?? s.said.findLast((e) => e.n <= s.goalAt)?.text ?? s.goal ?? '';
  let action = s.step === 'wait' ? 'Starting' : STEPS[s.step] ?? 'Working';
  if (task) {
    const from = task.who;
    action = `${from && from !== actor ? name(from) + ' → ' : ''}${name(actor)} · work on #${task.id}`;
  } else if (s.step === 'plan' && s.lead) action = `${name(s.lead)} · planning`;
  const title = task?.text || goal;
  const line = title ? `${action} · ${title}` : action;
  return fit(line.replace(/[\s\x00-\x1f\x7f-\x9f]+/g, ' ').trim(), width);
}

const MAIN = ['STUCK', 'DONE', 'SMALL', 'NO', 'IDEA', 'ASK', 'FACT', 'OK'];
function turn(who, said, ctx) {
  const { id, members } = ctx;
  const room = Math.min(process.stdout.columns || 100, 120) - 1;
  const words = (l) => inWords(l.text, ctx);
  const only = (...verbs) => said.filter((l) => verbs.includes(l.verb));
  const says = only('SAY');
  const plan = only('PLAN', 'TASK', 'DEC').some((l) => l.verb !== 'DEC') ? only('PLAN', 'TASK', 'DEC') : [];
  const toYou = only('ASK', 'ANS').filter((l) => l.to === 'you');
  const rest = said.filter((l) => MAIN.concat('FIX', 'ANS', 'TALK').concat(plan.length ? [] : 'DROP').includes(l.verb) && !toYou.includes(l));
  const name = (m) => pad(face(m, members), column(members));
  const lines = only('SET').flatMap((l) => render(l, ctx));
  if (rest.length) {
    const fixes = only('FIX');
    const checked = fixes[0] ?? rest.find((l) => l.verb === 'OK' && l.task);
    const main = MAIN.map((v) => rest.find((l) => l.verb === v)).find(Boolean) ?? rest[0];
    const target = recipient(checked ?? main, ctx.events);
    const to = target && members.get(target);
    const text = checked ? `${to ? '→ ' + to.name + ' · ' : ''}checked #${checked.task}: ${fixes.length ? `${fixes.length} point${fixes.length === 1 ? '' : 's'} to fix · ${words(fixes[0])}` : 'all right'}`
      : `${{ DONE: ink(GOOD)('✓ '), STUCK: alert('✗ ') }[main.verb] ?? ''}${main.task ? `#${main.task} ` : ''}${to ? `→ ${to.name}: ` : ''}${words(main).replace(/^#\d+:? /, '')}`;
    const more = !checked && rest.length > 1 ? ` (+${rest.length - 1} more)` : '';
    lines.push(fit(`  ${name(who)}${text}`, room - more.length) + dim(more));
  }
  if (plan.length) {
    lines.push('', `${bold('Plan')} ${dim('by')} ${face(who, members)}`, ...only('PLAN').flatMap((l) => wrap(words(l), '  ')));
    if (only('DEC').length) lines.push(...only('DEC').flatMap((l) => wrap(words(l), '    ', '  • ')));
    // a changed plan is shown whole, as the person approves all of it and not only what is new
    for (const t of fold(ctx.events.slice(0, said.at(-1).n)).tasks.values()) {
      if (t.status === 'todo') lines.push(fit(`  ${pad(bold(`#${t.id}`), 4)}${name(t.to)}${t.edit ? dim('changes files: ') : ''}${words(t)}`, room));
    }
  }
  if (said.length && said.every((l) => l.verb === 'GO')) return lines;                      // the approval right after it says it
  if (!plan.length && !says.length) for (const l of only('DEC')) lines.push(...wrap(words(l), '    ', `  ${name(who)}${bold('changed: ')}`));
  const answers = toYou.filter((l) => l.verb === 'ANS');
  if (answers.length) lines.push('', ...answers.flatMap((l, k) => wrap(words(l), '  ', k ? '  ' : `${face(who, members)}: `)));
  if (says.length) {
    const see = said.find((l) => l.see)?.see;
    let detail = [];
    try {
      detail = see ? inWords(readNote(id, see), ctx).trimEnd().split('\n') : [];
    } catch { /* the note was deleted; the lines above it still stand */ }
    lines.push('', bold(ink(GOOD)(`━━ Result ${'━'.repeat(Math.max(0, room - 10))}`)), ...says.flatMap((l) => wrap(words(l), '')).map(bold));
    const { decided } = fold(ctx.events.slice(0, said.at(-1).n));
    if (decided.size) lines.push('', bold('Decided'), ...decisions(decided).flatMap((d) => wrap(inWords(d, ctx), '    ', '  • ')));
    if (detail.length > 15) lines.push('', ...wrap(`The full report has ${detail.length} lines. Read it here with ${bold('/report')}${fs.existsSync(path.join(ctx.cwd, reportName(id))) ? `, or open ${bold(reportName(id))}` : ''}`, ''));
    else if (detail.length) lines.push('', ...detail.flatMap((l) => wrap(l.trimStart(), /^\s*/.exec(l)[0])));
  }
  for (const l of toYou) if (l.verb === 'ASK') lines.push('', ...wrap(words(l), '  ', `${alert('▶')} ${face(who, members)} ${bold('asks you:')} `), '');
  return lines;
}

/** Where the last request of the person begins, as a place in the list of events. */
export function lastRequest(events) {
  let i = events.findLastIndex((e) => e.verb === 'STEP' && e.goal);
  while (i > 0 && (events[i - 1].verb === 'LEVEL' || (events[i - 1].person && ['MSG', 'SET'].includes(events[i - 1].verb)))) i--;
  return Math.max(i, 0);
}

/** A log entry in full, as the lines the person sees; none for bookkeeping. */
export function render(e, ctx) {
  const { id, members, events } = ctx;
  const plainWords = (t) => inWords(t, ctx);
  const row = (who, verb, text, more = '') => wrap(`${plainWords(text)}${more}`, ' '.repeat(24), pad(who, 13) + pad(dim(verb), 11));
  if (e.verb === 'MSG') {
    const said = `${e.to ? `→ ${members.get(e.to)?.name ?? e.to}: ` : ''}${e.text}`;
    return e.who === 'you' ? mine(said) : ['', ...message(said, '  ', `${face(e.who, members)}: `), ''];
  }
  if (e.verb === 'STEP') return e.step === 'wait' ? (e.problems ? [dim(`The way of working can improve in ${e.problems} point${e.problems === 1 ? '' : 's'}: /insights`)] : []) : e.step === 'gate' ? [...costly(e, events), '', `${bold('Approve this plan?')} Type ok to start, or say what should change.`] : ['', line(STEPS[e.step])];
  if (e.verb === 'APPROVE') return mine(`approved the plan${e.level ? ` at level ${e.level}` : ''}${e.by ? `, as ${members.get(e.by)?.name ?? e.by} understood your words` : ''}`);
  if (e.verb === 'FOLDER') return mine(`moved this session to ${e.cwd}`);
  if (e.verb === 'STOP') return mine('stopped the work');
  if (e.verb === 'REVIEW') return row(face(e.by, members), 'review', e.ok ? `✓ #${e.task} passed` : `✗ #${e.task} needs ${e.found === 1 ? 'a fix' : `${e.found} fixes`}`);
  if (e.verb === 'WEIGHED') return [`${bold('Weighed by all')} ${dim(e.most ? `weight and priority together, at most ${e.most}` : 'weight × priority, at most 15')}`, ...e.ideas.flatMap((f) => wrap(`${plainWords(f.text)} ${dim(Object.entries(f.by).map(([w, n]) => `${members.get(w)?.mark ?? w} ${n}`).join('  '))}${f.close ? alert(' close call') : ''}`,
    ' '.repeat(9), `  ${f.stays ? ink(GOOD)('✓') : dim('✗')} ${String(f.score ?? '–').padStart(4)}  `))];
  if (['TIP', 'WEIGH', 'SIZE'].includes(e.verb)) return [];
  if (e.verb === 'RATE') return e.person ? mine(`rated ${e.task ? `#${e.task}` : 'the work'} ${e.score} of 5`) : [];
  if (e.verb === 'SET') return e.start ? [] : e.person ? mine(`set ${e.key} = ${e.value}`) : wrap(`${e.key} = ${e.value}`, '    ', `${face(e.who, members)} ${dim('sets')} `);
  if (e.verb === 'OUT') {
    const who = /^(.*?) is out for now/.exec(e.text)?.[1];
    return wrap(`${shortOut(e.text, who)}  ${recovery(e)}`, '  ', ink(179)('! '));
  }
  if (e.who === 'sabha') return e.text ? wrap(e.text, '  ', e.verb === 'LEAD' ? bold('★ ') : e.verb === 'SCORES' ? dim('scores  ') : e.verb === 'LEVEL' ? dim('level  ') : ink(179)('! ')) : [];
  const who = face(e.who, members);
  const note = e.see ? dim(` [${e.see}]`) : '';
  if (e.verb === 'SAY') {
    const bar = members.has(e.who) ? ink(members.get(e.who).color)('│ ') : '│ ';
    let body = [];
    try {
      body = e.see ? readNote(id, e.see).trimEnd().split('\n') : [];
    } catch { /* the note was deleted; the line above it still stands */ }
    return ['', `${who} ${bold('Result')}`, ...wrap(plainWords(e.text), bar), ...(body.length ? [bar] : []), ...body.flatMap((l) => (l.trim() ? wrap(l.trimStart(), bar + ' '.repeat(/^\s*/.exec(l)[0].length)) : [bar])), ''];
  }
  if (e.verb === 'TASK') {
    const about = [e.kind, e.edit && 'changes files', e.after?.length && `after ${e.after.map((a) => `#${a}`).join(', ')}`, e.review && `review by ${members.get(e.review)?.name ?? e.review}`].filter(Boolean).join(', ');
    return [`  ${bold(`#${e.task}`)} ${face(e.to, members)} ${dim(about)}`, ...wrap(plainWords(e.text), '     ')];
  }
  if (definition(e)) return [];                                              // the person reads the meaning wherever the term is used
  const about = recipient(e, events);
  const task = e.task && !e.text.includes(`#${e.task}`) ? `#${e.task} ` : '';
  const mark = e.verb === 'DONE' ? '✓ ' : e.verb === 'STUCK' ? '✗ ' : '';
  return row(who, VERBS[e.verb] ?? e.verb.toLowerCase(), `${about ? `→ ${members.get(about)?.name ?? about}: ` : ''}${mark}${task}${e.text}`, note);
}

export function header(s, members, goal = true) {
  return [...(goal ? [fit(bold(s.goal.split('\n')[0]))] : []), dim(`${s.id} · ${s.cwd}`),
    ...[...members.values()].map((m) => `${face(m.id, members)} ${dim([m.model ?? 'default model', m.level].filter(Boolean).join(' · '))}${m.id === s.lead ? ' ★ leads' : ''}`)];
}

// "+", "-" or a size, for the tab whose device is given. No variable may be called points: that is a word of Terminal's own
const SET_FONT = `on run {device, change}
  tell application "Terminal"
    repeat with w in windows
      repeat with t in tabs of w
        if tty of t is device then
          set newSize to font size of t
          if change is "+" then
            set newSize to newSize + 2
          else if change is "-" then
            set newSize to newSize - 2
          else
            set newSize to change as integer
          end if
          if newSize < 8 then set newSize to 8
          if newSize > 72 then set newSize to 72
          set font size of t to newSize
          return newSize
        end if
      end repeat
    end repeat
  end tell
end run`;

/** The size of the text belongs to the terminal app. The Mac's Terminal lets a program change it; for others it names the keys. */
export function font(change) {
  if (!/^([+-]|\d{1,2})$/.test(change)) throw new Error('Say /font + for bigger, /font - for smaller, or a size such as /font 18');
  const keys = process.platform === 'darwin' ? 'Cmd' : 'Ctrl';
  try {
    if (process.env.TERM_PROGRAM !== 'Apple_Terminal') throw new Error('not scriptable');
    const device = execFileSync('tty', { stdio: ['inherit', 'pipe', 'ignore'], encoding: 'utf8' }).trim();
    const size = execFileSync('osascript', ['-e', SET_FONT, device, change], { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 30_000 }).trim();
    if (!size) throw new Error('tab not found');
    return `Text size ${size}`;
  } catch {
    throw new Error(`This terminal does not let sabha change the text size. Press ${keys} and + for bigger, ${keys} and - for smaller.`);
  }
}

const HELP = `
  ${bold('Just type and press Enter.')} Everyone in the team reads it.
    @codex why?        ask only Codex (type @ and press Tab for the names)
    ok                 start the plan they show you
    stop               stop the work

  ${bold('To read')}
    /usage [agent]     exact tokens, times and run history
    /report            the whole result, and the file it is saved in
    /more              everything the agents said to each other

  ${bold('Other')}
    /font +            bigger text; /font - makes it smaller
    /quit              leave; the team goes on working
    /help more         all other commands
`;
const HELP_MORE = `
    /status            how everything stands
    /log               what each agent did and when, with errors
    /insights          what went wrong in the teamwork, and what it cost
    /show claude-2     one note of an agent in full
    /rate 4            give the result 1 to 5 points; /rate 2 #1 is for task 1
    /set lead=gemini   change ${Object.keys(SETTINGS).join(', ')}; or just say it in a message
`;

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const DANGER = 203;

/** Threshold colour for quota bars: green below 70%, yellow below 90%, red at or above 90%. */
export function limitColor(percent) {
  if (percent >= 90) return DANGER;
  if (percent >= 70) return ALERT;
  return GOOD;
}

/** Render a compact coloured progress bar for a verified percentage, or `–` when unknown. */
export function progressBar(percent, barWidth = 6) {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return dim('–');
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filled = Math.round((clamped / 100) * barWidth);
  const bar = '█'.repeat(filled) + '░'.repeat(barWidth - filled);
  return ink(limitColor(clamped))(`${bar} ${String(clamped).padStart(3)}%`);
}

function ageText(observedAt, now) {
  if (!observedAt || now - observedAt <= 3_600_000) return '';
  const mins = Math.round((now - observedAt) / 60_000);
  return mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
}

function statusText(lim, now) {
  if (!lim || lim.status === 'unknown') return dim('no data');
  if (lim.status === 'limited') return ink(DANGER)(lim.until ? `limited until ${lim.until}` : 'limited');
  if (lim.status === 'waiting') return ink(ALERT)(lim.waitingUntil ? `reset ${lim.waitingUntil} · waiting` : 'waiting');
  if (lim.status === 'warning') return ink(ALERT)('warning');
  const age = ageText(lim.observedAt, now);
  return ink(GOOD)('ok') + (age ? dim(` (${age})`) : '');
}

function pickTable(rows, columnSets, width, styleRow) {
  for (const cols of columnSets) {
    const view = rows.map((r) => cols.map((c) => r[c]));
    const widths = view[0].map((_, i) => Math.max(...view.map((r) => wide(r[i]))));
    if (widths.reduce((a, b) => a + b, 0) + (cols.length - 1) * 2 <= width) {
      return view.map((r, i) => {
        const line = r.map((v, j) => {
          const gap = Math.max(0, widths[j] - wide(v));
          return j ? ' '.repeat(gap) + v : v + ' '.repeat(gap);
        }).join('  ');
        return styleRow(line, i);
      });
    }
  }
  return null;
}

// One unified table: drop In/Cached/Out first, then Agent time, then Reset. Tokens and Status stay visible.
export function usagePanel({ all, members, limits = new Map() }, width, height, now = Date.now()) {
  if (height < 1 || width < 1) return [];
  const tokens = (r, key) => !r.runs ? '0' : !r.measured ? '–' : compact.format(r[key]) + (r.complete < r.runs ? '*' : '');
  const time = (r) => !r.runs ? '0s' : !r.timed ? '–' : (r.ms < 60000 ? (r.ms / 1000).toFixed(1) + 's' : Math.floor(r.ms / 60000) + 'm' + String(Math.floor(r.ms / 1000) % 60).padStart(2, '0')) + (r.timed < r.runs ? '*' : '');
  const limited = [...limits].filter(([, l]) => l.status === 'limited').map(([id, l]) => `${id} limited${l.until ? ` until ${l.until}` : ''}`);
  const summary = () => [fit(bold(`${all.runs} runs · ${tokens(all, 'total')} tokens · agent time ${time(all)} · /usage`) + (limited.length ? ` · ${ink(DANGER)(limited.join(', '))}` : ''), width)];
  if (height < members.size + 2 || width < 27) return summary();
  const barWidth = width >= 120 ? 6 : 4;
  const nameCap = Math.min(20, Math.floor(width / 3));
  const totalRow = [fit('Total', nameCap), String(all.runs), tokens(all, 'total'), time(all), tokens(all, 'input'), tokens(all, 'cached'), tokens(all, 'output'), dim('–'), dim('–'), dim('–'), ''];
  const rows = [
    ['/usage', 'Runs', 'Tokens', 'Agent time', 'In', 'Cached', 'Out', '5 hours', 'Week', 'Reset', 'Status'],
    totalRow,
    ...[...members].map(([name, r]) => {
      const lim = limits.get(name);
      const reset = lim?.resetAt ? formatReset(lim.resetAt, now) : dim('–');
      return [fit(name, nameCap), String(r.runs), tokens(r, 'total'), time(r), tokens(r, 'input'), tokens(r, 'cached'), tokens(r, 'output'),
        progressBar(lim?.primary?.percent, barWidth), progressBar(lim?.secondary?.percent, barWidth), reset, statusText(lim, now)];
    }),
  ];
  // Column indices: 0 Agent, 1 Runs, 2 Tokens, 3 Agent time, 4 In, 5 Cached, 6 Out, 7 Limit, 8 Weekly, 9 Reset, 10 Status.
  const sets = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    [0, 1, 2, 3, 7, 8, 9, 10],
    [0, 1, 2, 7, 8, 9, 10],
    [0, 1, 2, 7, 8, 10],
    [0, 2, 7, 10],
    [0, 2, 10],
  ];
  const lines = pickTable(rows, sets, width, (line, i) => (i === 0 ? dim(ink(YOU)(line)) : i === 1 ? bold(ink(YOU)(line)) : line));
  return lines ?? summary();
}

/** Shows a session and lets the person speak. Without a terminal it prints until the session needs somebody. */
export async function attach(id) {
  const tty = process.stdout.isTTY && process.stdin.isTTY;
  const members = () => faces(stand(id));
  let shown = 0, drawn = 0, entered = 0, busy = false, blank = false, left, tick = 0;
  const rl = tty ? readline.createInterface({ input: open(), output: process.stdout, terminal: true, prompt: ink(YOU)('› '),
    completer: (l) => { const m = /@[\w-]*$/.exec(l); return m ? [['all', ...members().keys()].map((k) => `@${k} `).filter((k) => k.startsWith(m[0])), m[0]] : [[], l]; } }) : null;
  const out = (s) => process.stdout.write(s);

  const liveLimits = new Map();
  let closed = false;
  const polls = new Map();                                                   // member → when it was asked, and after how many runs
  const refreshLiveLimits = (membersMap, events) => {
    for (const [mId, m] of membersMap) {
      const last = polls.get(mId);
      const runs = events.filter((e) => ['TURN', 'LOST'].includes(e.verb) && e.agent === mId).length;
      const age = Date.now() - (last?.at ?? 0);
      if (!m.pollLimits || last?.busy || age < 60_000 || (age < 5 * 60_000 && runs === last.runs)) continue;
      const poll = { at: Date.now(), runs, busy: true };
      polls.set(mId, poll);
      m.pollLimits(m.bin).then((lim) => {
        poll.busy = false;
        if (lim) liveLimits.set(mId, lim);
        if (closed || busy) return;
        totals = sessionUsage(read(id), members().keys(), Date.now(), liveLimits);
        draw();
      }).catch(() => { poll.busy = false; });
    }
  };
  let totals = sessionUsage(read(id), members().keys(), Date.now(), liveLimits);
  if (tty) refreshLiveLimits(members(), read(id));
  const bottom = (s, faces_) => {
    const live = readLive(id);
    const width = Math.max(1, (process.stdout.columns || 80) - 1);
    const spin = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[tick % 10];
    const tasks = [...s.tasks.values()].filter((t) => t.status !== 'dropped' && t.n > s.goalAt);
    const rest = (m) => {
      const next = tasks.find((t) => t.to === m && t.status === 'todo');
      const before = next?.after.filter((a) => s.tasks.get(a)?.status === 'todo').map((a) => `#${a}`);
      if (s.out[m]) return shortOut(s.out[m]).replace(/^.*? is out for now/, 'out');
      if (next) return before.length ? `after ${before.join(', ')} → #${next.id} ${next.text}` : `next: #${next.id} ${next.text}`;
      return s.spoke[m] > s.stepAt ? 'ready' : 'nothing to do';
    };
    const done = tasks.filter((t) => t.status === 'done' && !Object.values(live).some((l) => l.task === t.id)).length;
    // the one place that always says what the person has to do
    const c = condition(s, [...faces_.keys()]);
    const says = { running: `${tasks.length ? `${done} of ${tasks.length} tasks done. ` : ''}You need not do anything; type to join in.`, paused: 'You stopped it. Type continue to go on.', stopped: 'It ended in the middle. Type continue to go on.',
      error: 'Nobody could go on, see above. Type continue to try again.', done: 'Type what to do next.', approval: `Type ${proposal(s) ? `${s.judged.level} or mid` : 'ok'} to start, or say what to change.`, answer: 'Type your answer.' };
    const asked = c === 'answer' && read(id).findLast((e) => e.verb === 'ASK' && e.to === 'you');
    const inner = Math.min(width, 100) - 6;
    const choices = c === 'approval' ? ['The plan above is ready. Nothing has been built yet.', bold('Shall the team start?'), '',
      ...(proposal(s) ? [`${key(s.judged.level)}  yes, at level ${s.judged.level}: uses your limits much faster`, `${key('mid')}  yes, at level mid`] : [`${key('ok')}  yes, start building`]), dim('or say what to change, such as: make it blue')]
      : asked ? [...wrap(inWords(asked.text, { defs: s.defs, members: faces_, events: [] }), '', `${face(asked.who, faces_)}  `, inner), '', dim('Type your answer and press Enter. The team waits for it.')] : null;
    // while they work one line for every member, so that it is plain who works and who does not
    const team = [...faces_.keys()].filter((m) => s.running || s.out[m]).map((m) => (live[m] ? `${ink(faces_.get(m).color)(spin)} ${pad(face(m, faces_), column(faces_))}${clock(live[m].since)}  ${live[m].task ? `#${live[m].task} ` : ''}${doingNow(live[m])}`
      : dim(`${s.out[m] ? '✗' : '·'} ${pad(`${faces_.get(m).mark} ${faces_.get(m).name}`, column(faces_))}${rest(m)}`)));
    const room = Math.max(1, (process.stdout.rows || 24) - rl.getCursorPos().rows - 2);
    const framed = choices && room >= choices.length + 8 && width >= 50;
    const now = framed ? card(c, choices, width) : [`${label(c)} ${says[c]}`];
    const footer = [...now, dim(`${id} · /usage · /help · /report · /more · /quit`)].slice(0, room > 4 ? now.length + 1 : 1);
    const heading = s.running && room >= footer.length + 2 ? [bold(headline(s, live, faces_, width))] : [];
    const progress = s.path.length && room >= footer.length + heading.length + 3 ? [way(s, c), ''] : [];
    const active = team.slice(0, Math.max(0, room - footer.length - heading.length - progress.length - 1));
    const panel = framed ? [] : usagePanel(totals, width, room - footer.length - heading.length - progress.length - active.length); // no numbers beside a question
    const prefix = [...(blank ? [] : ['']), dim('─'.repeat(Math.min(width, 119)))];
    const body = [...progress, ...heading, ...active, ...panel, ...footer];
    return [...prefix.slice(Math.max(0, prefix.length + body.length - room)), ...body].map((l) => fit(l, width));
  };
  const erase = () => {
    if (!drawn) return;
    const rows = entered || rl.getCursorPos().rows;
    readline.moveCursor(process.stdout, 0, -(drawn + rows));
    readline.cursorTo(process.stdout, 0);
    readline.clearScreenDown(process.stdout);
    rl.prevRows = 0;                                                         // readline would otherwise climb over lines that are gone
    drawn = entered = 0;
  };
  let shownAs;
  const draw = (above = []) => {
    const s = stand(id);
    const lines = bottom(s, members());
    const c = condition(s, [...members().keys()]);
    if (c !== shownAs) {
      out(`\x1b]0;${LABELS[c][0]} ${LABELS[c][1].toLowerCase()} · ${id}\x07`); // the title of the window, to see it from another tab
      if (shownAs === 'running') out('\x07');                               // it waits, ended or failed: the terminal's own beep, once
      shownAs = c;
    }
    if (!above.length && !entered && drawn === lines.length) {              // only the clock moved: leave the input line alone
      const up = drawn + rl.getCursorPos().rows;
      out(`\x1b7\x1b[${up}A\r${lines.map((l) => `${l}\x1b[K`).join('\r\n')}\x1b8`);
      return;
    }
    erase();
    out([...above, ...lines].join('\n') + '\n');
    drawn = lines.length;
    rl.prompt(true);
  };
  const tidy = (lines) => lines.filter((l) => { const twice = !l && blank; blank = !l; return !twice; }); // never two empty lines
  const context = (events) => {
    const { defs, cwd } = stand(id);
    const ctx = { id, members: members(), events: [], defs, cwd };
    for (const e of events) ctx.events[e.n - 1] = e;
    return ctx;
  };
  const news = () => {
    const events = read(id);
    const last = events.at(-1);
    if (events.length === shown || (tty && last.who !== 'you' && Date.now() - last.at < 300)) return []; // a turn is written line by line: wait for all of it
    const ctx = context(events);
    if (tty) {
      refreshLiveLimits(ctx.members, events);
      totals = sessionUsage(events, ctx.members.keys(), Date.now(), liveLimits);
    }
    const lines = tidy(tty ? brief(events.slice(shown), ctx) : events.slice(shown).flatMap((e) => render(e, ctx)));
    shown = events.length;
    return lines;
  };

  async function command(text) {
    const [name, ...rest] = text.slice(1).split(/\s+/);
    const arg = rest.join(' ');
    if (name === 'help') return (arg === 'more' ? HELP_MORE : HELP).split('\n');
    if (name === 'more') {
      const events = read(id);
      return events.slice(arg === 'all' ? 0 : lastRequest(events)).flatMap((e) => render(e, context(events)));
    }
    if (name === 'report') {
      const events = read(id);
      const last = results(events).at(-1);
      if (!last) return ['  There is no result yet.'];
      const words = (t) => inWords(t, context(events));
      const text = last.see ? words(readNote(id, last.see)).trimEnd().split('\n') : [];
      return ['', ...last.says.flatMap((t) => wrap(words(t), '')).map(bold), '', ...text.flatMap((l) => wrap(l.trimStart(), /^\s*/.exec(l)[0])), '', `Saved in ${bold(saveReport(id, stand(id).cwd))}`];
    }
    if (name === 'show') return readNote(id, arg).trimEnd().split('\n').map((l) => `  ${l}`);
    if (name === 'usage') return usageHistory(read(id), arg, liveLimits);
    if (name === 'log') return readDiary(id).split('\n').slice(-30).map((l) => `  ${l}`);
    if (name === 'insights') return insightsText(id).trimEnd().split('\n').map((l) => `  ${l}`);
    if (name === 'status') return status(id).split('\n').map((l) => `  ${l}`);
    if (name === 'rate') return rate(id, rest[0], rest[1]?.replace('#', '')), [];
    if (name === 'font') return [`  ${font(arg)}`];
    if (name === 'stop') return stop(id) ? [] : ['  Nothing is running.'];
    if (name === 'quit' || name === 'q') return left(), [];
    if (name === 'set') {
      const [, key, value] = /^(\w+)\s*=\s*(.+)$/.exec(arg) ?? [];
      checkSetting(key, value, available(config()));
      post(id, { who: 'you', person: true, verb: 'SET', key, value });
      return [];
    }
    return [alert(`  There is no /${name}.`), ...HELP.split('\n')];
  }

  if (tty) shown = lastRequest(read(id));
  const before = read(id).filter((e, i) => i < shown && e.verb === 'STEP' && e.goal).length;
  out(header(stand(id), members(), !tty || before > 0).join('\n') + '\n');  // without earlier requests the goal is the first message, right below
  if (before) out(`\n${wrap(`… ${before} earlier request${before === 1 ? '' : 's'} not shown. /more all shows everything.`, '').map(dim).join('\n')}\n`);
  if (!tty) {
    for (;;) {
      const s = stand(id);                                                   // looked at before the news, so that nothing said last is missed
      const lines = news();
      if (lines.length) out(lines.join('\n') + '\n');
      if (s.step === 'gate' && !s.running) out(proposal(s) ? `Approve with: sabha say ${id} ${s.judged.level}, or sabha say ${id} mid\n` : `Approve with: sabha say ${id} ok\n`);
      if (!s.running || (s.step === 'wait' && !s.fresh.length)) {            // with a fresh message the team is only about to start
        if (s.asks) out(`Answer with: sabha say ${id} "..."\n`);
        return;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (stand(id).stopped && stand(id).fresh.length) await start(id);
  const timer = setInterval(() => {
    if (busy) return;
    tick++;
    if (tick % 1500 === 0) refreshLiveLimits(members(), read(id));
    const lines = news();
    if (lines.length || entered || !drawn || Object.keys(readLive(id)).length || tick % 10 === 0) draw(lines);
  }, 200);
  const resized = () => { erase(); draw(); };
  process.stdout.on('resize', resized);
  rl.on('line', async (text) => {
    entered = Math.floor((2 + wide(text)) / (process.stdout.columns || 80)) + 1;
    text = expand(text);
    if (!text.trim()) return draw();
    busy = true;
    let lines = [];
    try {
      if (text.startsWith('/')) lines = await command(text.trim());
      else if (await say(id, text.trim()) === false) lines = ['  Nothing is running.'];
    } catch (e) {
      lines = [ink(179)(`  ${e.message}`)];
    }
    busy = false;
    if (!rl.closed) draw([...news(), ...tidy(lines.length ? ['', ...lines, ''] : [])]);
  });
  await new Promise((resolve) => { left = resolve; rl.on('close', resolve); rl.on('SIGINT', resolve); });
  closed = true;
  clearInterval(timer);
  process.stdout.off('resize', resized);
  out('\x1b]0;\x07');
  erase();
  rl.close();
  close();
  const s = stand(id);
  out(`${s.running ? `The team goes on without you. Stop it: sabha stop ${id}\n` : ''}Come back, from any terminal: ${bold(`sabha join ${id}`)}\n`);
}

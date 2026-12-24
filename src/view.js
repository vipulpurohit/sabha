// What the person sees: one coloured line per thought, and at the bottom who is doing what right now. Detail stays in notes.
import { execFileSync } from 'node:child_process';
import readline from 'node:readline';
import { close, expand, open } from './input.js';
import { config, post, read, readDiary, readLive, readNote } from './store.js';
import { clock, faces, phase, rate, say, stand, start, status, STEPS, stop } from './session.js';
import { definition, VERBS } from './sutra.js';
import { checkSetting } from './team.js';
import { available } from './agents.js';

const plain = process.env.NO_COLOR || (!process.stdout.isTTY && !process.env.FORCE_COLOR);
const sgr = (code) => (text) => (plain ? text : `\x1b[${code}m${text}\x1b[0m`);
export const dim = sgr('2');
export const bold = sgr('1');
export const ink = (color) => sgr(`38;5;${color}`);
const YOU = 75;

const WIDE = /\p{Extended_Pictographic}|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uff00-\uff60]/gu;
export const wide = (s) => ((t) => [...t].length + (t.match(WIDE)?.length ?? 0))(s.replace(/\x1b\[[\d;]*m/g, '').replace(/[\p{Mn}\p{Me}\p{Cf}]/gu, ''));
const pad = (s, n) => s + ' '.repeat(Math.max(1, n - wide(s)));

/** Wraps to the width; every line after the first starts with the indent. */
function wrap(text, indent, first = indent, width = Math.min(process.stdout.columns || 100, 120) - 1) {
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

/** A log entry as the lines the person sees; none for bookkeeping. */
export function render(e, { id, members, events, defs }) {
  const plainWords = (t) => t.replace(/\$[\w-]+/g, (w) => defs[w] ?? w).replace(/\^(\d+)/g, (_, n) => ((o) => (o ? `(${members.get(o.who)?.name ?? o.who})` : ''))(events[n - 1]));
  const row = (who, verb, text, more = '') => wrap(`${plainWords(text)}${more}`, ' '.repeat(24), pad(who, 13) + pad(dim(verb), 11));
  if (e.verb === 'MSG') {
    const name = e.who === 'you' ? bold(face('you', members)) : face(e.who, members);
    const said = `${e.to ? `→ ${members.get(e.to)?.name ?? e.to}: ` : ''}${e.text}`.split('\n').filter((t) => t.trim()).flatMap((t, i) => wrap(t.trim(), ' '.repeat(13), i ? ' '.repeat(13) : pad(name, 13)));
    return [...(e.n > 2 ? [''] : []), ...(said.length > 5 ? [...said.slice(0, 4), dim(`${' '.repeat(13)}… ${said.length - 4} more lines, all sent`)] : said), ''];
  }
  if (e.verb === 'STEP') return e.step === 'wait' ? [] : e.step === 'gate' ? ['', bold('Approve this plan?') + ' Type ok to start, or say what should change.'] : ['', line(STEPS[e.step])];
  if (e.verb === 'APPROVE') return wrap('approved the plan', '', `${face('you', members)} `);
  if (e.verb === 'FOLDER') return wrap(`moved this session to ${e.cwd}`, '    ', `${face('you', members)} `);
  if (e.verb === 'STOP') return wrap('stopped the work', '', `${face('you', members)} `);
  if (e.verb === 'REVIEW') return row(face(e.by, members), 'review', e.ok ? `✓ #${e.task} passed` : `✗ #${e.task} needs ${e.found === 1 ? 'a fix' : `${e.found} fixes`}`);
  if (e.verb === 'RATE') return e.person ? wrap(`rated ${e.task ? `#${e.task}` : 'the work'} ${e.score} of 5`, '', `${face('you', members)} `) : [];
  if (e.verb === 'SET') return e.start ? [] : wrap(`${e.key} = ${e.value}`, '    ', `${face(e.who, members)} ${dim(e.person ? 'set' : 'sets')} `);
  if (e.who === 'sabha') return e.text ? wrap(e.text, '  ', e.verb === 'LEAD' ? bold('★ ') : e.verb === 'SCORES' ? dim('scores  ') : ink(179)('! ')) : [];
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
  const about = e.to !== 'all' && e.to !== e.who ? e.to : e.re?.map((n) => events[n - 1]?.who).find((w) => w && w !== e.who && w !== 'sabha');
  const task = e.task && !e.text.includes(`#${e.task}`) ? `#${e.task} ` : '';
  const mark = e.verb === 'DONE' ? '✓ ' : e.verb === 'STUCK' ? '✗ ' : '';
  return row(who, VERBS[e.verb] ?? e.verb.toLowerCase(), `${about ? `→ ${members.get(about)?.name ?? about}: ` : ''}${mark}${task}${e.text}`, note);
}

export function header(s, members) {
  return [`${bold('sabha')} ${bold(ink(179)(s.id))}  ${dim(s.cwd)}`,
    [...members.values()].map((m) => `${face(m.id, members)} ${dim([m.model ?? 'default model', m.level].filter(Boolean).join(' · '))}`).join('   ')];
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

const HELP = `  Write to the team at any time; it reaches members at work at once. @codex (Tab completes) speaks to one. "ok" approves a plan.
  /show claude-2      the full text behind a line     /status        where things stand
  /log                who did what when          /set lead=gemini
                      also settable: lead, team, rounds, talk, auto, score, wishes (or just say it to the team)
  /rate 4  /rate 2 #1  score the result or one task   /stop          stop the work
  /font +  /font -     bigger or smaller text         /quit, Ctrl-C  leave; the work goes on`;

/** Shows a session and lets the person speak. Without a terminal it prints until the session needs somebody. */
export async function attach(id) {
  const tty = process.stdout.isTTY && process.stdin.isTTY;
  const members = () => faces(stand(id));
  let shown = 0, drawn = 0, entered = 0, busy = false, blank = false, left, tick = 0;
  const rl = tty ? readline.createInterface({ input: open(), output: process.stdout, terminal: true, prompt: ink(YOU)('› '),
    completer: (l) => { const m = /@[\w-]*$/.exec(l); return m ? [['all', ...members().keys()].map((k) => `@${k} `).filter((k) => k.startsWith(m[0])), m[0]] : [[], l]; } }) : null;
  const out = (s) => process.stdout.write(s);
  const cut = (s) => ((w) => { let r = '', n = 0; for (const part of s.split(/(\x1b\[[\d;]*m)/)) { if (part.startsWith('\x1b')) r += part; else for (const c of part) if (n + wide(c) <= w) { r += c; n += wide(c); } } return r; })((process.stdout.columns || 80) - 1);

  const bottom = (s, faces_) => {
    const live = readLive(id);
    const spin = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[tick % 10];
    const tasks = [...s.tasks.values()].filter((t) => t.status !== 'dropped');
    const rest = (m) => {
      const next = tasks.find((t) => t.to === m && t.status === 'todo');
      const before = next?.after.filter((a) => s.tasks.get(a)?.status === 'todo').map((a) => `#${a}`);
      if (s.out[m]) return s.out[m].replace(/^.*? is out for now/, 'out');
      if (!s.running) return 'idle';
      if (next) return `next #${next.id}${before.length ? `, waits for ${before.join(', ')}` : ''}`;
      return s.spoke[m] > s.stepAt ? 'done with this step' : 'idle';
    };
    // one line for every member, always, so that it is plain who works and who does not
    return [...[...faces_.keys()].map((m) => (live[m] ? `${ink(faces_.get(m).color)(spin)} ${pad(face(m, faces_), 13)}${clock(live[m].since)}  ${live[m].task ? `#${live[m].task} ` : ''}${live[m].doing}`
      : dim(`${s.out[m] ? '✗' : '·'} ${pad(`${faces_.get(m).mark} ${faces_.get(m).name}`, 13)}${rest(m)}`))),
    dim(`${id} · ${phase(s)}${s.running && tasks.length ? ` · ${tasks.filter((t) => t.status === 'done').length} of ${tasks.length} tasks done` : ''} · /help`)].map(cut);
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
  const draw = (above = []) => {
    const s = stand(id);
    const lines = bottom(s, members());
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
  const news = () => {
    const events = read(id);
    if (events.length === shown) return [];
    const ctx = { id, members: members(), events: [], defs: stand(id).defs };
    for (const e of events) ctx.events[e.n - 1] = e;
    const lines = events.slice(shown).flatMap((e) => render(e, ctx)).filter((l) => { const twice = !l && blank; blank = !l; return !twice; });
    shown = events.length;
    return lines;
  };

  async function command(text) {
    const [name, ...rest] = text.slice(1).split(/\s+/);
    const arg = rest.join(' ');
    if (name === 'help') return HELP.split('\n');
    if (name === 'show') return readNote(id, arg).trimEnd().split('\n').map((l) => `  ${l}`);
    if (name === 'log') return readDiary(id).split('\n').slice(-30).map((l) => `  ${l}`);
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
    return [`  There is no /${name}.`, ...HELP.split('\n')];
  }

  out(header(stand(id), members()).join('\n') + '\n');
  if (!tty) {
    for (;;) {
      const s = stand(id);                                                   // looked at before the news, so that nothing said last is missed
      const lines = news();
      if (lines.length) out(lines.join('\n') + '\n');
      if (s.step === 'gate' && !s.running) out(`Approve with: sabha say ${id} ok\n`);
      if (!s.running || s.step === 'score' || (s.step === 'wait' && !s.fresh.length)) return; // with a fresh message the team is only about to start
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (stand(id).stopped && stand(id).fresh.length) await start(id);
  const timer = setInterval(() => {
    if (busy) return;
    tick++;
    const lines = news();
    if (lines.length || entered || !drawn || Object.keys(readLive(id)).length || tick % 10 === 0) draw(lines);
  }, 200);
  process.stdout.on('resize', () => { erase(); draw(); });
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
    if (!rl.closed) draw([...news(), ...lines]);
  });
  await new Promise((resolve) => { left = resolve; rl.on('close', resolve); rl.on('SIGINT', resolve); });
  clearInterval(timer);
  erase();
  rl.close();
  close();
  const s = stand(id);
  out(`${s.running ? `The team goes on without you. Stop it: sabha stop ${id}\n` : ''}Come back, from any terminal: ${bold(`sabha join ${id}`)}\n`);
}

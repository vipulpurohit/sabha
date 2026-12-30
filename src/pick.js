// Lists to choose from with the arrow keys. What is drawn and what a key does are plain functions; only `run` touches the terminal.
import path from 'node:path';
import os from 'node:os';
import { ALL_LEVELS, atLevel, LEVELS, nearest, POWERS, usual } from './agents.js';
import { formatReset } from './usage.js';
import { bold, dim, fit, ink, pad, progressBar, wide, wrap } from './view.js';

const YOU = 75, GOOD = 114, ALERT = 179, DANGER = 203;
const NAMES = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end' };
const CHARS = { '\r': 'enter', '\n': 'enter', '\x1b': 'esc', '\x03': 'quit', '\x7f': 'back', '\b': 'back', '\t': 'tab' };

/** The keys in what the terminal sent, which may be several at once. */
export const keys = (chunk) => (chunk.match(/\x1b[[O][\d;]*[A-Za-z~]|[^]/gu) ?? []).map((k) => (k.length > 2 && k[0] === '\x1b' ? NAMES[k.at(-1)] ?? '' : CHARS[k] ?? (k < ' ' ? '' : k)));

/** Draws a view until a key gives an answer. `again` lets news from outside draw it anew. */
export function run(view) {
  const { stdin, stdout } = process;
  let drawn = 0, ended;
  const erase = () => { if (drawn) stdout.write(`\x1b[${drawn}A\r\x1b[J`); drawn = 0; };
  const draw = () => {
    if (ended) return;
    const width = Math.max(20, (stdout.columns || 80) - 1);
    const lines = view.draw(width, Math.max(6, (stdout.rows || 24) - 2)).map((l) => fit(l, width));
    erase();
    stdout.write(lines.join('\n') + '\n');
    drawn = lines.length;
  };
  return new Promise((resolve) => {
    const show = () => stdout.write('\x1b[?25h');
    const onData = (d) => {
      for (const key of keys(d)) {
        if (!key) continue;
        const got = key === 'quit' ? { value: null, quit: true } : view.press(key);
        if (!got) continue;
        ended = true;
        erase();
        clearInterval(timer);
        stdout.off('resize', draw);
        stdin.off('data', onData).setRawMode(false).pause();
        process.off('exit', show);
        show();
        if (got.quit) process.exit(130);
        return resolve(got.value);
      }
      draw();
    };
    const timer = setInterval(() => { if (view.tick?.()) draw(); }, 1000);
    view.again = draw;
    stdin.setEncoding('utf8').on('data', onData).setRawMode(true).resume();
    process.on('exit', show);
    stdout.on('resize', draw);
    stdout.write('\x1b[?25l');
    draw();
  });
}

/** One of many. `items()` gives {value, line(width), detail(width), find}; what the person types narrows the list. */
export function chooser({ title, items, head, foot = 'Enter choose', at, search = true, fresh }) {
  let all = items(), typed = '';
  let value = at ?? all[0]?.value;
  const shown = () => all.filter((i) => typed.toLowerCase().split(/\s+/).every((w) => (i.find ?? '').toLowerCase().includes(w)));
  const move = (step) => {
    const list = shown();
    const now = Math.max(0, list.findIndex((i) => i.value === value));
    value = list[Math.min(list.length - 1, Math.max(0, now + step))]?.value ?? value;
  };
  return {
    draw(width, height) {
      const list = shown();
      if (!list.some((i) => i.value === value) && list.length) value = list[0].value;
      const now = list.findIndex((i) => i.value === value);
      const detail = list[now]?.detail?.(width) ?? [];
      const room = Math.max(1, height - detail.length - 7);
      const from = Math.max(0, Math.min(now - Math.floor(room / 2), list.length - room));
      const rows = list.slice(from, from + room).map((i) => (i.value === value ? `${ink(YOU)('❯')} ${bold(i.line(width - 2, true))}` : `  ${i.line(width - 2)}`));
      return ['', `  ${title()}`, '', ...(head ? [`  ${dim(head(width - 2))}`] : []), ...(rows.length ? rows : [dim('  Nothing fits what you typed.')]),
        ...(list.length > room ? [dim(`  ${from + 1}–${Math.min(list.length, from + room)} of ${list.length}`)] : []), ...(detail.length ? ['', ...detail] : []),
        dim(`  ↑↓ move · ${foot}${search ? ` · type to search${typed ? ': ' : ''}` : ''}`) + (typed ? bold(typed) : '') + dim(' · Esc leave')];
    },
    press(key) {
      if (key === 'up' || key === 'down') move(key === 'up' ? -1 : 1);
      else if (key === 'home' || key === 'end') move(key === 'home' ? -all.length : all.length);
      else if (key === 'enter') return shown().length ? { value } : undefined;
      else if (key === 'esc' && !typed) return { value: null };
      else if (key === 'esc') typed = '';
      else if (key === 'back') typed = typed.slice(0, -1);
      else if (search && key.length <= 2) typed += key;
      return undefined;
    },
    tick() { if (!fresh?.()) return false; all = items(); return true; },
  };
}

// ---- sessions

export const STATES = {
  you: { mark: '▲', word: 'Needs you', color: ALERT }, working: { mark: '●', word: 'Running', color: YOU },
  paused: { mark: '‖', word: 'Paused', color: 141 }, error: { mark: '✗', word: 'Error', color: DANGER },
  stopped: { mark: '■', word: 'Stopped', color: DANGER }, finished: { mark: '✓', word: 'Completed', color: GOOD },
};
const ORDER = Object.keys(STATES);
export const home = (dir) => (dir === os.homedir() || dir.startsWith(os.homedir() + path.sep) ? `~${dir.slice(os.homedir().length)}` : dir);

export const sorted = (rows) => rows.toSorted((a, b) => b.at - a.at);         // the last news first; the colour tells the rest
export const counts = (rows) => ORDER.map((k) => [k, rows.filter((r) => r.state === k).length]).filter(([, n]) => n)
  .map(([k, n]) => ink(STATES[k].color)(`${STATES[k].mark} ${n} ${STATES[k].word.toLowerCase()}`)).join('   ');

// status, name, what it is about, folder, last news; the folder goes first when the window is small
const sizes = (width) => { const folder = width >= 96 ? 22 : 0; return [13, 12, Math.max(10, width - 13 - 12 - folder - 13), folder, 12]; };
const cell = (text, n) => (n ? pad(fit(text, n - 1), n) : '');
const cells = (width, ...texts) => sizes(width).map((n, i) => cell(texts[i], n)).join('').trimEnd();
export const sessionHead = (width) => cells(width, 'STATUS', 'NAME', 'WHAT', 'FOLDER', 'LAST NEWS');
export function sessionLine(r, width) {
  const s = STATES[r.state];
  return cells(width, ink(s.color)(`${s.mark} ${s.word}`), r.id, r.goal, path.basename(r.cwd), dim(r.ago));
}
const sessionDetail = (r) => (width) => {
  const s = STATES[r.state];
  return [dim('  ' + '─'.repeat(Math.min(width - 2, 100))), `  ${ink(s.color)(s.mark)} ${r.phase}`, `  ${dim('Task  ')} ${r.goal}`, `  ${dim('Folder')} ${home(r.cwd)}${r.gone ? ink(ALERT)('  no longer there') : ''}`];
};

export const sessionPicker = (rows, title, foot) => chooser({
  title: () => `${bold(title)}   ${counts(rows())}`, head: sessionHead, foot, fresh: () => rows().some((r) => r.state === 'working'),
  items: () => sorted(rows()).map((r) => ({ value: r.id, find: `${r.id} ${r.goal} ${r.cwd} ${STATES[r.state].word}`, line: (w) => sessionLine(r, w), detail: sessionDetail(r) })),
});

/** The same as plain lines, for pipes and scripts, with the whole folder. */
export const sessionTable = (rows) => {
  const list = sorted(rows);
  const wideName = Math.max(...list.map((r) => r.id.length)) + 2;
  return list.map((r) => `${pad(`${STATES[r.state].mark} ${STATES[r.state].word}`, 13)}${r.id.padEnd(wideName)}${r.ago.padEnd(14)}${r.goal.slice(0, 80)}\n${' '.repeat(13)}${r.phase}; ${r.cwd}`).join('\n');
};

// ---- the team

const auto = { id: undefined, about: 'what is set in the tool itself' };

/** One row for each AI: who is in the usual team, then everybody else who is here. */
export function teamRows(spec, clis, parse) {
  const specs = spec ? spec.split(',').filter((s) => s.trim()).map((s) => parse(s, clis)) : usual(clis).map((cli) => ({ cli }));
  const row = (m, on) => ({ ...m, on, models: undefined, limits: undefined, ...(clis[m.cli].effort === false ? { fixed: true } : {}) });
  return [...specs.map((m) => row(m, true)), ...Object.keys(clis).filter((c) => !specs.some((m) => m.cli === c)).map((cli) => row({ cli }, false))];
}

const parts = (r) => { const m = r.models?.find((x) => x.inName && r.model?.startsWith(`${x.id}-`)); return m ? { model: m, level: r.level ?? r.model.slice(m.id.length + 1) } : { model: r.models?.find((x) => x.id === r.model), level: r.level }; };
/** The efforts a model knows; undefined comes first and leaves it to the tool. */
export const levelsOf = (r) => {
  if (r.fixed) return [undefined];
  const model = parts(r).model ?? standard(r);
  const all = LEVELS.filter((l) => r.model || !r.models?.some((m) => m.levels.length) || r.models.some((m) => m.levels.includes(l)));
  return [...(r.model && model?.inName ? [] : [undefined]), ...(model?.levels ?? all)];
};
/** The model a tool uses when the person chooses none, once the tool has told it. */
const standard = (r) => (!r.model && r.own?.model ? r.models?.find((m) => m.id === r.own.model) : undefined);
/** The list of models has come: an effort that none of them knows becomes the highest they do. */
export const setModels = (r, models) => { r.models = models; if (r.level && !r.model && !levelsOf(r).includes(r.level)) r.level = nearest(levelsOf(r).filter(Boolean), r.level); };

export const teamSpec = (rows) => rows.filter((r) => r.on).map((r) => `${r.cli}${r.model ? `/${r.model}` : ''}${r.level ? `@${r.level}` : ''}`).join(',');

export function setModel(r, m) {
  const { level } = parts(r);
  if (!m.id) return Object.assign(r, { model: undefined, level });
  const keep = m.levels.includes(level) ? level : level && m.levels.length ? nearest(m.levels, level) : m.inName ? (m.levels.includes('medium') ? 'medium' : m.levels[0]) : undefined;
  return Object.assign(r, { model: m.inName ? `${m.id}-${keep}` : m.id, level: keep });
}

function setLevel(r, step) {
  const list = levelsOf(r);
  const { model, level } = parts(r);
  const next = list[Math.min(list.length - 1, Math.max(0, list.indexOf(level) + step))];
  Object.assign(r, { level: next, ...(model?.inName ? { model: `${model.id}-${next}` } : {}) });
}

/** ○──○──●──○──○ medium: the longer the way, the more it thinks. */
export function scale(r) {
  const list = levelsOf(r).filter(Boolean);
  const { level } = parts(r);
  const now = list.indexOf(level);
  if (!list.length) return dim('no choice');
  const hue = [GOOD, GOOD, YOU, ALERT, DANGER][Math.max(0, LEVELS.indexOf(level))];
  return `${list.map((_, i) => (i === now ? ink(hue)('●') : i < now ? ink(hue)('━') : dim('─'))).join(ink(now < 0 ? 240 : hue)(''))} ${now < 0 ? dim(`${r.own?.level ?? ''} default`.trim()) : ink(hue)(level)}`;
}

const nameOf = (r) => { const { model } = parts(r); return model?.name ?? model?.id ?? r.model ?? (r.own?.model ? `${standard(r)?.name ?? r.own.model} (default)` : 'its own default'); };

const MEANS = { own: 'Each AI with the model and effort below.', auto: 'The first AI starts at mid and says how hard the task is. From then on everybody works at that level; high and xhigh only with your yes.',
  low: 'The small, fast model of each AI, and little thinking. For small, known things.', mid: 'The usual model of each AI at medium effort. For everyday work.',
  high: 'The usual model of each AI at high effort. For many parts, or work that is easy to get wrong.', xhigh: 'The largest model of each AI at xhigh effort. It uses your limits fastest.' };

/** What a member gets: its own choice, or what the level for all means for its tool. */
const settled = (r, level) => (!Object.hasOwn(POWERS, level) || r.model || r.level ? r : { ...r, ...(r.fixed ? {} : atLevel(level, r.models)) });

/** Another level for all begins anew: nobody keeps an own choice, but two members of one tool stay two models. */
function levelAll(rows, level, own) {
  for (const r of rows) {
    if (rows.filter((x) => x.cli === r.cli).length > 1) { if (Object.hasOwn(POWERS, level) && !r.fixed) r.level = atLevel(level, r.models).level; } else Object.assign(r, { model: undefined, level: undefined }, level === 'own' ? own(r.cli) : {});
  }
}

/** Who takes part, with which model and how much effort. `clis` gives the marks; records are the scores so far. */
export function teamPicker(rows, clis, { title, folder, note = () => '', foot, record = () => '', from, all, also = [] }) {
  const top = all ? -1 : 0;                                                  // above the members: the level for all
  let at = from ? rows.indexOf(from) : top;
  const level = () => all?.level ?? 'own';
  const byTask = (r) => level() === 'auto' && !r.model && !r.level;
  const now = () => rows[at];
  return {
    draw(width) {
      const seen = rows.map((r) => settled(r, level()));
      const model = Math.min(28, Math.max(17, ...seen.map((r) => wide(nameOf(r)) + 2)));
      const small = width < 68 + model;
      const bar = (w) => pad(w ? progressBar(w.percent, 5) : dim('–'), 14);
      const line = (r, i) => {
        const def = clis[r.cli];
        const name = fit(byTask(r) ? 'by the task' : nameOf(r), model - 1);
        const text = `${r.on ? ink(GOOD)('✓') : dim('○')} ${pad(r.on ? ink(def.color ?? 250)(`${def.mark ?? '○'} ${def.name}`) : dim(`${def.mark ?? '○'} ${def.name}`), 12)}${pad(r.on ? name : dim(name), model)}${r.on ? pad(byTask(r) ? dim('auto') : scale(r), 22) : pad(dim('not in the team'), 22)}${small ? '' : ` ${bar(r.limits?.primary)}${bar(r.limits?.secondary)}`}`;
        return i === at ? `${ink(YOU)('❯')} ${bold(text)}` : `  ${text}`;
      };
      const r = seen[at], l = r?.limits;
      const about = !r ? '' : clis[r.cli].untried ? 'connected from its documentation, not tried yet. It plans and checks, but changes no files' : byTask(r) ? '' : [parts(r).model?.about ?? standard(r)?.about, r.model ? '' : 'its own default, as set in the tool itself'].filter(Boolean).join(' · ');
      const everybody = `${at < 0 ? `${ink(YOU)('❯')} ` : '  '}${at < 0 ? bold(pad('All together', 14)) : pad('All together', 14)}${ALL_LEVELS.map((x) => (x === level() ? ink(YOU)(`[${x}]`) : dim(x))).join(dim(' · '))}`;
      const reset = [l?.primary?.resetAt && `5 hours: new at ${formatReset(l.primary.resetAt)}`, l?.secondary?.resetAt && `week: new at ${formatReset(l.secondary.resetAt)}`].filter(Boolean).join(' · ');
      return ['', `  ${bold(title)}`, ...(folder ? [`  ${dim('Files go into')} ${folder}`] : []), '', `  ${dim(`  ${pad('AI', 12)}${pad('MODEL', model)}${pad('EFFORT', 22)}${small ? '' : ` ${pad('5 HOURS USED', 14)}WEEK USED`}`)}`, ...(all ? [everybody] : []), ...seen.map(line), '',
        ...(at < 0 ? [...wrap(MEANS[level()], '  '), ...(level() === 'own' ? [] : [dim('  Change one AI below, and it keeps its own choice.')])] : []),
        ...(r?.on && !byTask(r) && levelsOf(r).some(Boolean) ? [`  ${dim('Effort:')} ${levelsOf(r).map((x) => (x === parts(r).level ? ink(YOU)(`[${x ?? 'default'}]`) : dim(x ?? 'default'))).join(dim(' · '))}`] : []),
        ...[about && `  ${clis[r.cli].name}: ${about}`, r && !byTask(r) && record(r) && `  Record: ${record(r)}`, reset && `  Limits: ${reset}`].filter(Boolean).map(dim), ...(note() ? [`  ${note()}`] : []), ...(also.length ? [dim(`  Also on this computer, not connected to sabha: ${also.join(', ')}`)] : []), '',
        `  ${bold('↑↓')} AI   ${bold('←→')} ${at < 0 ? 'level ' : 'effort'}   ${bold('M')} model   ${bold('Space')} in or out`, `  ${foot}`];
    },
    press(key) {
      if (key === 'up' || key === 'down') at = Math.min(rows.length - 1, Math.max(top, at + (key === 'up' ? -1 : 1)));
      else if (at < 0 && (key === 'left' || key === 'right')) {
        all.level = ALL_LEVELS[Math.min(ALL_LEVELS.length - 1, Math.max(0, ALL_LEVELS.indexOf(level()) + (key === 'left' ? -1 : 1)))];
        levelAll(rows, all.level, all.own);
      } else if (at < 0 && /^[m ]$/i.test(key)) return undefined;             // these are for one AI
      else if (key === ' ') { if (!now().on || rows.filter((r) => r.on).length > 1) now().on = !now().on; } // somebody has to stay
      else if ((key === 'left' || key === 'right') && now().on) setLevel(Object.assign(now(), settled(now(), level())), key === 'left' ? -1 : 1);
      else if (/^m$/i.test(key)) return { value: { do: 'model', row: now() } };
      else if (/^w$/i.test(key)) return { value: { do: 'words' } };
      else if (/^s$/i.test(key)) return { value: { do: 'save' } };
      else if (key === 'enter') return { value: { do: 'go' } };
      else if (key === 'esc') return { value: null };
      return undefined;
    },
  };
}

export const modelPicker = (row, def) => {
  let had, own;
  const list = () => { had = row.models; own = row.own; return [...(row.models?.some((m) => m.inName) ? [] : [auto]), ...(row.models ?? [])]; };
  const called = (m) => (m.id ? m.name ?? m.id : row.own?.model ? `its own default, now ${row.models?.find((x) => x.id === row.own.model)?.name ?? row.own.model}` : 'its own default');
  const width = () => Math.max(17, ...list().map((m) => wide(called(m)))) + 2;
  const effort = Math.max(...(row.models ?? []).map((m) => m.levels.join(' ').length), 0) + 2;
  return chooser({ title: () => `${bold(`Model for ${def.name}`)}${row.models ? '' : dim('   the list is loading …')}`, at: parts(row).model ?? auto, foot: 'Enter take it', fresh: () => had !== row.models || own !== row.own, items: () => list().map((m) => ({ value: m, find: `${called(m)} ${m.id ?? ''} ${m.about ?? ''}`,
    line: (w) => fit(`${pad(called(m), width())}${pad(m.levels?.join(' ') || dim(m.id ? 'no choice' : '–'), effort)}${dim(m.about ?? '')}`, w) })) });
};

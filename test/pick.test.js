import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { atLevel, codexLimits, inspectAgents, parseClaudeUsage, parseMember, team, unconnected } from '../src/agents.js';
import { chooser, keys, levelsOf, modelPicker, sessionPicker, sessionTable, setModel, setModels, teamPicker, teamRows, teamSpec } from '../src/pick.js';
import { agentLimits } from '../src/usage.js';
import { weigh, weighStep } from '../src/weigh.js';

const LEVELS = ['low', 'medium', 'high'];
const clis = { claude: { name: 'Claude', mark: '◆', color: 173 }, codex: { name: 'Codex', mark: '●', color: 71 }, gemini: { name: 'Gemini', mark: '▲', color: 141 } };

test('one percent is one percent, and a window goes by its length', () => {
  assert.deepEqual(codexLimits({ primary: { used_percent: 3, window_minutes: 300, resets_at: 1798500520 }, secondary: { used_percent: 1.0, window_minutes: 10080 } }),
    { primary: { percent: 3, resetAt: 1798500520000 }, secondary: { percent: 1 }, resetAt: 1798500520000, status: 'ok' });
  const asked = codexLimits({ primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1799139980 }, secondary: null, rateLimitReachedType: null });
  assert.deepEqual([asked.primary, asked.secondary.percent, asked.status], [undefined, 100, 'limited'], 'a plan with only a weekly limit');
  assert.equal(codexLimits({ primary: null, secondary: null }), undefined);
});

test('Claude tells both limits and when they are new', () => {
  const now = new Date(2026, 11, 29, 14, 30).getTime();
  const got = parseClaudeUsage('You are using your subscription\n\nCurrent session: 15% used · 3h 26m of 5h · resets Dec 29 at 4:10pm (Asia/Calcutta)\nCurrent week (all models): 47% used · day 3 of 7 · resets Jan 2, 2027 at 9:30pm (Asia/Calcutta)\n', now);
  assert.deepEqual([got.primary, got.secondary, got.status], [{ percent: 15, resetAt: new Date(2026, 11, 29, 16, 10).getTime() }, { percent: 47, resetAt: new Date(2027, 0, 2, 21, 30).getTime() }, 'ok']);
  assert.equal(parseClaudeUsage('Current session: 100% used · resets 1am (X)', now).primary.resetAt, new Date(2026, 11, 30, 1, 0).getTime());
  assert.equal(parseClaudeUsage('Current session: 0% used', now).primary.percent, 0);
  assert.equal(parseClaudeUsage('something else', now), undefined);
});

test('what a tool says now counts more than an old run in the log', () => {
  const now = Date.now();
  const log = [{ verb: 'TURN', agent: 'codex', at: now - 5000, limits: { status: 'limited', secondary: { percent: 100, resetAt: now + 9e6 } } }];
  assert.equal(agentLimits(log, ['codex'], now).get('codex').status, 'limited');
  const live = (observedAt) => agentLimits(log, ['codex'], now, new Map([['codex', { status: 'ok', observedAt, primary: { percent: 2 }, secondary: { percent: 1 } }]])).get('codex');
  assert.deepEqual([live(now).status, live(now).secondary.percent, live(now).until], ['ok', 1, undefined]);
  assert.equal(live(now - 9000).status, 'limited', 'but not an older reading');
});

test('several keys at once are taken apart', () => {
  assert.deepEqual(keys('\x1b[B\x1b[Aa\r'), ['down', 'up', 'a', 'enter']);
  assert.deepEqual(keys('\x1b'), ['esc']);
  assert.deepEqual(keys('\x03\x7f'), ['quit', 'back']);
});

const row = (id, state, at, goal = 'a page') => ({ id, state, at, goal, phase: state, ago: 'just now', cwd: '/x/y', gone: false });

test('sessions stand by their last news, each with mark and word', () => {
  const rows = [row('oak-10', 'finished', 9, 'bike shop'), row('oak-11', 'working', 1), row('oak-12', 'stopped', 5), row('oak-13', 'you', 2), row('oak-14', 'finished', 10)];
  const view = sessionPicker(() => rows, 'Your tasks', 'Enter open');
  const text = view.draw(100, 30).join('\n');
  assert.match(text, /▲ 1 needs you   ● 1 running   ■ 1 stopped   ✓ 2 completed[^]*❯ ✓ Completed +oak-14[^]*✓ Completed +oak-10[^]*■ Stopped +oak-12[^]*▲ Needs you +oak-13[^]*● Running +oak-11/);
  view.press('down');
  assert.deepEqual(view.press('enter'), { value: 'oak-10' });
  view.press('home');
  for (const k of 'bike') view.press(k);
  view.draw(100, 30);
  assert.deepEqual(view.press('enter'), { value: 'oak-10' });
  assert.equal(view.press('esc'), undefined, 'the first Esc clears the search');
  assert.deepEqual(view.press('esc'), { value: null });
  assert.match(sessionTable(rows), /^✓ Completed +oak-14/);
});

test('a long list keeps the chosen row on the screen, and no row is wider than the window', () => {
  const rows = Array.from({ length: 60 }, (_, i) => row(`oak-${10 + i}`, 'finished', 100 - i, 'a very long wish '.repeat(20)));
  const view = sessionPicker(() => rows, 'Your tasks', 'Enter open');
  view.press('end');
  const lines = view.draw(70, 20);
  assert.ok(lines.length <= 20 && lines.some((l) => /❯.*oak-69/.test(l)));
  assert.ok(lines.filter((l) => /oak-/.test(l)).every((l) => l.length <= 72));
});

test('a choice of nothing gives no answer', () => {
  const view = chooser({ title: () => 'x', items: () => [{ value: 1, find: 'one', line: () => 'one' }] });
  view.press('z');
  assert.equal(view.press('enter'), undefined);
});

test('model and effort are chosen from what each model has', () => {
  const rows = teamRows('claude/opus@low,codex', clis, (s, c) => parseMember(s, c));
  assert.deepEqual(rows.map((r) => [r.cli, r.on]), [['claude', true], ['codex', true], ['gemini', false]]);
  const [claude, , gemini] = rows;
  claude.models = [{ id: 'opus', levels: LEVELS }, { id: 'haiku', levels: [] }];
  const view = teamPicker(rows, clis, { title: 'Team', foot: '' });
  for (const k of ['right', 'right', 'right', 'right']) view.press(k);
  assert.equal(teamSpec(rows), 'claude/opus@high,codex', 'it ends at the highest');
  assert.match(view.draw(110).join('\n'), /❯ ✓ ◆ Claude +opus +━━● high/);
  for (let i = 0; i < 5; i++) view.press('left');
  assert.equal(teamSpec(rows), 'claude/opus,codex', 'below the lowest it is left to the tool');
  view.press('right');
  setModel(claude, claude.models[1]);
  assert.equal(teamSpec(rows), 'claude/haiku,codex', 'a model without efforts gets none');
  // chosen while the list was still loading; no model of this tool knows max
  const early = { cli: 'gemini', level: 'max' };
  assert.ok(levelsOf(early).includes('max'));
  setModels(early, [{ id: 'gemini-helium', levels: ['low', 'xhigh'], inName: true }]);
  assert.deepEqual([early.level, levelsOf(early)], ['xhigh', [undefined, 'low', 'xhigh']]);
  // the tool's own setting is shown by its real name, and stays the tool's choice
  const plain = teamRows('codex', clis, parseMember).slice(0, 1);
  Object.assign(plain[0], { models: [{ id: 'gpt', name: 'GPT 9', levels: LEVELS }], own: { model: 'gpt', level: 'medium' } });
  assert.match(teamPicker(plain, clis, { title: 'Team', foot: '' }).draw(110).join('\n'), /Codex +GPT 9 \(default\) +─── medium default/);
  assert.equal(teamSpec(plain), 'codex');
  assert.match(modelPicker(plain[0], clis.codex).draw(110, 30).join('\n'), /its own default, now GPT 9[^]*GPT 9 +low medium high/);
  // Gemini has the effort in the name of the model
  gemini.models = [{ id: 'gemini-helium', levels: ['low', 'high'], inName: true }];
  setModel(gemini, gemini.models[0]).on = true;
  assert.deepEqual([gemini.model, levelsOf(gemini)], ['gemini-helium-low', ['low', 'high']]);
  view.press('down'); view.press('down'); view.press('right');
  assert.equal(teamSpec(rows), 'claude/haiku,codex,gemini/gemini-helium-high@high');
  assert.equal(modelPicker(gemini, clis.gemini).press('enter').value.id, 'gemini-helium');
  view.press(' '); view.press('up'); view.press(' '); view.press('up'); view.press(' ');
  assert.equal(teamSpec(rows), 'claude/haiku', 'somebody has to stay');
});

test('weight counts twice as much as priority, and near the limit it is a close call', () => {
  const vote = (who, ...votes) => votes.map((v, i) => ({ verb: 'WEIGH', who, text: `P${i + 1} ${v} because` }));
  const list = ['a', 'b', 'c', 'd'].map((text, i) => ({ id: `P${i + 1}`, who: 'x', text }));
  const got = weigh(list, [...vote('claude', '5x3', '3x2', '0x3'), ...vote('codex', '5x1', '2x2', '0x3')]);
  assert.deepEqual(got.map((f) => [f.text, f.score, f.stays, f.close]), [['a', 8.4, true, false], ['b', 5, true, true], ['c', 0, false, false], ['d', null, true, false]]);
  const orders = new Set(Array.from({ length: 40 }, () => weighStep(list).match(/^ {2}P\d: /gm).join('')));
  assert.ok(orders.size > 1, 'not everybody sees the same idea first');
});

test('a level finds the size of a model in the words of its own tool, and leaves out old ones', () => {
  const m = (id, about, levels = ['low', 'medium', 'high', 'xhigh']) => ({ id, about, levels });
  const codex = [m('6.3-astra', 'Our most capable and intuitive model.'), m('6.2-sol', 'Fast, go-to model for coding and everyday work.'), m('6.1-sol', 'Previous generation model for coding and everyday work.'), m('5.6-luna', 'Legacy fast model for simpler tasks.'), m('6-luna', 'Fast and affordable model for easier tasks.')];
  const all = (models) => ['low', 'mid', 'high', 'xhigh'].map((p) => Object.values(atLevel(p, models)).join(' '));
  assert.deepEqual(all(codex), ['6-luna low', '6.2-sol medium', '6.2-sol high', '6.3-astra xhigh']);
  assert.deepEqual(atLevel('xhigh', [{ id: 'helium', levels: ['low', 'high'], inName: true }]), { model: undefined, level: 'high' }, 'nothing said about its size: only the effort');
  assert.deepEqual(atLevel('low', [m('a', 'For everyday work', [])]), { model: 'a', level: undefined });
});

test('one level for all, and one AI can still differ', () => {
  const rows = teamRows('', clis, parseMember);
  rows[0].models = [{ id: 'opus', about: 'for most work', levels: LEVELS }];
  const all = { level: 'own', own: () => ({}) };
  const view = teamPicker(rows, clis, { title: 'Team', foot: '', all, also: ['OpenCode'] });
  const seen = () => view.draw(110).join('\n');
  assert.match(seen(), /❯ All together +\[own\] · auto · low · mid · high · xhigh[^]*not connected to sabha: OpenCode/);
  view.press('right');
  assert.match(seen(), /Claude +by the task +auto/);
  view.press('right'); view.press('right');
  assert.match(seen(), /Claude +opus +━●─ medium/);
  assert.deepEqual([all.level, teamSpec(rows)], ['mid', 'claude,codex,gemini'], 'the level is kept, not the models of today');
  view.press('down'); view.press('right');
  assert.equal(teamSpec(rows), 'claude/opus@high,codex,gemini');
  view.press('up'); view.press('right');
  assert.equal(teamSpec(rows), 'claude,codex,gemini', 'a new level is for all again');
  const two = teamRows('claude/opus@low,claude/sonnet@low', clis, parseMember);
  const pair = teamPicker(two, clis, { title: 'Team', foot: '', all: { level: 'mid', own: () => ({}) } });
  pair.press('right');
  assert.equal(teamSpec(two), 'claude/opus@high,claude/sonnet@high', 'two of one tool stay two models');
});

test('tools sabha was never tried with wait to be chosen, and change no files', { skip: process.platform === 'win32' }, () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'sabha-bin-'));
  const before = process.env.PATH;
  try {
    for (const f of ['claude', 'qwen', 'copilot', 'opencode']) fs.writeFileSync(path.join(bin, f), '#!/bin/sh\n', { mode: 0o755 });
    process.env.PATH = bin;
    const { found } = inspectAgents();
    const here = Object.fromEntries(['claude', 'qwen', 'copilot'].map((c) => [c, found[c]]));
    assert.deepEqual([...team('', here).keys()], ['claude']);
    assert.deepEqual([...team('claude,qwen/max', here).values()].map((m) => m.edit), [true, false]);
    assert.deepEqual(teamRows('', here, parseMember).map((r) => [r.cli, r.on]), [['claude', true], ['qwen', false], ['copilot', false]]);
    assert.deepEqual(unconnected(), ['OpenCode']);
    assert.deepEqual(found.qwen.args({ model: 'max', thread: 'x1' }), ['--output-format', 'stream-json', '--approval-mode', 'plan', '--model', 'max', '--resume', 'x1']);
    assert.deepEqual(found.qwen.read({ type: 'result', session_id: 'x1', is_error: false, result: 'hello' }), { thread: 'x1', text: 'hello' });
    assert.equal(inspectAgents({ agents: { qwen: { cmd: ['qwen'], edit: true } } }).found.qwen.untried, undefined, 'the person\'s own entry wins');
  } finally {
    process.env.PATH = before;
    fs.rmSync(bin, { recursive: true });
  }
});

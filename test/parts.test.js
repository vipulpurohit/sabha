import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMember, team } from '../src/agents.js';
import { expand, take } from '../src/input.js';
import { rows, score, table } from '../src/scores.js';
import { parse, write } from '../src/sutra.js';
import { font } from '../src/view.js';

test('Sutra is read as models really write it', () => {
  const { lines, detail } = parse('Sure!\n```\n1. **ASK>codex** ^12 is it safe?\nTASK>claude #2 +edit kind:code review:codex after:1,#3 build it\n```\n---\nmore\n---\nand more');
  assert.deepEqual(lines, [
    { verb: 'ASK', to: 'codex', re: [12], text: 'is it safe?' },
    { verb: 'TASK', to: 'claude', task: '2', edit: true, kind: 'code', review: 'codex', after: ['1', '3'], text: 'build it' },
  ]);
  assert.equal(detail, 'Sure!\nmore\nand more');
  assert.deepEqual(parse('Just a sentence.', ['DONE'], 'DONE'), { lines: [{ verb: 'DONE', to: 'all', text: 'Just a sentence.' }], detail: '' });
  assert.equal(parse('TASK>codex #1 do my work', ['IDEA']).lines[0].verb, 'IDEA', 'only the lead gives tasks');
  assert.equal(write({ n: 4, who: 'codex', verb: 'NO', to: 'all', re: [2], text: 'too slow', see: 'codex-1' }), '4 codex NO>all ^2 too slow see:codex-1');
});

test('a team can hold the same tool twice', () => {
  const clis = { claude: { name: 'Claude', mark: 'x', color: 1 }, codex: { name: 'Codex', mark: 'y', color: 2, defaults: () => ({ model: 'gpt', level: 'medium' }) } };
  const members = team('claude/opus@high, claude/sonnet,codex@max', clis);
  assert.deepEqual([...members.values()].map((m) => [m.id, m.model, m.level]), [['claude', 'opus', 'high'], ['claude-2', 'sonnet', undefined], ['codex', 'gpt', 'max']]);
  assert.equal(new Set([...members.values()].map((m) => m.color)).size, 3);
  assert.deepEqual(parseMember('claude/a/b:c@low', clis), { cli: 'claude', model: 'a/b:c', level: 'low' });
  for (const bad of ['nobody', 'codex@huge', 'codex/x;rm', '']) assert.throws(() => parseMember(bad, clis));
});

test('scores come from the exact model, and the person counts most', () => {
  const turn = (agent, model, level) => ({ verb: 'TURN', agent, cli: agent, model, level });
  const got = rows([turn('a', 'm1', 'high'), turn('b', 'm2'), { verb: 'TASK', task: '1', to: 'a', kind: 'code', edit: true }, { verb: 'DONE', who: 'a', task: '1' },
    { verb: 'REVIEW', task: '1', ok: false }, { verb: 'REVIEW', task: '1', ok: true }, { verb: 'RATE', who: 'b', to: 'a', task: '1', score: 5 },
    { verb: 'STEP', step: 'open', goal: true }, { verb: 'RATE', who: 'a', to: 'b', score: 3 }, { verb: 'RATE', who: 'you', person: true, to: 'all', score: 2 }]);
  assert.deepEqual(got.map((r) => [r.kind, r.model, r.level, r.passed, score(r)]), [['code', 'm1', 'high', false, 5], ['talk', 'm2', 'default', undefined, 2]]);
  assert.deepEqual(table(got).map((m) => [m.key, m.mean, m.edits, m.passed]), [['a/m1@high', 5, 1, 0], ['b/m2@default', 2, 0, 0]]);
});

test('a paste is one message, however it arrives', () => {
  assert.equal(take('hi\r'), 'hi\r', 'typed keys pass at once');
  assert.equal(take('\x1b[A'), '\x1b[A', 'so do arrows');
  const typed = ['see \x1b[20', '0~- one\r\n- two\x1b', '[A\r\t- three\r\x1b[201', '~ ok\r'].map(take).join('');
  assert.equal(typed, 'see [paste 1: 3 lines]  ok\r', 'one line with one Enter');
  assert.equal(expand(typed.trim()), 'see - one\n- two[A\n  - three  ok');
  assert.equal(take('\x1b[200~a word\x1b[201~'), 'a word', 'a short paste stays readable');
  assert.equal(take(`\x1b[200~${'x'.repeat(300)}\x1b[201~`), '[paste 2: 300 characters] ');
  assert.equal(expand('[paste 9: 2 lines]'), '[paste 9: 2 lines]', 'typed by hand it means nothing');
});

test('the text size is changed, or the person learns how', () => {
  process.env.TERM_PROGRAM = 'another';
  for (const change of ['+', '-', '18']) assert.throws(() => font(change), /Press (Cmd|Ctrl) and \+/);
  for (const change of ['', 'big', '-5', '1 2']) assert.throws(() => font(change), /Say \/font \+/);
});

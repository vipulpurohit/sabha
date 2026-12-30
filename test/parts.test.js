import assert from 'node:assert/strict';
import { usage } from '../src/usage.js';
import { condition, saysYes } from '../src/session.js';
import { test } from 'node:test';
import { CLIS, available, parseMember, run, team } from '../src/agents.js';
import { expand, take } from '../src/input.js';
import { insights, request } from '../src/report.js';
import { rows, score, table } from '../src/scores.js';
import { fold } from '../src/team.js';
import { parse, write } from '../src/sutra.js';
import { brief, card, font, way, wide } from '../src/view.js';

test('Sutra is read as models really write it', () => {
  const { lines, detail } = parse('Sure!\n```\n1. **ASK>codex** ^12 is it safe?\nTASK>claude #2 +edit kind:code review:codex after:1,#3 build it\n```\n---\nmore\n---\nand more');
  assert.deepEqual(lines, [
    { verb: 'ASK', to: 'codex', re: [12], text: 'is it safe?' },
    { verb: 'TASK', to: 'claude', task: '2', edit: true, kind: 'code', review: 'codex', after: ['1', '3'], text: 'build it' },
  ]);
  assert.equal(detail, 'Sure!\nmore\nand more');
  assert.deepEqual(parse('TASK>claude >#1 kind:data +edit count them').lines, [{ verb: 'TASK', to: 'claude', task: '1', kind: 'data', edit: true, text: 'count them' }], 'one > too many, as a real member wrote it');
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

test('insights are measured, and only where something went wrong', () => {
  const log = [
    { verb: 'STEP', step: 'open', goal: true }, { verb: 'STEP', step: 'work' }, { verb: 'TASK', task: '1', to: 'a' }, { verb: 'TASK', task: '2', to: 'b' },
    { verb: 'TURN', agent: 'a', task: '1', tokens: { in: 10, cached: 0, out: 10 } }, { verb: 'TURN', agent: 'b', task: '1', tokens: { in: 500, cached: 0, out: 10 } },
    { verb: 'REVIEW', task: '1', found: 5 }, { verb: 'REVIEW', task: '1', found: 2 }, { verb: 'REVIEW', task: '2', found: 0 },
    { verb: 'LOST', agent: 'b', why: 'interrupted', ms: 5000 }, { verb: 'LOST', agent: 'a', why: 'error', error: 'limit reached' }, { verb: 'LOST', agent: 'a', why: 'stopped' },
    { verb: 'ASK', who: 'a', to: 'b', text: 'really?' }, { verb: 'RATE', task: '2', score: 2, text: 'too thin' },
    { verb: 'TASK', task: '3', to: 'a' }, { verb: 'DROP', task: '3', text: 'never begun' }, { verb: 'DROP', task: '2', text: 'not begun either' }, { verb: 'DROP', task: '1', text: 'not needed' },
    { verb: 'STEP', step: 'plan', goal: true }, { verb: 'TURN', agent: 'a', thread: 't', tokens: { in: 9e4, cached: 0, out: 1 } }, { verb: 'TURN', agent: 'a', thread: 't', tokens: { in: 5, cached: 9e4, out: 1 } }].map((e, i) => ({ ...e, n: i + 1 }));
  assert.deepEqual(insights(request(log, 1)).problems.map((p) => p.slice(0, 44)), ['Tokens: #1 went through 2 reviews, which foun', 'Result: #2 by b was rated 2.0 of 5: too thin',
    'Tokens: reviews and fixes took 96% of measur', 'Sync: 1 turn had to start again because of a', 'Sync: a failed 1 time: limit reached', 'Sync: b never got to answer a: really?', 'Tokens: #1 was dropped after 2 turns: not needed'].map((p) => p.slice(0, 44)));
  assert.match(insights(request(log)).problems.join(), /90k combined/);
  assert.match(insights([...log, { verb: 'TURN', agent: 'a', thread: 't', tokens: { in: 5e4, cached: 6e3, out: 1 }, n: 99 }]).problems.join(), /a used over 20k uncached input tokens in 2 turns \(140k combined\)/);
  assert.deepEqual(request(log.slice(0, 5), 1), [], 'there is no request before the first');
});

test('the person sees one line for each turn, and the whole of a changed plan', () => {
  const log = [
    { who: 'sabha', verb: 'TURN', agent: 'a' }, { who: 'a', verb: 'FACT', to: 'all', text: 'less important' }, { who: 'a', verb: 'IDEA', to: 'all', text: 'the main (^1, ^2) thing' },
    { who: 'sabha', verb: 'TURN', agent: 'a' }, { who: 'a', verb: 'TASK', to: 'b', task: '1', text: 'the old one' }, { who: 'a', verb: 'TASK', to: 'b', task: '2', text: 'not wanted' },
    { who: 'sabha', verb: 'TURN', agent: 'a' }, { who: 'a', verb: 'DROP', to: 'all', task: '2', text: 'no' }, { who: 'a', verb: 'TASK', to: 'a', task: '3', edit: true, text: 'the new one' },
    { who: 'sabha', verb: 'TURN', agent: 'b' }, { who: 'b', verb: 'FIX', to: 'a', task: '1', text: 'x' }, { who: 'b', verb: 'FIX', to: 'a', task: '1', text: 'y' },
    { who: 'you', person: true, verb: 'MSG', to: 'b', text: 'ok now\n\ncontinue' }, { who: 'you', person: true, verb: 'APPROVE' },
  ].map((e, i) => ({ ...e, n: i + 1 }));
  const members = new Map([['a', { id: 'a', name: 'A', mark: '1', color: 1 }], ['b', { id: 'b', name: 'B', mark: '2', color: 2 }]]);
  const text = brief(log, { id: 'x', members, events: log, defs: {}, cwd: '.' }).join('\n');
  assert.match(text, /^ {2}1 A +the main thing \(\+1 more\)\n/);
  assert.match(text, /not wanted[^]*Plan by 1 A\n +#1 +2 B +the old one\n +#3 +1 A +changes files: the new one\n/);
  assert.equal(text.match(/not wanted/g).length, 1, 'a dropped task is not in the new plan');
  assert.match(text, /2 B +→ A · checked #1: 2 points to fix · x\n\n You › → B: ok now\n {7}continue\n\n+ You › approved the plan\n$/, 'the words of the person stand apart, right beside their name');
});

test('time in which the computer sleeps does not count against a member', async () => {
  const turn = (ms, limit) => run(team('slow', available({ agents: { slow: { cmd: [process.execPath, '-e', `setTimeout(() => console.log("DONE>all ready"), ${ms})`] } } })).get('slow'), 'x', { cwd: '.', notes: '.', session: 'x', limit });
  const asleep = turn(300, 1000);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);         // nothing runs in here, as in a sleep
  assert.match((await asleep).text, /ready/);
  await assert.rejects(turn(20_000, 100), { reason: 'timeout', message: /took longer/ }, 'awake it does count');
});

test('a step that hangs and endless fetching are stopped, and the same conversation goes on without them', async () => {
  // speaks as Claude does: the first turn starts a step that never ends, or fetches again and again; the next turn answers
  const turn = async (command, limits, always = false) => {
    const code = `const p = (o) => console.log(JSON.stringify(o)); const [thread] = process.argv.slice(1); p({ type: 'system', subtype: 'init', session_id: 't1' });
      let n = 0; const step = () => { p({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 's' + n }] } }); p({ type: 'assistant', message: { id: 'm' + n, usage: { input_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 100, output_tokens: 7 }, content: [{ type: 'tool_use', id: 's' + ++n, name: 'Bash', input: { command: ${JSON.stringify(command)} } }] } }); p({ type: 'stream_event', event: { type: 'message_delta', usage: { output_tokens: 40 } } }); };
      if (thread && !${always}) process.stdin.on('data', (d) => p({ type: 'result', result: 'DONE>all ' + d, usage: { input_tokens: 1, cache_read_input_tokens: 10, output_tokens: 1 } })); else { step(); setInterval(step, /https/.test(${JSON.stringify(command)}) ? 100 : 60000); }`;
    const did = [];
    const spent = { readings: [], denied: 0, made: [] };
    const member = { ...CLIS.claude[0], id: 'c', bin: process.execPath, args: ({ thread }) => ['-e', code, ...(thread ? [thread] : [])] };
    return { did, spent, got: await run(member, 'x', { spent, cwd: '.', notes: '.', session: 'x', onDoing: (d) => did.push(d), ...limits }) };
  };
  const hang = await turn('make', { stepLimit: 400 });
  assert.match(hang.got.text, /one step took longer[^]*take another way/);
  assert.ok(hang.did.some((d) => /^was stopped: one step/.test(d)), 'and the person sees it');
  const { tokens, unmetered } = usage(hang.spent.readings, false);
  assert.deepEqual([tokens, unmetered], [{ in: 6, cached: 110, out: 41 }, 'partial'], 'what the stopped part cost counts too');
  const fetching = await turn('curl https://example.com', { stepLimit: 5000, fetchLimit: 600 });
  assert.match(fetching.got.text, /fetching took longer[^]*Fetch nothing more/, 'each step is short, all together are not');
  await assert.rejects(turn('make', { stepLimit: 200 }, true), { reason: 'timeout', message: /one step/ }, 'who never learns is out');
});

test('a yes is understood in many forms, and a question, a doubt or a change never is one', () => {
  for (const t of ['ok', 'Continue', 'done', 'yes please', 'go ahead!', 'looks good, start', "let's go", 'ok, do it', 'haan ji', 'theek hai', 'chalo shuru karo', '👍', 'LGTM', 'yes, build it now']) assert.ok(saysYes(t), t);
  for (const t of ['', '?', 'ok?', 'is it done', 'done?', 'not now', 'no', 'ok but make it blue', 'start with the header', "don't start", 'the plan', 'go on without the slider', 'stop', 'good question', 'yes or no', 'do you start now']) assert.ok(!saysYes(t), t);
});

test('one word says how a session stands, and the way shows how far it is', () => {
  const at = (running, ...events) => { const s = fold(events.map((e, i) => ({ n: i + 1, who: 'sabha', ...e }))); s.running = running; s.stopped = !running && !['wait', 'gate'].includes(s.step); return s; };
  const step = (name, more) => ({ verb: 'STEP', step: name, ...more });
  const plain = (t) => t.replace(/\x1b\[[\d;]*m/g, '');
  const start = [step('draft', { goal: true }), step('improve'), step('weigh')];
  const is = (s) => condition(s, ['a', 'b']);
  assert.equal(is(at(true, ...start)), 'running');
  const gate = at(false, ...start, step('gate'));
  assert.equal(is(gate), 'approval');
  assert.equal(plain(way(gate, 'approval')), '✓ Plan  ✓ Improve  ✓ Weigh  ▲ Approve  · Build  · Check  · Fix');
  assert.equal(is(at(false, ...start, step('gate'), step('work'), { verb: 'STOP' })), 'paused');
  assert.equal(is(at(false, ...start, { verb: 'ERROR', text: 'x' })), 'error');
  assert.equal(is(at(false, ...start)), 'stopped', 'the computer went off');
  assert.equal(is(at(false, ...start, { verb: 'OUT', agent: 'a', text: 'x' }, { verb: 'OUT', agent: 'b', text: 'x' })), 'error');
  assert.equal(is(at(false, step('draft', { goal: true }), step('wait', { asks: 'a' }))), 'answer');
  assert.equal(is(at(true, ...start, { verb: 'STOP' }, step('work'))), 'running', 'after a pause it is running again');
  const small = at(false, step('draft', { goal: true }), step('work'), step('look'), step('weigh', { points: true }), step('finish'), step('wait'));
  assert.equal(is(small), 'done');
  assert.equal(plain(way(small, 'done')), '✓ Plan  – Improve  – Weigh  – Approve  ✓ Build  ✓ Check  ✓ Fix', 'what was not needed is not ticked');
  for (const width of [50, 63, 140]) assert.equal(new Set(card('approval', ['short', 'a line that is much too long for the frame '.repeat(5)], width).map(wide)).size, 1, 'the frame is straight');
});

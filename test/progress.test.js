import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fold } from '../src/team.js';
import { changeSummary, reviewStep } from '../src/review.js';
import { headline, recovery, reviewHint, wide, brief } from '../src/view.js';

test('rejoining uses the current goal, author and actual reviewer for the live handoff', () => {
  const events = [
    { verb: 'MSG', who: 'you', text: 'Old request' },
    { verb: 'MSG', who: 'you', text: 'Add a chart\nfor sales' },
    { verb: 'MSG', who: 'guest', text: 'Some background' },
    { verb: 'STEP', step: 'plan', goal: true },
    { verb: 'TASK', task: '2', who: 'lead', to: 'a', text: 'Plot sales\n\x9b\u2028\u2029by month', review: 'absent' },
    { verb: 'REVIEW', task: '2', by: 'b', ok: false },
  ].map((e, i) => ({ ...e, n: i + 1 }));
  const s = fold(events);
  const title = (live, width = 80) => headline(s, live, new Map(), width);
  assert.equal(title({}), 'Planning · Add a chart for sales');
  assert.equal(title({ a: { task: '2', stage: 'work' } }), 'lead → a · work on #2 · Plot sales by month');
  assert.equal(title({ b: { task: '2', stage: 'review' } }), 'a → b · review #2 · Plot sales by month');
  const fix = { a: { task: '2', stage: 'fix' } };
  assert.equal(title(fix), 'b → a · fix #2 · Plot sales by month');
  assert.ok(wide(title(fix, 22)) <= 22);
});

test('brief replies resolve the referenced speaker and failures offer a next step', () => {
  const events = [{ n: 1, who: 'a', verb: 'ASK', text: 'why' }, { n: 2, who: 'sabha', verb: 'TURN', agent: 'b' },
    { n: 3, who: 'b', verb: 'ANS', to: 'all', re: [1], text: 'to avoid retries' }];
  const members = new Map(['a','b'].map((id) => [id, { id, name: id.toUpperCase(), mark: '+' }]));
  assert.match(brief(events.slice(1), { events, members, defs: {} }).join(''), /B +→ A: to avoid retries/);
  assert.match(recovery({ reason: 'timeout' }), /smaller steps/);
  assert.match(recovery({ reason: 'spawn' }), /sabha team/);
  assert.match(recovery({ text: 'rate limit' }), /another agent/);
  for (const text of ['line 429', 'exit 4010']) assert.match(recovery({ text }), /failed command/);
  assert.match(recovery({ text: 'HTTP 429' }), /reset/);
  assert.match(recovery({ text: 'status code: 401' }), /Sign in/);
  for (const text of ['timed out', 'connect ETIMEDOUT']) assert.match(recovery({ reason: 'provider', text }), /smaller steps/);
  assert.doesNotMatch(recovery({ reason: 'empty' }), /config.json/);
  assert.match(recovery({ reason: 'empty', custom: true }), /config.json/);
});

test('compact review keeps the task, changed paths, verdict syntax and recheck scope', () => {
  const changes = changeSummary(new Map([['old', 0], ['file', 1]]), new Map([['file', 2], ['new', 3]]));
  assert.equal(changes, '"~file" "+new" "-old"');
  assert.ok(changeSummary(null, null, ['a\nb', 'z'.repeat(400)]).length <= 200);
  assert.equal(changeSummary(null, null, ['a', '🌲'.repeat(120), 'b']), '"+a" "+b" (+1 more)');
  const task = { id: '3', text: 'Add a chart' };
  const first = reviewStep(task, 'a', 1, changes);
  assert.ok(first.length < 350);
  assert.match(first, /Add a chart[^]*~file[^]*No line limit[^]*OK>all #3[^]*FIX>a #3/);
  assert.match(reviewStep(task, 'a', 2), /Recheck fixes/);
});

test('a replacement author is never told to review their own work', () => {
  const members = new Map([['b', { name: 'Bea' }]]);
  const tasks = new Map([['2', { review: 'b' }]]);
  const job = { stage: 'work', task: '2' };
  assert.match(reviewHint('a', job, tasks, members), /from Bea$/);
  assert.equal(reviewHint('b', job, tasks, members), '');
});

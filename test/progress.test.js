import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { browser, page, pictures } from '../src/look.js';
import { doingNow } from '../src/session.js';
import { fold } from '../src/team.js';
import { changeSummary, lookStep } from '../src/review.js';
import { headline, recovery, wide, brief } from '../src/view.js';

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
  assert.equal(title({ a: { task: '2' } }), 'lead → a · work on #2 · Plot sales by month');
  assert.ok(wide(title({ a: { task: '2' } }, 22)) <= 22);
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
  const tasks = [{ id: '3', to: 'a', text: 'Add a chart' }];
  const step = lookStep(tasks, { 3: changes }, 'PICTURES of index.html', 'b', true);
  assert.match(step, /only check[^]*#3 by a: Add a chart[^]*~file[^]*PICTURES[^]*FIX>all #3[^]*RATE>a #3/);
  assert.doesNotMatch(lookStep(tasks, {}, '', 'a', true), /RATE>/, 'nobody rates its own work');
});

test('one step that takes long is named with its own time', () => {
  assert.equal(doingNow({ doing: 'Fetch photos', at: Date.now() }), 'Fetch photos');
  assert.match(doingNow({ doing: 'Fetch photos', at: Date.now() - 200_000 }), /^Fetch photos, 3:20 for this step$/);
});

test('sabha takes pictures of a page itself, and measures what is broken', { skip: !browser() && 'no browser here' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabha page '));
  try {
    fs.writeFileSync(path.join(dir, 'other.html'), '');
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><meta name="viewport" content="width=device-width"><body style="height:2000px"><img src="none.png"><div style="width:900px">wide</div><script>nothing()</script>');
    assert.equal(page(dir, new Set(['other.html', 'index.html', 'a.js'])), 'index.html');
    assert.equal(page(path.join(dir, 'none'), new Set()), undefined);
    const { files, facts } = await pictures(path.join(dir, 'index.html'), dir);
    assert.deepEqual(files, ['look-desktop-1.png', 'look-desktop-2.png', 'look-phone-1.png', 'look-phone-2.png']);
    for (const f of files) assert.ok(fs.statSync(path.join(dir, f)).size > 500);
    assert.match(facts.join('; '), /desktop: 20\d\d px long, 1 BROKEN IMAGES; phone: .*SCROLLS SIDEWAYS.*script errors: ReferenceError/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

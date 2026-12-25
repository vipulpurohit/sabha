import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionUsage, usageHistory } from '../src/usage.js';
import { usagePanel, wide } from '../src/view.js';

const events = [
  { agent: 'codex', verb: 'TURN', task: '1', ms: 1200, attempts: 2, tokens: { in: 10, cached: 100, out: 2 }, total: [900, 3000, 200] },
  { agent: 'gemini', verb: 'LOST', why: 'interrupted', ms: 300, unmetered: 'missing' },
  { verb: 'STEP', step: 'wait' },
  { verb: 'STEP', step: 'plan', goal: true },
  { agent: 'codex', verb: 'TURN', ms: 0, tokens: { in: 0, cached: 0, out: 0 } },
  { agent: 'gemini', verb: 'TURN', spansGap: true, tokens: { in: 7, cached: 10, out: 4 } },
  { agent: 'other', verb: 'LOST', why: 'error', reason: 'timeout', unmetered: 'partial', tokens: { in: 5, cached: 0, out: 3 } },
];

test('resume replays all requests, ignores cumulative baselines and counts each failed or retried run once', () => {
  const { all, members } = sessionUsage(events, ['new']);
  assert.deepEqual(all, { runs: 5, measured: 4, complete: 2, timed: 3, ms: 1500, input: 22, cached: 110, output: 9, total: 141 });
  assert.equal(members.get('new').runs, 0);
  assert.equal(members.get('codex').total, 112);
  assert.equal(members.get('gemini').runs, 2);
  assert.equal(members.get('other').complete, 0);
  assert.match(usageHistory(events.slice(0, 2)).join('\n'), /gemini  1 run · tokens unknown/);
  const history = usageHistory(events).join('\n');
  assert.match(history, /Session  5 runs · 141\* tokens/);
  assert.match(history, /3\. codex run 2 · done · 0ms · 0 tokens/);
  assert.match(history, /4\. gemini run 2 .*across runs/);
  assert.match(history, /timeout .*partial/);
  const filtered = usageHistory(events, 'codex').join('\n');
  assert.match(filtered, /#1 .*112 tokens .*2 calls/);
  assert.doesNotMatch(filtered, /gemini|other/);
  assert.match(usageHistory([])[0], /No runs/);
});

test('panel adapts to resized terminals, distinguishes missing usage from zero and restores all columns', () => {
  const usage = sessionUsage(events.slice(0, 2), ['idle']);
  for (const width of [80, 36, 26, 17, 5, 100]) {
    for (const height of [8, 2, 1, 0]) {
      const lines = usagePanel(usage, width, height);
      assert.ok(lines.length <= height && lines.every((l) => wide(l) <= width));
      if (height && width >= 26) assert.match(lines.join('\n'), /112\*/);
    }
  }
  const full = usagePanel(usage, 100, 8).join('\n');
  assert.match(full, /Agent time +In +Cached +Out/);
  assert.match(full, /gemini +1 +–/);
  assert.match(full, /idle +0 +0/);
  assert.match(usagePanel(usage, 60, 1)[0], /2 runs · 112\* tokens · agent time 1\.5s/);
});

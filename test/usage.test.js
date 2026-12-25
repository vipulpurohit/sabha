import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLIS, run } from '../src/agents.js';
import { insights } from '../src/report.js';
import { baseline, usage } from '../src/usage.js';

test('normalize provider usage including cache writes, reads and multiple Gemini models', () => {
  const [agy, gemini] = CLIS.gemini;
  const readings = [
    CLIS.claude[0].read({ type: 'result', usage: { input_tokens: 6, cache_creation_input_tokens: 4, cache_read_input_tokens: 20, output_tokens: 5 } }),
    CLIS.codex[0].read({ type: 'turn.completed', usage: { input_tokens: 30, cached_input_tokens: 20, output_tokens: 5 } }),
    agy.read({ event: 'result', result: { usage: { input_tokens: 10, cache_read_tokens: 20, output_tokens: 5 } } }),
    gemini.read({ stats: { models: { a: { tokens: { prompt: 25, cached: 20, candidates: 2, thoughts: 1 } }, b: { tokens: { prompt: 5, candidates: 2 } } } } }),
  ];
  for (const r of readings) assert.deepEqual(r.tokens, [10, 20, 5]);
  assert.equal(gemini.running, false);
  assert.equal(CLIS.claude[0].read({ type: 'result' }).tokens, undefined);
  assert.equal(gemini.read({ response: 'ok' }).tokens, undefined);
});

test('distinguish zero, cached-only and missing usage across retries and counter gaps', () => {
  const row = [10, 20, 5];
  const prev = { total: row };
  assert.deepEqual(usage([row], true, prev).tokens, { in: 0, cached: 0, out: 0 });
  assert.deepEqual(usage([[10, 40, 5]], true, prev).tokens, { in: 0, cached: 20, out: 0 });
  assert.deepEqual(usage([row, row], false).tokens, { in: 20, cached: 40, out: 10 });
  assert.deepEqual(usage([row, [20, 40, 10]], true, prev).tokens, { in: 10, cached: 20, out: 5 });
  for (const missing of [undefined, [1, 2], [NaN, 1, 1], [-1, 2, 3]]) {
    assert.equal(usage([missing], true).unmetered, 'missing');
    for (const result of [usage([row, missing], true), usage([missing, row], false)]) {
      assert.equal(result.unmetered, 'partial');
      assert.deepEqual(result.tokens, { in: 10, cached: 20, out: 5 });
    }
    assert.deepEqual(usage([row, missing], true).total, row);
    assert.equal(usage([missing, row], true).unmetered, undefined);
  }
  const gap = usage([row], true, {});
  assert.equal(gap.unmetered, 'no baseline');
  const reset = usage([[5, 30, 2]], true, gap);
  assert.equal(reset.unmetered, 'counter reset');
  assert.deepEqual(usage([[7, 31, 5]], true, reset).tokens, { in: 2, cached: 1, out: 3 });
});

test('partial output from a failed process is not a completed turn', async () => {
  const member = { plain: true, bin: process.execPath, args: () => ['-e', 'console.log("partial"); process.exitCode = 7'] };
  await assert.rejects(run(member, 'x', {}), { reason: 'exit', message: 'exit code 7' });
});

test('recover the last valid baseline but do not assign a gap to the next review', () => {
  const event = { agent: 'a', thread: 't', verb: 'TURN' };
  const history = [
    { ...event, ...usage([[10, 20, 5]], true) },
    { ...event, verb: 'LOST', ...usage([undefined], true) },
    { ...event, thread: 'other', total: [500, 500, 500] },
  ];
  const shared = usage([[30, 60, 10]], true, baseline(history, 'a', 't'));
  assert.equal(shared.spansGap, true);
  assert.deepEqual(shared.tokens, { in: 20, cached: 40, out: 5 });
  const review = usage([[130, 90, 12]], true, shared);
  assert.deepEqual(review.tokens, { in: 100, cached: 30, out: 2 });
  const result = insights([{ verb: 'TASK', task: '1', to: 'b' }, ...history.slice(0, 2),
    { ...event, task: '1', ...shared }, { ...event, task: '1', ...review }]);
  assert.equal(result.turns[2].what, 'Across turns');
  assert.match(result.problems.join(), /87%.*2 of 4 turns metered/);
});

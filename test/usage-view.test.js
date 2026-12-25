import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CLIS, readCodexLimits } from '../src/agents.js';
import { agentLimits, parseLimitError, sessionUsage, usageHistory } from '../src/usage.js';
import { limitColor, progressBar, shortOut, usagePanel, wide } from '../src/view.js';

const VIEW_URL = new URL('../src/view.js', import.meta.url).href;
const USAGE_URL = new URL('../src/usage.js', import.meta.url).href;
const HERE = path.dirname(fileURLToPath(import.meta.url));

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
  for (const width of [80, 40, 36, 26, 17, 5, 100]) {
    for (const height of [12, 8, 2, 1, 0]) {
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

test('limit colour thresholds change at exactly 70% and 90%', () => {
  assert.equal(limitColor(0), 114);
  assert.equal(limitColor(69), 114);
  assert.equal(limitColor(70), 179);
  assert.equal(limitColor(89), 179);
  assert.equal(limitColor(90), 203);
  assert.equal(limitColor(100), 203);
  assert.match(progressBar(69, 6), /69%/);
  assert.match(progressBar(100, 6), /█{6} 100%/);
  assert.match(progressBar(undefined, 6), /–/);
});

test('parse codex rollout rate_limits, claude rate_limit_event and LOST limit errors', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sabha-codex-'));
  try {
    const dayDir = path.join(tmp, 'sessions', '2026', '12', '25');
    fs.mkdirSync(dayDir, { recursive: true });
    const rollout = path.join(dayDir, 'rollout-2026-12-25T10-00-00-thread-abc.jsonl');
    fs.writeFileSync(rollout, [
      JSON.stringify({ type: 'other' }),
      JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 69.0, resets_at: 1798200000 }, secondary: { used_percent: 82.0, resets_at: 1798700000 }, rate_limit_reached_type: 'secondary' } } }),
      'not json',
    ].join('\n'));
    const codexLim = readCodexLimits('thread-abc', tmp, 1798193000000);
    assert.equal(codexLim.primary.percent, 69);
    assert.equal(codexLim.secondary.percent, 82);
    assert.equal(codexLim.primary.resetAt, 1798200000 * 1000);
    assert.equal(codexLim.reached, 'secondary');
    assert.equal(codexLim.status, 'limited');
    // Second call uses cached path even if file stays unchanged.
    assert.equal(readCodexLimits('thread-abc', tmp, 1798193000000).secondary.percent, 82);
    assert.equal(readCodexLimits('missing-id', tmp, 1798193000000), undefined);
    assert.equal(readCodexLimits('../escape', tmp, 1798193000000), undefined);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  const claudePrimary = CLIS.claude[0].read({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: 1798200000, rateLimitType: 'five_hour', utilization: 0.72 } });
  assert.equal(claudePrimary.limits.primary.percent, 72);
  assert.equal(claudePrimary.limits.primary.resetAt, 1798200000 * 1000);
  assert.equal(claudePrimary.limits.status, 'warning');
  const claudeOpusWeekly = CLIS.claude[0].read({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1798700000, rateLimitType: 'seven_day_opus', utilization: 0.88 } });
  assert.equal(claudeOpusWeekly.limits.primary, undefined);
  assert.equal(claudeOpusWeekly.limits.secondary.percent, 88);
  const claudeOverage = CLIS.claude[0].read({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1798700000, rateLimitType: 'overage', utilization: 0.5 } });
  assert.equal(claudeOverage.limits.primary, undefined);
  assert.equal(claudeOverage.limits.secondary, undefined);
  const claudeMissing = CLIS.claude[0].read({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: 1798200000000, rateLimitType: 'five_hour' } });
  assert.equal(claudeMissing.limits.primary, undefined);
  assert.equal(claudeMissing.limits.resetAt, 1798200000000);
  const claudeRejected = CLIS.claude[0].read({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1798200000, rateLimitType: 'seven_day', utilization: 1 } });
  assert.equal(claudeRejected.limits.secondary.percent, 100);
  assert.equal(claudeRejected.limits.status, 'limited');

  const rawErr = "You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 4:54 PM.";
  assert.deepEqual(parseLimitError(rawErr), { limited: true, until: '16:54' });
  assert.deepEqual(parseLimitError('quota exceeded, resets in 2h 15m'), { limited: true, until: 'in 2h 15m' });
  assert.equal(parseLimitError('connection timed out'), null);
  assert.equal(shortOut(`Codex is out for now: ${rawErr}`, 'Codex'), 'Codex: Usage limit reached. Next reset at 16:54.');
  assert.equal(shortOut(rawErr), 'Usage limit reached. Next reset at 16:54.');
  assert.equal(shortOut('network error', 'Codex'), 'network error');
  assert.equal(shortOut('Codex is out for now: quota exceeded, resets in 2h 15m', 'Codex'), 'Codex: Usage limit reached. Next reset in 2h 15m.');

  const now = 1798193000000;
  const limEvents = [
    { agent: 'codex', verb: 'LOST', why: 'error', error: rawErr, at: now, limits: { primary: { percent: 100, resetAt: 1798200000000 }, secondary: { percent: 45, resetAt: 1798700000000 }, resetAt: 1798200000000, status: 'limited' } },
    { agent: 'gemini', verb: 'TURN', tokens: { in: 1, cached: 0, out: 1 } },
  ];
  const lims = agentLimits(limEvents, ['codex', 'gemini'], now);
  assert.equal(lims.get('codex').status, 'limited');
  assert.equal(lims.get('codex').until, '16:54');
  assert.equal(lims.get('gemini').status, 'unknown');
  const cleared = agentLimits([...limEvents, { agent: 'codex', verb: 'TURN', tokens: { in: 1, cached: 0, out: 1 } }], ['codex'], now);
  assert.equal(cleared.get('codex').status, 'ok');
  assert.equal(cleared.get('codex').until, undefined);

  // Weekly limit uses secondary reset instead of primary reset.
  const weeklyHit = agentLimits([
    { agent: 'codex', verb: 'TURN', at: now, limits: { primary: { percent: 30, resetAt: 1798200000000 }, secondary: { percent: 100, resetAt: 1798700000000 }, reached: 'secondary', status: 'limited' } },
  ], ['codex'], now);
  assert.equal(weeklyHit.get('codex').resetAt, 1798700000000);
  const weeklyByPct = agentLimits([
    { agent: 'codex', verb: 'TURN', at: now, limits: { primary: { percent: 20, resetAt: 1798200000000 }, secondary: { percent: 100, resetAt: 1798700000000 }, status: 'limited' } },
  ], ['codex'], now);
  assert.equal(weeklyByPct.get('codex').resetAt, 1798700000000);

  // After reset passes, expired windows and limited status clear instead of staying stale.
  const expired = agentLimits([
    { agent: 'codex', verb: 'TURN', at: now, limits: { primary: { percent: 95, resetAt: 1798200000000 }, secondary: { percent: 45, resetAt: 1798700000000 }, status: 'limited' } },
  ], ['codex'], 1798200000001);
  assert.equal(expired.get('codex').primary, undefined);
  assert.equal(expired.get('codex').secondary.percent, 45);
  assert.equal(expired.get('codex').status, 'unknown');
  assert.equal(expired.get('codex').until, undefined);
  assert.equal(expired.get('codex').resetAt, 1798700000000);

  const panel80 = usagePanel(sessionUsage(limEvents, ['codex', 'gemini'], now), 80, 12);
  assert.ok(panel80.every((l) => wide(l) <= 80));
  assert.match(panel80.join('\n'), /Limits +Limit +Weekly +Reset +Status/);
  assert.match(panel80.join('\n'), /limited until 16:54/);
  assert.match(panel80.join('\n'), /unknown/);
  const panel40 = usagePanel(sessionUsage(limEvents, ['codex', 'gemini'], now), 40, 12);
  assert.ok(panel40.every((l) => wide(l) <= 40));
  assert.ok(panel40.length <= 12);
});

test('usage panel omits ANSI codes when NO_COLOR is set or stdout is not a TTY', async () => {
  const script = `
    import { sessionUsage } from ${JSON.stringify(USAGE_URL)};
    import { progressBar, usagePanel } from ${JSON.stringify(VIEW_URL)};
    const u = sessionUsage([{ agent: 'codex', verb: 'TURN', tokens: { in: 1, cached: 0, out: 1 }, limits: { primary: { percent: 75 }, secondary: { percent: 95 }, status: 'ok' } }], ['codex']);
    console.log(JSON.stringify([progressBar(69), progressBar(70), progressBar(90), ...usagePanel(u, 80, 10)]));
  `;
  const runEnv = (extra) => new Promise((resolve, reject) => {
    execFile(process.execPath, ['--input-type=module', '-e', script], { cwd: HERE, env: { ...process.env, ...extra } }, (e, out) => (e ? reject(e) : resolve(out)));
  });
  const plainOut = JSON.parse(await runEnv({ NO_COLOR: '1', FORCE_COLOR: '1' })).join('\n');
  assert.doesNotMatch(plainOut, /\u001b\[/);
  const nonTtyOut = JSON.parse(await runEnv({ NO_COLOR: '', FORCE_COLOR: '' })).join('\n');
  assert.doesNotMatch(nonTtyOut, /\u001b\[/);
  const colorLines = JSON.parse(await runEnv({ NO_COLOR: '', FORCE_COLOR: '1' }));
  assert.match(colorLines[0], /\u001b\[38;5;114m/);
  assert.match(colorLines[1], /\u001b\[38;5;179m/);
  assert.match(colorLines[2], /\u001b\[38;5;203m/);
});

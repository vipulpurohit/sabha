import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CLIS, parseAgyUsage, readAgyLimits, readCodexLimits, readLatestCodexLimits } from '../src/agents.js';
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
  for (const width of [120, 80, 40, 36, 26, 17, 5, 100]) {
    for (const height of [12, 8, 2, 1, 0]) {
      const lines = usagePanel(usage, width, height);
      assert.ok(lines.length <= height && lines.every((l) => wide(l) <= width));
      if (height && width >= 26) assert.match(lines.join('\n'), /112\*/);
    }
  }
  const full = usagePanel(usage, 120, 8).join('\n');
  assert.match(full, /Agent time +In +Cached +Out +Limit +Weekly +Reset +Status/);
  assert.doesNotMatch(full, /^Limits\b/m, 'unified table has no separate Limits section');
  assert.match(full, /gemini +1 +–/);
  assert.match(full, /idle +0 +0/);
  assert.match(full, /no data/);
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
    assert.equal(readCodexLimits('missing-id', tmp, 1798193000000).secondary.percent, 82);
    assert.equal(readCodexLimits('missing-id', path.join(tmp, 'empty-home'), 1798193000000), undefined);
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

  // After reset passes, expired windows clear and limited status becomes "reset HH:MM · waiting".
  const expired = agentLimits([
    { agent: 'codex', verb: 'TURN', at: now, limits: { primary: { percent: 95, resetAt: 1798200000000 }, secondary: { percent: 45, resetAt: 1798700000000 }, status: 'limited' } },
  ], ['codex'], 1798200000001);
  assert.equal(expired.get('codex').primary, undefined);
  assert.equal(expired.get('codex').secondary.percent, 45);
  assert.equal(expired.get('codex').status, 'waiting');
  assert.ok(expired.get('codex').waitingUntil);
  assert.equal(expired.get('codex').resetAt, 1798700000000);
  const waitPanel = usagePanel(sessionUsage([], ['codex'], 1798200000001, new Map([['codex', { status: 'ok', observedAt: now, secondary: { percent: 45, resetAt: 1798700000000 } }]])), 120, 8, now + 2 * 3_600_000).join('\n');
  assert.match(waitPanel, /ok \(2h\)/);
  const waitingLine = usagePanel({ all: { runs: 1, measured: 1, complete: 1, timed: 0, ms: 0, input: 1, cached: 0, output: 1, total: 2 }, members: new Map([['codex', { runs: 1, measured: 1, complete: 1, timed: 0, ms: 0, input: 1, cached: 0, output: 1, total: 2 }]]), limits: expired }, 120, 8, 1798200000001).join('\n');
  assert.match(waitingLine, /reset \d{2}:\d{2} · waiting/);

  const panel120 = usagePanel(sessionUsage(limEvents, ['codex', 'gemini'], now), 120, 12, now);
  assert.ok(panel120.every((l) => wide(l) <= 120));
  assert.match(panel120.join('\n'), /Limit +Weekly +Reset +Status/);
  assert.doesNotMatch(panel120.join('\n'), /^Limits\b/m);
  assert.match(panel120.join('\n'), /limited until 16:54/);
  assert.match(panel120.join('\n'), /no data/);
  const panel80 = usagePanel(sessionUsage(limEvents, ['codex', 'gemini'], now), 80, 12, now);
  assert.ok(panel80.every((l) => wide(l) <= 80));
  assert.doesNotMatch(panel80.join('\n'), /\bCached\b/);
  const panel40 = usagePanel(sessionUsage(limEvents, ['codex', 'gemini'], now), 40, 12, now);
  assert.ok(panel40.every((l) => wide(l) <= 40));
  assert.match(panel40.join('\n'), /Tokens/);
  assert.match(panel40.join('\n'), /Status/);
});

test('parse real agy usage --json output, handle 1970 reset, disabled buckets, failing command and codex fallback cache', async () => {
  const realAgy = {
    conversation_id: '',
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.8740286827087402, reset_time: '2026-12-28T17:09:11Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.4961147904396057, reset_time: '2026-12-25T11:41:46Z' },
              { id: 'disabled-5h', window: '5h', disabled: true, remaining_fraction: 0, reset_time: '2026-12-25T12:00:00Z' },
            ],
          },
        ],
      },
    },
  };
  const parsed = parseAgyUsage(realAgy);
  assert.equal(Math.round(parsed.primary.percent), 50);
  assert.equal(Math.round(parsed.secondary.percent), 13);
  assert.equal(parsed.primary.resetAt, Date.parse('2026-12-25T11:41:46Z'));
  assert.equal(parsed.secondary.resetAt, Date.parse('2026-12-28T17:09:11Z'));
  assert.equal(parsed.status, 'ok');

  const epochZero = parseAgyUsage({ command: { data: { groups: [{ buckets: [{ id: 'gemini-5h', window: '5h', remaining_fraction: 0.25, reset_time: '1970-01-01T00:00:00Z' }] }] } } });
  assert.equal(Math.round(epochZero.primary.percent), 75);
  assert.equal(epochZero.primary.resetAt, undefined);

  assert.equal(await readAgyLimits('agy', 5000, (_b, _a, _o, cb) => cb(new Error('boom'), '')), undefined);
  assert.equal(typeof CLIS.gemini[0].pollLimits, 'function');
  assert.equal(CLIS.gemini[1].pollLimits, undefined, 'gemini-cli must not inherit agy pollLimits');

  const okPoll = await readAgyLimits('agy', 5000, (_b, _a, _o, cb) => cb(null, JSON.stringify(realAgy)));
  assert.equal(Math.round(okPoll.primary.percent), 50);

  // Codex fallback: newer rollout has null primary/secondary ("premium"); older rollout has real numbers.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sabha-codex-fb-'));
  try {
    const dayDir = path.join(tmp, 'sessions', '2026', '12', '25');
    fs.mkdirSync(dayDir, { recursive: true });
    const older = path.join(dayDir, 'rollout-2026-12-25T10-00-00-old.jsonl');
    const newer = path.join(dayDir, 'rollout-2026-12-25T11-00-00-new.jsonl');
    fs.writeFileSync(older, JSON.stringify({ timestamp: '2026-12-25T10:10:40.118Z', payload: { rate_limits: { limit_id: 'codex', primary: { used_percent: 100, resets_at: 1798197868 }, secondary: { used_percent: 96, resets_at: 1798387561 }, rate_limit_reached_type: null } } }) + '\n');
    fs.writeFileSync(newer, JSON.stringify({ timestamp: '2026-12-25T10:33:25.740Z', payload: { rate_limits: { limit_id: 'premium', primary: null, secondary: null, rate_limit_reached_type: null } } }) + '\n');
    const t = Date.now() / 1000;
    fs.utimesSync(older, t - 60, t - 60);
    fs.utimesSync(newer, t, t);
    const hit1 = readLatestCodexLimits(tmp);
    assert.equal(hit1.primary.percent, 100);
    assert.equal(hit1.secondary.percent, 96);
    assert.equal(hit1.status, 'limited', '100% window marks limited even when rate_limit_reached_type is null');
    assert.equal(hit1.resetAt, 1798197868 * 1000);
    // Repeated read with unchanged mtime returns cached reading.
    assert.equal(readLatestCodexLimits(tmp).primary.percent, 100);
    // Update older file with new mtime and content -> cache refreshes.
    fs.writeFileSync(older, JSON.stringify({ timestamp: '2026-12-25T10:20:00.000Z', payload: { rate_limits: { limit_id: 'codex', primary: { used_percent: 42, resets_at: 1798197868 }, secondary: { used_percent: 55, resets_at: 1798387561 }, rate_limit_reached_type: null } } }) + '\n');
    fs.utimesSync(older, t - 30, t - 30);
    const hit2 = readLatestCodexLimits(tmp);
    assert.equal(hit2.primary.percent, 42);
    assert.equal(hit2.status, 'ok');
    // Older date folder is never returned when newer date folder already has a real reading.
    const oldMonth = path.join(tmp, 'sessions', '2026', '11', '01');
    fs.mkdirSync(oldMonth, { recursive: true });
    fs.writeFileSync(path.join(oldMonth, 'rollout-2026-11-01T00-00-00-ancient.jsonl'), JSON.stringify({ payload: { rate_limits: { limit_id: 'codex', primary: { used_percent: 1, resets_at: 1798197868 }, secondary: null } } }) + '\n');
    assert.equal(readLatestCodexLimits(tmp).primary.percent, 42);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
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

// How to talk to each AI CLI. The prompt always goes in on stdin, so its text never meets a shell.
// Nothing here says who is good at what: members say that themselves, and scores.js measures it.
import { spawn, spawnSync, execFile } from 'node:child_process';
import { add, valid } from './usage.js';
import { parseSearchRequests, runSearchRequests } from './search.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME } from './store.js';
import { KNOWN } from './models.js';

const WIN = process.platform === 'win32';
const COMMON = ['low', 'medium', 'high', 'xhigh', 'max'];
/** Every effort any tool offers, the least first. shortcut: an effort that is new since this version was built is not offered; the next build adds it */
export const LEVELS = [...new Set([...COMMON, ...Object.values(KNOWN).flat().flatMap((m) => m.levels)])];
/** The efforts a tool names. While building, scripts/models.js has to see new ones too. */
const ordered = (names = []) => [...LEVELS.filter((l) => names.includes(l)), ...names.filter((l) => !LEVELS.includes(l))];
const LOOK = 'Read,Glob,Grep,WebSearch,WebFetch';
const short = (s, n = 90) => ((s = String(s ?? '').replace(/\s+/g, ' ').trim()).length > n ? s.slice(0, n - 1) + '…' : s);
const file = (p) => (p ? path.basename(String(p)) : 'a file');

/** What a tool call looks like to the person, whatever the CLI names it. */
/** Whether a step waits for the internet. The clock for fetching runs only then. */
const fetches = (tool, input = {}) => /web|fetch|url|browser/i.test(tool) || /https?:\/\/(?!localhost|127\.|\[::1)|\b(curl|wget|download)/i.test(`${input.command ?? input.CommandLine ?? ''} ${input.description ?? ''}`);

function doing(tool, input = {}) {
  const t = tool.toLowerCase();
  const target = input.file_path ?? input.Path ?? input.path ?? input.AbsolutePath;
  if (/bash|command|shell/.test(t)) return input.description ? short(input.description) : `runs ${short(input.command ?? input.CommandLine)}`;
  if (/search_web|websearch|web_search/.test(t)) return `searches the web${input.query ? `: ${short(input.query)}` : ''}`;
  if (/fetch|url|browser/.test(t)) return `reads ${short(input.url ?? input.Url ?? 'a web page')}`;
  if (/write|edit|replace/.test(t)) return `edits ${file(target)}`;
  if (/read|view/.test(t)) return `reads ${file(target)}`;
  if (/glob|grep|find|search|list/.test(t)) return 'searches the project';
  return `uses ${tool}`;
}

const toMs = (n) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? (n < 1e12 ? n * 1000 : n) : undefined);
const toPct = (n) => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? (n > 0 && n <= 1 ? n * 100 : n <= 100 ? n : 100) : undefined);

/** What Codex says about its limits, in its files (used_percent) or when asked (usedPercent). Always percent: 1 is one percent, not all of it. */
export function codexLimits(rl) {
  const windows = {};
  for (const [key, w] of [['primary', rl.primary], ['secondary', rl.secondary]]) {
    const percent = w?.used_percent ?? w?.usedPercent;
    if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0) continue;
    const minutes = w.window_minutes ?? w.windowDurationMins;
    const resetAt = toMs(w.resets_at ?? w.resetsAt);
    windows[!minutes ? key : minutes > 1440 ? 'secondary' : 'primary'] = { percent: Math.min(100, percent), ...(resetAt ? { resetAt } : {}) }; // some plans have only a weekly one, and it comes first
  }
  const reached = rl.rate_limit_reached_type ?? rl.rateLimitReachedType;
  const limited = reached != null || Object.values(windows).some((w) => w.percent >= 100);
  if (!Object.keys(windows).length && !limited) return undefined;
  const { primary: p, secondary: w } = windows;
  const resetAt = limited && w?.percent >= 100 && !(p?.percent >= 100) && w.resetAt ? w.resetAt : p?.resetAt ?? w?.resetAt;
  return { ...windows, ...(resetAt ? { resetAt } : {}), ...(reached ? { reached } : {}), status: limited ? 'limited' : 'ok' };
}

/** Asks Codex itself how much is used, which costs no tokens. */
export function askCodexLimits(bin, timeout = 10_000) {
  return new Promise((resolve) => {
    const child = spawn(bin, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], shell: WIN && /\.(cmd|bat)$/i.test(bin), detached: !WIN, windowsHide: true });
    const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
    const end = (got) => { clearTimeout(timer); kill(child); resolve(got); };
    const timer = setTimeout(end, timeout);
    child.on('error', () => end());
    child.on('close', () => end());
    child.stdin.on('error', () => {});
    let rest = '';
    child.stdout.setEncoding('utf8').on('data', (d) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.id === 1) {
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read', params: null });
        } else if (m.id === 2) {
          const got = m.result?.rateLimits && codexLimits(m.result.rateLimits);
          end(got ? { ...got, observedAt: Date.now() } : undefined);
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'sabha', version: '1' } } });
  });
}

/** Reads the text of Claude's own /usage. The times in it are the local ones. */
export function parseClaudeUsage(text, now = Date.now()) {
  const window = (name) => {
    const [, percent, when] = new RegExp(`^${name}[^\\n]*?: (\\d+(?:\\.\\d+)?)% used(?:[^\\n]*?resets ([^(\\n]+))?`, 'm').exec(text) ?? [];
    if (percent === undefined) return undefined;
    const m = /^(?:(\w{3}) (\d+)(?:, (\d{4}))? at )?(\d+)(?::(\d\d))?(am|pm)/.exec(when?.trim() ?? '');
    if (!m) return { percent: Number(percent) };
    const at = new Date(now);
    const month = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[1]) / 3;
    if (m[1]) at.setFullYear(Number(m[3] ?? at.getFullYear()), month, Number(m[2]));
    at.setHours((m[4] % 12) + (m[6] === 'pm' ? 12 : 0), Number(m[5] ?? 0), 0, 0);
    if (at < now) m[1] ? at.setFullYear(at.getFullYear() + 1) : at.setDate(at.getDate() + 1);
    return { percent: Number(percent), resetAt: at.getTime() };
  };
  const primary = window('Current session'), secondary = window('Current week \\(all models\\)');
  if (!primary && !secondary) return undefined;
  const full = [secondary, primary].find((w) => w?.percent >= 100);
  const resetAt = (full ?? primary ?? secondary).resetAt;
  return { ...(primary ? { primary } : {}), ...(secondary ? { secondary } : {}), ...(resetAt ? { resetAt } : {}), observedAt: now, status: full ? 'limited' : 'ok' };
}

/** The models of Claude's own /model, which it gives to programs that start it. Costs no tokens: no message is sent. */
async function claudeModels(bin) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-chrome', '--strict-mcp-config', '--no-session-persistence', '--settings', '{"disableAllHooks":true}'];
  const ask = JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } });
  for (const line of (await output(bin, args, `${ask}\n`)).split('\n')) {
    try {
      const { models } = JSON.parse(line).response.response;
      if (models) return models;
    } catch { /* another line */ }
  }
  throw new Error('Claude did not list its models');
}

/** Asks Claude itself how much is used, which costs no tokens. */
export async function askClaudeLimits(bin) {
  try {
    const [a, b, c] = (await output(bin, ['--version'])).match(/\d+/g).map(Number);
    if (a < 2 || (a === 2 && (b < 1 || (b === 1 && c < 358)))) return undefined; // the oldest one tried: before some version it would send /usage to the model, which costs tokens
    const args = ['-p', '/usage', '--output-format', 'json', '--no-chrome', '--strict-mcp-config', '--no-session-persistence'];
    return parseClaudeUsage(JSON.parse(await output(bin, args)).result);
  } catch {
    return undefined;
  }
}

const codexRolloutCache = new Map();
const codexLatestCache = { home: null, bestPath: null, files: new Map(), result: undefined, checkedAt: 0 };

function parseCodexRolloutFile(filePath) {
  let text;
  try {
    const size = fs.statSync(filePath).size;
    const readSize = Math.min(size, 512 * 1024);
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(readSize);
      fs.readSync(fd, buf, 0, readSize, size - readSize);
      text = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return undefined;
  }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limits"')) continue;
    let obj;
    try {
      obj = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const rl = obj?.rate_limits ?? obj?.payload?.rate_limits;
    if (!rl || typeof rl !== 'object') continue;
    const found = codexLimits(rl);
    if (!found) continue;
    const ts = obj.timestamp ? Date.parse(obj.timestamp) : NaN;
    let observedAt;
    try {
      observedAt = Number.isFinite(ts) ? ts : fs.statSync(filePath).mtimeMs;
    } catch {
      observedAt = Number.isFinite(ts) ? ts : undefined;
    }
    return { ...found, ...(observedAt ? { observedAt } : {}) };
  }
  return undefined;
}

/** Read the newest non-null Codex rate_limits walking date folders newest first, cached by file mtime. */
export function readLatestCodexLimits(codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')) {
  const sessionsDir = path.join(codexHome, 'sessions');
  if (!fs.existsSync(sessionsDir)) return undefined;
  if (codexLatestCache.home !== codexHome) {
    codexLatestCache.home = codexHome;
    codexLatestCache.bestPath = null;
    codexLatestCache.files.clear();
    codexLatestCache.result = undefined;
  }
  const visit = (dir, depth) => {
    if (depth > 4) return undefined;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return undefined;
    }
    const files = [];
    const dirs = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) dirs.push(entry.name);
      else if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith('.jsonl')) {
        const full = path.join(dir, entry.name);
        try {
          const st = fs.statSync(full);
          files.push({ full, mtimeMs: st.mtimeMs, size: st.size });
        } catch { /* vanished */ }
      }
    }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const c of files) {
      const cached = codexLatestCache.files.get(c.full);
      let parsed;
      if (cached && cached.mtimeMs === c.mtimeMs && cached.size === c.size) parsed = cached.parsed;
      else {
        parsed = parseCodexRolloutFile(c.full);
        codexLatestCache.files.set(c.full, { mtimeMs: c.mtimeMs, size: c.size, parsed });
      }
      if (parsed) {
        codexLatestCache.bestPath = c.full;
        codexLatestCache.result = parsed;
        return parsed;
      }
    }
    dirs.sort((a, b) => b.localeCompare(a));
    for (const name of dirs) {
      const hit = visit(path.join(dir, name), depth + 1);
      if (hit) return hit;
    }
    return undefined;
  };
  return visit(sessionsDir, 0);
}

/** Parse `agy usage --json` output into normalized primary (5h) and secondary (weekly) quota bars. */
export function parseAgyUsage(raw) {
  let obj;
  try {
    obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return undefined;
  }
  const groups = obj?.command?.data?.groups;
  if (!Array.isArray(groups)) return undefined;
  let primary, secondary;
  const pick = (cur, next) => (!cur || next.percent > cur.percent ? next : cur);
  const parseReset = (iso) => {
    if (typeof iso !== 'string' || !iso || /^1970-01-01T00:00:00/.test(iso)) return undefined;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) && ms > 0 ? ms : undefined;
  };
  for (const group of groups) {
    const buckets = group?.buckets;
    if (!Array.isArray(buckets)) continue;
    for (const b of buckets) {
      if (!b || typeof b !== 'object' || b.disabled === true || b.enabled === false) continue;
      const frac = b.remaining_fraction;
      if (typeof frac !== 'number' || !Number.isFinite(frac) || frac < 0 || frac > 1) continue;
      const percent = Math.max(0, Math.min(100, 100 * (1 - frac)));
      const resetAt = parseReset(b.reset_time);
      const entry = { percent, ...(resetAt ? { resetAt } : {}) };
      const id = String(b.id ?? '');
      const win = String(b.window ?? '').toLowerCase();
      if (win === '5h' || /-5h$/i.test(id)) primary = pick(primary, entry);
      else if (win === 'weekly' || /-weekly$/i.test(id)) secondary = pick(secondary, entry);
    }
  }
  if (!primary && !secondary) return undefined;
  const limited = (primary?.percent ?? 0) >= 100 || (secondary?.percent ?? 0) >= 100;
  const resetAt = primary?.resetAt ?? secondary?.resetAt;
  return {
    ...(primary ? { primary } : {}),
    ...(secondary ? { secondary } : {}),
    ...(resetAt ? { resetAt } : {}),
    observedAt: Date.now(),
    status: limited ? 'limited' : 'ok',
  };
}

/** Poll `agy usage --json` asynchronously (timeout <= 10s). Returns undefined on any failure. */
export function readAgyLimits(bin = 'agy', timeout = 10_000, runExec = execFile) {
  return new Promise((resolve) => {
    try {
      runExec(bin, ['usage', '--json'], { timeout: Math.min(timeout, 10_000), maxBuffer: 1 << 20, shell: WIN && /\.(cmd|bat)$/i.test(bin), windowsHide: true }, (e, out) => {
        if (e) return resolve(undefined);
        resolve(parseAgyUsage(out));
      });
    } catch {
      resolve(undefined);
    }
  });
}

function findRolloutInDir(dir, suffix) {
  let match = null;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isFile() || !entry.name.endsWith(suffix)) continue;
    const full = path.join(dir, entry.name);
    try {
      const mtimeMs = fs.statSync(full).mtimeMs;
      if (!match || mtimeMs > match.mtimeMs) match = { full, mtimeMs };
    } catch { /* vanished */ }
  }
  return match;
}

/** Read the newest Codex rate_limits record from the thread rollout file, falling back to the latest non-null rollout. */
export function readCodexLimits(thread, codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), now = Date.now()) {
  if (!thread || !/^[\w-]+$/.test(thread)) return undefined;
  const sessionsDir = path.join(codexHome, 'sessions');
  if (!fs.existsSync(sessionsDir)) return undefined;
  const suffix = `-${thread}.jsonl`;
  let matchPath = codexRolloutCache.get(thread);
  if (matchPath && (!matchPath.startsWith(sessionsDir + path.sep) || !fs.existsSync(matchPath))) {
    codexRolloutCache.delete(thread);
    matchPath = undefined;
  }
  if (!matchPath) {
    // Check today, yesterday, and UTC-adjacent date folders first to avoid scanning months of history.
    let best = null;
    for (const offsetDays of [0, -1, 1]) {
      const d = new Date(now + offsetDays * 86_400_000);
      for (const [y, m, day] of [
        [d.getFullYear(), d.getMonth() + 1, d.getDate()],
        [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()],
      ]) {
        const dayDir = path.join(sessionsDir, String(y), String(m).padStart(2, '0'), String(day).padStart(2, '0'));
        const hit = findRolloutInDir(dayDir, suffix);
        if (hit && (!best || hit.mtimeMs > best.mtimeMs)) best = hit;
      }
      if (best) break;
    }
    if (!best) {
      const visit = (dir, depth) => {
        if (depth > 4) return;
        let entries;
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (entry.isSymbolicLink()) continue;
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) visit(full, depth + 1);
          else if (entry.isFile() && entry.name.endsWith(suffix)) {
            try {
              const mtimeMs = fs.statSync(full).mtimeMs;
              if (!best || mtimeMs > best.mtimeMs) best = { full, mtimeMs };
            } catch { /* vanished */ }
          }
        }
      };
      visit(sessionsDir, 0);
    }
    if (!best) return readLatestCodexLimits(codexHome);
    matchPath = best.full;
    codexRolloutCache.set(thread, matchPath);
  }
  return parseCodexRolloutFile(matchPath) ?? readLatestCodexLimits(codexHome);
}

const claude = {
  name: 'Claude', mark: '◆', color: 173, edit: true, bins: ['claude'], install: 'https://claude.com/claude-code',
  env: { BASH_DEFAULT_TIMEOUT_MS: '120000', BASH_MAX_TIMEOUT_MS: '180000', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },  // a slow command ends; else it goes on in the background, and Claude waits for it
  apart: true,                                                               // for editing it gets more tools, and its cache holds only for the same tools: editing has a conversation of its own
  args: ({ thread, edit, level, model, notes }) => ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-chrome', '--strict-mcp-config',
    '--permission-prompts', 'none', '--add-dir', notes,
    ...(edit ? ['--permission-mode', 'auto'] : ['--tools', LOOK, '--allowedTools', LOOK]),
    ...(level ? ['--effort', level] : []), ...(model ? ['--model', model] : []), ...(thread ? ['--resume', thread] : [])],
  read(e) {
    if (e.type === 'system' && e.subtype === 'init') return { thread: e.session_id, model: e.model };
    if (e.type === 'rate_limit_event' && e.rate_limit_info && typeof e.rate_limit_info === 'object') {
      const info = e.rate_limit_info;
      const pct = toPct(info.utilization);
      const resetAt = toMs(info.resetsAt);
      const t = info.rateLimitType;
      const kind = t === 'five_hour' ? 'primary' : typeof t === 'string' && t.startsWith('seven_day') ? 'secondary' : undefined;
      const status = info.status === 'rejected' ? 'limited' : info.status === 'allowed_warning' ? 'warning' : info.status === 'allowed' ? 'ok' : undefined;
      if (!kind && !status) return {};
      return {
        limits: {
          ...(kind && pct !== undefined ? { [kind]: { percent: pct, ...(resetAt ? { resetAt } : {}) } } : {}),
          ...(kind && resetAt ? { resetAt } : !kind && status === 'limited' && resetAt ? { resetAt } : {}),
          ...(status ? { status } : {}),
        },
      };
    }
    if (e.type === 'result') {
      const u = e.usage ?? {};
      return { ...(e.is_error ? { error: e.result ?? e.subtype } : { text: e.result }), denied: e.permission_denials?.length,
        tokens: e.usage && [u.input_tokens + (u.cache_creation_input_tokens ?? 0), u.cache_read_input_tokens ?? 0, u.output_tokens] };
    }
    if (e.tool_use_result?.type === 'create') return { made: [e.tool_use_result.filePath] };
    // only here a call tells how much it wrote in the end; the message itself has the count from its start
    if (e.type === 'stream_event') return e.event?.type === 'message_delta' && !e.parent_tool_use_id && e.event.usage ? { wrote: e.event.usage.output_tokens } : {};
    const parts = Array.isArray(e.message?.content) ? e.message.content : [];
    if (e.type === 'user') return { ends: parts.filter((c) => c.type === 'tool_result').map((c) => c.tool_use_id) };
    const uses = e.type === 'assistant' ? parts.filter((c) => c.type === 'tool_use') : [];
    const u = e.type === 'assistant' && e.message.usage;
    const call = u ? { call: { id: e.message.id, main: !e.parent_tool_use_id, row: [(u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.cache_read_input_tokens ?? 0, u.output_tokens ?? 0] } } : {};
    return !uses.length ? call : { ...call, doing: doing(uses.at(-1).name, uses.at(-1).input), begins: uses.map((u) => ({ id: u.id, fetches: fetches(u.name, u.input) })) };
  },
  pollLimits: askClaudeLimits,
  models: async (bin) => (await claudeModels(bin)).filter((m) => m.value !== 'default')
    .map((m) => ({ id: m.value, name: m.displayName, about: m.description, levels: ordered(m.supportedEffortLevels), ...(m.overflow ? { old: true } : {}) })),
  async own(bin) {
    let set = {};
    try {
      set = JSON.parse(fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json'), 'utf8'));
    } catch { /* no settings */ }
    const list = await claudeModels(bin);
    const id = set.model ?? list.find((m) => m.value === 'default')?.resolvedModel;
    return { model: list.find((m) => m.value !== 'default' && [m.value, m.resolvedModel].includes(id))?.value ?? id, level: set.effortLevel };
  },
};

const codex = {
  name: 'Codex', mark: '●', color: 71, edit: true, running: true, install: 'npm install -g @openai/codex',
  bins: ['codex', '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'],
  // The user's config file is left out because its MCP servers would run outside the sandbox; its model and effort are passed on.
  // shortcut: a custom model_provider in that file is left out too; add it as a member of your own (see docs/guide.md) if you use one
  args: ({ thread, edit, level, model }) => ['exec', ...(thread ? ['resume'] : []), '--json', '--skip-git-repo-check', '--ignore-user-config',
    '--web-search', edit ? 'cached' : 'live', '-c', `sandbox_mode=${edit ? 'workspace-write' : 'read-only'}`, '-c', 'approval_policy=never',
    ...(level ? ['--effort', level] : []), ...(model ? ['--model', model] : []), ...(thread ? [thread] : []), '-'],
  read(e) {
    if (e.type === 'thread.started') return { thread: e.thread_id };
    if (e.type === 'turn.failed' || e.type === 'error') return { error: e.error?.message ?? e.message ?? JSON.stringify(e) };
    if (e.type === 'item.completed' && e.item.type === 'agent_message') return { text: e.item.text };
    if (e.type === 'turn.completed' && e.usage) return { tokens: [e.usage.input_tokens - (e.usage.cached_input_tokens ?? 0), e.usage.cached_input_tokens ?? 0, e.usage.output_tokens] };
    if (e.type === 'item.completed' && e.item.type === 'file_change') return { ends: [e.item.id], made: e.item.changes?.filter((c) => c.kind === 'add').map((c) => c.path) };
    if (e.type === 'item.completed' && e.item.type === 'web_search') return { ends: [e.item.id], doing: doing('web_search', e.item) }; // only now it says what it looked for
    if (e.type === 'item.completed') return { ends: [e.item.id] };
    if (e.type !== 'item.started') return {};
    if (e.item.type === 'command_execution') return { doing: `runs ${short(e.item.command.replace(/^\S*sh -lc ['"]?/, ''))}`, begins: [{ id: e.item.id, fetches: fetches('', e.item) }] };
    if (e.item.type === 'web_search') return { doing: doing('web_search', e.item), begins: [{ id: e.item.id, fetches: true }] };
    return e.item.type === 'file_change' ? { doing: `edits ${file(e.item.changes?.[0]?.path)}` } : {};
  },
  defaults() {
    const toml = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml');
    const top = fs.existsSync(toml) ? fs.readFileSync(toml, 'utf8').split(/^\[/m)[0] : '';
    const get = (key) => new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm').exec(top)?.[1];
    return { model: get('model'), level: get('model_reasoning_effort') };
  },
  models: async (bin) => JSON.parse(await output(bin, ['debug', 'models'])).models.filter((m) => m.visibility === 'list')
    .map((m) => ({ id: m.slug, about: m.description, levels: ordered(m.supported_reasoning_levels?.map((x) => x.effort)) })),
  own: async () => codex.defaults(),
  readLimits: (thread) => readCodexLimits(thread),
  pollLimits: askCodexLimits,
};

const READ_ONLY = ['write_file(*)', 'command(*)', 'run_command(*)'];                // its --sandbox alone still lets it write files
export const antigravityRules = (edit) => ({ permissions: { deny: ['mcp(*)', ...(edit ? [] : READ_ONLY)] } });
const antigravity = {
  name: 'Gemini', mark: '▲', color: 141, edit: true, running: true, noSearch: true, bins: ['agy'], install: 'https://antigravity.google',
  args({ thread, edit, level, model, notes }) {
    const rules = path.join(HOME, `gemini-${edit ? 'edit' : 'read-only'}.json`);
    // It shares the MCP servers of the Gemini app, sabha's own among them, with which a member could approve a plan
    fs.mkdirSync(path.dirname(rules), { recursive: true });                // sabha may never have run here
    fs.writeFileSync(rules, JSON.stringify(antigravityRules(edit)));
    // Its model names end in a level (gemini-helium-high), and it refuses such a name together with another --effort
    const base = model?.replace(new RegExp(`-(${LEVELS.join('|')})$`), '');
    const has = LEVELS.filter((l) => KNOWN.gemini.some((m) => m.levels.includes(l)));  // --effort takes max too, but none of its models does
    const effort = level && has.length ? nearest(has, level) : level;
    const pick = !model ? (effort ? ['--effort', effort] : []) : ['--model', effort && base !== model ? `${base}-${effort}` : model];
    return ['--print', '', '--input-format', 'stream-json', '--output-format', 'stream-json', '--sandbox', '--add-dir', notes, '--settings', rules,
      '--mode', edit ? 'auto' : 'plan', ...pick, ...(thread ? ['--conversation', thread] : [])];
  },
  input: (prompt) => JSON.stringify({ event: 'user', message: { role: 'user', content: prompt } }) + '\n',
  read(e) {
    if (e.event === 'init') return { thread: e.conversation_id };
    if (e.event === 'result') {
      const { status, response, error, denied_actions: denied, usage: u } = e.result;
      const cost = { denied: denied?.length, tokens: u && [u.input_tokens, u.cache_read_tokens ?? 0, u.output_tokens] };
      if (status === 'SUCCESS' && response) return { ...cost, text: response };
      return { ...cost, error: error || 'it gave no answer', refused: denied?.map((d) => d.display_name ?? d.action).join(', ') };
    }
    const s = e.step_update;
    if (!s?.tool_name) return {};
    const id = `${s.step_index ?? ''} ${s.tool_name}`;
    if (s.state === 'ACTIVE') return { doing: doing(s.tool_name, s.tool_info?.parameters), begins: [{ id, fetches: fetches(s.tool_name, s.tool_info?.parameters) }] };
    return { ends: [id], ...(s.tool_name === 'write_file' && s.state === 'DONE' ? { made: [s.tool_info?.parameters?.Path] } : {}) };
  },
  async models(bin) {                                                        // one name for each level: gemini-helium-high, gemini-helium-low
    const found = new Map();
    for (const line of (await output(bin, ['models'])).split('\n')) {
      const [, id, level] = new RegExp(`^([\\w.-]+?)(?:-(${LEVELS.join('|')}))?$`).exec(line.split('\t')[0].trim()) ?? [];
      if (!id) continue;
      if (!found.has(id)) found.set(id, { id, levels: [], inName: !!level });
      if (level) found.get(id).levels.push(level);
    }
    return [...found.values()].map((m) => ({ ...m, levels: LEVELS.filter((l) => m.levels.includes(l)) }));
  },
  // Its list does not say which one it uses itself, but its refusal of an effort does. Without a message nothing is sent to the model.
  own: (bin) => new Promise((resolve) => {
    execFile(bin, ['--print', '', '--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'plan', '--effort', 'max'], { timeout: 15_000, shell: WIN && /\.(cmd|bat)$/i.test(bin), windowsHide: true },
      (e, out) => resolve({ model: /([\w.-]+) has no \\?"max\\?" effort/.exec(out)?.[1] })).stdin?.end();
  }),
  pollLimits: (bin) => readAgyLimits(bin),
};

// Written from its documentation, not yet tried against a real one: it prints one JSON object at the end, so no live activity.
const geminiCli = {
  ...antigravity, running: false, effort: false, noSearch: false, own: undefined, pollLimits: undefined, bins: ['gemini'], install: 'npm install -g @google/gemini-cli', input: undefined, whole: true,
  args: ({ thread, edit, model }) => ['--output-format', 'json', '--approval-mode', edit ? 'auto_edit' : 'plan',
    ...(model ? ['--model', model] : []), ...(thread ? ['--resume', thread] : [])],
  read(e) {
    const rows = Object.values(e.stats?.models ?? {}).map(({ tokens: t }) =>
      t && [t.prompt - (t.cached ?? 0), t.cached ?? 0, t.candidates + (t.thoughts ?? 0)]);
    return { thread: e.session_id, tokens: rows.length && rows.every(valid) ? add(rows) : undefined,
      denied: e.stats?.tools?.totalDecisions?.reject,
      ...(e.error ? { error: e.error.message ?? JSON.stringify(e.error) } : { text: e.response }) };
  },
  models: async () => ['pro', 'flash', 'flash-lite'].map((id) => ({ id, levels: [] })),
};

export const CLIS = { claude: [claude], codex: [codex], gemini: [antigravity, geminiCli] };

// Written from their documentation, never tried against a real one: they take part only when the person says so, and change no files.
const MORE = {
  qwen: () => ({ ...customAgent('qwen', { name: 'Qwen', mark: '◇', color: 99, format: 'jsonl', cmd: ['qwen', '--output-format', 'stream-json', '--approval-mode', 'plan'], modelArgs: ['--model', '{model}'], resumeArgs: ['--resume', '{thread}'] }),
    read: (e) => (e.type === 'result' ? { thread: e.session_id, ...(e.is_error ? { error: e.result || e.terminal_reason || 'it gave no answer' } : { text: e.result }) } : {}) }),
  copilot: () => customAgent('copilot', { name: 'Copilot', mark: '▣', color: 110, cmd: ['copilot', '-s', '--no-ask-user', '--deny-tool=shell', '--deny-tool=write'], modelArgs: ['--model', '{model}'] }),
};
/** AI tools sabha can only name: their documentation does not say enough to run them safely. */
const OTHERS = { opencode: 'OpenCode', 'cursor-agent': 'Cursor', droid: 'Droid', crush: 'Crush', kimi: 'Kimi', aider: 'Aider', auggie: 'Auggie', 'kiro-cli': 'Kiro', ollama: 'Ollama' };

/** One level for every tool: which size of model, and how much it thinks. */
export const POWERS = { low: ['small', 'low'], mid: ['usual', 'medium'], high: ['usual', 'high'], xhigh: ['large', 'xhigh'] };
/** own: each tool as it is set; auto: by how hard the task is; else the same level for all. */
export const ALL_LEVELS = ['own', 'auto', ...Object.keys(POWERS)];
// shortcut: goes by the words in each tool's own list of models, and leaves the model alone where it says nothing (Gemini); use a size once the tools tell one
const SAYS = { small: [/fastest/i, /easier|simple|affordable/i], usual: [/most work|everyday/i], large: [/largest|most capable|toughest/i] };  // the plainest words first
/** The highest effort of a list that is not above the one asked for. */
export const nearest = (list, level) => list.findLast((l) => LEVELS.indexOf(l) <= LEVELS.indexOf(level)) ?? list[0];

/** What a level means for one tool, from its list of models. */
export function atLevel(power, models = []) {
  const [size, effort] = POWERS[power];
  const now = models.filter((m) => m.about && !m.old && !/previous|legacy/i.test(m.about));
  const like = (s) => SAYS[s].map((r) => now.find((m) => r.test(m.about))).find(Boolean);
  const model = like(size) ?? like('usual');
  const known = model?.levels ?? LEVELS.filter((l) => !models.length || models.some((m) => m.levels.includes(l)));
  return { model: model?.id, level: nearest(known, effort) };
}
const SPARE = [['■', 75], ['★', 179], ['✚', 168], ['◈', 80], ['▼', 107], ['◉', 209]];

function isExecutable(p) {
  try {
    if (!fs.statSync(p).isFile()) return false;
    if (!WIN) fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function which(bin) {
  if (path.isAbsolute(bin)) return isExecutable(bin) ? bin : null;
  const ends = WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const end of ends) {
      const p = path.join(d, bin + end);
      if (d && isExecutable(p)) return p;
    }
  }
  return null;
}

function missingReason(cmd) {
  if (path.isAbsolute(cmd) && fs.existsSync(cmd)) return `command "${cmd}" is not an executable file`;
  return `command "${cmd}" was not found`;
}

const RESERVED_IDS = new Set(['you', 'all', 'sabha', 'guest']);
const PROTECTED_ENV = new Set(['SABHA_MEMBER', 'SABHA_IN', 'SABHA_RUNNER']);
const FORMATS = new Set(['plain', 'json', 'jsonl']);
const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

function readPath(obj, dot) {
  if (typeof dot !== 'string' || !dot) return undefined;
  let cur = obj;
  for (const part of dot.split('.')) {
    if (cur == null || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function fillArgs(list, vars) {
  return list.map((arg) => arg.replace(/\{(model|level|cwd|notes|thread|mode)\}/g, (_, k) => String(vars[k] ?? '')));
}

function matchEvent(event, match) {
  if (!match) return true;
  return Object.entries(match).every(([k, want]) => readPath(event, k) === want);
}

function extractTokens(event, spec) {
  if (!spec) return undefined;
  const fresh = readPath(event, spec.in);
  const out = readPath(event, spec.out);
  const cached = spec.cached ? readPath(event, spec.cached) : 0;
  if (![fresh, cached, out].every((n) => Number.isSafeInteger(n) && n >= 0)) return undefined;
  const uncached = spec.inIncludesCached ? fresh - cached : fresh;
  return uncached >= 0 ? [uncached, cached, out] : undefined;
}

/** Validate and compile one user-defined agent entry from config.json. Throws with an actionable message if invalid. */
export function customAgent(id, own) {
  if (!/^[a-z][\w-]*$/.test(id)) throw new Error(`invalid agent id "${id}" (use lowercase letters, digits, _ or -)`);
  if (RESERVED_IDS.has(id) || Object.hasOwn(CLIS, id)) throw new Error(`agent id "${id}" is reserved`);
  if (!own || typeof own !== 'object' || Array.isArray(own)) throw new Error(`agent "${id}" must be an object`);
  if (!Array.isArray(own.cmd) || !own.cmd.length || !own.cmd.every((s) => typeof s === 'string' && s.length)) throw new Error(`agent "${id}": cmd must be a non-empty array of strings`);
  if (own.edit !== undefined && typeof own.edit !== 'boolean') throw new Error(`agent "${id}": edit must be a boolean (true or false)`);
  const format = own.format ?? 'plain';
  if (!FORMATS.has(format)) throw new Error(`agent "${id}": format must be plain, json or jsonl`);
  if (own.running !== undefined && typeof own.running !== 'boolean') throw new Error(`agent "${id}": running must be a boolean`);
  if (own.search !== undefined && typeof own.search !== 'boolean') throw new Error(`agent "${id}": search must be a boolean`);
  for (const key of ['readOnlyArgs', 'editArgs', 'modelArgs', 'levelArgs', 'resumeArgs']) {
    if (own[key] !== undefined && !isStrings(own[key])) throw new Error(`agent "${id}": ${key} must be an array of strings`);
  }
  if (own.env !== undefined) {
    if (!own.env || typeof own.env !== 'object' || Array.isArray(own.env)) throw new Error(`agent "${id}": env must be an object of strings`);
    for (const [k, v] of Object.entries(own.env)) {
      if (PROTECTED_ENV.has(k)) throw new Error(`agent "${id}": env cannot override ${k}`);
      if (typeof v !== 'string') throw new Error(`agent "${id}": env.${k} must be a string`);
    }
  }
  if (own.defaults !== undefined) {
    if (!own.defaults || typeof own.defaults !== 'object' || Array.isArray(own.defaults)) throw new Error(`agent "${id}": defaults must be an object`);
    if (own.defaults.model !== undefined && typeof own.defaults.model !== 'string') throw new Error(`agent "${id}": defaults.model must be a string`);
    if (own.defaults.level !== undefined && !LEVELS.includes(own.defaults.level)) throw new Error(`agent "${id}": defaults.level must be one of ${LEVELS.join(', ')}`);
  }
  if (own.models !== undefined && !isStrings(own.models)) throw new Error(`agent "${id}": models must be an array of strings`);
  if (own.extract !== undefined) {
    if (format === 'plain') throw new Error(`agent "${id}": extract requires format json or jsonl`);
    if (!own.extract || typeof own.extract !== 'object' || Array.isArray(own.extract)) throw new Error(`agent "${id}": extract must be an object`);
    for (const key of ['text', 'thread', 'model', 'error', 'denied', 'made']) {
      if (own.extract[key] !== undefined && typeof own.extract[key] !== 'string') throw new Error(`agent "${id}": extract.${key} must be a string path`);
    }
    if (own.extract.textMode !== undefined && !['replace', 'append'].includes(own.extract.textMode)) {
      throw new Error(`agent "${id}": extract.textMode must be "replace" or "append"`);
    }
    if (own.extract.thread !== undefined && !own.resumeArgs?.length) {
      throw new Error(`agent "${id}": extract.thread requires resumeArgs`);
    }
    if (own.extract.match !== undefined && (!own.extract.match || typeof own.extract.match !== 'object' || Array.isArray(own.extract.match))) {
      throw new Error(`agent "${id}": extract.match must be an object`);
    }
    if (own.extract.tokens !== undefined) {
      const t = own.extract.tokens;
      if (!t || typeof t !== 'object' || typeof t.in !== 'string' || typeof t.out !== 'string' || (t.cached !== undefined && typeof t.cached !== 'string')) {
        throw new Error(`agent "${id}": extract.tokens requires string paths "in" and "out" (optional "cached" and boolean "inIncludesCached")`);
      }
      if (t.inIncludesCached !== undefined && typeof t.inIncludesCached !== 'boolean') throw new Error(`agent "${id}": extract.tokens.inIncludesCached must be a boolean`);
    }
  }
  const ex = own.extract ?? {};
  const canResume = Boolean(own.resumeArgs?.length);
  const textMode = ex.textMode ?? 'replace';
  const list = own.models ? [...own.models] : [];
  const defaults = own.defaults ? () => ({ model: own.defaults.model, level: own.defaults.level }) : undefined;
  return {
    name: typeof own.name === 'string' && own.name ? own.name : id[0].toUpperCase() + id.slice(1),
    mark: typeof own.mark === 'string' && own.mark ? own.mark : undefined,
    color: Number.isInteger(own.color) && own.color >= 0 && own.color <= 255 ? own.color : undefined,
    cli: id, custom: true, effort: !!own.levelArgs?.length, edit: own.edit === true, running: own.running === true, noSearch: own.search !== true, textMode,
    plain: format === 'plain', whole: format === 'json', env: own.env ? { ...own.env } : undefined,
    args: ({ thread, edit, level, model, cwd, notes }) => {
      const vars = { model, level, cwd, notes, thread, mode: edit ? 'edit' : 'read-only' };
      return [
        ...fillArgs(own.cmd.slice(1), vars),
        ...(edit ? fillArgs(own.editArgs ?? [], vars) : fillArgs(own.readOnlyArgs ?? [], vars)),
        ...(model ? fillArgs(own.modelArgs ?? [], vars) : []),
        ...(level ? fillArgs(own.levelArgs ?? [], vars) : []),
        ...(thread ? fillArgs(own.resumeArgs ?? [], vars) : []),
      ];
    },
    read: format === 'plain' ? () => ({}) : (e) => {
      if (!e || typeof e !== 'object' || !matchEvent(e, ex.match)) return {};
      const text = readPath(e, ex.text ?? 'text');
      const thread = readPath(e, ex.thread ?? 'thread');
      const model = readPath(e, ex.model ?? 'model');
      const error = readPath(e, ex.error ?? 'error');
      const denied = readPath(e, ex.denied);
      const made = readPath(e, ex.made);
      const tokens = extractTokens(e, ex.tokens);
      return {
        ...(typeof text === 'string' ? { text } : {}),
        ...(canResume && typeof thread === 'string' && thread ? { thread } : {}),
        ...(typeof model === 'string' && model ? { model } : {}),
        ...(error ? { error: typeof error === 'string' ? error : error.message ?? JSON.stringify(error) } : {}),
        ...(Number.isSafeInteger(denied) && denied >= 0 ? { denied } : {}),
        ...(Array.isArray(made) ? { made: made.filter((f) => typeof f === 'string') } : {}),
        ...(tokens ? { tokens } : {}),
      };
    },
    ...(defaults ? { defaults } : {}),
    models: async () => list.map((id) => ({ id, levels: own.levelArgs ? COMMON : [] })),
  };
}

/** Inspect built-in and configured agents, reporting skipped custom entries with clear reasons. */
export function inspectAgents(config = { agents: {} }) {
  const found = {};
  const skipped = [];
  for (const [id, defs] of Object.entries(CLIS)) {
    const hit = defs.flatMap((def) => def.bins.map((b) => [def, which(b)])).find(([, bin]) => bin);
    if (hit) found[id] = { ...hit[0], cli: id, bin: hit[1] };
  }
  for (const [id, make] of Object.entries(MORE)) {
    const bin = !config.agents?.[id] && which(id);
    if (bin) found[id] = { ...make(), bin, untried: true };
  }
  for (const [id, own] of Object.entries(config.agents ?? {})) {
    let spec;
    try {
      spec = customAgent(id, own);
    } catch (e) {
      skipped.push({ id, reason: e.message });
      continue;
    }
    const bin = which(own.cmd[0]);
    if (!bin) {
      skipped.push({ id, reason: missingReason(own.cmd[0]) });
      continue;
    }
    found[id] = { ...spec, bin };
  }
  return { found, skipped };
}

/** Who takes part when nobody was named: everybody but the tools sabha was never tried with. */
export const usual = (clis) => Object.keys(clis).filter((c, _, all) => !clis[c].untried || all.every((x) => clis[x].untried));

/** The names of AI tools that are here but not connected. */
export function unconnected(config = {}) {
  const own = Object.values(config.agents ?? {}).map((a) => a?.cmd?.[0]);
  return Object.keys(OTHERS).filter((bin) => !own.includes(bin) && which(bin)).map((bin) => OTHERS[bin]);
}

/** Every CLI that can take part: the known ones found on this machine and the user's own from the config. */
export function available(config) {
  return inspectAgents(config).found;
}

export function missing(found) {
  return Object.entries(CLIS).filter(([id]) => !found[id]).map(([id, defs]) => ({ id, name: defs[0].name, install: defs[0].install }));
}

/** `claude/opus@high` → the CLI, the model and the level. A level or model left out is the CLI's own setting. */
export function parseMember(spec, clis) {
  const m = /^([\w-]+?)(?:\/([\w.:/[\]-]+?))?(?:@(\w+))?$/.exec(spec.trim().toLowerCase());
  if (!m) throw new Error(`"${spec}" is not a member. Write cli, cli/model or cli/model@level, such as claude/opus@high`);
  if (!clis[m[1]]) throw new Error(`"${m[1]}" is not on this computer. Here: ${Object.keys(clis).join(', ') || 'none'}`);
  if (m[3] && !LEVELS.includes(m[3])) throw new Error(`"${m[3]}" is not a level. Levels: ${LEVELS.join(', ')}`);
  return { cli: m[1], model: m[2], level: m[3] };
}

/** The team from a list like "claude/opus@high,claude/sonnet,codex"; everybody usual when the list is empty. `power` has the model and effort of each tool for those without their own. */
export function team(list, clis, power = {}) {
  const specs = list ? list.split(',').filter((s) => s.trim()) : usual(clis);
  const members = new Map();
  const spare = [...SPARE];
  for (const spec of specs) {
    const chosen = parseMember(spec, clis);
    const def = clis[chosen.cli];
    let id = chosen.cli;
    for (let k = 2; members.has(id); k++) id = `${chosen.cli}-${k}`;
    const [mark, color] = id === chosen.cli && def.mark ? [def.mark, def.color] : spare.shift() ?? ['○', 250];
    const free = !chosen.model && !chosen.level;
    const own = { ...def.defaults?.(), ...(free ? power[chosen.cli] : {}) };
    members.set(id, { ...def, ...chosen, free, id, name: id === chosen.cli ? def.name : `${def.name} ${id.split('-').at(-1)}`, mark, color,
      model: chosen.model ?? own.model, level: chosen.level ?? own.level });
  }
  return members;
}

const output = (bin, args, input) => new Promise((resolve, reject) => {
  const child = execFile(bin, args, { timeout: 10_000, maxBuffer: 1 << 26, shell: WIN && /\.(cmd|bat)$/i.test(bin), windowsHide: true }, (e, out) => (e ? reject(e) : resolve(out)));
  child.stdin?.end(input);                                                  // Claude waits a while for more input otherwise
});

function kill(child) {
  if (WIN) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else {
    try {
      process.kill(-child.pid, 'SIGTERM');
      setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }, 3000).unref();
    } catch { /* already gone */ }
  }
}

// Nobody may hold up the others: sabha itself times each step and all fetching of a turn, as the tools' own limits count only one command
export const STEP_LIMIT = 4 * 60_000;
export const FETCH_LIMIT = 3 * 60_000;
const AGAIN = 60_000;                                                        // for fetching, after it was told to stop
const MAX_SLOW = 3;

const MAX_SEARCH_ROUNDS = 4;
const MAX_SEARCH_HISTORY = 12_000;

function formatHistory(history) {
  let out = '';
  let omitted = false;
  for (let i = history.length - 1; i >= 0; i--) {
    const piece = history[i];
    if (out && piece.length + out.length + 2 > MAX_SEARCH_HISTORY) {
      omitted = true;
      break;
    }
    const next = out ? `${piece}\n\n${out}` : piece;
    if (next.length > MAX_SEARCH_HISTORY) {
      out = next.slice(-MAX_SEARCH_HISTORY);
      omitted = true;
      break;
    }
    out = next;
  }
  return omitted ? `… (earlier search results omitted)\n\n${out}` : out;
}

/** One turn of one member. Resolves to {text, thread, model}; rejects with a reason the person can read. `spent` adds up what it cost, also when it fails. */
export async function run(member, prompt, options) {
  let searches = 0;
  let original = prompt;
  const history = [];
  if (options.spent) options.spent.refusalRetries ??= 0;
  for (let refusals = 0, slow = 0; ; ) {
    try {
      const got = await once(member, prompt, options);
      const reqs = member.noSearch && options.cwd ? parseSearchRequests(got.text) : null;
      if (!reqs) return got;
      if (++searches > MAX_SEARCH_ROUNDS) {
        const seen = history.length ? `${formatHistory(history)}\n\n` : '';
        prompt = `${got.thread ? '' : `${original}\n\n${seen}`}Search limit reached (${MAX_SEARCH_ROUNDS} rounds). Finish your turn now with the information you already have.`;
        options = { ...options, thread: got.thread };
        const final = await once(member, prompt, options);
        if (parseSearchRequests(final.text)) throw new Error(`kept requesting search after ${MAX_SEARCH_ROUNDS} rounds`);
        return final;
      }
      const results = runSearchRequests(reqs, options.cwd, options.notes);
      history.push(results);
      const tail = 'Now continue your turn using those results, or send another SEARCH>sabha line if needed.';
      prompt = got.thread ? `${results}\n\n${tail}` : `${original}\n\n${formatHistory(history)}\n\n${tail}`;
      options = { ...options, thread: got.thread };
    } catch (e) {
      if (e.slow && e.thread && ++slow < MAX_SLOW) {
        options.onDoing?.(`was stopped: ${e.message}; goes on without it`);
        prompt = `sabha stopped you: ${e.message}, and the others are waiting. ${e.slow === 'fetch' ? 'Fetch nothing more: use what you have, and do without the rest or make it another way.'
          : 'Do not try the same again: take another way, or do without.'}\nCheck the state of your last step, and finish your turn as asked.`;
        options = { ...options, thread: e.thread, ...(e.slow === 'fetch' ? { fetchLimit: Math.min(AGAIN, options.fetchLimit ?? FETCH_LIMIT) } : {}) };
        continue;
      }
      // Gemini ends its turn without a word when it reaches for a tool it may not use
      if (!e.refused || !e.thread || refusals === 3) throw e;
      refusals++;
      if (options.spent) options.spent.refusalRetries = refusals;
      prompt = `${e.refused} was refused: it is not allowed in this turn. Go on without it, and finish your turn as asked, starting with your lines.`;
      options = { ...options, thread: e.thread };
    }
  }
}

function once(member, prompt, { thread, edit = false, cwd, notes, session, onDoing = () => {}, spent = { readings: [], denied: 0, made: [] }, signal, limit = 30 * 60_000, stepLimit = STEP_LIMIT, fetchLimit = FETCH_LIMIT }) {
  return new Promise((resolve, reject) => {
    const args = member.args({ thread, edit, level: member.level, model: member.model, cwd, notes });
    // npm installs a .cmd file on Windows, which only a shell can start
    const shell = WIN && /\.(cmd|bat)$/i.test(member.bin);
    const quote = (a) => (/[^\w.:/\\@=,-]/.test(a) || !a ? `"${a.replace(/"/g, '""')}"` : a);
    const child = spawn(shell ? `"${member.bin}"` : member.bin, shell ? args.map(quote) : args, {
      cwd, shell, detached: !WIN, windowsHide: true, env: { ...process.env, ...member.env, SABHA_MEMBER: member.id, SABHA_IN: session, SABHA_RUNNER: undefined },
    });
    const got = { thread, model: member.model };
    let raw = '', errors = '', rest = '', stopped = '';
    const stop = (why) => { stopped ||= why; kill(child); };
    // counted in ticks, as a clock would go on while the computer sleeps
    const tick = Math.min(1000, limit / 180, stepLimit / 4, fetchLimit / 4);
    let current;
    const calls = new Map();                                                 // the sum comes only at the end, which a stopped turn never reaches
    const open = new Map();                                                  // the steps that run now → how long, and whether they fetch
    let took = 0, fetched = 0, slow = '';
    const late = (why, kind) => { if (!stopped) slow = kind; stop(why); };
    const minutes = (ms) => `${+(ms / 60_000).toFixed(1)} minutes`;
    const timer = setInterval(() => {
      if ((took += tick) >= limit) stop(`took longer than ${minutes(limit)}`);
      for (const s of open.values()) if ((s.ms += tick) >= stepLimit) late(`one step took longer than ${minutes(stepLimit)}`, 'step');
      if ([...open.values()].some((s) => s.fetches) && (fetched += tick) >= fetchLimit) late(`fetching took longer than ${minutes(fetchLimit)}`, 'fetch');
    }, tick);
    const onAbort = () => stop('stopped');
    signal?.addEventListener('abort', onAbort);
    if (signal?.aborted) onAbort();
    const take = (line) => {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;                                                              // a log line among the events
      }
      const news = member.read(event);
      for (const b of news.begins ?? []) if (!open.has(b.id)) open.set(b.id, { ms: 0, fetches: b.fetches });
      const ended = (news.ends ?? []).filter((id) => open.delete(id)).length;
      if (news.doing) onDoing(news.doing);
      else if (ended && !open.size) onDoing();
      if (news.call) {                                                       // one call comes in several events
        calls.set(news.call.id, news.call.row);
        if (news.call.main) current = news.call.id;
      }
      if (news.wrote && calls.has(current)) calls.get(current)[2] = news.wrote;
      if (news.tokens) got.reading = news.tokens;
      if (news.limits) got.limits = { ...got.limits, ...news.limits };
      spent.denied += news.denied ?? 0;
      spent.made.push(...(news.made ?? []));
      for (const key of ['text', 'thread', 'model', 'error', 'refused']) {
        if (!news[key]) continue;
        if (key === 'text' && member.textMode === 'append') got.text = (got.text ?? '') + news.text;
        else got[key] = news[key];
      }
    };
    child.stdout.setEncoding('utf8').on('data', (d) => {
      raw = (raw + d).slice(-1_000_000);
      if (member.plain || member.whole) return;
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      lines.forEach(take);
    });
    child.stderr.setEncoding('utf8').on('data', (d) => { errors = (errors + d).slice(-2000); });
    child.stdin.on('error', () => {});                                       // it left before reading everything; its exit code tells why
    child.stdin.end(member.input ? member.input(prompt) : prompt);
    let finished = false;
    child.on('error', (e) => finish(e.message, 'spawn'));
    child.on('close', (code, exitSignal) => {
      if (finished) return;
      if (member.plain) got.text = raw.trim();
      else if (member.whole) take(raw.slice(Math.max(raw.indexOf('{'), 0)));
      else if (rest) take(rest);
      if (stopped) return finish(stopped, stopped === 'stopped' ? 'stopped' : 'timeout');
      if (code === 0 && got.text) return finish();
      const fallback = exitSignal ? `terminated by ${exitSignal}` : code ? `exit code ${code}` : 'gave no answer';
      const reason = got.refused ? 'refused' : got.error ? 'provider' : code !== 0 ? 'exit' : 'empty';
      finish(got.error || errors.trim().split('\n').slice(-2).join(' ') || fallback, reason);
    });
    function finish(problem, reason) {
      if (finished) return;
      finished = true;
      spent.readings.push(got.reading ?? (calls.size ? Object.assign(add([...calls.values()]), { partial: true }) : undefined));
      delete got.reading;
      const limits = got.limits ?? (member.readLimits && got.thread ? member.readLimits(got.thread) : undefined);
      if (limits) spent.limits = { ...spent.limits, ...limits };
      clearInterval(timer);
      signal?.removeEventListener('abort', onAbort);
      if (problem) reject(Object.assign(new Error(short(problem, 300)), { reason, slow, thread: got.thread, refused: !stopped && got.refused }));
      else resolve(got);
    }
  });
}

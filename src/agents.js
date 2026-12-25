// How to talk to each AI CLI. The prompt always goes in on stdin, so its text never meets a shell.
// Nothing here says who is good at what: members say that themselves, and scores.js measures it.
import { spawn, spawnSync, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOME } from './store.js';

const WIN = process.platform === 'win32';
export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const LOOK = 'Read,Glob,Grep,WebSearch,WebFetch';
const short = (s, n = 90) => ((s = String(s ?? '').replace(/\s+/g, ' ').trim()).length > n ? s.slice(0, n - 1) + '…' : s);
const file = (p) => (p ? path.basename(String(p)) : 'a file');

/** What a tool call looks like to the person, whatever the CLI names it. */
function doing(tool, input = {}) {
  const t = tool.toLowerCase();
  const target = input.file_path ?? input.Path ?? input.path ?? input.AbsolutePath;
  if (/bash|command|shell/.test(t)) return `runs ${short(input.command ?? input.CommandLine)}`;
  if (/search_web|websearch|web_search/.test(t)) return `searches the web${input.query ? `: ${short(input.query)}` : ''}`;
  if (/fetch|url|browser/.test(t)) return `reads ${short(input.url ?? input.Url ?? 'a web page')}`;
  if (/write|edit|replace/.test(t)) return `edits ${file(target)}`;
  if (/read|view/.test(t)) return `reads ${file(target)}`;
  if (/glob|grep|find|search|list/.test(t)) return 'searches the project';
  return `uses ${tool}`;
}

const claude = {
  name: 'Claude', mark: '◆', color: 173, edit: true, bins: ['claude'], install: 'https://claude.com/claude-code',
  apart: true,                                                               // for editing it gets more tools, and its cache holds only for the same tools: editing has a conversation of its own
  args: ({ thread, edit, level, model, notes }) => ['-p', '--output-format', 'stream-json', '--verbose', '--no-chrome', '--strict-mcp-config',
    '--permission-prompts', 'none', '--add-dir', notes,
    ...(edit ? ['--permission-mode', 'auto'] : ['--tools', LOOK, '--allowedTools', LOOK]),
    ...(level ? ['--effort', level] : []), ...(model ? ['--model', model] : []), ...(thread ? ['--resume', thread] : [])],
  read(e) {
    if (e.type === 'system' && e.subtype === 'init') return { thread: e.session_id, model: e.model };
    if (e.type === 'result') {
      const u = e.usage ?? {};
      return { ...(e.is_error ? { error: e.result ?? e.subtype } : { text: e.result }), denied: e.permission_denials?.length,
        tokens: [(u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.cache_read_input_tokens, u.output_tokens] };
    }
    if (e.tool_use_result?.type === 'create') return { made: [e.tool_use_result.filePath] };
    const use = e.type === 'assistant' && e.message.content.findLast((c) => c.type === 'tool_use');
    return use ? { doing: doing(use.name, use.input) } : {};
  },
  models: async () => ['fable', 'opus', 'sonnet', 'haiku'],                 // its aliases; it has no command that lists models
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
    if (e.type === 'turn.completed' && e.usage) return { tokens: [e.usage.input_tokens - e.usage.cached_input_tokens, e.usage.cached_input_tokens, e.usage.output_tokens] };
    if (e.type === 'item.completed' && e.item.type === 'file_change') return { made: e.item.changes?.filter((c) => c.kind === 'add').map((c) => c.path) };
    if (e.type === 'item.completed' && e.item.type === 'web_search') return { doing: doing('web_search', e.item) }; // only now it says what it looked for
    if (e.type !== 'item.started') return {};
    if (e.item.type === 'command_execution') return { doing: `runs ${short(e.item.command.replace(/^\S*sh -lc ['"]?/, ''))}` };
    if (e.item.type === 'web_search') return { doing: doing('web_search', e.item) };
    return e.item.type === 'file_change' ? { doing: `edits ${file(e.item.changes?.[0]?.path)}` } : {};
  },
  defaults() {
    const toml = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml');
    const top = fs.existsSync(toml) ? fs.readFileSync(toml, 'utf8').split(/^\[/m)[0] : '';
    const get = (key) => new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm').exec(top)?.[1];
    return { model: get('model'), level: get('model_reasoning_effort') };
  },
  models: async (bin) => JSON.parse(await output(bin, ['debug', 'models'])).models.filter((m) => m.visibility === 'list').map((m) => m.slug),
};

const READ_ONLY = ['write_file(*)', 'command(*)', 'run_command(*)'];                // its --sandbox alone still lets it write files
const antigravity = {
  name: 'Gemini', mark: '▲', color: 141, edit: true, running: true, bins: ['agy'], install: 'https://antigravity.google',
  args({ thread, edit, level, model, notes }) {
    const rules = path.join(HOME, `gemini-${edit ? 'edit' : 'read-only'}.json`);
    // It shares the MCP servers of the Gemini app, sabha's own among them, with which a member could approve a plan
    fs.writeFileSync(rules, JSON.stringify({ permissions: { deny: ['mcp(*)', ...(edit ? [] : READ_ONLY)] } }));
    // Its model names end in a level (gemini-helium-high), and it refuses such a name together with another --effort
    const base = model?.replace(new RegExp(`-(${LEVELS.join('|')})$`), '');
    const pick = !model ? (level ? ['--effort', level] : []) : ['--model', level && base !== model ? `${base}-${level === 'max' ? 'xhigh' : level}` : model];
    return ['--print', '', '--input-format', 'stream-json', '--output-format', 'stream-json', '--sandbox', '--add-dir', notes, '--settings', rules,
      '--mode', edit ? 'auto' : 'plan', ...pick, ...(thread ? ['--conversation', thread] : [])];
  },
  input: (prompt) => JSON.stringify({ event: 'user', message: { role: 'user', content: prompt } }) + '\n',
  read(e) {
    if (e.event === 'init') return { thread: e.conversation_id };
    if (e.event === 'result') {
      const { status, response, error, denied_actions: denied, usage: u } = e.result;
      const cost = { denied: denied?.length, tokens: u && [u.input_tokens, u.cache_read_tokens, u.output_tokens] };
      if (status === 'SUCCESS' && response) return { ...cost, text: response };
      return { ...cost, error: error || 'it gave no answer', refused: denied?.map((d) => d.display_name ?? d.action).join(', ') };
    }
    const s = e.step_update;
    if (s?.tool_name === 'write_file' && s.state === 'DONE') return { made: [s.tool_info?.parameters?.Path] };
    return s?.tool_name && s.state === 'ACTIVE' ? { doing: doing(s.tool_name, s.tool_info?.parameters) } : {};
  },
  models: async (bin) => (await output(bin, ['models'])).split('\n').map((l) => l.split('\t')[0].trim()).filter((m) => /^[\w.-]+$/.test(m)),
};

// Written from its documentation, not yet tried against a real one: it prints one JSON object at the end, so no live activity.
const geminiCli = {
  ...antigravity, bins: ['gemini'], install: 'npm install -g @google/gemini-cli', input: undefined, whole: true,
  args: ({ thread, edit, model }) => ['--output-format', 'json', '--approval-mode', edit ? 'auto_edit' : 'plan',
    ...(model ? ['--model', model] : []), ...(thread ? ['--resume', thread] : [])],
  read: (e) => (e.error ? { error: e.error.message ?? JSON.stringify(e.error) } : { text: e.response, thread: e.session_id }),
  models: async () => ['pro', 'flash', 'flash-lite'],
};

const CLIS = { claude: [claude], codex: [codex], gemini: [antigravity, geminiCli] };
const SPARE = [['■', 75], ['★', 179], ['✚', 168], ['◈', 80], ['▼', 107], ['◉', 209]];

function which(bin) {
  if (path.isAbsolute(bin)) return fs.existsSync(bin) ? bin : null;
  const ends = WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const end of ends) {
      const p = path.join(d, bin + end);
      if (d && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    }
  }
  return null;
}

/** Every CLI that can take part: the known ones found on this machine and the user's own from the config. */
export function available(config) {
  const found = {};
  for (const [id, defs] of Object.entries(CLIS)) {
    const hit = defs.flatMap((def) => def.bins.map((b) => [def, which(b)])).find(([, bin]) => bin);
    if (hit) found[id] = { ...hit[0], cli: id, bin: hit[1] };
  }
  for (const [id, own] of Object.entries(config.agents)) {
    const bin = own.cmd && which(own.cmd[0]);
    if (bin) found[id] = { name: id[0].toUpperCase() + id.slice(1), edit: false, ...own, cli: id, bin, plain: true, args: () => own.cmd.slice(1), models: async () => [] };
  }
  return found;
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

/** The team from a list like "claude/opus@high,claude/sonnet,codex"; everybody available when the list is empty. */
export function team(list, clis) {
  const specs = list ? list.split(',').filter((s) => s.trim()) : Object.keys(clis);
  const members = new Map();
  const spare = [...SPARE];
  for (const spec of specs) {
    const chosen = parseMember(spec, clis);
    const def = clis[chosen.cli];
    let id = chosen.cli;
    for (let k = 2; members.has(id); k++) id = `${chosen.cli}-${k}`;
    const [mark, color] = id === chosen.cli && def.mark ? [def.mark, def.color] : spare.shift() ?? ['○', 250];
    const own = def.defaults?.() ?? {};
    members.set(id, { ...def, ...chosen, id, name: id === chosen.cli ? def.name : `${def.name} ${id.split('-').at(-1)}`, mark, color,
      model: chosen.model ?? own.model, level: chosen.level ?? own.level });
  }
  return members;
}

const output = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { timeout: 10_000, maxBuffer: 1 << 26, shell: WIN && /\.(cmd|bat)$/i.test(bin), windowsHide: true }, (e, out) => (e ? reject(e) : resolve(out)));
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

/** One turn of one member. Resolves to {text, thread, model}; rejects with a reason the person can read. `spent` adds up what it cost, also when it fails. */
export async function run(member, prompt, options) {
  for (let refusals = 0; ; refusals++) {
    try {
      return await once(member, prompt, options);
    } catch (e) {
      // Gemini ends its turn without a word when it reaches for a tool it may not use
      if (!e.refused || !e.thread || refusals === 3) throw e;
      prompt = `${e.refused} was refused: it is not allowed in this turn. Go on without it, and finish your turn as asked, starting with your lines.`;
      options = { ...options, thread: e.thread };
    }
  }
}

function once(member, prompt, { thread, edit = false, cwd, notes, session, onDoing = () => {}, spent = { tokens: [0, 0, 0], denied: 0, made: [] }, signal, limit = 30 * 60_000 }) {
  return new Promise((resolve, reject) => {
    const args = member.args({ thread, edit, level: member.level, model: member.model, notes });
    // npm installs a .cmd file on Windows, which only a shell can start
    const shell = WIN && /\.(cmd|bat)$/i.test(member.bin);
    const quote = (a) => (/[^\w.:/\\@=,-]/.test(a) || !a ? `"${a.replace(/"/g, '""')}"` : a);
    const child = spawn(shell ? `"${member.bin}"` : member.bin, shell ? args.map(quote) : args, {
      cwd, shell, detached: !WIN, windowsHide: true, env: { ...process.env, SABHA_MEMBER: member.id, SABHA_IN: session, SABHA_RUNNER: undefined },
    });
    const got = { thread, model: member.model };
    let raw = '', errors = '', rest = '', stopped = '';
    const stop = (why) => { stopped ||= why; kill(child); };
    let left = 180;                                                          // counted in ticks, as a clock would go on while the computer sleeps
    const timer = setInterval(() => { if (!--left) stop(`took longer than ${limit / 60_000} minutes`); }, limit / 180);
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
      if (news.doing) onDoing(news.doing);
      news.tokens?.forEach((n, i) => { spent.tokens[i] = (member.running ? 0 : spent.tokens[i]) + (n || 0); }); // running: it gives the total of the conversation so far
      spent.denied += news.denied ?? 0;
      spent.made.push(...(news.made ?? []));
      for (const key of ['text', 'thread', 'model', 'error', 'refused']) if (news[key]) got[key] = news[key];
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
    child.on('error', (e) => finish(e.message));
    child.on('close', (code) => {
      if (member.plain) got.text = raw.trim();
      else if (member.whole) take(raw.slice(Math.max(raw.indexOf('{'), 0)));
      else if (rest) take(rest);
      finish(stopped || (got.text ? '' : got.error || errors.trim().split('\n').slice(-2).join(' ') || `gave no answer (exit code ${code})`));
    });
    function finish(problem) {
      clearInterval(timer);
      signal?.removeEventListener('abort', onAbort);
      if (problem) reject(Object.assign(new Error(short(problem, 300)), { thread: got.thread, refused: !stopped && got.refused }));
      else resolve(got);
    }
  });
}

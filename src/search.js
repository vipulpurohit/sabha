// Scoped, read-only project search with no shell and no external dependencies.
// Every resolved path is checked against canonical allowed roots so .. and symlinks cannot escape.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SKIP = new Set(['.git', 'node_modules', '.sabha']);
const posix = (p) => p.split(path.sep).join('/');

function inside(target, root) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function normalizeRoots(roots) {
  return roots.filter(Boolean).map((entry, i) => {
    const raw = typeof entry === 'string' ? entry : entry.path;
    const label = typeof entry === 'string' ? (i === 0 ? '' : path.basename(raw) || `root${i}`) : (entry.label ?? '');
    const real = fs.realpathSync(raw);
    return { path: real, label };
  });
}

function display(root, target) {
  const rel = posix(path.relative(root.path, target));
  return root.label ? (rel ? `${root.label}/${rel}` : root.label) : rel || '.';
}

function globToRegex(glob) {
  const norm = posix(glob).replace(/^\.\//, '');
  let out = '^';
  for (let i = 0; i < norm.length; i++) {
    const c = norm[i];
    if (c === '*') {
      if (norm[i + 1] === '*') {
        out += norm[i + 2] === '/' ? '(?:.*/)?' : '.*';
        i += norm[i + 2] === '/' ? 2 : 1;
      } else out += '[^/]*';
    } else if (c === '?') out += '[^/]';
    else if (/[.+^${}()|[\]\\]/.test(c)) out += '\\' + c;
    else out += c;
  }
  return new RegExp(out + '$');
}

function matchesGlob(rel, glob, re) {
  return !glob || (glob.includes('/') ? re.test(rel) : re.test(path.posix.basename(rel)));
}

function isExcluded(rel) {
  return Boolean(rel) && rel.split('/').some((seg) => SKIP.has(seg));
}

function checkAllowed(owner, real, target) {
  if (!owner) throw new Error(`Path is outside the allowed scope: ${target}`);
  const rel = posix(path.relative(owner.path, real));
  if (isExcluded(rel)) throw new Error(`Path is excluded from search: ${target}`);
  return rel;
}

/** Resolve `target` against `roots` and fail if it escapes all allowed roots or hits excluded folders. */
export function resolveScope(target, roots) {
  const allowed = normalizeRoots(roots);
  if (!allowed.length) throw new Error('No allowed search root is set');
  if (!target || target === '.') return { root: allowed[0], path: allowed[0].path, roots: allowed };
  const candidate = path.resolve(allowed[0].path, target);
  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync(candidate);
    const owner = allowed.find((r) => inside(real, r.path));
    checkAllowed(owner, real, target);
    return { root: owner, path: real, roots: allowed };
  }
  if (/^notes(\/|$)/.test(posix(target)) && allowed[1]?.label === 'notes' && !path.isAbsolute(target)) {
    const sub = posix(target).replace(/^notes\/?/, '');
    const full = path.resolve(allowed[1].path, sub || '.');
    if (!fs.existsSync(full)) throw new Error(`Path not found: ${target}`);
    const real = fs.realpathSync(full);
    checkAllowed(inside(real, allowed[1].path) ? allowed[1] : null, real, target);
    return { root: allowed[1], path: real, roots: allowed };
  }
  throw new Error(`Path not found: ${target}`);
}

function walk(root, start, { glob, limit, onFile }) {
  const re = glob ? globToRegex(glob) : null;
  let truncated = false;
  const visit = (dir) => {
    if (truncated) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (truncated) return;
      if (entry.isSymbolicLink()) continue;                                  // never follow symlinks outside scope
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP.has(entry.name)) continue;
        visit(full);
      } else if (entry.isFile()) {
        const rel = posix(path.relative(root.path, full));
        if (!matchesGlob(rel, glob, re)) continue;
        if (onFile(full, display(root, full)) === false) {
          truncated = true;
          return;
        }
      }
    }
  };
  const stat = fs.lstatSync(start);
  if (stat.isSymbolicLink()) return { truncated: false };
  if (stat.isFile()) {
    const rel = posix(path.relative(root.path, start));
    if (matchesGlob(rel, glob, re) && onFile(start, display(root, start)) === false) truncated = true;
  } else if (stat.isDirectory()) visit(start);
  return { truncated };
}

function clampLimit(value, fallback, max) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`limit must be a positive integer (got ${value})`);
  return Math.min(n, max);
}

/** List files strictly inside `roots` (optionally under `subdir` and matching `glob`). */
export function listFiles(roots, { dir, glob, limit } = {}) {
  const cap = clampLimit(limit, 100, 500);
  const files = [];
  let truncated = false;
  const onFile = (_full, label) => {
    if (files.length >= cap) return false;
    files.push(label);
    return true;
  };
  if (dir) {
    const scoped = resolveScope(dir, roots);
    truncated = walk(scoped.root, scoped.path, { glob, limit: cap, onFile }).truncated;
  } else {
    for (const root of normalizeRoots(roots)) {
      if (!fs.existsSync(root.path)) continue;
      if (walk(root, root.path, { glob, limit: cap, onFile }).truncated) {
        truncated = true;
        break;
      }
    }
  }
  return { files, truncated };
}

function isBinary(file, maxFileBytes) {
  const size = fs.statSync(file).size;
  if (size > maxFileBytes) return 'large';
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.min(size, 4096));
    const got = fs.readSync(fd, buf, 0, buf.length, 0);
    for (let i = 0; i < got; i++) if (buf[i] === 0) return 'binary';
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/** Search text files strictly inside `roots` for a literal or regular-expression pattern. */
export function grepFiles(roots, pattern, { dir, glob, literal = false, ignoreCase = false, limit, maxFileBytes = 512 * 1024, maxLine = 240 } = {}) {
  if (!pattern) throw new Error('Search pattern is missing');
  const cap = clampLimit(limit, 50, 200);
  let matcher;
  if (literal) {
    const needle = ignoreCase ? pattern.toLowerCase() : pattern;
    matcher = (line) => (ignoreCase ? line.toLowerCase() : line).includes(needle);
  } else {
    let re;
    try {
      re = new RegExp(pattern, ignoreCase ? 'i' : '');
    } catch (e) {
      throw new Error(`Invalid search pattern "${pattern}": ${e.message}`);
    }
    matcher = (line) => re.test(line);
  }
  const matches = [];
  let truncated = false;
  let skippedBinary = 0;
  let skippedLarge = 0;
  const onFile = (full, label) => {
    let skip;
    try {
      skip = isBinary(full, maxFileBytes);
    } catch {
      return true;
    }
    if (skip === 'binary') { skippedBinary++; return true; }
    if (skip === 'large') { skippedLarge++; return true; }
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      return true;
    }
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/\r$/, '');
      if (!matcher(line)) continue;
      if (matches.length >= cap) return false;
      const shown = line.length > maxLine ? line.slice(0, maxLine - 1) + '…' : line;
      matches.push({ file: label, line: i + 1, text: shown });
    }
    return true;
  };
  if (dir) {
    const scoped = resolveScope(dir, roots);
    truncated = walk(scoped.root, scoped.path, { glob, limit: cap, onFile }).truncated;
  } else {
    for (const root of normalizeRoots(roots)) {
      if (!fs.existsSync(root.path)) continue;
      if (walk(root, root.path, { glob, limit: cap, onFile }).truncated) {
        truncated = true;
        break;
      }
    }
  }
  return { matches, truncated, skippedBinary, skippedLarge };
}

/** Tokenize a quoted SEARCH>sabha request line (no shell). */
function tokenize(text) {
  const out = [];
  const re = /"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : (m[2] ?? m[3]));
  return out;
}

function stripWrappers(raw) {
  let s = raw.replace(/^(?:[-*•]\s+|\d+[.)]\s+)/, '').trim();
  for (const wrap of ['`', '**']) {
    if (s.startsWith(wrap) && s.endsWith(wrap) && s.length > wrap.length * 2 && !(wrap === '**' && /\/\*\*$/.test(s))) {
      s = s.slice(wrap.length, -wrap.length).trim();
    }
  }
  return s;
}

/** Parse a reply that consists solely of `SEARCH>sabha files|grep ...` lines, or return null. */
export function parseSearchRequests(reply) {
  const lines = String(reply ?? '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const requests = [];
  for (const line of lines) {
    const clean = stripWrappers(line);
    const m = /^SEARCH\s*>\s*sabha\s+(files|grep)\b\s*(.*)$/i.exec(clean);
    if (!m) return null;
    requests.push({ kind: m[1].toLowerCase(), tokens: tokenize(m[2]) });
  }
  return requests;
}

/** Run parsed search requests strictly inside `[cwd, notes]` and format compact read-only results. */
export function runSearchRequests(requests, cwd, notes) {
  const roots = [{ path: cwd, label: '' }, ...(notes && fs.existsSync(notes) ? [{ path: notes, label: 'notes' }] : [])];
  const sections = [];
  for (const req of requests) {
    try {
      const opts = {};
      const pos = [];
      for (let i = 0; i < req.tokens.length; i++) {
        const tok = req.tokens[i];
        if (tok === '--glob' && req.tokens[i + 1]) opts.glob = req.tokens[++i];
        else if (tok === '--limit' && req.tokens[i + 1]) opts.limit = req.tokens[++i];
        else if (tok === '--literal') opts.literal = true;
        else if (tok === '-i' || tok === '--ignore-case') opts.ignoreCase = true;
        else pos.push(tok);
      }
      if (req.kind === 'files') {
        const { files, truncated } = listFiles(roots, { dir: pos[0], glob: opts.glob ?? pos[1], limit: opts.limit });
        const body = files.length ? [...files, ...(truncated ? ['… (truncated)'] : [])].join('\n') : 'No matching files.';
        sections.push(`SEARCH files ${pos.join(' ') || '.'}:\n${body}`);
      } else {
        const pattern = pos[0];
        const { matches, truncated } = grepFiles(roots, pattern, { dir: pos[1], glob: opts.glob, literal: opts.literal, ignoreCase: opts.ignoreCase, limit: opts.limit });
        const body = matches.length ? [...matches.map((m) => `${m.file}:${m.line}: ${m.text}`), ...(truncated ? ['… (truncated)'] : [])].join('\n') : 'No matches.';
        sections.push(`SEARCH grep ${pattern ?? ''}${pos[1] ? ` ${pos[1]}` : ''}:\n${body}`);
      }
    } catch (e) {
      sections.push(`SEARCH ${req.kind} ERROR: ${e.message}`);
    }
  }
  return `SEARCH RESULTS (read-only):\n${sections.join('\n\n')}`;
}

/** Compact project file listing for agents without native search tools. Skips home directory and empty folders. */
export function fileSummary(cwd, notes, { limit = 40, maxChars = 1200 } = {}) {
  try {
    if (!cwd || !fs.existsSync(cwd)) return '';
    if (fs.realpathSync(cwd) === fs.realpathSync(os.homedir())) return '';
    const roots = notes && fs.existsSync(notes) ? [{ path: cwd, label: '' }, { path: notes, label: 'notes' }] : [{ path: cwd, label: '' }];
    const { files, truncated } = listFiles(roots, { limit: limit + 1 });
    if (!files.length) return '';
    const kept = [];
    let len = 0;
    for (const f of files.slice(0, limit)) {
      const add = kept.length ? f.length + 2 : f.length;
      if (kept.length && len + add > maxChars) {
        kept.push('…');
        return `Project files: ${kept.join(', ')}`;
      }
      kept.push(f);
      len += add;
    }
    if (truncated || files.length > limit) kept.push('…');
    return `Project files: ${kept.join(', ')}`;
  } catch {
    return '';
  }
}

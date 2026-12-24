// Sessions live in one shared place (~/.sabha), not in a terminal, so any tool can ask about them or join them.
// A session is a folder: log.jsonl (every message, the single source of truth), notes/ (long detail), live.json, lock.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = process.env.SABHA_HOME || path.join(os.homedir(), '.sabha');
const WORDS = ('amber banyan bamboo cedar cloud comet coral crane delta diya ember falcon fern forest galaxy ganga garnet hazel heron '
  + 'indigo iris jade jasmine kite koel lagoon lotus mango maple marble meadow monsoon moon neem ocean olive onyx orchid peacock pearl '
  + 'peepal pine quartz raven river saffron sandal silver sparrow spruce star tiger topaz tulsi valley violet willow').split(' ');

export function dir(id, ...rest) {
  if (!/^[a-z]+-\d\d$/.test(id ?? '')) throw new Error(`"${id}" is not a session id. See them with: sabha ls`);
  return path.join(HOME, 'sessions', id, ...rest);
}

export function exists(id) {
  return fs.existsSync(dir(id, 'log.jsonl'));
}

/** The project a folder belongs to: two terminals in one repository work on the same thing. */
export function projectRoot(cwd) {
  for (let d = cwd; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (d === path.dirname(d)) return cwd;
  }
}

export function create(cwd) {
  fs.mkdirSync(path.join(HOME, 'sessions'), { recursive: true });
  for (;;) {
    const id = `${WORDS[Math.floor(Math.random() * WORDS.length)]}-${10 + Math.floor(Math.random() * 90)}`;
    try {
      fs.mkdirSync(dir(id));
    } catch (e) {
      if (e.code === 'EEXIST') continue;
      throw e;
    }
    fs.mkdirSync(dir(id, 'notes'));
    post(id, { who: 'sabha', verb: 'START', cwd, root: projectRoot(cwd) });
    return id;
  }
}

export function post(id, event) {
  fs.appendFileSync(dir(id, 'log.jsonl'), JSON.stringify({ at: Date.now(), ...event }) + '\n');
}

/** Every message, numbered from 1 by its place in the log. */
export function read(id) {
  if (!exists(id)) throw new Error(`There is no session ${id}. See them with: sabha ls`);
  const lines = fs.readFileSync(dir(id, 'log.jsonl'), 'utf8').split('\n').slice(0, -1);
  return lines.flatMap((line, i) => {
    try {
      return [{ ...JSON.parse(line), n: i + 1 }];
    } catch {
      return [];
    }
  });
}

export function ids() {
  const root = path.join(HOME, 'sessions');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).filter((id) => /^[a-z]+-\d\d$/.test(id) && exists(id))
    .map((id) => ({ id, at: fs.statSync(dir(id, 'log.jsonl')).mtimeMs })).sort((a, b) => b.at - a.at).map((s) => s.id);
}

export function writeNote(id, name, text) {
  fs.writeFileSync(dir(id, 'notes', `${name}.md`), text + '\n');
}

export function readNote(id, name) {
  if (!/^[\w-]+$/.test(name ?? '')) throw new Error(`"${name}" is not a note name, such as claude-2`);
  const file = dir(id, 'notes', `${name}.md`);
  if (!fs.existsSync(file)) throw new Error(`Session ${id} has no note ${name}`);
  return fs.readFileSync(file, 'utf8');
}

/** Who did what when: for the person, and for finding out what went wrong. */
export function diary(id, who, what) {
  fs.appendFileSync(dir(id, 'activity.log'), `${new Date().toLocaleString('sv')}  ${who.padEnd(9)} ${what}\n`);
}

export const readDiary = (id) => (fs.existsSync(dir(id, 'activity.log')) ? fs.readFileSync(dir(id, 'activity.log'), 'utf8').trimEnd() : `Nothing is logged in ${id} yet. The log starts when the team next begins to work.`);

/** What each member is doing this second. Only the runner writes it. */
export function writeLive(id, live) {
  fs.writeFileSync(dir(id, 'live.json.new'), JSON.stringify(live));
  try {
    fs.renameSync(dir(id, 'live.json.new'), dir(id, 'live.json'));
  } catch { /* Windows refuses while a viewer reads it; the next change is written a moment later */ }
}

export function readLive(id) {
  try {
    return running(id) ? JSON.parse(fs.readFileSync(dir(id, 'live.json'), 'utf8')) : {};
  } catch {
    return {};
  }
}

/** The pid of the one process that runs this session, or null. */
export function running(id) {
  let stat, pid;
  try {
    stat = fs.statSync(dir(id, 'lock'));
    pid = Number(fs.readFileSync(dir(id, 'lock'), 'utf8'));
  } catch {
    return null;
  }
  if (!pid) return Date.now() - stat.mtimeMs < 5000 ? -1 : null;          // being written right now
  if (stat.mtimeMs < Date.now() - os.uptime() * 1000 - 60_000) return null; // from before the last restart
  try {
    process.kill(pid, 0);
    return pid;
  } catch (e) {
    return e.code === 'EPERM' ? pid : null;
  }
}

/** One session, one runner: false when another process already has it. */
export function lock(id) {
  // shortcut: two processes that clear the same dead lock within a millisecond could both win; use a file lock if that is ever seen
  if (running(id)) return false;
  fs.rmSync(dir(id, 'lock'), { force: true });
  try {
    fs.writeFileSync(dir(id, 'lock'), String(process.pid), { flag: 'wx' });
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
}

export function unlock(id) {
  fs.rmSync(dir(id, 'lock'), { force: true });
}

export function config() {
  const file = path.join(HOME, 'config.json');
  if (!fs.existsSync(file)) return { agents: {} };
  try {
    return { agents: {}, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (e) {
    throw new Error(`${file} is not valid JSON: ${e.message}`);
  }
}

export function saveConfig(c) {
  fs.writeFileSync(path.join(HOME, 'config.json'), JSON.stringify(c, null, 2) + '\n');
}

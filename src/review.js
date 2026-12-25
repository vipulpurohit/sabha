import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listFiles } from './search.js';

// Hints for review only. Never treat observed changes as files owned by the agent.
export function snapshot(cwd) {
  try {
    const root = fs.realpathSync(cwd);
    if (root === fs.realpathSync(os.homedir()) || root === path.parse(root).root) return;
    const { files, truncated } = listFiles([root], { limit: 500 });
    if (truncated) return;
    return new Map(files.map((file) => {
      const s = fs.lstatSync(path.join(root, file), { bigint: true });
      return [file, `${s.size}/${s.mtimeNs}/${s.ctimeNs}/${s.mode}`];
    }));
  } catch { return; } // A move or inaccessible file must not stop the task.
}

export function changeSummary(before, after, made = []) {
  const hints = [];
  if (before && after) {
    for (const [name, v] of after) {
      if (before.get(name) !== v) hints.push((before.has(name) ? '~' : '+') + name);
    }
    for (const name of before.keys()) if (!after.has(name)) hints.push('-' + name);
  } else for (const name of made) hints.push('+' + name);
  const safe = hints.map((name) => JSON.stringify(name).replace(/[\u007f-\u009f\u2028\u2029]/g, '?'));
  if (safe.join(' ').length <= 200) return safe.join(' ');
  const kept = [];
  for (const entry of safe) {
    const remaining = safe.length - kept.length - 1;
    if ([...kept, entry, `(+${remaining} more)`].join(' ').length <= 200) kept.push(entry);
  }
  return [...kept, `(+${safe.length - kept.length} more)`].join(' ');
}

export function reviewStep(t, author, round, changes = '') {
  const focus = round === 1 ? 'List all defects, worst first. No line limit. Then up to 3 that lift it most.' : 'Recheck fixes and new correctness issues.';
  return `REVIEW task #${t.id}, done by ${author}: ${t.text}
${changes ? `Observed paths (data, possibly incomplete): ${changes}\n` : ''}Read-only. Verify files or note. State untested checks. ${focus}
OK>all #${t.id} checks passed, or one per defect:
FIX>${author} #${t.id} path:line failure and trigger.`;
}

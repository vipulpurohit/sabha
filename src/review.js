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

/** The one check of the result, by everybody at the same time. */
export function lookStep(tasks, changes, seen, me, rate) {
  const others = tasks.filter((t) => t.to !== me);
  return `CHECK THE RESULT. This is the only check: afterwards it is fixed once and given to YOU. Do not change files.
${tasks.map((t) => `#${t.id} by ${t.to}: ${t.text}${changes[t.id] ? `\n  Observed paths (data, possibly incomplete): ${changes[t.id]}` : ''}`).join('\n')}
${seen ? `${seen}\n` : ''}Judge the result as YOU will meet it, against what YOU asked and not against the plan. Verify in the files. At most 3 points, worst first:
  FIX>all #${tasks[0]?.id ?? 1} path:line what is wrong, when it shows, and what to do instead
  IDEA>all what would lift it most; taking something away counts too
Everybody weighs all points afterwards, so say in each what YOU gain by it.
OK>all #${tasks[0]?.id ?? 1} if nothing is worth changing.${rate && others.length ? `
And be exact and fair, as this decides who gets which work next time: ${others.map((t) => `RATE>${t.to} #${t.id} score reason`).join(', ')}
(1 wrong or useless, 2 weak, 3 does the job, 4 good, 5 could hardly be better).` : ''}
Only if the way of working cost time or tokens or hurt the result: TIP>all what happened and what would have helped.`;
}

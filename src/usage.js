// Provider readings are [uncached input, cached input, output]. A missing reading is never a zero.
export const valid = (row) => Array.isArray(row) && row.length === 3 && row.every((n) => Number.isSafeInteger(n) && n >= 0);
export const add = (rows) => rows.reduce((sum, row) => sum.map((n, i) => n + row[i]), [0, 0, 0]);

// Recover the last reliable counter without assigning the gap to a single task.
export function baseline(events, agent, thread) {
  if (!thread) return;
  const same = (e) => e.agent === agent && e.thread === thread && ['TURN', 'LOST'].includes(e.verb);
  const latest = events.findLast(same);
  if (!latest || valid(latest.total)) return latest;
  const prior = events.findLast((e) => same(e) && valid(e.total));
  return prior ? { total: prior.total, gap: true } : latest;
}

// Each refusal retry is another CLI call. A final cumulative reading covers the earlier calls too.
export function usage(readings, running, previous) {
  const source = running ? 'cumulative' : 'per-call';
  const meta = { source, attempts: readings.length };
  const known = readings.filter(valid);
  const last = known.at(-1);
  if (!last) return { ...meta, unmetered: 'missing' };
  let delta;
  if (running) {
    meta.total = last;
    if (!valid(readings.at(-1))) meta.partialEnd = true;
    if (previous && !valid(previous.total)) return { ...meta, unmetered: 'no baseline' };
    let before = previous?.total ?? [0, 0, 0];
    for (const row of known) {
      if (row.some((n, i) => n < before[i])) return { ...meta, unmetered: 'counter reset' };
      before = row;
    }
    if (previous?.gap || previous?.unmetered === 'partial' || previous?.partialEnd) meta.spansGap = true;
    delta = last.map((n, i) => n - (previous?.total[i] ?? 0));
  } else {
    delta = add(known);
  }
  if (meta.partialEnd || (!running && known.length < readings.length)) meta.unmetered = 'partial';
  const [fresh, cached, out] = delta;
  return { ...meta, tokens: { in: fresh, cached, out } };
}

// One run ends with TURN or LOST. The per-thread total is only a baseline, never a run cost.
export function sessionUsage(events, agents = []) {
  const empty = () => ({ runs: 0, measured: 0, complete: 0, timed: 0, ms: 0, input: 0, cached: 0, output: 0, total: 0 });
  const all = empty();
  const members = new Map([...agents].map((id) => [id, empty()]));
  const runs = [];
  for (const e of events) {
    if (e.verb !== 'TURN' && e.verb !== 'LOST') continue;
    if (!members.has(e.agent)) members.set(e.agent, empty());
    const member = members.get(e.agent);
    const t = e.tokens;
    const measured = valid([t?.in, t?.cached, t?.out]);
    const timed = Number.isFinite(e.ms) && e.ms >= 0;
    for (const row of [all, member]) {
      row.runs++;
      if (timed) { row.timed++; row.ms += e.ms; }
      if (!measured) continue;
      row.measured++;
      if (!e.unmetered && !e.spansGap) row.complete++;
      row.input += t.in;
      row.cached += t.cached;
      row.output += t.out;
      row.total += t.in + t.cached + t.out;
    }
    runs.push({ event: e, number: all.runs, memberRun: member.runs, measured, timed });
  }
  return { all, members, runs };
}

const duration = (ms) => ms < 1000 ? `${ms}ms` : `${Number((ms / 1000).toFixed(3))}s`;
const mark = (known, count) => known < count ? '*' : '';

export function usageHistory(events, agent) {
  const { all, members, runs } = sessionUsage(events);
  if (!runs.length) return ['No runs recorded yet.'];
  if (agent && !members.has(agent)) return [`No runs recorded for ${agent}.`];
  const summary = (name, row) => {
    const values = row.measured ? `${row.total}${mark(row.complete, row.runs)} tokens (${row.input} in, ${row.cached} cached, ${row.output} out)` : 'tokens unknown';
    const time = row.timed ? duration(row.ms) + mark(row.timed, row.runs) : '–';
    return `${name}  ${row.runs} run${row.runs === 1 ? "" : "s"} · ${values} · ${time} · ${row.complete}/${row.runs} metered`;
  };
  const lines = [summary('Session', all)];
  for (const [id, row] of members) if (!agent || id === agent) lines.push(summary(id, row));
  lines.push('', 'In excludes cache. * incomplete or shared across runs. – unknown. Times sum across parallel runs.', '');
  for (const { event: e, number, memberRun, measured, timed } of runs) {
    if (agent && e.agent !== agent) continue;
    const t = e.tokens;
    const values = measured ? `${t.in + t.cached + t.out}${e.spansGap || e.unmetered ? '*' : ''} tokens (${t.in} in, ${t.cached} cached, ${t.out} out)` : 'tokens unknown';
    const status = e.verb === 'TURN' ? 'done' : e.why === 'error' ? e.reason ?? 'error' : e.why ?? 'failed';
    lines.push([`${number}. ${e.agent} run ${memberRun}`, e.task && `#${e.task}`, status, timed ? duration(e.ms) : '–', values,
      e.attempts > 1 && `${e.attempts} calls`, e.spansGap && 'across runs', e.unmetered].filter(Boolean).join(' · '));
  }
  return lines;
}

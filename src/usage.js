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

const toMs = (n) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? (n < 1e12 ? n * 1000 : n) : undefined);

/** Format a Unix timestamp (seconds or ms) compactly as HH:MM (or MM-DD HH:MM if >24h away). */
export function formatReset(resetAt, now = Date.now()) {
  const ms = toMs(resetAt);
  if (!ms) return '';
  const d = new Date(ms);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (Math.abs(ms - now) < 86_400_000) return hhmm;
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hhmm}`;
}

/** Parse a rate/usage limit error message into { limited: true, until? } or null. */
export function parseLimitError(text) {
  if (!text || !/usage limit|quota|rate limit/i.test(text)) return null;
  const clock = /(?:try again|resets?)\s+at\s+(\d{1,2}):(\d{2})(?:\s*(am|pm))?\b/i.exec(text);
  if (clock) {
    let h = Number(clock[1]);
    const m = clock[2];
    const ap = clock[3]?.toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    else if (ap === 'am' && h === 12) h = 0;
    if (h >= 0 && h <= 23 && Number(m) <= 59) {
      return { limited: true, until: `${String(h).padStart(2, '0')}:${m}` };
    }
  }
  const rel = /(?:try again|resets?)\s+in\s+([0-9]+\s*(?:d|day|days|h|hr|hrs|hour|hours|m|min|mins|minute|minutes)(?:\s+[0-9]+\s*(?:h|hr|hrs|hour|hours|m|min|mins|minute|minutes))?)/i.exec(text);
  if (rel) return { limited: true, until: `in ${rel[1].replace(/\s+/g, ' ').trim()}` };
  return { limited: true };
}

function clockToMs(hhmm, baseAt) {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? '');
  if (!m || !Number.isFinite(baseAt)) return undefined;
  const d = new Date(baseAt);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (d.getTime() <= baseAt) d.setDate(d.getDate() + 1);
  return d.getTime();
}

function limitedResetAt(lim) {
  const reached = typeof lim.reached === 'string' ? lim.reached.toLowerCase() : '';
  const pReset = toMs(lim.primary?.resetAt);
  const sReset = toMs(lim.secondary?.resetAt);
  if (/secondary|week|seven_day/.test(reached) && sReset) return sReset;
  if (/primary|five_hour/.test(reached) && pReset) return pReset;
  if ((lim.secondary?.percent ?? 0) >= 100 && sReset) return sReset;
  if ((lim.primary?.percent ?? 0) >= 100 && pReset) return pReset;
  return pReset ?? toMs(lim.resetAt) ?? sReset;
}

/** Derive per-agent rate/limit snapshots and status ('ok' | 'limited' | 'waiting' | 'warning' | 'unknown') from log events and live polls. */
export function agentLimits(events, agents = [], now = Date.now(), liveLimits = new Map()) {
  const map = new Map([...agents].map((id) => [id, { status: 'unknown' }]));
  const apply = (entry, lim, verb, at) => {
    if (!lim || typeof lim !== 'object') return;
    if (lim.primary) entry.primary = lim.primary;
    if (lim.secondary) entry.secondary = lim.secondary;
    if (lim.observedAt) entry.observedAt = lim.observedAt;
    const isLimited = lim.status === 'limited';
    const nextReset = isLimited
      ? limitedResetAt(lim)
      : (toMs(lim.primary?.resetAt) ?? toMs(lim.resetAt) ?? toMs(lim.secondary?.resetAt));
    if (nextReset) entry.resetAt = nextReset;
    if (isLimited) {
      entry.status = 'limited';
      entry.limitedUntilMs = nextReset;
      entry.until = nextReset ? formatReset(nextReset, at ?? now) : entry.until;
    } else if (lim.status === 'warning') {
      entry.status = 'warning';
      delete entry.until;
      delete entry.limitedUntilMs;
    } else if (verb === 'TURN') {
      entry.status = 'ok';
      delete entry.until;
      delete entry.limitedUntilMs;
    }
  };
  for (const e of events) {
    if (e.verb !== 'TURN' && e.verb !== 'LOST') continue;
    if (!map.has(e.agent)) map.set(e.agent, { status: 'unknown' });
    const entry = map.get(e.agent);
    if (e.limits) apply(entry, e.limits, e.verb, e.at);
    if (e.verb === 'LOST') {
      const hit = parseLimitError(e.error);
      if (hit) {
        entry.status = 'limited';
        if (hit.until) {
          entry.until = hit.until;
          const ms = clockToMs(hit.until, e.at);
          if (ms) entry.limitedUntilMs = ms;
        }
      }
    } else if (e.verb === 'TURN' && entry.status === 'limited' && e.limits?.status !== 'limited') {
      entry.status = 'ok';
      delete entry.until;
      delete entry.limitedUntilMs;
    }
  }
  // Overlay live polled data (e.g. `agy usage --json` or newest non-null Codex rollout).
  for (const [id, lim] of liveLimits) {
    if (!lim) continue;
    if (!map.has(id)) map.set(id, { status: 'unknown' });
    const entry = map.get(id);
    if (lim.primary) entry.primary = lim.primary;
    if (lim.secondary) entry.secondary = lim.secondary;
    if (lim.observedAt) entry.observedAt = lim.observedAt;
    const activeReset = toMs(lim.primary?.resetAt) ?? toMs(lim.resetAt) ?? toMs(lim.secondary?.resetAt);
    if (!entry.resetAt && activeReset) entry.resetAt = activeReset;
    else if (activeReset && entry.status !== 'limited') entry.resetAt = activeReset;
    if (entry.status === 'unknown') {
      entry.status = lim.status === 'limited' ? 'limited' : 'ok';
      if (entry.status === 'limited') {
        const r = limitedResetAt(lim);
        entry.limitedUntilMs = r;
        if (r) entry.until = formatReset(r, now);
      }
    }
  }
  // Clear expired windows; show "reset HH:MM · waiting" for a limited agent whose reset time passed.
  for (const entry of map.values()) {
    if (entry.primary?.resetAt && toMs(entry.primary.resetAt) <= now) delete entry.primary;
    if (entry.secondary?.resetAt && toMs(entry.secondary.resetAt) <= now) delete entry.secondary;
    const limitPassed = (entry.limitedUntilMs && entry.limitedUntilMs <= now)
      || (entry.status === 'limited' && entry.resetAt && entry.resetAt <= now && !entry.limitedUntilMs);
    if (limitPassed) {
      entry.status = 'waiting';
      entry.waitingUntil = entry.until || (entry.limitedUntilMs ? formatReset(entry.limitedUntilMs, now) : entry.resetAt ? formatReset(entry.resetAt, now) : undefined);
      delete entry.until;
      delete entry.limitedUntilMs;
    }
    const activeResets = [toMs(entry.primary?.resetAt), toMs(entry.secondary?.resetAt)].filter((t) => t && t > now);
    if (entry.resetAt && entry.resetAt <= now) {
      if (activeResets.length) entry.resetAt = Math.min(...activeResets);
      else delete entry.resetAt;
    }
    delete entry.limitedUntilMs;
  }
  return map;
}

// One run ends with TURN or LOST. The per-thread total is only a baseline, never a run cost.
export function sessionUsage(events, agents = [], now = Date.now(), liveLimits = new Map()) {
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
  return { all, members, runs, limits: agentLimits(events, agents, now, liveLimits) };
}

const duration = (ms) => ms < 1000 ? `${ms}ms` : `${Number((ms / 1000).toFixed(3))}s`;
const mark = (known, count) => known < count ? '*' : '';

export function usageHistory(events, agent) {
  const { all, members, runs, limits } = sessionUsage(events);
  if (!runs.length) return ['No runs recorded yet.'];
  if (agent && !members.has(agent)) return [`No runs recorded for ${agent}.`];
  const summary = (name, row) => {
    const values = row.measured ? `${row.total}${mark(row.complete, row.runs)} tokens (${row.input} in, ${row.cached} cached, ${row.output} out)` : 'tokens unknown';
    const time = row.timed ? duration(row.ms) + mark(row.timed, row.runs) : '–';
    const lim = limits.get(name);
    const limParts = lim && (lim.primary || lim.secondary || lim.status !== 'unknown')
      ? [lim.primary && `limit ${Math.round(lim.primary.percent)}%`, lim.secondary && `weekly ${Math.round(lim.secondary.percent)}%`,
        lim.resetAt && `reset ${formatReset(lim.resetAt)}`, lim.status === 'limited' ? `limited${lim.until ? ` until ${lim.until}` : ''}` : lim.status !== 'unknown' && lim.status].filter(Boolean).join(', ')
      : '';
    return `${name}  ${row.runs} run${row.runs === 1 ? "" : "s"} · ${values} · ${time} · ${row.complete}/${row.runs} metered${limParts ? ` · ${limParts}` : ''}`;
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

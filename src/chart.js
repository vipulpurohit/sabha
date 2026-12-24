// Which model at which effort is good at what: a heatmap in the terminal, or as a page to share.
import { KINDS } from './scores.js';
import { bold, dim } from './view.js';

export const FEW = 5; // below this many tasks a mean says little, and the chart says so

const columns = (tab) => KINDS.filter((k) => tab.some((m) => m.kinds[k]));
const label = (m) => `${m.model === 'default' ? `${m.cli}, default model` : m.model} · ${m.level}`;

export function text(tab) {
  if (!tab.length) return 'No scores yet. They are collected when a session ends; you can add yours with /rate 4 in a session.';
  const cols = columns(tab);
  const first = Math.max(...tab.map((m) => label(m).length), 14) + 2;
  // one blue ramp, light to dark; the number is always printed, so the colour is never the only sign
  const cell = (k) => {
    const s = (k ? `${k.mean.toFixed(1)}${k.n < FEW ? '?' : ' '}` : '·').padStart(6).padEnd(10);
    if (!k || process.env.NO_COLOR || !process.stdout.isTTY) return s;
    return `\x1b[48;5;${[153, 111, 69, 26, 18][Math.min(4, Math.floor(k.mean) - 1)]};38;5;${k.mean < 3 ? 16 : 231}m${s}\x1b[0m`;
  };
  return [bold('Which model is good at what') + dim('   1 = wrong, 3 = does the job, 5 = could hardly be better'), '',
    ' '.repeat(first) + cols.map((k) => k.padStart(8).padEnd(10)).join('') + '  tasks  passed first time',
    ...tab.map((m) => label(m).padEnd(first) + cols.map((k) => cell(m.kinds[k])).join('') + `${String(m.n).padStart(7)}  ${m.edits ? `${m.passed} of ${m.edits}` : '–'}`),
    '', dim(`? = fewer than ${FEW} tasks, too few to judge. Scores come from the other members, or from you where you rated.`)].join('\n');
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function html(tab) {
  const cols = columns(tab);
  const cell = (m, k) => {
    const c = m.kinds[k];
    if (!c) return '<td class="none" aria-label="no tasks">·</td>';
    const tip = `${label(m)}, ${k}: ${c.mean.toFixed(2)} of 5 from ${c.n} task${c.n === 1 ? '' : 's'}${c.n < FEW ? ', too few to judge' : ''}`;
    return `<td class="s${Math.min(9, Math.floor((c.mean - 1) * 2.25) + 1)}${c.n < FEW ? ' few' : ''}" tabindex="0" data-tip="${esc(tip)}"><b>${c.mean.toFixed(1)}</b><small>${c.n}</small></td>`;
  };
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Which model is good at what</title>
<style>
:root{color-scheme:light dark;--bg:#fcfcfb;--ink:#1c1c1a;--soft:#63635e;--rule:#e4e4df;
--s1:#cce3fd;--s2:#b6d5f8;--s3:#9dc8f7;--s4:#84b9f3;--s5:#6aabf1;--s6:#2370cd;--s7:#1b64be;--s8:#1757ac;--s9:#0e3d7e;--lo:#10263f;--hi:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#1a1a19;--ink:#f1f1ee;--soft:#a5a59e;--rule:#363633;
--s1:#0e3d7e;--s2:#0f4a96;--s3:#1757ac;--s4:#1b64be;--s5:#2370cd;--s6:#6aabf1;--s7:#84b9f3;--s8:#9dc8f7;--s9:#cce3fd;--lo:#fff;--hi:#10263f}}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif}main{max-width:1100px;margin:auto;padding:40px 20px}
h1{font-size:26px;line-height:1.2;margin:0 0 6px}p{color:var(--soft);margin:0 0 20px;max-width:70ch}.wrap{overflow-x:auto}
table{border-collapse:separate;border-spacing:2px}th{font-weight:500;color:var(--soft);padding:6px 10px;text-align:center}
tbody th{text-align:left;color:var(--ink);white-space:nowrap;padding-left:0}td{min-width:62px;height:44px;text-align:center;border-radius:4px;font-variant-numeric:tabular-nums}
td b{font-weight:600}td small{display:block;font-size:11px;line-height:1}td.none,td.plain{color:var(--soft)}
${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `.s${i}{background:var(--s${i});color:var(--${i < 6 ? 'lo' : 'hi'})}`).join('')}
.few{background:none;color:var(--ink);box-shadow:inset 0 0 0 1px var(--rule)}td:focus-visible,td[data-tip]:hover{outline:2px solid var(--ink);outline-offset:1px}
.key{display:flex;gap:2px;align-items:center;color:var(--soft);font-size:13px;margin:18px 0 0;flex-wrap:wrap}.key i{width:26px;height:12px;border-radius:2px}.key span{margin:0 8px}
#tip{position:fixed;pointer-events:none;background:var(--ink);color:var(--bg);padding:6px 10px;border-radius:4px;font-size:13px;max-width:280px;opacity:0}
</style></head><body><main>
<h1>Which model is good at what</h1>
<p>Average score of finished tasks by kind of work, 1 to 5, with the number of tasks below it. The other members of the team score each task; where the person rated it, their score counts instead. Outlined cells have fewer than ${FEW} tasks, too few to judge.</p>
<div class="wrap"><table><thead><tr><th scope="col" style="text-align:left;padding-left:0">Model · effort</th>${cols.map((k) => `<th scope="col">${k}</th>`).join('')}<th scope="col">tasks</th><th scope="col">passed review first time</th></tr></thead>
<tbody>${tab.map((m) => `<tr><th scope="row">${esc(label(m))}</th>${cols.map((k) => cell(m, k)).join('')}<td class="plain">${m.n}</td><td class="plain">${m.edits ? `${m.passed} of ${m.edits}` : '–'}</td></tr>`).join('\n')}</tbody></table></div>
<div class="key"><span style="margin-left:0">1 wrong</span>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<i class="s${i}"></i>`).join('')}<span>5 could hardly be better</span></div>
</main><div id="tip" role="status"></div><script>
const tip=document.getElementById('tip');const show=(e)=>{const c=e.target.closest('[data-tip]');if(!c){tip.style.opacity=0;return}
tip.textContent=c.dataset.tip;const r=c.getBoundingClientRect();tip.style.opacity=1;tip.style.left=Math.max(8,Math.min(r.left,innerWidth-tip.offsetWidth-8))+'px';tip.style.top=(r.bottom+tip.offsetHeight+12>innerHeight?r.top-tip.offsetHeight-6:r.bottom+6)+'px'};
addEventListener('mouseover',show);addEventListener('focusin',show);addEventListener('focusout',()=>tip.style.opacity=0);
</script></body></html>
`;
}

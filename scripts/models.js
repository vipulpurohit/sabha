// Runs before every `npm test`: asks each AI tool on this computer for its models and efforts, and writes them into
// src/models.js, so that a build always knows the latest. It costs no tokens. A tool that is not here, as on GitHub, keeps its entry.
import fs from 'node:fs';
import { available } from '../src/agents.js';
import { KNOWN } from '../src/models.js';

const file = new URL('../src/models.js', import.meta.url);
const clis = available({});
const next = { ...KNOWN };
const told = await Promise.all(Object.keys(KNOWN).map(async (cli) => {
  if (!clis[cli] || clis[cli].effort === false) return `${cli}: not on this computer, list kept`;
  try {
    const list = await clis[cli].models(clis[cli].bin);
    if (!list.length) throw new Error('it named no models');
    const row = (m) => `${m.id} (${m.levels.join(' ') || 'no efforts'})`;
    const was = KNOWN[cli].map(row), now = list.map(row);
    next[cli] = list;
    const diff = [...now.filter((x) => !was.includes(x)).map((x) => `+ ${x}`), ...was.filter((x) => !now.includes(x)).map((x) => `- ${x}`)];
    return `${cli}: ${list.length} models${diff.length ? `, changed:\n    ${diff.join('\n    ')}` : ', nothing new'}`;
  } catch (e) {
    return `${cli}: could not ask it, list kept (${e.message.split('\n')[0]})`;
  }
}));
console.log(`Models and efforts\n${told.map((t) => `  ${t}`).join('\n')}`);
const text = `// Written by scripts/models.js before every npm test; do not edit. What the tools offered when this version was built:
// it is shown until a tool has answered, and used when it does not answer.
export const KNOWN = ${JSON.stringify(next, null, 1).replace(/\[\s+("[^\]{}]*")\s+\]/g, (_, l) => `[${l.replace(/\s+/g, ' ')}]`)};
`;
if (text !== fs.readFileSync(file, 'utf8')) fs.writeFileSync(file, text);

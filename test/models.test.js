// The models and efforts sabha knows from the tools (src/models.js, brought up to date before this by scripts/models.js).
// If a tool renames something and a level no longer finds its model, the build stops here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { test } from 'node:test';
import { atLevel, CLIS, LEVELS, parseMember } from '../src/agents.js';
import { KNOWN } from '../src/models.js';

const def = (cli) => CLIS[cli][0];

test('every model of every tool can be chosen with each of its efforts, and the tool gets exactly that', () => {
  for (const [cli, models] of Object.entries(KNOWN)) {
    assert.ok(models.length, `${cli} has models`);
    assert.equal(new Set(models.map((m) => m.id)).size, models.length, `${cli} names each once`);
    for (const m of models) {
      for (const level of [undefined, ...m.levels]) {
        assert.ok(!level || LEVELS.includes(level), `${cli} ${m.id}: ${level} has a place among the efforts`);
        const id = m.inName ? `${m.id}-${level ?? m.levels[0]}` : m.id;
        const spec = parseMember(`${cli}/${id}${level ? `@${level}` : ''}`, CLIS);
        assert.deepEqual([spec.model, spec.level], [id, level]);
        const args = def(cli).args({ ...spec, notes: os.tmpdir() });
        assert.equal(args[args.indexOf('--model') + 1], id);
        assert.equal(args.includes('--effort') ? args[args.indexOf('--effort') + 1] : undefined, m.inName ? undefined : level);
      }
    }
  }
});

test('low, mid, high and xhigh find a model and an effort that each tool really has', () => {
  for (const [cli, models] of Object.entries(KNOWN)) {
    const at = ['low', 'mid', 'high', 'xhigh'].map((l) => atLevel(l, models));
    for (const { model, level } of at) assert.ok(models.some((m) => (!model || m.id === model) && m.levels.includes(level)), `${cli}: ${model} ${level}`);
    if (!models[0].inName) assert.equal(new Set([at[0], at[1], at[3]].map((x) => x.model)).size, 3, `${cli}: a small, a usual and a large one; if not, its descriptions have changed: see SAYS in src/agents.js`);
  }
});

test('an effort Gemini does not have becomes the highest it has', () => {
  const has = LEVELS.filter((l) => KNOWN.gemini.some((m) => m.levels.includes(l)));
  const args = def('gemini').args({ level: 'persistent', notes: os.tmpdir() });
  assert.equal(args[args.indexOf('--effort') + 1], has.at(-1));
});

test('the list in the code holds nothing of the person', () => {
  const text = fs.readFileSync(new URL('../src/models.js', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /@|\/Users\/|\/home\//);
  for (const m of Object.values(KNOWN).flat()) assert.deepEqual(Object.keys(m).filter((k) => !['id', 'name', 'about', 'levels', 'old', 'inName'].includes(k)), []);
});

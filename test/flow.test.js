// The whole program as a person uses it, with fake AI CLIs on the PATH.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lastRequest } from '../src/view.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// SABHA_PROGRAM tests a single-file build instead of the source
const PROGRAM = process.env.SABHA_PROGRAM && path.resolve(process.env.SABHA_PROGRAM);
const [NODE, SCRIPT] = PROGRAM ? [PROGRAM, []] : [process.execPath, [path.join(HERE, '..', 'bin', 'sabha.js')]];
const made = [];
after(() => Promise.all(made.map(async (c) => {
  for (const id of c.ids()) await c.run('stop', id);                         // Windows keeps a folder that a team still works in
  await fs.promises.rm(c.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
})));

/** A computer of its own: a home for sabha, a project folder with a space in its name, and the named CLIs. */
function computer(clis, env = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sabha-')));
  for (const d of ['bin', 'home', 'my project', 'fake']) fs.mkdirSync(path.join(root, d));
  for (const cli of clis) {
    const command = { gemini: 'agy' }[cli] ?? cli;
    const fake = path.join(HERE, 'fake', 'fake.js');
    fs.writeFileSync(path.join(root, 'bin', command), `#!/bin/sh\nexec "${process.execPath}" "${fake}" ${cli} "$@"\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(root, 'bin', `${command}.cmd`), `@"${process.execPath}" "${fake}" ${cli} %*\r\n`);
  }
  const system = process.platform === 'win32' ? [path.join(process.env.SystemRoot, 'System32')] : ['/bin', '/usr/bin'];
  const box = {
    root, project: path.join(root, 'my project'),
    env: { ...process.env, SABHA_HOME: path.join(root, 'home'), FAKE_DIR: path.join(root, 'fake'), CODEX_HOME: root, PATH: [path.join(root, 'bin'), ...system].join(path.delimiter), Path: undefined, ...env },
    run: (...args) => new Promise((resolve) => execFile(NODE, [...SCRIPT, ...args], { cwd: box.project, env: box.env, timeout: 50_000 }, (e, out, err) => resolve({ code: e?.code ?? 0, out, err }))),
    ids: () => (fs.existsSync(path.join(root, 'home', 'sessions')) ? fs.readdirSync(path.join(root, 'home', 'sessions')) : []),
    log: (id = box.ids()[0]) => fs.readFileSync(path.join(root, 'home', 'sessions', id, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
    calls: () => fs.readFileSync(path.join(root, 'fake', 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)),
    async until(check, what) {
      for (let i = 0; i < 200; i++) {
        try {
          if (check()) return;
        } catch { /* not there yet */ }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.fail(`waited too long: ${what}\n${JSON.stringify(box.log(), null, 1).slice(-3000)}`);
    },
  };
  made.push(box);
  return box;
}
const all = ['claude', 'codex', 'gemini'];
const verbs = (log, verb) => log.filter((e) => e.verb === verb);

/** Each finished turn got every message since the previous finished turn of its conversation, and none it had already read. */
function delivered(c) {
  const log = c.log().map((e, i) => ({ ...e, n: i + 1 }));
  const calls = c.calls();
  const numbers = (x) => [...(x.input.split('NEW MESSAGES\n')[1] ?? '').matchAll(/^(\d+) /gm)].map((m) => +m[1]);
  for (const x of calls) assert.equal(new Set(numbers(x)).size, numbers(x).length, `${x.own} got no message twice in one prompt`);
  for (const own of new Set(calls.map((x) => x.own))) {
    let before = 0;                                                            // what the last finished turn had read; cut-off attempts count for nothing
    for (const t of log.filter((e) => e.verb === 'TURN' && e.thread === own)) {
      const from = log.findLast((e) => e.n < t.n && e.thread === own && ['TURN', 'LOST'].includes(e.verb))?.at ?? 0;
      const got = calls.filter((x) => x.own === own && x.at >= from && x.at <= t.at).flatMap(numbers); // one turn may retry a refusal in the same run
      assert.ok(got.every((n) => n > before), `${own} got nothing again that it read before ${before}`);
      const owed = log.filter((e) => e.n > before && e.n <= t.seen && e.text && !['RATE', 'TIP', 'ERROR', 'STEP', 'WEIGH'].includes(e.verb) && !(e.who === t.agent && !!e.apart === !!t.apart));
      for (const e of owed) assert.ok(got.includes(e.n), `${own} got message ${e.n} (${e.who} ${e.verb}) in the turn that read up to ${t.seen}`);
      before = t.seen;
    }
  }
}

describe('sabha', { concurrency: 4 }, () => {
  const ORDER = ['--order', 'codex,gemini,claude'];
  const steps = (c) => verbs(c.log(), 'STEP').map((e) => e.step);

  test('one drafts, one improves, one builds, all check once, the first fixes once and reports, and all weigh the ideas', async () => {
    const c = computer(all);
    const first = await c.run('build me something', ...ORDER);
    assert.equal(first.code, 0, first.err);
    const [id] = c.ids();
    assert.match(first.out, /Codex drafts, Gemini improves, Claude builds; all check and weigh, and Codex fixes and reports/);
    assert.match(first.out, /✓ +6\.7 +photos: a big one of each bike ◆ 10 ● 8\.7 ▲ 1\.3\n +✗ +1\.3 +slider/, 'one member alone cannot drop an idea');
    assert.match(first.out, /Approve this plan\?/);
    assert.doesNotMatch(first.out, /\$uq/, 'the person reads the meaning, not the shorthand');
    assert.equal(fs.existsSync(path.join(c.project, 'out.txt')), false, 'nothing is written before the approval');
    assert.deepEqual(c.calls().filter((x, k, a) => a.findIndex((y) => y.me === x.me) === k).map((x) => x.me), ['codex', 'gemini', 'claude']);
    assert.ok(c.calls().every((x) => !x.mayWrite));

    await c.run('say', id, 'ok');
    await c.until(() => c.log().at(-1).step === 'wait', 'the end');
    const log = c.log();
    assert.deepEqual(steps(c), ['draft', 'improve', 'weigh', 'gate', 'work', 'look', 'weigh', 'finish', 'wait']);
    const turns = verbs(log, 'TURN').map((e) => e.agent);
    assert.deepEqual([0, 1, 5, 12].map((k) => turns[k]), ['codex', 'gemini', 'claude', 'codex'], 'one after the other');
    for (const k of [2, 6, 9]) assert.deepEqual(turns.slice(k, k + 3).sort(), all, 'everybody weighs, checks and weighs');
    assert.deepEqual(verbs(log, 'WEIGHED').map((e) => e.ideas.map((f) => [f.id, f.score, f.stays, f.close])), [[['F1', 6.7, true, false], ['F2', 1.3, false, false]], [['P1', 9, true, false]]]);
    assert.deepEqual(verbs(log, 'REVIEW').map((r) => [r.by, r.ok, r.found]), [['gemini', false, 1]], 'there is no second check');
    assert.equal(fs.readFileSync(path.join(c.project, 'out.txt'), 'utf8'), 'made by a fake\na line for gemini\n', 'the fix is in the file');
    const [task] = verbs(log, 'TASK');
    assert.deepEqual([task.to, task.kind, task.edit, task.see], ['claude', 'code', true, 'gemini-1'], 'the builder gets the improved spec');
    const build = c.calls().find((x) => x.input.includes('YOUR TASK #1'));
    assert.match(build.input, /see:gemini-1/);
    assert.match(build.input, /WEIGHED|left out: F2 slider/);
    const check = c.calls().find((x) => x.me === 'codex' && x.input.includes('CHECK THE RESULT'));
    assert.match(check.input, /Observed paths .*\+out\.txt/);
    assert.match(check.input, /RATE>claude #1/);
    assert.doesNotMatch(c.calls().find((x) => x.me === 'claude' && x.input.includes('CHECK THE RESULT')).input, /RATE>/, 'nobody rates its own work');
    assert.ok(verbs(log, 'RATE').length === 2 && verbs(log, 'RATE').every((r) => r.who !== r.to));
    assert.deepEqual(c.calls().filter((x) => x.mayWrite).map((x) => x.me), ['claude', 'codex'], 'only the building and the fixing may write');
    assert.ok(c.calls().filter((x) => x.me === 'gemini').every((x) => fs.readFileSync(x.args[x.args.indexOf('--settings') + 1], 'utf8').includes('mcp(*)')), 'no MCP tools for a member');
    const claude = c.calls().filter((x) => x.me === 'claude');
    assert.equal(new Set(claude.map((x) => x.own)).size, 2, 'Claude keeps one conversation for reading and one for changing files');
    assert.equal(new Set(c.calls().filter((x) => x.me === 'codex').map((x) => x.own)).size, 1, 'the others need only one');
    delivered(c);

    assert.match((await c.run('status', id)).out, /#1 claude \[done, fixed after the check\][^]*/);
    assert.match((await c.run('status', id)).out, /Decided:\n {2}Photos: real ones/);
    assert.match(fs.readFileSync(path.join(c.project, `report-${id}.md`), 'utf8'), /### What was decided\n\n- Photos: real ones, because gemini is right \(changed; before: none, because we have none\)\n/);
    assert.match((await c.run('show', id, verbs(log, 'SAY')[0].see)).out, /The full answer/);
    const m = JSON.parse((await c.run('metrics', id)).out);
    assert.deepEqual([m.turns, m.decisions, m.changed, m.makers, m.reviews, m.defects], [13, 2, 1, 1, 1, 1]);
    assert.deepEqual(m.ideas, { weighed: 3, stay: 2 });
    assert.match(fs.readFileSync(path.join(c.project, `report-${id}.md`), 'utf8'), /- Left out, 1\.3: slider: a moving banner \(/);
    assert.ok(m.phases.thinking.total > 0 && m.phases.making.total > 0 && m.phases.checking.total > 0 && m.phases.rework.total > 0);
    await c.run('rate', id, '2', '#1');
    assert.match((await c.run('chart')).out, /claude-fake-1 · default\s+2\.0\?/, 'the rating of the person wins');
    assert.match((await c.run('team')).out, /code 2\.0 \(1\); 0 of 1 changes passed/, 'the next team knows the result');
    const file = path.join(c.root, 'mine.jsonl');
    await c.run('share', file);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /build me|my project|good work/);
  });

  test('a small job, a question, talk only, and a team of two take the shorter way', async () => {
    const [small, question, talk, two] = [computer(all), computer(all), computer(all), computer(['claude', 'codex'])];
    await Promise.all([small.run('a tiny job', '--yes', ...ORDER), question.run('just a question'), talk.run('build me something', '--talk', ...ORDER), two.run('build me something', '--yes', '--lead', 'claude')]);
    assert.deepEqual(steps(small), ['draft', 'work', 'look', 'finish', 'wait']);
    assert.equal(verbs(small.log(), 'TURN').length, 4, 'one colleague checks it');
    assert.deepEqual(steps(question), ['draft', 'wait']);
    assert.deepEqual(steps(talk), ['draft', 'improve', 'weigh', 'work', 'look', 'weigh', 'finish', 'wait']);
    assert.ok(talk.calls().every((x) => !x.mayWrite), 'talk only changes no files');
    assert.deepEqual(steps(two), ['draft', 'weigh', 'work', 'look', 'finish', 'wait']);
    assert.equal(verbs(two.log(), 'TASK')[0].to, 'codex');
  });

  test('words at the plan change it instead of doubling it, and "continue" approves it', async () => {
    const c = computer(all);
    await c.run('build me something', ...ORDER);
    const [id] = c.ids();
    await c.run('say', id, 'one more thing');
    await c.until(() => verbs(c.log(), 'STEP').filter((e) => e.step === 'gate').length === 2, 'the changed plan');
    assert.match(c.calls().at(-1).input, /Nothing has started: the plan waits until YOU approve it[^]*GO>all/);
    assert.deepEqual(verbs(c.log(), 'DROP').map((e) => e.task), ['1']);
    const [first, second] = verbs(c.log(), 'TASK');
    assert.deepEqual([second.task, second.whole, second.see], ['2', true, first.see], 'the new task still has the spec');
    await c.run('say', id, 'continue');
    await c.until(() => c.log().at(-1).step === 'wait', 'the end');
    assert.equal(c.calls().filter((x) => x.input.includes('YOUR TASK #')).length, 1, 'built once');

    const words = computer(all);
    await words.run('build me something', ...ORDER);
    await words.run('say', words.ids()[0], 'bring it to life');
    await words.until(() => words.log().at(-1).step === 'wait', 'the end');
    assert.equal(verbs(words.log(), 'APPROVE')[0].by, 'codex', 'the lead understands a yes in other words');
    assert.equal(verbs(words.log(), 'TASK').length, 1, 'and the plan stays as it is');
    assert.match((await words.run('show')).out + (await words.run('join', words.ids()[0])).out, /approved the plan, as Codex understood your words/);

    const other = computer(all);
    await other.run('build me something', ...ORDER);
    await other.run('say', other.ids()[0], 'a big one');
    await other.until(() => verbs(other.log(), 'STEP').filter((e) => e.step === 'gate').length === 2, 'the new plan');
    assert.deepEqual(steps(other).slice(4), ['plan', 'draft', 'improve', 'weigh', 'gate'], 'a new and bigger wish goes through the whole team');
    assert.deepEqual([verbs(other.log(), 'DROP').length, verbs(other.log(), 'TASK').length], [1, 2]);
  });

  test('what can mean two things is asked first, once, and the answer reaches the one who asked', async () => {
    const c = computer(all);
    const { out } = await c.run('build a bank page, second doubt', ...ORDER);
    const [id] = c.ids();
    assert.match(out, /Codex +asks +→ you: Which bank: money or river\?[^]*Answer with: sabha say/);
    assert.equal(c.calls().length, 1, 'nobody works on a guess');
    assert.match((await c.run('status', id)).out, /waiting for your answer[^]*Which bank/);
    await c.run('say', id, '@codex the river');
    await c.until(() => verbs(c.log(), 'ASK').length === 2 && c.log().at(-1).step === 'wait', 'the question of the second');
    assert.ok(c.calls().some((x) => x.me === 'codex' && /the river[^]*YOU ARE FIRST[^]*cannot be asked/.test(x.input)), 'and nobody asks twice');
    await c.run('big');                                                      // typed in the same folder: it answers, and starts nothing new
    await c.until(() => c.log().at(-1).step === 'gate', 'the plan');
    assert.equal(c.ids().length, 1);
    assert.deepEqual(steps(c), ['draft', 'wait', 'draft', 'improve', 'wait', 'improve', 'weigh', 'gate']);
    await c.run('say', id, 'ok');
    await c.until(() => verbs(c.log(), 'SAY').length, 'the result');
    delivered(c);
    const alone = computer(all);
    await alone.run('build a bank page', '--yes');
    assert.equal(verbs(alone.log(), 'ASK').length, 0, '--yes means no questions');
  });

  test('one level sets model and effort of everybody; auto finds it, and asks before a costly one', async () => {
    const c = computer(all);
    const first = await c.run('build me something', '--level', 'auto');
    const id = c.ids()[0];
    const used = () => verbs(c.log(), 'TURN').map((e) => `${e.cli} ${e.asked ?? '-'} ${e.level}`);
    const costly = (list) => list.filter((x) => x.endsWith(' high'));
    assert.deepEqual(verbs(c.log(), 'LEVEL').map((e) => [e.level, e.models.codex, e.wish?.level]), [['mid', { model: 'sol', level: 'medium' }, undefined], ['mid', { model: 'sol', level: 'medium' }, 'high']]);
    assert.deepEqual(costly(used()), [], 'nothing costly before the person agrees');
    assert.match(first.out, /▲ The team thinks this task needs level high \(many parts to join\): Claude opus high, Codex\s+sol\s+high,\s+Gemini\s+high\. That\s+uses\s+your\s+limits\s+much\s+faster/);
    assert.match(first.out, /Approve with: sabha say \S+ high, or sabha say \S+ mid/);
    assert.match((await c.run('approve', id)).err, /Say which level/, 'who has not seen the warning cannot agree to it');
    assert.match((await c.run('status', id)).out, /needs level high[^]*Ask the person which: "high" or "mid"/);
    const before = used().length;
    await c.run('say', id, 'ok');
    await c.until(() => verbs(c.log(), 'SAY').length, 'the result');
    assert.equal(verbs(c.log(), 'APPROVE')[0].level, 'high');
    assert.equal(lastRequest(c.log()), c.log().findIndex((e) => e.verb === 'MSG' || e.verb === 'SET'), 'opened again, it begins with the request');
    assert.equal(costly(used()).length, used().length - before, 'from then on all of them at high');
    assert.ok(c.calls().every((x) => !/SIZE>|until you agree/.test(x.input.split('NEW MESSAGES')[1]?.split('YOU ARE')[0] ?? '')), 'costs the others no words');
    const careful = computer(all);
    await careful.run('build me something', '--level', 'auto');
    await careful.run('say', careful.ids()[0], 'mid');
    await careful.until(() => verbs(careful.log(), 'SAY').length, 'the result');
    const alone = computer(all);
    await alone.run('build me something', '--level', 'auto', '--yes');
    for (const x of [careful, alone]) assert.deepEqual(verbs(x.log(), 'TURN').filter((e) => e.level === 'high'), [], 'never above mid without a yes');
    assert.match(verbs(alone.log(), 'LEVEL').at(-1).text, /judged high .* nobody asks you/);
    const fixed = computer(all);
    await fixed.run('set', 'level=low');
    await fixed.run('a tiny job', '--team', 'claude,codex/astra@high', '--yes');
    const asked = verbs(fixed.log(), 'TURN').map((e) => `${e.cli} ${e.asked} ${e.level}`);
    assert.deepEqual([...new Set(asked)].sort(), ['claude haiku low', 'codex astra high'], 'who has an own model keeps it');
    assert.ok(!fixed.calls().some((x) => /SIZE>/.test(x.input)), 'nobody is asked when the level is fixed');
    assert.match((await fixed.run('set', 'level=best')).err, /level is one of own, auto, low, mid, high, xhigh/);
  });

  test('a builder that gives up without trying is told once that it can write', async () => {
    const c = computer(all);
    await c.run('a tiny job, but a shy job', '--yes');
    const log = c.log();
    assert.deepEqual([verbs(log, 'TASK').length, verbs(log, 'STUCK').length, verbs(log, 'DONE').length], [1, 1, 1]);
    assert.equal(verbs(log, 'STUCK')[0].who, verbs(log, 'DONE')[0].who, 'the work stays with the one who was chosen');
  });

  test('nothing starts among the own files of the person by accident, and the folder can be named', async () => {
    const c = computer(all);
    const own = c.env.HOME = c.env.USERPROFILE = fs.realpathSync(c.project);
    const stopped = await c.run('build me something', '--yes');
    assert.match(stopped.err, /not a project folder[^]*sabha --folder/);
    assert.equal(fs.existsSync(path.join(c.env.SABHA_HOME, 'sessions')), false);
    assert.match((await c.run('a tiny job', '--yes', '--folder', '~/none')).err, /There is no folder .*none/);
    fs.mkdirSync(path.join(own, 'shop'));
    await c.run('a tiny job', '--yes', '--folder', '~/shop');
    assert.equal(c.log()[0].cwd, path.join(own, 'shop'));
    assert.ok(fs.existsSync(path.join(own, 'shop', 'out.txt')));
  });

  test('the last word can go to a fourth in the order, who may be anybody', async () => {
    const c = computer(all);
    const { out } = await c.run('build me something', '--order', 'codex,gemini,claude,claude', '--yes');
    assert.match(out, /Codex drafts, Gemini improves, Claude builds; all check and weigh, and Claude fixes and reports/);
    assert.equal(verbs(c.log(), 'SAY')[0].who, 'claude');
  });

  test('without a word from the person each still gets one part, and a wrong order is refused', async () => {
    const c = computer(all);
    await c.run('build me something', '--yes');
    assert.deepEqual([...verbs(c.log(), 'LEAD')[0].line].sort(), all);
    assert.match((await c.run('new', 'more', '--order', 'codex,claude,gemini,claude,codex')).err, /at most 4 members/);
    assert.match((await c.run('new', 'more', '--order', 'codex,nobody')).err, /nobody is in the order but not in the team/);
  });

  test('the same work has one session: a second start joins it', async () => {
    const c = computer(all);
    await c.run('build me something');
    const again = await c.run('and make it blue');
    assert.match(again.out, /already open in this project/);
    assert.equal(c.ids().length, 1);
    assert.equal(verbs(c.log(), 'MSG').length, 2);
    await c.run('new', 'something else');
    assert.equal(c.ids().length, 2);
  });

  test('a message reaches a member at work at once', async () => {
    const d = computer(all);
    const running = d.run('do the slow job', '--order', 'codex,gemini,claude', '--yes');
    await d.until(() => d.calls().some((x) => x.input.includes('YOUR TASK')), 'the slow task');
    const [id] = d.ids();
    const since = Date.now();
    await d.run('say', id, '@codex why?');
    await d.until(() => verbs(d.log(), 'ANS').some((e) => e.who === 'codex'), 'the answer of an idle member');
    assert.equal(verbs(d.log(), 'DONE').length, 0, 'the other member was not disturbed');
    await d.run('say', id, '@claude use tabs');
    await d.until(() => verbs(d.log(), 'DONE').some((e) => /with tabs/.test(e.text)), 'the changed work');
    assert.ok(Date.now() - since < 15_000, 'without waiting for the slow turn to end');
    assert.ok(d.calls().some((x) => x.thread && x.input.includes('your turn was interrupted')), 'in the same conversation');
    await running;
    delivered(d);
  });

  test('an interrupted turn gets its messages again, as its tool may have been stopped before it kept them', async () => {
    await Promise.all(['claude', 'gemini'].map(async (who) => {                // Claude begins its conversation for editing here, Gemini is in the middle of its only one
      const c = computer(all);
      const running = c.run(`do the slow job for ${who}`, ...(who === 'claude' ? ORDER : ['--team', 'gemini']), '--yes');
      await c.until(() => c.calls().some((x) => x.input.includes('YOUR TASK')), 'the slow task');
      await c.until(() => fs.existsSync(path.join(c.project, 'before-interrupt.txt')), 'first edit');
      await c.run('say', c.ids()[0], `@${who} use tabs`);
      await c.until(() => c.calls().some((x) => x.input.includes('your turn was interrupted')), 'the turn to go on');
      const again = c.calls().find((x) => x.input.includes('your turn was interrupted'));
      assert.equal(again.own, c.calls().find((x) => x.me === who && x.input.includes('YOUR TASK')).own, 'in the same conversation');
      assert.match(again.input, new RegExp(who === 'claude' ? 'codex TASK>claude #1[^]*YOU>claude: use tabs' : 'YOU>gemini: use tabs'), `${who} gets what it had not read for certain, and the new message`);
      assert.equal(again.input.includes('LANGUAGE (Sutra)'), who === 'claude', 'the rules only if the conversation had just begun');
      assert.equal(again.input.includes(`do the slow job for ${who}`), who === 'claude', 'and nothing from finished turns');
      await running;
      if (who === 'gemini') return delivered(c);
      const review = c.calls().find((x) => x.input.includes('CHECK THE RESULT'));
      assert.match(review.input, /Observed paths .*\+before-interrupt\.txt/);
      delivered(c);
    }));
  });

  test('what one member asks of another gets done, and later wishes take the short way', async () => {
    const c = computer(all);
    await c.run('build me something', ...ORDER, '--yes');
    const [id] = c.ids();
    await c.until(() => c.log().at(-1).step === 'wait', 'the first end');
    await c.run('say', id, '@claude get codex to redo the costs');
    await c.until(() => verbs(c.log(), 'DONE').some((e) => e.who === 'codex') && c.log().at(-1).step === 'wait', 'the work of codex');
    assert.equal(verbs(c.log(), 'SAY').length, 2, 'and the person gets the result');
    await c.run('say', id, '@claude why?');
    await c.until(() => c.log().at(-1).verb === 'HEARD', 'a plain answer');
    assert.equal(verbs(c.log(), 'SAY').length, 2, 'a plain answer starts no work');
    const before = steps(c).length;
    await c.run('say', id, 'and one more thing');
    await c.until(() => verbs(c.log(), 'SAY').length === 3 && c.log().at(-1).step === 'wait', 'the small wish');
    assert.deepEqual(steps(c).slice(before), ['plan', 'work', 'look', 'finish', 'wait']);
    const middle = steps(c).length;
    await c.run('say', id, 'now a big one');
    await c.until(() => verbs(c.log(), 'SAY').length === 4 && c.log().at(-1).step === 'wait', 'the big wish');
    assert.deepEqual(steps(c).slice(middle), ['plan', 'draft', 'improve', 'weigh', 'work', 'look', 'weigh', 'finish', 'wait']);
  });

  test('a member that fails is replaced and the work goes on', async () => {
    const c = computer(all, { FAKE_FAILS: 'claude' });
    const r = await c.run('a tiny job', ...ORDER, '--yes');
    const failure = verbs(c.log(), 'LOST').find((e) => e.agent === 'claude');
    assert.equal(failure.reason, 'provider');
    assert.equal(failure.unmetered, 'missing');
    const { out } = await c.run('insights', c.ids()[0]);
    assert.match(out, /\| claude \| 1 \| .* \| – \| – \| – \| – \| 0\/1 \|/);
    assert.match(r.out, /Claude: Usage limit reached\./);
    assert.match(r.out, /limit to reset/);
    assert.match(r.out, /takes over #1/);
    assert.match(r.out, /all is done/);
  });

  test('stop ends the work, and a word takes it up again', async () => {
    const c = computer(['claude', 'codex']);
    const running = c.run('do the slow job', '--lead', 'codex', '--yes');
    await c.until(() => c.calls().some((x) => x.input.includes('YOUR TASK')), 'the slow task');
    const [id] = c.ids();
    assert.match((await c.run('log', id)).out, /codex +#1 thinks|claude +#1 thinks/, 'the log names who works on what');
    await c.run('say', id, 'Stop all');
    await running;
    assert.equal(verbs(c.log(), 'MSG').length, 1, '"stop" is no message to discuss');
    await c.until(() => !fs.existsSync(path.join(c.root, 'home', 'sessions', id, 'lock')), 'the runner to end');
    assert.match((await c.run('status', id)).out, /stopped at: Doing the tasks/);
    assert.match((await c.run('say', id, 'stop')).out, /Nothing is running/);
    assert.match((await c.run('log', id)).out, /stopped by you/);
    await c.run('say', id, '@all go on, use tabs');
    assert.deepEqual(verbs(c.log(), 'MSG').map((e) => [e.to, e.text]).at(-1), [undefined, 'go on, use tabs']);
    await c.until(() => verbs(c.log(), 'SAY').length, 'the result');
  });

  test('a stopped session can go on in another folder', async () => {
    const c = computer(['claude', 'codex']);
    const from = c.project;
    const to = path.join(c.root, 'new home');
    fs.mkdirSync(to);
    const running = c.run('do the slow job', '--lead', 'codex', '--yes');
    await c.until(() => c.calls().some((x) => x.input.includes('YOUR TASK')), 'the slow task');
    const [id] = c.ids();
    assert.match((await c.run('move', id)).err, /already works in/);
    c.project = to;
    assert.match((await c.run('move', id)).err, /Stop it first/);
    await c.run('stop', id);
    await running;
    await c.until(() => !fs.existsSync(path.join(c.root, 'home', 'sessions', id, 'lock')), 'the runner to end');
    assert.match((await c.run('move', id)).out, /now works in .*new home/);
    const before = c.calls().length;
    await c.run('say', id, 'go on, use tabs');
    await c.until(() => c.log().at(-1).step === 'wait', 'the end');
    assert.ok(fs.existsSync(path.join(to, 'out.txt')) && !fs.existsSync(path.join(from, 'out.txt')), 'the work is done in the new folder');
    const [first] = c.calls().slice(before);
    assert.ok(!first.args.some((a) => /resume/.test(a)) && first.input.includes(`Project folder: ${to}`) && first.input.includes('do the slow job'), 'it knows the folder and what was said');
    assert.match((await c.run('status')).out, new RegExp(`Session ${id}`), 'the new folder finds its session');
  });

  test('the result is in one file, and a move brings what the team made but nothing of the person', async () => {
    for (const cli of all) {
      const c = computer([cli]);                                             // each CLI tells in its own way which files it made
      fs.writeFileSync(path.join(c.project, 'mine.txt'), 'my own\n');
      await c.run('build me something', '--yes');
      const [id] = c.ids();
      const from = c.project;
      const name = `report-${id}.md`;
      const text = fs.readFileSync(path.join(from, name), 'utf8');
      assert.match(text, /# build me something[^]*## Result, [^]*all is done[^]*The full answer/, cli);
      assert.match((await c.run('status', id)).out, new RegExp(`Full report: .*${name}`));
      c.project = path.join(c.root, 'new home');
      fs.mkdirSync(c.project);
      if (cli === 'codex') fs.writeFileSync(path.join(c.project, 'out.txt'), 'already here\n');
      const { out } = await c.run('move', id);
      if (cli === 'codex') {
        assert.match(out, /Not moved.*out\.txt/);
        assert.equal(fs.readFileSync(path.join(c.project, 'out.txt'), 'utf8'), 'already here\n');
      } else assert.match(out, new RegExp(`came along: out\\.txt, ${name}`), cli);
      assert.deepEqual(fs.readdirSync(from).sort(), cli === 'codex' ? ['mine.txt', 'out.txt'] : ['mine.txt'], 'the person keeps their file');
      assert.ok(fs.existsSync(path.join(c.project, name)));
    }
  });

  test('sabha finds out itself what went wrong, and the lead hears of it', async () => {
    const c = computer(all);
    await c.run('build me something', '--yes', ...ORDER);
    const [id] = c.ids();
    await c.until(() => c.log().at(-1).step === 'wait', 'the last scores');
    const { out } = await c.run('insights', id);
    const usage = await c.run('usage', id, 'gemini');
    assert.equal(usage.code, 0, usage.err);
    assert.match(usage.out, /gemini run 1 .*2240 tokens .*2 calls/);
    assert.doesNotMatch(usage.out, /codex run/);
    const retry = verbs(c.log(), 'TURN').find((e) => e.agent === 'gemini');
    assert.equal(retry.attempts, 2);
    assert.deepEqual(retry.tokens, { in: 200, cached: 2000, out: 40 });
    assert.match(out, /Metered turns/);
    assert.match(out, /Tokens: gemini reached \d times? for a tool it may not use/);
    assert.match(out, /What the members say[^]*codex: the file list was missing/);
    assert.match(out, /\| Reviews \| 3 \| .* \| \d+ \| 3k \| 60 \|/);
    assert.equal(fs.readFileSync(path.join(c.root, 'home', 'sessions', id, 'insights.md'), 'utf8').trim(), out.trim());
    assert.ok(!c.calls().some((x) => x.input.includes('Measured in the last round')), 'the first request has no past');
    await c.run('say', id, 'and one more thing');
    await c.until(() => c.calls().some((x) => /YOU LEAD[^]*Measured in the last round[^]*gemini reached/.test(x.input)), 'the lead hears of it');
  });

  test('the person can change the lead in their own words', async () => {
    const c = computer(all);
    await c.run('just a question', '--lead', 'codex');
    await c.run('say', c.ids()[0], 'let gemini lead');
    await c.until(() => verbs(c.log(), 'SET').length > 1, 'the new lead');
    assert.equal(verbs(c.log(), 'SET').findLast((e) => e.key === 'lead').value, 'gemini');
  });

  test('a desktop app can ask, speak as a guest, and never pass for the person', async () => {
    const c = computer(['claude']);
    await c.run('build me something');
    const [id] = c.ids();
    const child = spawn(NODE, [...SCRIPT, 'mcp'], { cwd: c.root, env: c.env });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    const send = (o) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
    const call = (n, name, args) => send({ id: n, method: 'tools/call', params: { name, arguments: args } });
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
    send({ method: 'notifications/initialized' });
    send({ id: 2, method: 'tools/list' });
    call(3, 'session_status', { session: id });
    call(4, 'session_status', { session: '../../etc' });
    call(5, 'session_say', { session: id, text: 'ok', as: 'you' });
    await c.until(() => out.trim().split('\n').length === 5, 'five answers');
    child.stdin.end();
    const got = Object.fromEntries(out.trim().split('\n').map((l) => JSON.parse(l)).map((m) => [m.id, m.result]));
    assert.equal(got[1].serverInfo.name, 'sabha');
    assert.equal(got[2].tools.length, 5);
    assert.match(got[3].content[0].text, /waiting for your approval/);
    assert.equal(got[4].isError, true);
    assert.equal(verbs(c.log(), 'APPROVE').length, 0);
    assert.equal(verbs(c.log(), 'MSG').at(-1).who, 'guest');
  });

  test('a member cannot approve its own plan', async () => {
    const c = computer(['claude'], { SABHA_MEMBER: 'claude' });
    assert.match((await c.run('say', 'lotus-42', 'ok')).err, /only the person/);
  });

  test('a background team can never start another session', async () => {
    const c = computer(['claude'], { SABHA_RUNNER: 'lotus-42' });
    assert.match((await c.run('B:/~BUN/root/sabha.exe', '__work', 'lotus-42')).err, /cannot start sessions/);
    assert.deepEqual(c.ids(), []);
  });
});

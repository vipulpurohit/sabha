import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { antigravityRules, available, CLIS, customAgent, inspectAgents, run } from '../src/agents.js';
import { fileSummary, grepFiles, listFiles, parseSearchRequests, resolveScope } from '../src/search.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROGRAM = process.env.SABHA_PROGRAM && path.resolve(process.env.SABHA_PROGRAM); // the release tests a single-file build
const [NODE, SCRIPT] = PROGRAM ? [PROGRAM, []] : [process.execPath, [path.join(HERE, '..', 'bin', 'sabha.js')]];
const temps = [];
after(() => Promise.all(temps.map((d) => fs.promises.rm(d, { recursive: true, force: true }))));

function makeTemp(prefix = 'sabha-search-') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temps.push(root);
  return root;
}

function runCli(args, { cwd, env = {} }) {
  return new Promise((resolve) => {
    execFile(NODE, [...SCRIPT, ...args], {
      cwd,
      env: { ...process.env, SABHA_MEMBER: '', SABHA_IN: '', SABHA_RUNNER: '', ...env },
      timeout: 15_000,
    }, (e, out, err) => resolve({ code: e?.code ?? 0, out, err }));
  });
}

test('scoped search lists and greps safely while blocking escapes and skipping noise', () => {
  const base = makeTemp();
  const project = path.join(base, 'project');
  const notes = path.join(base, 'notes');
  const outside = path.join(base, 'outside');
  for (const d of [project, path.join(project, 'src'), path.join(project, '.git'), path.join(project, 'node_modules'), path.join(project, '.sabha'), notes, outside]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(path.join(project, 'README.md'), 'Hello world\nToken budget note\n');
  fs.writeFileSync(path.join(project, 'src', 'app.js'), 'export const token = 42;\nexport const other = "hello";\n');
  fs.writeFileSync(path.join(project, 'src', 'bin.dat'), Buffer.from([0x68, 0x00, 0x69]));
  fs.writeFileSync(path.join(project, 'src', 'huge.txt'), 'token\n'.repeat(1000));
  fs.writeFileSync(path.join(project, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(project, 'node_modules', 'dep.js'), 'token inside dep\n');
  fs.writeFileSync(path.join(project, '.sabha', 'secret.txt'), 'token inside .sabha\n');
  fs.writeFileSync(path.join(notes, 'codex-1.md'), 'Shared token finding\n');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'OUTSIDE_TOKEN\n');
  try {
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(project, 'escape.txt'));
    fs.symlinkSync(outside, path.join(project, 'escape-dir'));
  } catch { /* Windows without symlink privilege */ }

  const roots = [{ path: project, label: '' }, { path: notes, label: 'notes' }];
  const listed = listFiles(roots);
  assert.deepEqual(listed.files, ['README.md', 'src/app.js', 'src/bin.dat', 'src/huge.txt', 'notes/codex-1.md']);
  assert.equal(listed.truncated, false);
  assert.deepEqual(listFiles(roots, { glob: '*.js' }).files, ['src/app.js']);
  assert.deepEqual(listFiles(roots, { dir: 'notes' }).files, ['notes/codex-1.md']);
  fs.mkdirSync(path.join(project, 'notes'));
  fs.writeFileSync(path.join(project, 'notes', 'local.md'), 'project note\n');
  assert.deepEqual(listFiles(roots, { dir: 'notes' }).files, ['notes/local.md']);
  fs.rmSync(path.join(project, 'notes'), { recursive: true });
  assert.equal(listFiles(roots, { limit: 2 }).truncated, true);

  const hits = grepFiles(roots, 'token', { ignoreCase: true, maxFileBytes: 1024 });
  assert.deepEqual(hits.matches, [
    { file: 'README.md', line: 2, text: 'Token budget note' },
    { file: 'src/app.js', line: 1, text: 'export const token = 42;' },
    { file: 'notes/codex-1.md', line: 1, text: 'Shared token finding' },
  ]);
  assert.equal(hits.skippedBinary, 1);
  assert.equal(hits.skippedLarge, 1);
  assert.deepEqual(grepFiles(roots, 'token (', { literal: true }).matches, []);
  assert.throws(() => grepFiles(roots, 'token ('), /Invalid search pattern/);

  assert.throws(() => resolveScope('../outside', roots), /outside the allowed scope/);
  assert.throws(() => resolveScope(outside, roots), /outside the allowed scope/);
  assert.throws(() => listFiles(roots, { dir: '.git' }), /excluded from search/);
  assert.throws(() => listFiles(roots, { dir: 'node_modules' }), /excluded from search/);
  assert.throws(() => grepFiles(roots, 'token', { dir: '.sabha' }), /excluded from search/);
  fs.writeFileSync(path.join(project, 'long.txt'), 'a'.repeat(4200) + 'TARGET_END\n');
  assert.deepEqual(grepFiles(roots, 'TARGET_END$').matches.map((m) => [m.file, m.line]), [['long.txt', 1]]);
  assert.deepEqual(grepFiles(roots, 'a$').matches, []);
  fs.rmSync(path.join(project, 'long.txt'));
  if (fs.existsSync(path.join(project, 'escape.txt'))) {
    assert.throws(() => resolveScope('escape.txt', roots), /outside the allowed scope/);
    assert.throws(() => resolveScope('escape-dir', roots), /outside the allowed scope/);
  }
  assert.match(fileSummary(project, notes, { limit: 2 }), /^Project files: README\.md, src\/app\.js, …$/);
  assert.equal(fileSummary(os.homedir(), notes), '');
  assert.equal(fileSummary(makeTemp('sabha-empty-'), ''), '');
});

test('sabha files and grep lock SABHA_MEMBER to its own session scope', async () => {
  const base = makeTemp('sabha-cli-');
  const home = path.join(base, 'home');
  const projectA = path.join(base, 'proj-a');
  const projectB = path.join(base, 'proj-b');
  for (const d of [home, projectA, projectB]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(projectA, 'a.txt'), 'alpha findme\n');
  fs.writeFileSync(path.join(projectB, 'b.txt'), 'beta secret\n');
  const idA = 'lotus-12';
  const idB = 'cedar-34';
  for (const [id, cwd] of [[idA, projectA], [idB, projectB]]) {
    const notesDir = path.join(home, 'sessions', id, 'notes');
    fs.mkdirSync(notesDir, { recursive: true });
    fs.writeFileSync(path.join(home, 'sessions', id, 'log.jsonl'), JSON.stringify({ at: Date.now(), who: 'sabha', verb: 'START', cwd, root: cwd }) + '\n');
  }
  fs.writeFileSync(path.join(home, 'sessions', idA, 'notes', 'claude-1.md'), 'note findme\n');

  const memberEnv = { SABHA_HOME: home, SABHA_MEMBER: 'gemini', SABHA_IN: idA };
  const files = await runCli(['files'], { cwd: projectB, env: memberEnv });
  assert.equal(files.code, 0, files.err);
  assert.match(files.out, /a\.txt/);
  assert.match(files.out, /notes\/claude-1\.md/);
  assert.doesNotMatch(files.out, /b\.txt/);

  const grep = await runCli(['grep', 'findme'], { cwd: projectB, env: memberEnv });
  assert.equal(grep.code, 0, grep.err);
  assert.match(grep.out, /a\.txt:1: alpha findme/);
  assert.match(grep.out, /notes\/claude-1\.md:1: note findme/);

  const escape = await runCli(['grep', 'beta', projectB], { cwd: projectA, env: memberEnv });
  assert.notEqual(escape.code, 0);
  assert.match(escape.err, /outside the allowed scope/);

  const crossSession = await runCli(['files', '--session', idB], { cwd: projectA, env: memberEnv });
  assert.notEqual(crossSession.code, 0);
  assert.match(crossSession.err, /locked to session/);

  const blockedWrite = await runCli(['approve', idA], { cwd: projectA, env: memberEnv });
  assert.notEqual(blockedWrite.code, 0);
  assert.match(blockedWrite.err, /only the person/);

  // Simulate sandbox uv_uptime EPERM: active-session search must still resolve cwd without calling os.uptime().
  const noUptime = await runCli(
    ['files'],
    { cwd: projectB, env: { ...memberEnv, NODE_OPTIONS: '--import="data:text/javascript,import os from \'node:os\'; os.uptime = () => { throw new Error(\'uv_uptime EPERM\'); };"' } },
  );
  assert.equal(noUptime.code, 0, noUptime.err);
  assert.match(noUptime.out, /a\.txt/);
});

test('custom agent validation rejects unsafe configs and reports skipped entries', async () => {
  for (const [id, own, want] of [
    ['Bad Name', { cmd: [process.execPath] }, /invalid agent id/],
    ['claude', { cmd: [process.execPath] }, /reserved/],
    ['you', { cmd: [process.execPath] }, /reserved/],
    ['empty', { cmd: [] }, /non-empty array/],
    ['strbool', { cmd: [process.execPath], edit: 'false' }, /boolean/],
    ['badfmt', { cmd: [process.execPath], format: 'xml' }, /plain, json or jsonl/],
    ['badlvl', { cmd: [process.execPath], defaults: { level: 'extreme' } }, /defaults\.level/],
    ['badenv', { cmd: [process.execPath], env: { SABHA_MEMBER: 'you' } }, /cannot override SABHA_MEMBER/],
    ['badext', { cmd: [process.execPath], extract: { text: 'a' } }, /requires format json or jsonl/],
    ['badtok', { cmd: [process.execPath], format: 'json', extract: { tokens: { in: 'u' } } }, /extract\.tokens/],
    ['badthread', { cmd: [process.execPath], format: 'json', extract: { thread: 'sid' } }, /requires resumeArgs/],
    ['badmode', { cmd: [process.execPath], format: 'jsonl', extract: { textMode: 'merge' } }, /textMode/],
  ]) {
    assert.throws(() => customAgent(id, own), want, id);
  }

  const base = makeTemp('sabha-team-');
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const nonExec = path.join(base, 'not-exec.txt');
  fs.writeFileSync(nonExec, 'hello\n');
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({
    team: 'broken',
    agents: {
      good: { cmd: [process.execPath, '-e', 'console.log("ok")'] },
      broken: { cmd: [process.execPath], edit: 'false' },
      dirbin: { cmd: [base] },
      nonexec: { cmd: [nonExec] },
      missing: { cmd: ['definitely-not-a-real-sabha-binary-xyz'] },
    },
  }));
  const { found, skipped } = inspectAgents(JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')));
  assert.ok(found.good);
  assert.equal(found.good.edit, false);
  assert.equal(found.broken, undefined);
  assert.equal(found.dirbin, undefined);
  assert.equal(found.missing, undefined);
  assert.match(skipped.find((s) => s.id === 'dirbin').reason, /not an executable file/);
  if (process.platform !== 'win32') assert.match(skipped.find((s) => s.id === 'nonexec').reason, /not an executable file/);
  assert.deepEqual(skipped.map((s) => s.id).sort(), process.platform !== 'win32' ? ['broken', 'dirbin', 'missing', 'nonexec'] : ['broken', 'dirbin', 'missing']);

  const cli = await runCli(['team'], { cwd: base, env: { SABHA_HOME: home } });
  assert.notEqual(cli.code, 0);
  assert.match(cli.out, /broken skipped:.*boolean/);
  assert.match(cli.out, /dirbin skipped:.*not an executable file/);
  assert.match(cli.out, /missing skipped:.*not found/);
});

test('custom json and jsonl adapters expand args, preserve SABHA env and extract usage', async () => {
  const base = makeTemp('sabha-adapter-');
  const notes = path.join(base, 'notes');
  fs.mkdirSync(notes);
  const jsonScript = path.join(base, 'json-agent.cjs');
  fs.writeFileSync(jsonScript, `
    const prompt = require('node:fs').readFileSync(0, 'utf8');
    console.log(JSON.stringify({
      reply: { text: 'DONE>all mode=' + process.argv.slice(2).join('|') + ' env=' + process.env.CUSTOM_FLAG + ' member=' + process.env.SABHA_MEMBER + ' in=' + process.env.SABHA_IN + ' runner=' + (process.env.SABHA_RUNNER ?? 'none') },
      sess: { id: 't-1' },
      model: 'local-1',
      usage: { input: 30, cached: 10, output: 5 },
    }));
  `);
  const jsonlScript = path.join(base, 'jsonl-agent.cjs');
  fs.writeFileSync(jsonlScript, `
    console.log(JSON.stringify({ type: 'start', thread: 'jl-1' }));
    console.log(JSON.stringify({ type: 'file', created: ['out.txt'] }));
    console.log(JSON.stringify({ type: 'done', text: 'OK>all streamed', usage: { in: 12, out: 3 }, denied: 2 }));
  `);
  const missingUsageScript = path.join(base, 'nounused.cjs');
  fs.writeFileSync(missingUsageScript, `console.log(JSON.stringify({ text: 'OK>all no meter', thread: 'ignored-no-resume' }));`);
  const deltaScript = path.join(base, 'delta-agent.cjs');
  fs.writeFileSync(deltaScript, `
    console.log(JSON.stringify({ type: 'delta', chunk: 'OK>all ' }));
    console.log(JSON.stringify({ type: 'delta', chunk: 'streamed ' }));
    console.log(JSON.stringify({ type: 'delta', chunk: 'fragments' }));
  `);

  const cfg = {
    agents: {
      jagent: {
        cmd: [process.execPath, jsonScript],
        format: 'json',
        readOnlyArgs: ['--mode', '{mode}'],
        editArgs: ['--mode', '{mode}', '--write'],
        modelArgs: ['--model', '{model}'],
        levelArgs: ['--effort', '{level}'],
        resumeArgs: ['--resume', '{thread}'],
        env: { CUSTOM_FLAG: 'yes' },
        defaults: { model: 'm-def', level: 'low' },
        extract: {
          text: 'reply.text',
          thread: 'sess.id',
          model: 'model',
          tokens: { in: 'usage.input', cached: 'usage.cached', out: 'usage.output', inIncludesCached: true },
        },
      },
      jlagent: {
        cmd: [process.execPath, jsonlScript],
        format: 'jsonl',
        running: true,
        search: true,
        extract: {
          match: { type: 'done' },
          text: 'text',
          denied: 'denied',
          tokens: { in: 'usage.in', out: 'usage.out' },
        },
      },
      nometers: {
        cmd: [process.execPath, missingUsageScript],
        format: 'json',
        extract: { text: 'text', tokens: { in: 'usage.in', out: 'usage.out' } },
      },
      deltas: {
        cmd: [process.execPath, deltaScript],
        format: 'jsonl',
        extract: { match: { type: 'delta' }, text: 'chunk', textMode: 'append' },
      },
    },
  };
  const found = available(cfg);
  assert.equal(found.jagent.noSearch, true);
  assert.equal(found.jlagent.noSearch, false);

  const spent1 = { readings: [], denied: 0, made: [] };
  const got1 = await run({ ...found.jagent, id: 'jagent', model: 'm-1', level: 'high' }, 'hello', {
    cwd: base, notes, session: 'lotus-12', thread: 'prev-9', edit: false, spent: spent1,
  });
  assert.equal(got1.thread, 't-1');
  assert.equal(got1.model, 'local-1');
  assert.match(got1.text, /--mode\|read-only\|--model\|m-1\|--effort\|high\|--resume\|prev-9/);
  assert.match(got1.text, /env=yes member=jagent in=lotus-12 runner=none/);
  assert.deepEqual(spent1.readings, [[20, 10, 5]]);

  const spent2 = { readings: [], denied: 0, made: [] };
  const got2 = await run({ ...found.jlagent, id: 'jlagent' }, 'hello', {
    cwd: base, notes, session: 'lotus-12', edit: false, spent: spent2,
  });
  assert.equal(got2.text, 'OK>all streamed');
  assert.equal(spent2.denied, 2);
  assert.deepEqual(spent2.readings, [[12, 0, 3]]);

  const spent3 = { readings: [], denied: 0, made: [] };
  const got3 = await run({ ...found.nometers, id: 'nometers' }, 'hello', {
    cwd: base, notes, session: 'lotus-12', edit: false, spent: spent3,
  });
  assert.equal(got3.text, 'OK>all no meter');
  assert.equal(got3.thread, undefined, 'do not return thread when resumeArgs is absent');
  assert.deepEqual(spent3.readings, [undefined]);

  const spent4 = { readings: [], denied: 0, made: [] };
  const got4 = await run({ ...found.deltas, id: 'deltas' }, 'hello', {
    cwd: base, notes, session: 'lotus-12', edit: false, spent: spent4,
  });
  assert.equal(got4.text, 'OK>all streamed fragments');
});

test('noSearch agents can request scoped read-only search through sabha', async () => {
  const base = makeTemp('sabha-proto-');
  const notes = path.join(base, 'notes');
  fs.mkdirSync(path.join(base, '.git'), { recursive: true });
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(base, 'code.js'), 'export const magic = "needle-42";\n');
  fs.writeFileSync(path.join(base, '.git', 'config'), 'secret-in-git\n');
  const script = path.join(base, 'search-agent.cjs');
  fs.writeFileSync(script, `
    const prompt = require('node:fs').readFileSync(0, 'utf8');
    if (!prompt.includes('SEARCH RESULTS')) {
      console.log('SEARCH>sabha grep needle-42\\nSEARCH>sabha files .git');
    } else if (prompt.includes('code.js:1: export const magic = "needle-42";') && prompt.includes('excluded from search')) {
      console.log('FACT>all found needle-42 in code.js:1');
    } else {
      console.log('STUCK>all missing results: ' + prompt);
    }
  `);
  const found = available({ agents: { searcher: { cmd: [process.execPath, script] } } });
  const spent = { readings: [], denied: 0, made: [] };
  const got = await run({ ...found.searcher, id: 'searcher' }, 'find needle-42', {
    cwd: base, notes, session: 'lotus-12', edit: false, spent,
  });
  assert.equal(got.text, 'FACT>all found needle-42 in code.js:1');
  assert.equal(spent.readings.length, 2);
  assert.equal(spent.refusalRetries, 0, 'search continuations are not refusal retries');
  assert.equal(parseSearchRequests('FACT>all mentioned SEARCH>sabha grep foo'), null);
  assert.deepEqual(parseSearchRequests('SEARCH>sabha files --glob src/**'), [{ kind: 'files', tokens: ['--glob', 'src/**'] }]);
  assert.deepEqual(parseSearchRequests('`SEARCH>sabha files --glob src/**`'), [{ kind: 'files', tokens: ['--glob', 'src/**'] }]);
  assert.deepEqual(parseSearchRequests('**SEARCH>sabha files --glob src/****'), [{ kind: 'files', tokens: ['--glob', 'src/**'] }]);

  // Stateless multi-round search preserves earlier results, including on the search-limit turn.
  const multi = path.join(base, 'multi-search.cjs');
  fs.writeFileSync(path.join(base, 'two.js'), 'export const second = "beta-99";\n');
  fs.writeFileSync(multi, `
    const prompt = require('node:fs').readFileSync(0, 'utf8');
    if (prompt.includes('Search limit reached')) {
      const ok = prompt.includes('needle-42') && prompt.includes('beta-99');
      console.log(ok ? 'DONE>all kept both results at limit' : 'STUCK>all lost history at limit');
    } else if (!prompt.includes('needle-42')) {
      console.log('SEARCH>sabha grep needle-42');
    } else if (!prompt.includes('beta-99')) {
      console.log('SEARCH>sabha grep beta-99');
    } else {
      console.log('SEARCH>sabha files');
    }
  `);
  const multiFound = available({ agents: { multi: { cmd: [process.execPath, multi] } } });
  const multiSpent = { readings: [], denied: 0, made: [] };
  const multiGot = await run({ ...multiFound.multi, id: 'multi' }, 'collect both', {
    cwd: base, notes, session: 'lotus-12', edit: false, spent: multiSpent,
  });
  assert.equal(multiGot.text, 'DONE>all kept both results at limit');
  assert.equal(multiSpent.readings.length, 6);
  assert.equal(multiSpent.refusalRetries, 0);

  // Verify insightsText reports 0 refusal retries when search continuations ran with zero refusals.
  const home = path.join(base, 'rep-home');
  const sid = 'lotus-15';
  fs.mkdirSync(path.join(home, 'sessions', sid, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(home, 'sessions', sid, 'log.jsonl'), [
    { at: Date.now(), who: 'sabha', verb: 'START', cwd: base, root: base },
    { at: Date.now(), who: 'sabha', verb: 'TURN', agent: 'gemini', attempts: 3, refusalRetries: 0, tokens: { in: 10, cached: 0, out: 5 } },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n');
  const rep = await runCli(['insights', sid], { cwd: base, env: { SABHA_HOME: home } });
  assert.equal(rep.code, 0, rep.err);
  assert.match(rep.out, /\| gemini \| 1 \| – \| 10 \| 0 \| 5 \| 15 \| 1\/1 \| 0 \|/);
});

test('built-in read-only write restrictions remain intact', () => {
  const claudeArgs = CLIS.claude[0].args({ edit: false, notes: '/tmp/notes' });
  assert.equal(claudeArgs[claudeArgs.indexOf('--tools') + 1], 'Read,Glob,Grep,WebSearch,WebFetch');
  assert.equal(claudeArgs[claudeArgs.indexOf('--allowedTools') + 1], 'Read,Glob,Grep,WebSearch,WebFetch');

  const codexArgs = CLIS.codex[0].args({ edit: false, notes: '/tmp/notes' });
  assert.ok(codexArgs.includes('sandbox_mode=read-only'));
  assert.ok(codexArgs.includes('approval_policy=never'));

  assert.deepEqual(antigravityRules(false).permissions.deny, ['mcp(*)', 'write_file(*)', 'command(*)', 'run_command(*)']);
  assert.deepEqual(antigravityRules(true).permissions.deny, ['mcp(*)']);
  assert.equal(CLIS.gemini[0].noSearch, true);
});

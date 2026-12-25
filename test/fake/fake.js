// Stands in for a real AI CLI: speaks its output format, remembers its conversation, and answers by the step it is asked for.
import fs from 'node:fs';
import path from 'node:path';

const [me, ...args] = process.argv.slice(2);
const dir = process.env.FAKE_DIR;
let input = fs.readFileSync(0, 'utf8');
if (me === 'gemini') input = JSON.parse(input).message.content;
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const thread = me === 'claude' ? flag('--resume') : me === 'gemini' ? flag('--conversation') : args[1] === 'resume' ? args.at(-2) : undefined;
const mayWrite = args.includes('auto') || args.includes('sandbox_mode=workspace-write');
const own = thread ?? `${me}-${crypto.randomUUID()}`;                        // not the process number: Windows gives the same one out again
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ at: Date.now(), me, thread, own, mayWrite, args, input }) + '\n');

const calls = fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.own === own).map((c) => c.input);
const turns = calls.length;                                                    // the real Codex and Gemini count the whole conversation so far
const memory = calls.join('\n');

const fails = process.env.FAKE_FAILS === me;
const print = (o) => fs.writeSync(1, JSON.stringify(o) + '\n');
if (me === 'claude') print({ type: 'system', subtype: 'init', session_id: own, model: 'claude-fake-1' });
if (me === 'codex') print({ type: 'thread.started', thread_id: own });
if (me === 'gemini') print({ event: 'init', conversation_id: own, init: {} });
if (me === 'gemini' && !fails && !/was refused/.test(memory)) {                // its first turn reaches for a tool it may not use, as the real one does
  print({ event: 'result', result: { status: 'SUCCESS', response: '', denied_actions: [{ action: 'command', display_name: 'Bash' }] } });
  process.exit();
}

const steps = {
  'FIRST THOUGHTS': () => `Some words before the lines.\n- **IDEA>all** ${me} would start small\nASK>codex why not $uq?\nDEF $uq = the upload queue\n${/tiny job/.test(input) ? 'SMALL>all just do it' : `PROP>all the ${me} way`}\nCAN>all my part\nVOTE>${me === 'codex' ? 'claude' : 'codex'} fits best\n---\nLong detail of ${me}`,
  'CROSS-QUESTIONS': () => 'OK>all ^4 agreed\nWEIGH>codex for: quick; against: plain; better if: bold',
  'CHOOSE THE DIRECTION': () => `PICK>${me === 'codex' ? 'gemini' : 'codex'} it is best`,
  'CHECK THE PLAN': () => (me === 'gemini' ? 'NO>all the photos are missing' : 'OK>all it stands'),
  'YOU LEAD': () => {
    if (/has not started/.test(input)) return 'TASK>codex #1 kind:research redo the costs';
    if (/question for codex/.test(memory) && !/CROSS-QUESTIONS/.test(memory)) return 'ASK>codex is it safe?';
    if (/slow job/.test(memory) && !/Tasks:/.test(input)) return `TASK>${/slow job for gemini/.test(memory) ? 'gemini' : 'claude'} #1 kind:code +edit do the slow job`;
    if (/let gemini lead/.test(memory)) return 'SET lead=gemini';
    if (/The team checked your plan/.test(input)) return 'DEC>all Photos: real ones, because gemini is right';
    if (!/Tasks:/.test(input)) return 'PLAN>all small first\nDEC>all photos: none, because we have none\nTASK>claude #7 kind:code +edit review:gemini write out.txt\nTASK>gemini #8 kind:research after:#7 read out.txt';
    return 'SAY>you all is done\n---\nThe full answer';
  },
  'YOUR TASK': () => {
    if (/slow job/.test(input) && !/use tabs/.test(memory)) {
      if (mayWrite) fs.writeFileSync('before-interrupt.txt', 'first attempt');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25_000);
      return 'DONE>all #1 finished without hearing';
    }
    if (mayWrite) {
      fs.writeFileSync('out.txt', 'made by a fake\n');
      fs.writeFileSync('mine.txt', 'changed by a fake\n');
      if (me === 'claude') for (const [f, type] of [['out.txt', 'create'], ['mine.txt', 'update']]) print({ type: 'user', tool_use_result: { type, filePath: path.resolve(f) } });
      if (me === 'codex') print({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: path.resolve('out.txt'), kind: 'add' }, { path: path.resolve('mine.txt'), kind: 'update' }] } });
      if (me === 'gemini') for (const f of ['out.txt', 'mine.txt']) print({ event: 'step_update', step_update: { tool_name: 'write_file', state: 'DONE', tool_info: { parameters: { Path: path.resolve(f) } } } });
    }
    return `DONE>all #1 made it${/use tabs/.test(memory) ? ' with tabs' : ''}`;
  },
  'REVIEW task': () => {
    const seen = path.join(dir, 'reviewed');
    if (fs.existsSync(seen)) return 'OK>all #1 checked again';
    fs.writeFileSync(seen, '');
    return 'FIX>claude out.txt:1 no line for me';
  },
  'The review by': () => 'DONE>all fixed it',
  'SCORES.': () => ([...input.slice(input.lastIndexOf('SCORES.')).matchAll(/#(\d+) by (\w+)/g)].map(([, n, who]) => `RATE>${who} #${n} 4 good work`).join('\n') || 'RATE>codex 5 clear').concat(me === 'codex' ? '\nTIP>all the file list was missing' : ''),
  'YOU spoke to you by name': () => `ANS>you because it is simple${/get codex to/.test(input) ? '\nTASK>codex please redo the costs' : ''}`,
};
const at = Object.keys(steps).map((k) => [memory.lastIndexOf(k), k]).sort((a, b) => b[0] - a[0])[0][1];
const text = fails ? '' : steps[at]();

if (me === 'claude') print(fails ? { type: 'result', is_error: true, result: 'usage limit reached' } : { type: 'result', is_error: false, result: text, usage: { input_tokens: 10, cache_creation_input_tokens: 90, cache_read_input_tokens: 1000, output_tokens: 20 } });
if (me === 'codex') print(fails ? { type: 'turn.failed', error: { message: 'usage limit reached' } } : { type: 'item.completed', item: { type: 'agent_message', text } });
if (me === 'codex' && !fails) print({ type: 'turn.completed', usage: { input_tokens: 1100 * turns, cached_input_tokens: 1000 * turns, output_tokens: 20 * turns } });
if (me === 'gemini') print({ event: 'result', result: fails ? { status: 'ERROR', error: 'usage limit reached' } : { status: 'SUCCESS', response: text, usage: { input_tokens: 100 * turns, cache_read_tokens: 1000 * turns, output_tokens: 20 * turns } } });

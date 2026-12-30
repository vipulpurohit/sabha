// Stands in for a real AI CLI: speaks its output format, remembers its conversation, and answers by the step it is asked for.
import fs from 'node:fs';
import path from 'node:path';

const [me, ...args] = process.argv.slice(2);
const dir = process.env.FAKE_DIR;
if (args.at(-1) === 'models') {
  console.log(me === 'gemini' ? 'gemini-fake-low\tFake (Low)\ngemini-fake-high\tFake (High)' : JSON.stringify({ models: [['astra', 'Our most capable model.'], ['old-luna', 'Legacy fast model for simpler tasks.'], ['sol', 'For everyday work.'], ['luna', 'Fast and affordable.']]
    .map(([slug, description]) => ({ slug, description, visibility: 'list', supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh'].map((effort) => ({ effort })) })) }));
  process.exit();
}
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
  'YOU ARE FIRST': () => {
    if (/just a question/.test(memory)) return 'SAY>you the answer';
    if (/a bank page/.test(memory) && /ASK>you/.test(input)) return 'ASK>you Which bank: money or river?';
    return `Some words before the lines.\n- **PLAN>all** kind:code +edit ${/slow job/.test(memory) ? 'do the slow job' : 'small first'}\n${/SIZE>all/.test(memory) ? 'SIZE>all high many parts to join.\n' : ''}DEF $uq = the upload queue\nDEC>all photos: none, because we have none\n${/just one part/.test(memory) ? '' : 'FEAT>all Photos: one of each bike\nFEAT>all slider: a moving banner\n'}${/tiny job|slow job/.test(memory) ? 'SMALL>all just do it\n' : ''}---\nSpec of ${me}`;
  },
  'YOU ARE SECOND': () => /second doubt/.test(memory) && !/YOU: big/.test(memory) ? 'ASK>you Big or small?' : `PLAN>all kind:code +edit write out.txt for $uq\nFEAT>all photos: a big one of each bike\nDEC>all Photos: real ones, because ${me} is right\n---\nBetter spec of ${me}`,
  'YOU LEAD': () => {
    if (/bring it to life/.test(input)) return 'GO>all';
    if (/has not started/.test(input)) return 'TASK>codex #1 kind:research redo the costs';
    if (/let gemini lead/.test(input)) return 'SET lead=gemini';
    if (/one more thing/.test(input)) return 'TASK>claude #7 kind:code +edit write out.txt';
    if (/a big one/.test(input)) return 'TALK>all a new page';
    return 'SAY>you all is done\n---\nThe full answer';
  },
  'YOUR TASK': () => {
    if (/shy job/.test(memory) && !/Try it first/.test(memory)) return 'STUCK>all #1 I cannot edit in this turn';
    if (/slow job/.test(memory) && !/use tabs/.test(memory)) {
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
  'WEIGH THE IDEAS': () => [...calls.findLast((c) => c.includes('WEIGH THE IDEAS')).matchAll(/^ {2}([FP]\d+): (.*)$/gm)]
    .map(([, name, text]) => `WEIGH>all ${name} ${/slider/.test(text) ? '1x1' : { claude: '5x3', codex: '4 × 3', gemini: /hotos/.test(text) ? '1x1' : '5x2' }[me]} because`).join('\n'),
  'CHECK THE RESULT': () => {
    const rate = [...input.matchAll(/RATE>(\w+) #(\d+)/g)].map(([, who, n]) => `RATE>${who} #${n} 4 good work`).join('\n');
    return `${me === 'gemini' ? 'FIX>all #1 out.txt:1 no line for me' : 'OK>all #1 it stands'}\n${rate}${me === 'codex' ? '\nTIP>all the file list was missing' : ''}`;
  },
  'YOU FINISH THIS': () => {
    if (mayWrite) fs.appendFileSync('out.txt', 'a line for gemini\n');
    return 'SAY>you all is done\n---\nThe full answer';
  },
  'YOU spoke to you by name': () => `ANS>you because it is simple${/get codex to/.test(input) ? '\nTASK>codex please redo the costs' : ''}`,
};
const at = Object.keys(steps).map((k) => [memory.lastIndexOf(k), k]).sort((a, b) => b[0] - a[0])[0][1];
const text = fails ? '' : steps[at]();

if (me === 'claude') print(fails ? { type: 'result', is_error: true, result: 'usage limit reached' } : { type: 'result', is_error: false, result: text, usage: { input_tokens: 10, cache_creation_input_tokens: 90, cache_read_input_tokens: 1000, output_tokens: 20 } });
if (me === 'codex') print(fails ? { type: 'turn.failed', error: { message: 'usage limit reached' } } : { type: 'item.completed', item: { type: 'agent_message', text } });
if (me === 'codex' && !fails) print({ type: 'turn.completed', usage: { input_tokens: 1100 * turns, cached_input_tokens: 1000 * turns, output_tokens: 20 * turns } });
if (me === 'gemini') print({ event: 'result', result: fails ? { status: 'ERROR', error: 'usage limit reached' } : { status: 'SUCCESS', response: text, usage: { input_tokens: 100 * turns, cache_read_tokens: 1000 * turns, output_tokens: 20 * turns } } });

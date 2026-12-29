// Lets desktop apps that speak MCP look into a session and talk to the team: `sabha mcp`. JSON-RPC, one message per line.
import readline from 'node:readline';
import { approve, list, say, status } from './session.js';
import { readNote } from './store.js';
import { sessionTable } from './pick.js';

const session = { type: 'string', description: 'The session id, such as lotus-42' };
const TOOLS = {
  list_sessions: {
    description: 'Lists the sabha sessions on this computer: teams of AI tools (Claude, Codex, Gemini and others) that work on something together. Call it before starting work somebody may already be doing.',
    properties: {}, annotations: { readOnlyHint: true },
    run: () => (list().length ? sessionTable(list()) : 'There are no sessions.'),
  },
  session_status: {
    description: 'What is happening in a sabha session: goal, phase, who does what right now, tasks, result, latest messages. Use it when the person names a session id. Do not do the same work again yourself; join with session_say.',
    properties: { session }, required: ['session'], annotations: { readOnlyHint: true },
    run: (a) => status(a.session),
  },
  session_note: {
    description: 'The full text behind a line of a session that ends in see:name, for example claude-2.',
    properties: { session, name: { type: 'string' } }, required: ['session', 'name'], annotations: { readOnlyHint: true },
    run: (a) => readNote(a.session, a.name),
  },
  session_say: {
    description: 'Says something to the team of a session; members at work hear it at once. Start with @member to speak to one. Only for what the person wants said, or for your own contribution when the person asked you to take part.',
    properties: { session, text: { type: 'string' }, as: { type: 'string', description: 'Your own name, such as claude-desktop' } }, required: ['session', 'text', 'as'],
    run: async (a) => (await say(a.session, a.text, guest(a.as)), `Said in ${a.session}. Ask session_status in a while for the answers.`),
  },
  session_approve: {
    description: 'Approves the plan a session is waiting with, after which the team may change files. Only when the person has seen the plan and told you to approve it. If the status shows a warning about the level, they must have chosen the level too.',
    properties: { session, level: { type: 'string', enum: ['low', 'mid', 'high', 'xhigh'], description: 'Only if the plan proposes a level: the one the person chose' } }, required: ['session'], annotations: { destructiveHint: true },
    run: async (a) => (await approve(a.session, a.level), `Approved. The team of ${a.session} starts work.`),
  },
};

/** A guest keeps a name of its own; it can never pass for the person. */
export function guest(name) {
  const n = String(name ?? '').toLowerCase().replace(/[^\w-]+/g, '-').slice(0, 30);
  return !n || ['you', 'sabha', 'all'].includes(n) ? 'guest' : n;
}

async function answer({ method, params = {} }, version) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'sabha', version } };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, annotations: t.annotations, inputSchema: { type: 'object', properties: t.properties, required: t.required ?? [] } })) };
  if (method !== 'tools/call') throw Object.assign(new Error(`Unknown method ${method}`), { code: -32601 });
  try {
    if (!Object.hasOwn(TOOLS, params.name)) throw new Error(`There is no tool ${params.name}`);
    return { content: [{ type: 'text', text: await TOOLS[params.name].run(params.arguments ?? {}) }] };
  } catch (e) {
    return { content: [{ type: 'text', text: e.message }], isError: true };
  }
}

export function serve(version) {
  readline.createInterface({ input: process.stdin }).on('line', async (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id === undefined || !message.method) return;                 // a notification needs no answer
    const reply = await answer(message, version).then((result) => ({ result }), (e) => ({ error: { code: e.code ?? -32603, message: e.message } }));
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...reply }) + '\n');
  });
}

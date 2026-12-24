// The keyboard, with a paste taken as one piece. Terminals mark a paste with two codes; without this every pasted line
// would count as Enter. A long paste shows as [paste 1: 18 lines] while typing and is sent in full.
// shortcut: a terminal that does not mark pastes still sends each line on its own; look at the time between keys if one turns up
import { PassThrough } from 'node:stream';

const [FROM, TO] = ['\x1b[200~', '\x1b[201~'];
const LONG = 200;
const keys = new PassThrough();
const pastes = [];
let held = '';

function insert(raw) {
  // control codes in pasted text could move the cursor or press keys
  const text = raw.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '').trim();
  const lines = text.split('\n').length;
  if (lines === 1 && text.length <= LONG) return text;
  pastes.push(text);
  return `[paste ${pastes.length}: ${lines > 1 ? `${lines} lines` : `${text.length} characters`}] `;
}

/** Everything typed so far, without a paste that is still arriving. */
export function take(chunk) {
  held += chunk;
  let ready = '';
  for (;;) {
    const from = held.indexOf(FROM);
    const to = from < 0 ? -1 : held.indexOf(TO, from);
    if (to < 0) {
      const cut = from < 0 ? (/\x1b\[20?0?$/.exec(held)?.index ?? held.length) : from; // the mark itself may come in two pieces
      ready += held.slice(0, cut);
      held = held.slice(cut);
      return ready;
    }
    ready += held.slice(0, from) + insert(held.slice(from + FROM.length, to));
    held = held.slice(to + TO.length);
  }
}

/** The line as the person means it, with every paste in full. */
export const expand = (line) => line.replace(/\[paste (\d+): \d+ (?:lines|characters)\]/g, (mark, n) => pastes[n - 1] ?? mark);

const onData = (d) => keys.write(take(d));

export function open() {
  process.stdin.setEncoding('utf8').on('data', onData).setRawMode(true).resume();
  process.stdout.write('\x1b[?2004h');
  process.on('exit', unmark);
  return keys;
}

const unmark = () => process.stdout.write('\x1b[?2004l');

export function close() {
  process.off('exit', unmark);
  unmark();
  process.stdin.off('data', onData).setRawMode(false).pause();
}

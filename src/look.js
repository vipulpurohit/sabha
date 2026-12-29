// Pictures of a finished page, taken by sabha itself: browsers do not start inside the sandboxes of the members, so without this
// nobody would see what they made.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const LIMIT = 45_000;
const VIEWS = [{ name: 'desktop', width: 1280, height: 1400, most: 3, mobile: false }, { name: 'phone', width: 390, height: 1400, most: 2, mobile: true }];

/** A Chrome, Edge or Chromium on this computer, or nothing. */
export function browser() {
  const { env, platform } = process;
  const names = { darwin: ['Google Chrome', 'Microsoft Edge', 'Chromium', 'Brave Browser'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`),
    win32: [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [path.join(d, 'Google/Chrome/Application/chrome.exe'), path.join(d, 'Microsoft/Edge/Application/msedge.exe')]) }[platform]
    ?? (env.PATH ?? '').split(path.delimiter).flatMap((d) => ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].map((n) => path.join(d, n)));
  return names.find((f) => fs.existsSync(f));
}

/** The page to look at: one the team made, best an index.html, else the index.html of the project. */
export function page(cwd, made) {
  const pages = [...made].filter((f) => /\.html?$/i.test(f)).sort((a, b) => /index\.html?$/i.test(b) - /index\.html?$/i.test(a) || a.length - b.length);
  return [...pages, 'index.html'].find((f) => fs.existsSync(path.join(cwd, f)));
}

/** Writes pictures of the page into `to`. Gives their names and plain facts about the page. */
export async function pictures(file, to, bin = browser()) {
  if (!bin) throw new Error('no Chrome, Edge or Chromium was found');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sabha-look-'));
  const child = spawn(bin, ['--headless=new', '--no-first-run', '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  const gone = new Promise((resolve) => { child.on('close', resolve); child.on('error', resolve); });
  let socket, timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('the browser took too long')), LIMIT); });
  const early = gone.then(() => { throw new Error('the browser closed'); });
  try {
    return await Promise.race([late, early, shoot()]);
  } finally {
    clearTimeout(timer);
    socket?.close();
    child.kill();
    await gone;
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  async function shoot() {
    const address = await new Promise((resolve) => {
      let text = '';
      child.stderr.on('data', (d) => {
        const m = /ws:\/\/\S+(?=\s)/.exec(text += d);
        if (m) resolve(m[0]);
      });
    });
    const tab = (await (await fetch(`http://${new URL(address).host}/json`)).json()).find((t) => t.type === 'page');
    socket = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve); socket.addEventListener('error', () => reject(new Error('the browser did not answer'))); });
    const waiting = new Map();
    const errors = new Set();
    socket.addEventListener('message', ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) waiting.get(m.id)(m);
      if (m.method === 'Runtime.exceptionThrown') errors.add((m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).split('\n')[0].slice(0, 150));
    });
    let n = 0;
    const call = (method, params = {}) => new Promise((resolve, reject) => {
      waiting.set(++n, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      socket.send(JSON.stringify({ id: n, method, params }));
    });
    const js = async (expression) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    await call('Page.enable');
    await call('Runtime.enable');
    const files = [], facts = [];
    for (const { name, width, height, most, mobile } of VIEWS) {
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      await call('Page.navigate', { url: pathToFileURL(file).href });
      await new Promise((r) => setTimeout(r, 1500));
      // once through the page, so that what loads or appears on scrolling is in the pictures
      await js(`(async () => { for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 20000); y += 700) { scrollTo({ top: y, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 80)); } scrollTo({ top: 0, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 300)); })()`);
      const seen = await js(`({ tall: document.documentElement.scrollHeight, sideways: document.documentElement.scrollWidth > ${width}, broken: [...document.images].filter((i) => i.getAttribute('src') && !i.naturalWidth && !i.closest('details:not([open])')).length })`);
      for (let k = 0; k < most && k * height < seen.tall; k++) {
        const { data } = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: k * height, width, height: Math.min(height, seen.tall - k * height), scale: 1 } });
        files.push(`look-${name}-${k + 1}.png`);
        fs.writeFileSync(path.join(to, files.at(-1)), Buffer.from(data, 'base64'));
      }
      facts.push(`${name}: ${seen.tall} px long${seen.sideways ? ', SCROLLS SIDEWAYS' : ''}${seen.broken ? `, ${seen.broken} BROKEN IMAGES` : ''}`);
    }
    if (errors.size) facts.push(`script errors: ${[...errors].slice(0, 3).join('; ')}`);
    return { files, facts };
  }
}

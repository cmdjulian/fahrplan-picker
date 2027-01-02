// Starts the real serve.py for one test, with its own folder and port.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {programme} from './data.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));
// The owner's own copies of the app listen here.
const TAKEN = [8040, 8047], ANCHOR = 'const meter=(';

/** A copy of the page that lets tests call its inner functions through self.X. The shipped page has no such door. */
export function withInner(html) {
  const found = html.split(ANCHOR).length - 1;
  if (found !== 1) throw Error(`The tests reach into the page at "${ANCHOR}", which is in index.html ${found} times instead of once. Choose a new ANCHOR in tests/browser/server.js.`);
  return html.replace(ANCHOR, () => `self.X=(f,a)=>eval(f)(a);\n${ANCHOR}`);
}

async function freePort() {
  for (;;) {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const {port} = probe.address();
    probe.close();
    await once(probe, 'close');
    if (!TAKEN.includes(port)) return port;
  }
}

/**
 * plan: the saved plan, or null for a first start. feeds: what the internet would answer, {schedule, workshops}, each as JSON.
 * A feed that is missing answers like a lost connection. inner: serve the page with self.X.
 */
export async function startServer({plan = null, feeds = {}, inner = false} = {}) {
  const base = mkdtempSync(join(tmpdir(), 'talk-picker-test-')), root = join(base, 'root'), home = join(base, 'home');
  const write = (path, json) => writeFileSync(path, JSON.stringify(json));
  let child, log = '';
  const stop = async () => {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {const gone = once(child, 'exit'); child.kill('SIGKILL'); await gone}
  };
  const remove = async () => {await stop(); rmSync(base, {recursive: true, force: true})};
  try {
    mkdirSync(root);
    mkdirSync(home);
    const html = readFileSync(join(repo, 'index.html'), 'utf8');
    writeFileSync(join(root, 'index.html'), inner ? withInner(html) : html);
    for (const name of ['fonts', 'player.js']) symlinkSync(join(repo, name), join(root, name));
    for (const [name, json] of Object.entries(programme())) write(join(root, `${name}.json`), json);
    if (plan) write(join(root, 'picks.json'), plan);
    const source = name => {
      const path = join(base, `${name}-feed.json`);
      if (feeds[name]) write(path, feeds[name]);
      return pathToFileURL(path).href;
    };
    const urls = [source('schedule'), source('workshops')];
    // Somebody else may take the port between looking and starting, so it is tried again.
    for (let i = 0; i < 5; i++) {
      const port = await freePort(), url = `http://127.0.0.1:${port}`;
      log = '';
      child = spawn(process.env.PYTHON || 'python3', ['-B', join(repo, 'serve.py'), root, String(port), ...urls], {
        stdio: ['ignore', 'ignore', 'pipe'],
        // Nothing listens on the proxy port, so the server cannot reach the internet. BROWSER keeps it from opening one.
        env: {...process.env, FORCE_COLOR: undefined, NO_COLOR: '1', FAHRPLAN_HOME: home, BROWSER: 'true', http_proxy: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', no_proxy: '127.0.0.1,localhost'},
      });
      let failed = null;
      child.on('error', e => {failed = e});
      child.stderr.on('data', x => {log += x});
      for (let n = 0; n < 200 && !failed && child.exitCode === null; n++) {
        const up = await fetch(`${url}/app`).then(r => r.ok, () => false);
        // An answer counts only if our own process still runs, otherwise it came from somebody else.
        if (up && child.exitCode === null) return {
          url, root, home, stop, remove,
          log: () => log,
          /** The plan as serve.py saved it, or null. */
          picks: () => existsSync(join(root, 'picks.json')) ? JSON.parse(readFileSync(join(root, 'picks.json'), 'utf8')) : null,
        };
        await new Promise(r => setTimeout(r, 50));
      }
      await stop();
      if (failed) throw failed;
      if (!log.includes('Address already in use')) break;
    }
    throw Error(`serve.py did not start.\n${log}`);
  } catch (e) {
    await remove();
    throw e;
  }
}

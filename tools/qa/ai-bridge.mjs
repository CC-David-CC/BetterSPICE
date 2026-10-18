// QA: AI collaboration through the real bridge. Starts `bspice serve` on a private port, opens the UI in headless
// Chrome with its agent relay pointed at that port, then runs scripts/mcp-e2e.mjs (an MCP client driving the UI)
// and saves screenshots of what the user would see.
//   node tools/qa/ai-bridge.mjs [--url http://localhost:4390/] [--port 47816]
import { spawn } from 'node:child_process';
import path from 'node:path';
import { launch, sleep, opt, root, OUT, URL0 } from './lib.mjs';

const port = opt('--port', '47816');
const exe = path.join(root, 'target', 'debug', 'bspice.exe');
const serve = spawn(exe, ['serve', '--port', port], { stdio: ['ignore', 'pipe', 'pipe'] });
let serveLog = '';
serve.stdout.on('data', d => { serveLog += d; });
serve.stderr.on('data', d => { serveLog += d; });
await sleep(1500);

const { browser, page, boot, ev, shot, takeErrors } = await launch({ width: 1920, height: 1080 });
await page.goto(URL0, { waitUntil: 'load' });
await page.evaluate(p => localStorage.setItem('bspice.agentPort', p), port);
await boot();
await sleep(1500);
const connected = await ev(() => document.body.innerText.includes('Follow AI'));
console.log('UI loaded, relay port', port, connected);

const child = spawn(process.execPath, [path.join(root, 'scripts', 'mcp-e2e.mjs'), '--port', port, '--out', path.join(OUT, 'mcp-e2e')], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BSPICE_PORT: port } });
let out = '';
child.stdout.on('data', d => { out += d; process.stdout.write(d); });
child.stderr.on('data', d => { out += d; process.stderr.write(d); });
let shots = 0;
const timer = setInterval(async () => { if (shots < 6) { shots++; await shot('ai-live-' + shots).catch(() => {}); } }, 2500);
const code = await new Promise(r => child.on('exit', r));
clearInterval(timer);
await sleep(500);
await shot('ai-final');
const st = await ev(() => ({ parts: window.__bsState.C.doc.peek().parts.map(p => p.id), activity: document.body.innerText.match(/ai:[\w-]+/g)?.slice(0, 5) }));
console.log('mcp-e2e exit', code, 'UI doc parts:', st.parts.join(','), 'activity authors:', st.activity);
console.log('page errors:', takeErrors().filter(e => !/404/.test(e)));
console.log('serve log tail:', serveLog.slice(-600));
await browser.close();
serve.kill();
process.exit(code ?? 1);

// real-exe.py: the exe's control API is on its own free port (BS_AGENT_PORT), never port 1, which headless bspice runs
// use to mean "no window" (an exe on port 1 took their requests: HX3 round 2). Also with --env BSPICE_PORT=1.
//   python tools/qa/real-exe.py --exe <harness exe> --identifier <id> --port <p> --scratch <dir> -- node tools/qa/real-exe-port.mjs
import { connect, sleep } from './real-exe-lib.mjs';
import { execSync } from 'node:child_process';
const port = Number(process.env.BS_AGENT_PORT), pid = process.env.BS_PID;
const { page, browser, ev } = await connect();
await sleep(4000);
const listen = execSync('netstat -ano', { encoding: 'utf8' }).split('\n').filter(l => /LISTENING/.test(l));
const mine = listen.filter(l => l.trim().endsWith(' ' + pid) || l.trim().split(/\s+/).pop() !== undefined).filter(l => l.includes(`127.0.0.1:${port} `));
const onPort1 = listen.filter(l => /127\.0\.0\.1:1 /.test(l)).map(l => l.trim().split(/\s+/).pop());
const toasts = await ev(() => [...document.querySelectorAll('.toast')].map(t => t.textContent));
let f = 0; const check = (ok, w, x = '') => { if (!ok) f++; console.log((ok ? 'PASS ' : 'FAIL ') + w + (x ? '  ' + x : '')); };
check(port > 1, 'BS_AGENT_PORT is a real port', String(port));
check(mine.length > 0, 'something listens on the agent port', mine.join(' | ').trim());
check(!toasts.some(t => /control API is off/.test(t)), 'no "AI agents cannot connect" notice', toasts.join(' | ').slice(0, 200));
// does the listener on the agent port belong to the app's process tree? ask the hello method
const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=x&agent=probe`);
const reply = await new Promise(r => { ws.onmessage = m => r(String(m.data)); ws.onerror = () => r('error'); ws.onopen = () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'hello' })); setTimeout(() => r('timeout'), 5000); });
check(/Not authenticated|token/.test(reply), 'the agent port answers as the BetterSPICE control API', reply.slice(0, 120));
check(!onPort1.includes(pid), 'the app does not listen on port 1', onPort1.join(','));
try { ws.close(); } catch {}
await browser.disconnect();
process.exit(f ? 1 : 0);

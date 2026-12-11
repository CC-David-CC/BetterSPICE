// MCP Apps check: `bspice mcp` as a client that declares io.modelcontextprotocol/ui sees it, and the page it serves
// draws the circuit and the plot of a real tool result inside a sandboxed frame with a no-network CSP.
// Steps: initialize with the extension, tools/list (_meta.ui), resources/read (the page), open_circuit + simulate tran
// and op; then a host page in headless Chrome frames the page, answers ui/initialize, sends the tool results and takes
// screenshots. Any network request from the frame fails the check.
// Run: node tools/qa/mcp-app-check.mjs --bspice <path to bspice.exe> [--shots <dir>] [--example basics/rc-charge.bsc]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { opt, root, launch, sleep } from './lib.mjs';

const bspice = opt('--bspice', path.join(root, 'target', 'release', 'bspice.exe'));
const shots = opt('--shots', path.join(root, 'target', 'qa', 'mcp-app'));
const example = opt('--example', 'basics/rc-charge.bsc');
fs.mkdirSync(shots, { recursive: true });
let failed = 0, total = 0;
const check = (name, ok, detail = '') => { total++; if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); };

// ---- the server, as an MCP client that declares the extension
const UI = 'io.modelcontextprotocol/ui', MIME = 'text/html;profile=mcp-app', KEY = 'betterspice/view';
const srv = spawn(bspice, ['mcp'], { env: { ...process.env, BSPICE_PORT: '1', BSPICE_HEADLESS: '1', BSPICE_MCP_APPS: '' }, stdio: ['pipe', 'pipe', 'inherit'] });
const waits = new Map();
readline.createInterface({ input: srv.stdout }).on('line', l => { let m; try { m = JSON.parse(l); } catch { return; } const w = waits.get(m.id); if (w) { waits.delete(m.id); w(m); } });
let seq = 0;
const rpc = (method, params = {}) => new Promise((ok, fail) => {
  const id = ++seq;
  const t = setTimeout(() => fail(new Error(method + ' timed out')), 120000);
  waits.set(id, m => { clearTimeout(t); ok(m); });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});

const results = {};
try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'mcp-app-check' }, capabilities: { extensions: { [UI]: { mimeTypes: [MIME] } } } });
  check('initialize offers resources', !!init.result?.capabilities?.resources);
  const tl = (await rpc('tools/list')).result.tools;
  const sim = tl.find(t => t.name === 'simulate'), add = tl.find(t => t.name === 'add_part');
  check('simulate links the page', sim?._meta?.ui?.resourceUri === 'ui://betterspice/view');
  check('add_part does not', !add?._meta);
  const rl = (await rpc('resources/list')).result.resources;
  check('the page is listed', rl.some(r => r.uri === 'ui://betterspice/view' && r.mimeType === MIME));
  const rr = (await rpc('resources/read', { uri: 'ui://betterspice/view' })).result.contents[0];
  check('the page is read', rr.mimeType === MIME && rr.text.length > 10000, `${rr.text.length} bytes`);
  const doc = JSON.parse(fs.readFileSync(path.join(root, 'examples', example), 'utf8'));
  results.open = (await rpc('tools/call', { name: 'open_circuit', arguments: { json: doc } })).result;
  check('open_circuit carries the circuit', results.open?._meta?.[KEY]?.circuit?.parts?.length === doc.parts.length);
  const stop = doc.sim?.simulate?.stop ?? 0.01;
  results.tran = (await rpc('tools/call', { name: 'simulate', arguments: { analysis: 'tran', stop, maxStep: doc.sim?.simulate?.maxStep ?? stop / 1000 } })).result;
  const plot = results.tran?._meta?.[KEY]?.plot;
  check('simulate carries the plot', !!plot && plot.x.length > 10 && plot.series.length > 0, plot ? `${plot.x.length} points, ${plot.series.length} series` : JSON.stringify(results.tran).slice(0, 300));
  check('the model text is unchanged', results.tran.content?.[0]?.type === 'text' && !results.tran.structuredContent);
  results.op = (await rpc('tools/call', { name: 'simulate', arguments: { analysis: 'op' } })).result;
  check('op carries values', (results.op?._meta?.[KEY]?.values?.length ?? 0) > 0);
  fs.writeFileSync(path.join(shots, 'results.json'), JSON.stringify({ tran: results.tran._meta[KEY].plot.series.map(s => s.name) }, null, 1));

  // ---- the page in a host frame: sandboxed, no network
  const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; worker-src 'none'";
  const page = rr.text.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`);
  const { browser, page: host, errors } = await launch({ width: 900, height: 820 });
  const net = [];
  host.on('request', q => { const u = q.url(); if (!/^(data:|about:|blob:)/.test(u)) net.push(u); });
  await host.setContent(`<!doctype html><html><body style="margin:0;background:#1a1a1a"><iframe id="f" sandbox="allow-scripts" style="width:880px;height:800px;border:0"></iframe></body></html>`);
  await host.evaluate((html, res) => {
    const f = document.getElementById('f');
    const log = (window.__log = []);
    window.addEventListener('message', e => {
      const m = e.data; log.push(m.method ?? ('reply ' + m.id));
      const post = x => f.contentWindow.postMessage({ jsonrpc: '2.0', ...x }, '*');
      if (m.method === 'ui/initialize') post({ id: m.id, result: { protocolVersion: '2026-01-26', hostInfo: { name: 'check', version: '1' }, hostCapabilities: {}, hostContext: { theme: 'dark', displayMode: 'inline' } } });
      if (m.method === 'ui/notifications/initialized') {
        post({ method: 'ui/notifications/tool-input', params: { arguments: { analysis: 'tran' } } });
        post({ method: 'ui/notifications/tool-result', params: res });
      }
      if (m.method === 'ui/notifications/size-changed') window.__size = m.params;
    });
    f.srcdoc = html;
  }, page, results.tran);
  const frame = async () => { for (let i = 0; i < 100; i++) { const fr = host.frames().find(x => x !== host.mainFrame()); if (fr) return fr; await sleep(100); } throw new Error('no frame'); };
  const fr = await frame();
  await fr.waitForFunction(() => window.__bsMcp && window.__bsMcp.status().state === 'ready', { timeout: 30000 });
  await sleep(1200);
  const st = await fr.evaluate(() => window.__bsMcp.status());
  check('the frame shows the circuit', st.parts === doc.parts.length, JSON.stringify(st));
  check('the frame shows the plot', st.plot > 0);
  const log = await host.evaluate(() => window.__log);
  check('the handshake ran', log[0] === 'ui/initialize' && log.includes('ui/notifications/initialized'), log.join(', '));
  check('the page asked for its height', !!(await host.evaluate(() => window.__size)), JSON.stringify(await host.evaluate(() => window.__size)));
  await host.screenshot({ path: path.join(shots, 'tran.png') });
  // hover the plot for the values
  const box = await (await fr.$('.mv-plot canvas')).boundingBox();
  await host.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await sleep(500);
  await host.screenshot({ path: path.join(shots, 'tran-hover.png') });
  // wheel zoom on the schematic
  const sch = await (await fr.$('.mv-sch')).boundingBox();
  await host.mouse.move(sch.x + sch.width / 2, sch.y + sch.height / 2);
  for (let i = 0; i < 3; i++) { await host.mouse.wheel({ deltaY: -120 }); await sleep(80); }
  await sleep(400);
  await host.screenshot({ path: path.join(shots, 'tran-zoom.png') });
  // the operating point
  await host.evaluate(res => document.getElementById('f').contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: res }, '*'), results.op);
  await sleep(800);
  const st2 = await fr.evaluate(() => window.__bsMcp.status());
  check('op shows the values', st2.values > 0, JSON.stringify(st2));
  await host.screenshot({ path: path.join(shots, 'op.png') });
  check('no network request', net.length === 0, net.slice(0, 5).join(' '));
  check('no page error', !errors.some(e => e.startsWith('pageerror')), errors.slice(0, 5).join(' | '));
  console.log('errors (console):', errors.length ? errors.slice(0, 8).join('\n  ') : 'none');
  await browser.close();
} catch (e) {
  check('run', false, String(e?.stack ?? e));
} finally {
  srv.kill();
}
console.log(`${total - failed}/${total} passed. Shots: ${shots}`);
process.exit(failed ? 1 : 0);

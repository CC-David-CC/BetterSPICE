// docs/AGENT_API.md names arguments the tool schemas must carry (bspice app takes its flags from the schemas, a typed MCP
// client only sends what they list): run_analysis `all`, get_report `html`, open_example / import_file `newTab`. And the
// window's run_analysis error lists every analysis.
//
// Behaviour test (item 3.7): the old test regexed `crates/bs-cli/src/mcp.rs`, `docs/AGENT_API.md`, `ui/src/agent/bridge.ts`
// and `crates/bs-cli/src/main.rs` as text. Here the real `bspice mcp` server is started and its `tools/list` answer is
// read (that JSON is what a typed client binds to), the window's own dispatcher is asked with a wrong analysis name, and
// the CLI prints its own import usage. The AGENT_API.md assertion stays a docs-consistency text check (brief section 2:
// docs scans are an exception; it is the docs side of the same contract).
// Run: node --test ui/tests/hd-agent-api.test.mjs   (needs a bspice build: BSPICE_BIN, else target/…/debug/bspice.exe)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startUi } from './command-table.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const exe = [process.env.BSPICE_BIN, process.env.BSPICE_EXE, process.env.BSPICE,
  path.join(root, 'target', 'debug', 'bspice.exe'), path.join(root, 'target', 'debug', 'bspice'),
  path.join(root, 'target', 'release', 'bspice.exe'), path.join(root, 'target', 'release', 'bspice')].find(p => p && fs.existsSync(p));
const noExe = exe ? false : 'no bspice binary: set BSPICE_BIN (cargo build -p bs-cli)';
const env = { ...process.env, BSPICE_PORT: '1', BSPICE_HEADLESS: '1' };

/** Run one CLI command to the end (30 s limit) and give back its output. */
function runCli(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { windowsHide: true, env });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error(`bspice ${args.join(' ')} did not finish in 30 s. stderr: ${err.slice(0, 500)}`)); }, 30000);
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    p.on('close', code => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

/** `bspice mcp` over stdio: initialize, then tools/list. Resolves with the served tool list. */
function mcpTools() {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, ['mcp'], { windowsHide: true, env });
    let out = '', err = '', settled = false;
    const timer = setTimeout(() => { p.kill(); reject(new Error(`bspice mcp did not answer tools/list in 30 s. stderr: ${err.slice(0, 500)}`)); }, 30000);
    const take = () => {
      if (settled) return;
      const replies = out.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const init = replies.find(r => r.id === 1), list = replies.find(r => r.id === 2);
      if (!init || !list) return;
      settled = true; clearTimeout(timer);
      p.stdin.end(); // the server answers until stdin closes, then exits
      resolve({ server: init.result?.serverInfo, tools: list.result?.tools ?? [], stderr: err });
    };
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', d => { out += d; take(); });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => { clearTimeout(timer); reject(e); });
    const send = m => p.stdin.write(JSON.stringify(m) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ui-test', version: '0' } } });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  });
}

const served = exe ? mcpTools() : null;
const ui = await startUi();
// the bridge import below starts the live engine, whose first module loads are still in flight when the tests end;
// closing the loader under it only logs "transport was disconnected" from the product. The process ends here anyway.
after(() => ui.close(true));

test('the tool schemas carry the arguments the docs name', { skip: noExe }, async () => {
  const { tools } = await served;
  const docs = fs.readFileSync(path.join(root, 'docs', 'AGENT_API.md'), 'utf8');
  assert.ok(tools.length, 'the server serves its tools');
  for (const [name, arg] of [['run_analysis', 'all'], ['get_report', 'html'], ['open_example', 'newTab'], ['import_file', 'newTab']]) {
    const tool = tools.find(t => t.name === name);
    assert.ok(tool, `${name} is served`);
    assert.equal(tool.inputSchema?.properties?.[arg]?.type, 'boolean', `${name} takes ${arg}`);
    // KEEP, docs consistency: the docs side of the same contract (brief section 2 keeps doc scans as an exception)
    assert.match(docs, new RegExp(`\\b${arg}\\b`), `AGENT_API.md names ${arg}`);
  }
});

test('the window names every analysis when run_analysis gets a wrong parameter', async () => {
  const B = await ui.load('/src/agent/bridge.ts');
  // a wrong analysis name: the refusal lists every analysis the window runs
  const r = await B.callAsAgent('run_analysis', { analysis: 'sweep' });
  assert.ok(r && r.error, 'the window refuses an analysis it does not know');
  for (const analysis of ['op', 'tran', 'ac', 'dc', 'noise', 'pz', 'loopgain']) assert.ok(r.error.message.includes(analysis), `${analysis} is named: ${r.error.message}`);
  assert.match(r.error.message, /Use op, tran, ac, dc, noise, pz or loopgain\./);
  // a parameter that names no analysis (`kind` instead of `analysis`): the refusal names the parameter and every analysis
  const m = await B.callAsAgent('run_analysis', { analysis: 'ac', kind: 'ac' });
  assert.ok(m && m.error, 'the window refuses a parameter run_analysis does not take');
  assert.match(m.error.message, /run_analysis has no parameter "kind"/);
  assert.match(m.error.message, /The analysis is named by "analysis" \(op, tran, ac, dc, noise, pz or loopgain\)/);
  assert.doesNotMatch(m.error.message, /\(op, tran, ac or dc\)/, 'the old, shorter list is gone');
});

test('the usage and the import tool name the LTspice schematic', { skip: noExe }, async () => {
  const help = await runCli(['import', '--help']);
  assert.equal(help.code, 0, `bspice import --help: ${help.err}`);
  assert.match(help.out, /bspice import <file\.kicad_sch\|\.kicad_pro\|\.SchDoc\|\.PrjPcb\|\.zip\|\.epro\|\.epro2\|\.eprj\|\.asc\|\.ms11-\.ms14\|\.cir\|\.net\|\.sp>/);
  const { tools } = await served;
  assert.match(tools.find(t => t.name === 'import_file').description, /LTspice \(\.asc\)/);
});

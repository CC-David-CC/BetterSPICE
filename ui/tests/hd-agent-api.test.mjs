// docs/AGENT_API.md names arguments the tool schemas must carry (bspice app takes its flags from the schemas, a typed MCP
// client only sends what they list): run_analysis `all`, get_report `html`, open_example / import_file `newTab`. And the
// window's run_analysis error lists every analysis. Run: node --test ui/tests/hd-agent-api.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = f => readFileSync(root + f, 'utf8');
/** The `tool("<name>", ...` definition of crates/bs-cli/src/mcp.rs, up to the next one. */
function tool(name) {
  const s = read('crates/bs-cli/src/mcp.rs');
  const i = s.search(new RegExp('tool\\(\\s*"' + name + '",'));
  assert.ok(i >= 0, `tool ${name}`);
  const j = s.indexOf('tool(', i + 8);
  return s.slice(i, j < 0 ? undefined : j);
}

test('the tool schemas carry the arguments the docs name', () => {
  for (const [name, arg] of [['run_analysis', 'all'], ['get_report', 'html'], ['open_example', 'newTab'], ['import_file', 'newTab']]) {
    assert.ok(tool(name).includes(`"${arg}": {"type": "boolean"`), `${name} takes ${arg}`);
    assert.ok(new RegExp(`\\b${arg}\\b`).test(read('docs/AGENT_API.md')), `docs name ${arg}`);
  }
});

test('the window names every analysis when run_analysis gets a wrong parameter', () => {
  const b = read('ui/src/agent/bridge.ts');
  assert.ok(b.includes('(op, tran, ac, dc, noise, pz or loopgain)'));
  assert.ok(!b.includes('(op, tran, ac or dc)'));
});

test('the usage and the import tool name the LTspice schematic', () => {
  assert.match(read('crates/bs-cli/src/main.rs'), /bspice import <file\.kicad_sch\|\.kicad_pro\|\.SchDoc\|\.PrjPcb\|\.zip\|\.epro\|\.epro2\|\.eprj\|\.asc\|\.ms11-\.ms14\|\.cir\|\.net\|\.sp>/);
  assert.match(tool('import_file'), /LTspice \(\.asc\)/);
});

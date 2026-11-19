// Builds web/mcp-tools.json, the tool list of the hosted web app's MCP server (https://app.bspicesim.com/mcp), from the
// tool list of the desktop MCP server (crates/bs-cli/src/mcp.rs). Usage:
//   BSPICE_PORT=1 node scripts/web/gen-mcp-tools.mjs <path to bspice(.exe)>
// The web app leaves out what needs the disk or the desktop (saving, the user library on disk, reports, the ngspice check,
// events, the drawing gate that runs in Rust), and drops the `path` argument of open_circuit and import_file.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const exe = process.argv[2];
if (!exe) { console.error('usage: node scripts/web/gen-mcp-tools.mjs <bspice executable>'); process.exit(2); }
const input = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'gen', version: '1' } } },
  { jsonrpc: '2.0', id: 2, method: 'tools/list' },
].map(m => JSON.stringify(m)).join('\n') + '\n';
const r = spawnSync(exe, ['mcp'], { input, encoding: 'utf8', timeout: 20000, env: { ...process.env, BSPICE_PORT: '1' } });
const lines = (r.stdout || '').split('\n').filter(Boolean).map(l => JSON.parse(l));
const all = lines.find(l => l.id === 2)?.result?.tools;
if (!all) { console.error('no tools/list answer', r.stderr); process.exit(1); }

export const LEFT_OUT = ['save_circuit', 'create_part', 'create_symbol', 'get_report', 'verify_circuit', 'get_events', 'check_drawing', 'list_parts'];
const NO_PATH = ['open_circuit', 'import_file'];
const RULE = /Drawing for the user: library symbols[^]*?Pass `justify` only when it must be drawn that way\./;
const tools = [];
for (const t of all) {
  if (LEFT_OUT.includes(t.name)) continue;
  const props = { ...t.inputSchema.properties };
  delete props.justify; delete props.purpose;
  if (NO_PATH.includes(t.name)) delete props.path;
  let description = t.description.replace(RULE, 'Draw it the way an engineer would: library symbols, wires between neighbouring parts, no shorts, no wire through a part.');
  description = description.replace(/ \(app only\)/g, '');
  if (t.name === 'open_circuit') description = 'Open a circuit from `json` (a document {bsc:1, name, parts:[], wires:[], labels:[], probes:[]} starts a new circuit). It opens in a new tab and never replaces the user\'s work.';
  if (t.name === 'import_file') description = 'Import a KiCad, EasyEDA Pro, LTspice or Multisim schematic or a SPICE netlist given as `name` (with its extension) + `base64` (the file bytes) or `text`, and open it. Returns the import report.';
  // the owner's wording for the browser app: every part runs on its generic model, vendor SPICE models need the desktop app
  const WEB_MODELS = 'In the browser app every part runs on its generic model; vendor SPICE models need the desktop app.';
  description = description.replace(/ vendor models run in ngspice at \.temp\./, '');
  if (t.name === 'model_info') description = `Key figures of the model a part or part number runs on, each marked with where the number comes from. ${WEB_MODELS} \`id\` is a part number or a part's model id from get_circuit.`;
  if (t.name === 'place_part') description += ` ${WEB_MODELS}`;
  tools.push({ name: t.name, description, inputSchema: { type: 'object', properties: props, required: (t.inputSchema.required || []).filter(k => k in props) } });
}
const out = fileURLToPath(new URL('../../web/mcp-tools.json', import.meta.url));
writeFileSync(out, JSON.stringify(tools, null, 1) + '\n');
console.log(`${tools.length} of ${all.length} tools written to web/mcp-tools.json`);

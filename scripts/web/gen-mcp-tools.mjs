// Builds web/mcp-tools.json, the tool list of the hosted web app's MCP server (https://app.bspicesim.com/mcp), from the
// tool list of the desktop MCP server (crates/bs-cli/src/mcp.rs). Usage:
//   BSPICE_PORT=1 node scripts/web/gen-mcp-tools.mjs <path to bspice(.exe)>
// The web app leaves out what needs the disk or the desktop (saving, the user library on disk, reports, the ngspice check,
// events, the drawing gate that runs in Rust, FMEA, derating, the BOM, model import and the SPICE and Faust exports), and
// drops the `path` argument of open_circuit and import_file. Its simulate and run_analysis run the open circuit in the
// WASM engine: op, tran, ac, dc, noise, pz and loopgain, no uploads (open_circuit {json} carries a document). Every text
// cut below must be found, so a changed desktop text stops this script instead of leaving a claim the web app cannot keep.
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

export const LEFT_OUT = ['save_circuit', 'create_part', 'create_symbol', 'get_report', 'verify_circuit', 'get_events', 'check_drawing', 'list_parts',
  'fmea', 'get_derating', 'get_bom', 'import_model', 'export_spice', 'export_faust'];
const NO_PATH = ['open_circuit', 'import_file'];
const RUNS = ['simulate', 'run_analysis'];
const WEB_ANALYSES = ['op', 'tran', 'ac', 'dc', 'noise', 'pz', 'loopgain'];
// the arguments of the desktop-only analyses (tf, sens, four) and of an upload
const NOT_IN_RUNS = ['param', 'freq', 'harmonics', 'grid', 'periods', 'content', 'base64', 'name'];
function cut(text, piece, what) {
  if (!text.includes(piece)) { console.error(`${what}: the desktop text no longer has ${JSON.stringify(piece)}. Update scripts/web/gen-mcp-tools.mjs.`); process.exit(1); }
  return text.replace(piece, '');
}
const RULE = /Drawing for the user: library symbols[^]*?Pass `justify` only when it must be drawn that way\./;
const tools = [];
for (const t of all) {
  if (LEFT_OUT.includes(t.name)) continue;
  const props = { ...t.inputSchema.properties };
  delete props.justify; delete props.purpose;
  if (NO_PATH.includes(t.name)) delete props.path;
  if (RUNS.includes(t.name)) {
    for (const k of NOT_IN_RUNS) delete props[k];
    props.analysis = { ...props.analysis, enum: props.analysis.enum.filter(a => WEB_ANALYSES.includes(a)) };
    props.out = { ...props.out, description: t.name === 'simulate' ? 'noise / pz: the output net, e.g. OUT or V(OUT,REF)' : 'ac: also plot this net. noise and pz: the output net, e.g. OUT or V(OUT,REF)' };
    if (t.name === 'simulate') props.settle = { ...props.settle, description: "tran: start of each signal's settled block, default the last 10 %" };
    else delete props.settle;
  }
  if (t.name === 'import_file') {
    props.name = { type: 'string', description: 'the file name with its extension, at most 128 characters' };
    props.base64 = { type: 'string', description: 'the file bytes as standard base64' };
    props.content = { type: 'string', description: 'the file as UTF-8 text' };
  }
  let description = t.description.replace(RULE, 'Draw it the way an engineer would: library symbols, wires between neighbouring parts, no shorts, no wire through a part.');
  description = description.replace(/ \(app only\)/g, '');
  if (t.name === 'open_circuit') description = 'Open a circuit from `json` (a document {bsc:1, name, parts:[], wires:[], labels:[], probes:[]} starts a new circuit). It opens in a new tab and never replaces the user\'s work.';
  if (t.name === 'import_file') description = 'Import a KiCad, EasyEDA Pro, LTspice or Multisim schematic or a SPICE netlist given as `name` (with its extension) + `base64` (the file bytes) or `content` (its text), and open it. Returns the import report.';
  if (t.name === 'simulate') {
    const i = description.indexOf(', tf {out, source}'), j = description.indexOf('. Numbers may be SI');
    description = cut(description, i >= 0 && j > i ? description.slice(i, j) : ', tf {out, source} ... THD)', 'simulate');
  }
  if (t.name === 'run_analysis') {
    for (const piece of [' / tf {out, source} / sens {out, param} / four {out, freq, harmonics, grid, periods, settle}', ", the transfer function's gain and resistances, the sensitivity table, the Fourier harmonics and THD", ', tf: gain and impedances, sens: the output and the rows that move it most, four: the harmonic table and THD']) description = cut(description, piece, 'run_analysis');
  }
  if (RUNS.includes(t.name) && /(tf|sens|four)/.test(description)) { console.error(`${t.name}: the description still names tf, sens or four. Update scripts/web/gen-mcp-tools.mjs.`); process.exit(1); }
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

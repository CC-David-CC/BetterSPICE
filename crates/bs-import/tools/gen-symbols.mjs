// Generates crates/bs-import/data/symbols.json from the editor pin tables (ui/src/editor/symbols/pins.ts,
// ext-pins.ts, iclayout.ts): for every type and variant the pin names (DEVICES.md order) and local grid offsets,
// so imported parts land exactly on the pins the editor draws. Run: node crates/bs-import/tools/gen-symbols.mjs
// (Node >= 23.6 strips TypeScript types natively.)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const symDir = join(root, 'ui', 'src', 'editor', 'symbols');
const dir = join(tmpdir(), 'bs-import-gen-' + process.pid);
mkdirSync(dir, { recursive: true });
const fix = s => s.replace(/^import type .*$/gm, '').replace(/from '\.\/(iclayout|pins|ext-pins)'/g, "from './$1.ts'");
let pins = fix(readFileSync(join(symDir, 'pins.ts'), 'utf8'));
const hasExt = existsSync(join(symDir, 'ext-pins.ts'));
pins = pins.replace(/const EXT = import\.meta\.glob\([^;]*;/, hasExt ? "import * as EXTMOD from './ext-pins.ts';\nconst EXT = { x: EXTMOD } as Record<string, any>;" : 'const EXT = {} as Record<string, any>;');
writeFileSync(join(dir, 'pins.ts'), pins);
writeFileSync(join(dir, 'iclayout.ts'), fix(readFileSync(join(symDir, 'iclayout.ts'), 'utf8')));
if (hasExt) writeFileSync(join(dir, 'ext-pins.ts'), fix(readFileSync(join(symDir, 'ext-pins.ts'), 'utf8')));
const P = await import(pathToFileURL(join(dir, 'pins.ts')).href);
const IC = await import(pathToFileURL(join(dir, 'iclayout.ts')).href);
const BASE = P.EXT_BASE || {};
const CORE_IC_VARIANTS = { reg: Object.keys(P.REG_TITLE || {}), gatedrv: ['low', 'high_boot', 'half_bridge', 'isolated'], pwmctl: ['vmode', 'cmode', 'hyst', 'cot', 'pfc_tm', 'llc', 'qr'] };
const out = {};
for (const [type, d] of Object.entries(P.PINS)) {
  const t = { kind: d.kind, variants: {} };
  if (d.kind === 'two') {
    t.names = d.names; t.vertical = d.vertical;
  } else if (d.kind === 'fixed') {
    for (const [v, list] of Object.entries(d.variants)) t.variants[v] = { names: list.map(p => p[0]), pins: list.map(p => [p[1], p[2]]) };
  } else {
    const params = (BASE[type] && BASE[type].params) || {};
    const vs = new Set(['*', ...((BASE[type] && BASE[type].variants) || []).map(v => v.id), ...(CORE_IC_VARIANTS[type] || [])]);
    for (const v of vs) {
      try {
        const spec = d.spec(v === '*' ? undefined : v, params);
        const L = IC.icLayout(spec);
        t.variants[v] = { names: spec.pins.map(p => p.name), sides: spec.pins.map(p => p.side), pins: L.pins, title: spec.title, minW: spec.minW || 4 };
      } catch (e) { /* variant needs params we do not know */ }
    }
  }
  out[type] = t;
}
const file = join(root, 'crates', 'bs-import', 'data', 'symbols.json');
writeFileSync(file, JSON.stringify({ generated_by: 'crates/bs-import/tools/gen-symbols.mjs', source: 'ui/src/editor/symbols/{pins,ext-pins,iclayout}.ts', types: out }, null, 0) + '\n');
console.log(`wrote ${file}: ${Object.keys(out).length} types`);

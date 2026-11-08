// Loads the editor's pin table (ui/src/editor/symbols/pins.ts + iclayout.ts) so examples and the validator use
// exactly the pin offsets the editor draws (docs/SYMBOLS.md is generated from the same table).
// Node >= 23.6 strips TypeScript types natively; the two files are copied to a temp folder with explicit
// .ts import specifiers because Node's ESM loader needs file extensions.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const symDir = process.env.BS_SYMDIR || join(root, 'ui', 'src', 'editor', 'symbols');

function load(name) {
  return readFileSync(join(symDir, name), 'utf8')
    .replace(/^import type .*$/gm, '')
    .replace(/from '\.\/iclayout'/g, "from './iclayout.ts'")
    .replace(/from '\.\/mcu-code'/g, "from './mcu-code.ts'");
}
// pins.ts pulls the extension table in with Vite's import.meta.glob; Node has no glob, so swap it for a static import.
const pinsSrc = load('pins.ts').replace(/const EXT = import\.meta\.glob\([^;]*;/,
  existsSync(join(symDir, 'ext-pins.ts')) ? "import * as __ext from './ext-pins.ts'; const EXT = { ext: __ext };" : 'const EXT = {};');
const icSrc = load('iclayout.ts');
const extSrc = existsSync(join(symDir, 'ext-pins.ts')) ? load('ext-pins.ts') : '';
const mcuSrc = existsSync(join(symDir, 'mcu-code.ts')) ? load('mcu-code.ts') : '';
const hash = createHash('sha1').update(pinsSrc).update(icSrc).update(extSrc).update(mcuSrc).digest('hex').slice(0, 12);
const dir = join(tmpdir(), 'bs-editor-pins-' + hash);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'pins.ts'), pinsSrc);
writeFileSync(join(dir, 'iclayout.ts'), icSrc);
if (extSrc) writeFileSync(join(dir, 'ext-pins.ts'), extSrc);
if (mcuSrc) writeFileSync(join(dir, 'mcu-code.ts'), mcuSrc);
const pins = await import(pathToFileURL(join(dir, 'pins.ts')).href);
const ic = await import(pathToFileURL(join(dir, 'iclayout.ts')).href);

export const PINS = pins.PINS;
export const EXT_BASE = pins.EXT_BASE || {};
export const pinOffsets = pins.pinOffsets;
export const editorPinNames = pins.pinNames;

/** IC box (grid units) for an IC-kind type, or null. */
export function icBox(type, variant, params) {
  const d = PINS[type];
  if (!d || d.kind !== 'ic') return null;
  const L = ic.icLayout(d.spec(variant, params));
  const G = 20;
  return L.box.map(v => v / G);
}

/** Body extents parsed from docs/SYMBOLS.md ("(x0, y0) – (x1, y1)") keyed by "type" and "type:variant". */
export function bodyExtents() {
  const md = readFileSync(join(root, 'docs', 'SYMBOLS.md'), 'utf8');
  const out = {};
  const re = /^\| `([a-z0-9]+)` \| ([^|]*) \|[^|]*\| \(([-\d.]+), ([-\d.]+)\) – \(([-\d.]+), ([-\d.]+)\) \|$/gm;
  let m;
  while ((m = re.exec(md))) {
    const box = [m[3], m[4], m[5], m[6]].map(Number);
    const vars = m[2].trim();
    if (vars === '–' || vars === 'default') out[m[1]] = box;
    if (vars !== '–') for (const v of vars.split(',').map(s => s.trim())) out[m[1] + ':' + v] = box;
  }
  return out;
}

// Generates docs/SYMBOLS.md from pins.ts + the symbol drawings (dev.html?symdoc=1 prints it; see dev.tsx).
import { CATALOG } from './catalog';
import { PINS } from './pins';
import { icLayout, LABEL_CH, TITLE_CH } from './iclayout';
import { symbolDef, symbolBBox, canonicalState } from './index';

const G = 20;
const r1 = (v: number) => Math.round(v * 100) / 100;
const pt = (x: number, y: number) => `(${r1(x)}, ${r1(y)})`;

function variantsOf(type: string): (string | undefined)[] {
  const d = PINS[type], info = CATALOG[type];
  if (!info?.variants) return [undefined];
  // only list variants that change pins or the body; others share the default row
  if (d.kind === 'fixed') return info.variants.map(v => v.id).filter((v, i) => i === 0 || !!d.variants[v]);
  if (d.kind === 'ic') return info.variants.map(v => v.id);
  return [info.variants[0].id];
}

function bodyText(type: string, variant?: string): string {
  const s = canonicalState(type, variant);
  const def = symbolDef(type);
  if (CATALOG[type]?.twoPin) return `centred, ${r1((def.body ?? 20) / G)} long × ${r1(2 * (def.half ?? 10) / G)} wide`;
  const b = symbolBBox(def, s);
  return `${pt(b[0] / G, b[1] / G)} – ${pt(b[2] / G, b[3] / G)}`;
}

export function symbolsMarkdown(): string {
  const L: string[] = [];
  L.push('# Symbols and pin positions (contract)');
  L.push('');
  L.push('Generated from `ui/src/editor/symbols/pins.ts` and the symbol drawings (`ui/src/editor/symbols/`). Do not edit by hand: change the table, then regenerate with `npm run dev` → `/src/editor/dev.html?symdoc=1` (owned by the editor agent).');
  L.push('');
  L.push('## Coordinates');
  L.push('');
  L.push('- Grid units, x to the right, **y down** (screen), 1 unit = 20 world px. Pin offsets below are relative to the part origin at rotation 0, listed in the pin order of `docs/DEVICES.md`. A `.bsc` part stores absolute pins: `pin = origin + T(offset)`.');
  L.push('- Orientation `T` = optional mirror, then `r` quarter turns clockwise: mirror `(x, y) → (−x, y)`; one clockwise quarter turn `(x, y) → (−y, x)`. So r=1: `(−y, x)`, r=2: `(−x, −y)`, r=3: `(y, −x)`. The editor recovers origin and orientation from the stored pins (tries the 8 combinations, unmirrored first); pins that match none are drawn as a dashed fallback box.');
  L.push('- **Two-pin parts** (marked *two-pin*) are stretchable: the two pins may be any distance ≥ 2 apart along one grid axis (or even diagonal); the body is drawn centred between them and the rest is lead. Default placement length is 4.');
  L.push('- **Body extent** is the box (rotation 0, grid units, relative to the origin) covered by the drawing excluding the leads. Route wires around it; a wire must only touch a part at its pin points. Wires join only at endpoints (pins, wire ends, labels on the same point).');
  L.push('');
  L.push('## Connectivity rules');
  L.push('');
  L.push('The editor (`ui/src/engine/topology.ts`, `ui/src/editor/flatten.ts`) and the Rust netlister implement exactly these rules.');
  L.push('');
  L.push('1. **Points.** Part pins, wire endpoints, local labels, global labels, power flags, sheet ports and sheet pins are connection points. Everything on the same grid point is one net. Wires join only at their endpoints (a point lying inside a wire does not connect; the editor splits wires at such T-junctions when editing).');
  L.push('2. **Names (per sheet).** Local labels (`labels`), global labels (`globals`), power flags (`power`, by `net`) and sheet ports (`ports`) share **one name namespace inside a sheet**: equal names join their nets.');
  L.push('3. **Ground.** Every `gnd` part without a name joins net 0 (the main ground). A power flag is ground when its `style` is `gnd` or its `net` is `GND` or `0` (case-insensitive); `chassis` and other names (VSS, AGND, …) are ordinary named nets.');
  L.push('3a. **Isolated grounds.** A `gnd` part whose `p.net` is a name other than empty, `GND` or `0` (`ISO1`, `PGND_SEC`) is an isolated ground domain: it is a named point of that global net, like a power flag of the same name (it joins the flags, global labels and the labels of that name in its sheet, and names the net), and it does not join net 0. The first symbol of each domain carries the isolation barrier from the domain to net 0: `r_iso` (default 1 GΩ) in parallel with `c_iso` (default 10 pF), taken from the first symbol of the domain that sets each. Transformers, optocouplers and isolators couple domains; a wire or label that joins a domain to net 0 or to another domain is warning `W_ISO_TIED`.');
  L.push('4. **Across sheets.** Global labels and power flags are global: the same name is the same net in every sheet. Local labels and ports are local to their sheet instance. A child port named `X` connects to the parent sheet symbol pin named `X` (pin position: left `[x, y + offset]`, right `[x + w, y + offset]`, top `[x + offset, y]`, bottom `[x + offset, y + h]` with sheet `at = [x, y]`, `size = [w, h]`).');
  L.push('5. **Flattening.** Each sheet instance gets the prefix of its path (`S1/`, `S1/S2/`). Part ids, local label names and probe labels / part references are prefixed (`S1/R3`, `S1/VOUT`); globals, power flags and `gnd` keep their meaning. Child port `X` of instance `S1` and the parent pin `X` of sheet `S1` both become the local name `S1:X`. The live editor flattens this way before handing the circuit to the engine (each instance in its own coordinate block), so engine results map back by prefix.');
  L.push('6. **Graphics** (`graphics`) never connect.');
  L.push('8. **Buses.** `buses` (bus wire segments) and `busEntries` are drawing aids: they never connect anything by geometry. A label whose name is a vector (`D[0..7]`, `D[7:0]`) is a bus label: it names the bus it sits on and is **not** a net name. Bus members join by their ordinary net labels (`D3` on a wire joins every other `D3` in the same name namespace, rule 2); a bus label `D[0..7]` declares the members `D0`…`D7` for grouping (logic analyzer).');
  L.push('7. **Net names** (results, cross-probing): a net with a label / power / global name uses that name (local names with the sheet prefix, e.g. `S1/VOUT`); the ground net is `0`; any other net is `N@x,y` (with the sheet prefix) where `x,y` is its lexicographically smallest connection point in that sheet (smallest x, then smallest y). Parts use their flat id (`S1/R3`).');
  L.push('9. **Custom symbols** (`"symbol"` on a part, docs/SYMBOL_FORMAT.md). The part’s `pins` stay the device pins in device order. A `symPins` entry that lists several symbol pins (`["2", "tab"]`) makes the extra package pins connection points of the **same net** as the device pin (the editor joins them; the live engine input gets one label `~aux:<part>:<k>` per tie). Symbol pins not listed in `symPins` (and `nc` pins) are drawn but never connect.');
  L.push('');
  L.push('## Fixed and two-pin layouts');
  L.push('');
  L.push('| type | variant | pins (name (x, y)) in DEVICES.md order | body extent |');
  L.push('|---|---|---|---|');
  for (const type of Object.keys(CATALOG)) {
    const d = PINS[type];
    if (!d || d.kind === 'ic' || d.kind === 'gen') continue;
    const info = CATALOG[type];
    // one row per distinct (pins, body); variants that share it are listed together
    const rows = new Map<string, { vs: string[]; pins: string; body: string }>();
    for (const v of info.variants ? info.variants.map(x => x.id) : [undefined]) {
      const names = info.pinNames(v), offs = info.pins(v);
      const pins = names.map((n, k) => `${n} ${pt(offs[k][0], offs[k][1])}`).join(', ');
      const body = bodyText(type, v);
      const key = pins + '|' + body;
      const r = rows.get(key);
      if (r) { if (v) r.vs.push(v); } else rows.set(key, { vs: v ? [v] : [], pins, body });
    }
    for (const r of rows.values()) L.push(`| \`${type}\` | ${r.vs.join(', ') || '–'} | ${d.kind === 'two' ? `*two-pin*, default ${r.pins}` : r.pins} | ${r.body} |`);
  }
  L.push('');
  L.push('## Generic IC boxes');
  L.push('');
  L.push('Types drawn as a labelled box (timer555, reg, pwmgen, ctrl, pwmctl, gatedrv, ledctl, chgctl, hbridge, supervisor, adc, dac, sh, vco, pfd, divider, pid, filter, fsm, lut, deadtime, softstart, uvlo, ocp, dff, counter4) are laid out by one formula from a pin table (`name:side`, side = l / r / t / b, in DEVICES.md pin order):');
  L.push('');
  L.push('1. Group the pins by side, keeping table order within each side. Left and right pins run top to bottom, top and bottom pins run left to right.');
  L.push('2. Pitch is 2. A side with n pins puts pin k (0-based) at offset `2k − (n − 1)` along that side (so n odd has a pin at 0; n = 2 gives −1, +1).');
  L.push(`3. Width W (grid, even, ≥ 4, or the type's minimum: reg uses 6). With Ll, Lr = the longest pin name (characters) on the left / right side, cl, cr = the same but only when that side has an odd pin count (else 0), Lt = title length, and px widths \`ℓ = ${LABEL_CH}·chars\` for names, \`τ = ${TITLE_CH}·Lt\` for the title:`);
  L.push('   - title shares the centre row when cl or cr > 0 and the box has top pins or only one row; it gets its own top row when cl or cr > 0, there are no top pins and rows > 1; otherwise it sits at the centre alone.');
  L.push(`   - need = max(6 + ℓ(Ll) + 10 + ℓ(Lr) + 6, shared ? 6 + ℓ(cl) + 10 + τ + 10 + ℓ(cr) + 6 : τ + 12)`);
  L.push('   - W = max(minW, 2·ceil(need / 40), top/bottom present ? 2·(max(nt, nb) − 1) + 2 : 0, top/bottom present ? 2·ceil(max(nt, nb)·(ℓ(longest top/bottom name) + 6) / 40) : 0)');
  L.push('4. Left pins at x = −(W/2 + 1), right pins at x = W/2 + 1 (one unit of lead outside the box edge x = ±W/2).');
  L.push('5. Box half height in px: hy = rows·20 with rows = max(nl, nr, 1), plus 12 if there are top pins, plus 12 if bottom pins, plus 16 when the title has its own top row; if no side has a centre pin and rows is even and > 1, hy = max(hy, (rows − 1)·20 + 22); then round hy up to an even number. Top pins at y = −(ceil(hy / 20) + 1), bottom pins at y = ceil(hy / 20) + 1.');
  L.push('6. Body extent = the box, x ∈ [−W/2, W/2], y ∈ [−hy/20, hy/20].');
  L.push('');
  const worked = (title: string, type: string, variant?: string, params?: Record<string, any>) => {
    const d = PINS[type];
    if (d.kind !== 'ic') return;
    const spec = d.spec(variant, { ...CATALOG[type].params, ...(params || {}) });
    const lay = icLayout(spec);
    L.push(`### Worked example: ${title}`);
    L.push('');
    L.push(`Pin table: \`${spec.pins.map(p => p.name + ':' + p.side).join(' ')}\`, title "${spec.title}".`);
    L.push('');
    L.push(`Result: box x ∈ [${r1(lay.box[0] / G)}, ${r1(lay.box[2] / G)}], y ∈ [${r1(lay.box[1] / G)}, ${r1(lay.box[3] / G)}]; pins:`);
    L.push('');
    L.push('| # | pin | side | offset |');
    L.push('|---|---|---|---|');
    spec.pins.forEach((p, k) => L.push(`| ${k + 1} | ${p.name} | ${p.side} | ${pt(lay.pins[k][0], lay.pins[k][1])} |`));
    L.push('');
  };
  worked('timer555', 'timer555');
  worked('ctrl with inputs = 2, outputs = 2', 'ctrl', undefined, { inputs: 2, outputs: 2 });
  L.push('### All IC types (default parameters)');
  L.push('');
  L.push('| type | variant | pin table | pins (offsets) | box |');
  L.push('|---|---|---|---|---|');
  for (const type of Object.keys(CATALOG)) {
    const d = PINS[type];
    if (!d || d.kind !== 'ic') continue;
    const seen = new Set<string>();
    for (const v of variantsOf(type)) {
      const spec = d.spec(v, CATALOG[type].params);
      const lay = icLayout(spec);
      const key = JSON.stringify(lay.pins) + spec.title;
      if (seen.has(key) && type !== 'reg') continue;
      seen.add(key);
      L.push(`| \`${type}\` | ${v || '–'} | \`${spec.pins.map(p => p.name + ':' + p.side).join(' ')}\` | ${spec.pins.map((p, k) => `${p.name} ${pt(lay.pins[k][0], lay.pins[k][1])}`).join(', ')} | x ±${r1(lay.box[2] / G)}, y ±${r1(lay.box[3] / G)} |`);
    }
    if (d.note) L.push(`| | | *${d.note}* | | |`);
  }
  L.push('');
  return L.join('\n');
}

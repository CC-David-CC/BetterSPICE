// Symbol editor model: pure helpers (pin lists -> pins, IC-box generator, body fit, hit testing) so the UI and
// tests (and AI agents through the same functions) build symbols the same way.
import { icLayout, type IcPin } from '../editor/symbols/iclayout';
import { graphicBox, symLayout, type PinRole, type PinShape, type PinSide, type SymGraphic, type SymPin, type SymbolDoc } from '../editor/symbols/usersym';

export interface PinSpec { number: string; name: string; function?: string; role?: PinRole; side?: PinSide; shape?: PinShape }

const TOP = /^(vcc|vdd|vin|vbat|vs|vm|vb|v\+|avdd|dvdd|vddio|vref\+?|boot|vcc\d*|vdd\d*)$/i;
const BOTTOM = /^(gnd|vss|agnd|dgnd|pgnd|sgnd|v-|v−|vee|ep|pad|tab|exp|thermal)$/i;
const RIGHT = /^(out\d*|vout|gate|ho|lo|q\d*|qn|q̅|sw|lx|tx|txd|do|dout|mosi_out|pg|pgood|flag|fault|ready|rdy|int|irq|clkout|hs)$/i;

/** Electrical role and side for a package pin from its .bspart function / name. */
export function guessPin(p: PinSpec): { role: PinRole; side: PinSide } {
  const f = (p.function || '').toLowerCase(), n = (p.name || '').trim();
  if (f === 'nc' || /^n\.?c\.?$/i.test(n)) return { role: 'nc', side: 'r' };
  if (f === 'gnd' || f === 'v-' || f === 'v−' || BOTTOM.test(n)) return { role: 'power_in', side: 'b' };
  if (f === 'vcc' || f === 'vdd' || f === 'vin' || f === 'v+' || f === 'vb' || TOP.test(n)) return { role: 'power_in', side: 't' };
  if (f === 'out' || f === 'gate' || f === 'ho' || f === 'lo' || RIGHT.test(n)) return { role: f === 'out' && /^v?out/i.test(n) ? 'power_out' : 'out', side: 'r' };
  if (f === 'in' && /^v?in$/i.test(n)) return { role: 'power_in', side: 'l' };
  if (['a', 'b', 'anode', 'cathode', 'p1', 'p2', 's1', 's2', 'com', 'no', 'nc_contact'].includes(f)) return { role: 'passive', side: f === 'b' || f === 'cathode' || f === 'p2' || f === 's2' ? 'r' : 'l' };
  return { role: 'in', side: 'l' };
}

/** "1 VIN in" / "1, VIN" / "VIN:l" lines -> pin specs (number defaults to the line number). */
export function parsePinList(text: string): PinSpec[] {
  const out: PinSpec[] = [];
  text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')).forEach((l, i) => {
    const t = l.split(/[\s,;\t]+/).filter(Boolean);
    let number = String(i + 1), name = '', fn: string | undefined, side: PinSide | undefined;
    // a side is one of l r t b ("OUT:rt" used to pass as a side and broke the IC box)
    if (t.length === 1) { const [nm, sd] = t[0].split(':'); name = nm; if (sd && /^[lrtb]$/.test(sd)) side = sd as PinSide; }
    else { number = t[0]; name = t[1]; fn = t[2]; }
    const m = /^(.*):([lrtb])$/.exec(name);
    if (m) { name = m[1]; side = m[2] as PinSide; }
    // "-" is how the list writes a pin without a name (it came back named "-")
    if (name === '-') name = '';
    out.push({ number, name, function: fn, side });
  });
  return out;
}

/**
 * IC box: pins on the four sides (from each pin's side, else guessed from function / name: supplies on top,
 * grounds at the bottom, outputs right, inputs left), body sized so every name and the title fit (same layout
 * rules as the built-in IC boxes, iclayout.ts). Pin order inside a side is kept.
 */
export function icBox(specs: PinSpec[], title: string, keepSides = false): Pick<SymbolDoc, 'body' | 'pins' | 'title' | 'titleAt'> {
  const pins0 = specs.map(s => { const g = guessPin(s); return { spec: s, role: s.role || g.role, side: (keepSides && s.side) || s.side || g.side }; });
  // no-connect pins go to the bottom of the right side; nothing left on one side is fine
  const used = pins0.filter(p => p.role !== 'nc'), ncs = pins0.filter(p => p.role === 'nc');
  const ordered = [...used, ...ncs];
  const L = icLayout({ title: title || ' ', pins: ordered.map(p => ({ name: p.spec.name || p.spec.number, side: p.side } as IcPin)) });
  const pins: SymPin[] = ordered.map((p, i) => ({ name: p.spec.name, number: p.spec.number, at: [L.pins[i][0], L.pins[i][1]], side: p.side, role: p.role, ...(p.spec.shape && p.spec.shape !== 'line' ? { shape: p.spec.shape } : {}) }));
  const [x0, y0, x1, y1] = L.box.map(v => Math.round((v / 20) * 100) / 100);
  const out: Pick<SymbolDoc, 'body' | 'pins' | 'title' | 'titleAt'> = { body: [x0, y0, x1, y1], pins, title: title || null };
  // the layout moves the title off a centre row that pin names already use
  if (title && (Math.abs(L.title.x) > 0.5 || Math.abs(L.title.y) > 0.5)) out.titleAt = [round(L.title.x / 20), round(L.title.y / 20)];
  return out;
}

/** Smallest body (grid units) that keeps every pin on its side, with at least `minLead` grid units of lead. */
export function fitBody(sym: SymbolDoc, minLead = 1): [number, number, number, number] {
  const ps = sym.pins;
  if (!ps.length) return sym.body;
  const xs = ps.map(p => p.at[0]), ys = ps.map(p => p.at[1]);
  const l = ps.filter(p => p.side === 'l'), r = ps.filter(p => p.side === 'r'), t = ps.filter(p => p.side === 't'), b = ps.filter(p => p.side === 'b');
  let x0 = l.length ? Math.max(...l.map(p => p.at[0])) + minLead : Math.min(...xs);
  let x1 = r.length ? Math.min(...r.map(p => p.at[0])) - minLead : Math.max(...xs);
  let y0 = t.length ? Math.max(...t.map(p => p.at[1])) + minLead : Math.min(...ys);
  let y1 = b.length ? Math.min(...b.map(p => p.at[1])) - minLead : Math.max(...ys);
  // left / right pins must lie within y0..y1, top / bottom within x0..x1
  for (const p of [...l, ...r]) { y0 = Math.min(y0, p.at[1] - 1); y1 = Math.max(y1, p.at[1] + 1); }
  for (const p of [...t, ...b]) { x0 = Math.min(x0, p.at[0] - 1); x1 = Math.max(x1, p.at[0] + 1); }
  if (x1 - x0 < 2) { const c = (x0 + x1) / 2; x0 = c - 1; x1 = c + 1; }
  if (y1 - y0 < 2) { const c = (y0 + y1) / 2; y0 = c - 1; y1 = c + 1; }
  return [x0, y0, x1, y1];
}

/** Side a new pin at grid point (x, y) belongs to, from where it is relative to the body. */
export function sideFor(body: [number, number, number, number], x: number, y: number): PinSide {
  const [x0, y0, x1, y1] = body;
  const d = { l: x0 - x, r: x - x1, t: y0 - y, b: y - y1 } as Record<PinSide, number>;
  return (Object.keys(d) as PinSide[]).reduce((a, k) => (d[k] > d[a] ? k : a), 'l');
}

export function nextPinNumber(sym: SymbolDoc): string {
  const nums = new Set(sym.pins.map(p => p.number));
  for (let k = 1; ; k++) if (!nums.has(String(k))) return String(k);
}

export type Sel = { kind: 'pin'; i: number } | { kind: 'g'; i: number } | null;

/** What is under a grid-unit point (pins first, then the smallest graphic). */
export function hitSymbol(sym: SymbolDoc, x: number, y: number, tol = 0.35): Sel {
  const L = symLayout(sym);
  for (let i = 0; i < sym.pins.length; i++) {
    const p = L.pins[i];
    const ax = p.at[0] / 20, ay = p.at[1] / 20, ex = p.end[0] / 20, ey = p.end[1] / 20;
    const onLead = Math.abs(ay - ey) < 1e-9 ? Math.abs(y - ay) <= tol && x >= Math.min(ax, ex) - tol && x <= Math.max(ax, ex) + tol
      : Math.abs(x - ax) <= tol && y >= Math.min(ay, ey) - tol && y <= Math.max(ay, ey) + tol;
    if (onLead || Math.hypot(x - ax, y - ay) <= tol * 1.5) return { kind: 'pin', i };
  }
  let best: Sel = null, area = Infinity;
  (sym.graphics || []).forEach((g, i) => {
    const b = graphicBox(g);
    if (!b) return;
    const [x0, y0, x1, y1] = b.map(v => v / 20);
    if (x < x0 - tol || x > x1 + tol || y < y0 - tol || y > y1 + tol) return;
    // outlines: only near the stroke for rects / circles so clicks inside reach smaller items
    if (g.kind === 'rect' || g.kind === 'circle') {
      const near = g.kind === 'rect' ? Math.min(Math.abs(x - x0), Math.abs(x - x1), Math.abs(y - y0), Math.abs(y - y1)) <= tol
        : Math.abs(Math.hypot(x - g.at[0], y - g.at[1]) - g.r) <= tol;
      if (!near) return;
    }
    const a = (x1 - x0 + 0.1) * (y1 - y0 + 0.1);
    if (a < area) { area = a; best = { kind: 'g', i }; }
  });
  return best;
}

/** Move a graphic by (dx, dy) grid units. */
export function moveGraphic(g: SymGraphic, dx: number, dy: number): SymGraphic {
  const mv = (q: [number, number]): [number, number] => [round(q[0] + dx), round(q[1] + dy)];
  const o: any = { ...g };
  if (o.at) o.at = mv(o.at);
  if (o.to) o.to = mv(o.to);
  if (o.pts) o.pts = o.pts.map(mv);
  return o;
}
export const round = (v: number) => Math.round(v * 100) / 100;

/** Problem index lists from audit messages ("pins[3]", "graphics[1]") for highlighting. */
export function problemIndex(msgs: string[]): { pins: Set<number>; graphics: Set<number> } {
  const pins = new Set<number>(), graphics = new Set<number>();
  for (const m of msgs) {
    for (const x of m.matchAll(/pins\[(\d+)\]/g)) pins.add(+x[1]);
    for (const x of m.matchAll(/graphics\[(\d+)\]/g)) graphics.add(+x[1]);
  }
  return { pins, graphics };
}

/** Empty symbol to start from. */
export function blankSymbol(id = 'new-symbol'): SymbolDoc {
  return { bssym: 1, id, name: '', body: [-3, -2, 3, 2], title: '', pins: [] };
}

/* ---------------------------------------------------------- KiCad .kicad_sym import */
type Sx = string | Sx[];
/** S-expression reader for KiCad files (strings unquoted, lists as arrays). */
function parseSexpr(text: string): Sx[] {
  const out: Sx[] = [], stack: Sx[][] = [out];
  const re = /\s*(?:(\()|(\))|"((?:[^"\\]|\\.)*)"|([^\s()"]+))/gy;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && m[0].length) {
    const top = stack[stack.length - 1];
    if (m[1]) { const l: Sx[] = []; top.push(l); stack.push(l); }
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else top.push(m[3] !== undefined ? m[3].replace(/\\(.)/g, '$1') : m[4]);
  }
  return out;
}
const kids = (l: Sx[], head: string) => l.filter((x): x is Sx[] => Array.isArray(x) && x[0] === head);
const kid = (l: Sx[], head: string) => kids(l, head)[0];
const num = (x: Sx | undefined) => (typeof x === 'string' ? parseFloat(x) : NaN);
const KI_ROLE: Record<string, PinRole> = { input: 'in', output: 'out', bidirectional: 'bidir', tri_state: 'tristate', passive: 'passive', power_in: 'power_in',
  power_out: 'power_out', open_collector: 'open_collector', open_emitter: 'open_emitter', no_connect: 'nc', unspecified: 'unspecified', free: 'unspecified' };

/** The arc through three points (grid units, y down) as a symbol graphic: drawn from `start` to `end` with growing angle. */
function arcThrough(a: [number, number], m: [number, number], b: [number, number]): SymGraphic | null {
  if (![...a, ...m, ...b].every(isFinite)) return null;
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-9) return null;
  const s = (q: [number, number]) => q[0] * q[0] + q[1] * q[1];
  const cx = (s(a) * (m[1] - b[1]) + s(m) * (b[1] - a[1]) + s(b) * (a[1] - m[1])) / d;
  const cy = (s(a) * (b[0] - m[0]) + s(m) * (a[0] - b[0]) + s(b) * (m[0] - a[0])) / d;
  const ang = (q: [number, number]) => { const t = (Math.atan2(q[1] - cy, q[0] - cx) * 180) / Math.PI; return t < 0 ? t + 360 : t; };
  const a0 = ang(a), am = ang(m), a1 = ang(b);
  const sweep = (from: number, to: number) => ((to - from) % 360 + 360) % 360;
  // growing angle from a reaches the middle point before b, or the arc runs the other way round
  const fwd = sweep(a0, am) <= sweep(a0, a1);
  return { kind: 'arc', at: [round(cx), round(cy)], r: round(Math.hypot(a[0] - cx, a[1] - cy)), start: round(fwd ? a0 : a1), end: round(fwd ? a1 : a0) };
}

/**
 * Symbols of a KiCad symbol library (.kicad_sym) as symbol documents: pins (unit 1, the normal body style) with
 * their side, role and shape, rectangles, polylines, circles, arcs and text. KiCad millimetres become grid units of 1.27 mm
 * (50 mil, the schematic grid the importer uses), y pointing down. Symbols that only extend another one are skipped.
 * KiCad's marks are read too: an unnamed pin is "~", an overbar is ~{X}, pin names / numbers can be hidden for the whole
 * symbol, and pins stacked on one point (several hidden GND pins) are one connection point here: the first one stays.
 */
export function kicadSymbols(text: string): { name: string; sym: SymbolDoc }[] {
  const lib = parseSexpr(text).find((x): x is Sx[] => Array.isArray(x) && x[0] === 'kicad_symbol_lib');
  if (!lib) throw new Error('not a KiCad symbol library (no "kicad_symbol_lib")');
  const g = (mm: number) => round(mm / 1.27);
  const out: { name: string; sym: SymbolDoc }[] = [];
  for (const s of kids(lib, 'symbol')) {
    const name = String(s[1] ?? '');
    // the symbol itself and its unit / body-style sub-symbols ("NAME_1_1"); unit 0 is common to every unit
    const parts = [s, ...kids(s, 'symbol').filter(u => { const m = /_(\d+)_(\d+)$/.exec(String(u[1] ?? '')); return !m || ((m[1] === '0' || m[1] === '1') && m[2] !== '2'); })];
    const pins: SymPin[] = [], graphics: SymGraphic[] = [];
    for (const p of parts) {
      for (const pin of kids(p, 'pin')) {
        const at = kid(pin, 'at') || [];
        const x = Math.round(num(at[1]) / 1.27), y = Math.round(-num(at[2]) / 1.27), ang = ((Math.round(num(at[3]) || 0) % 360) + 360) % 360;
        if (!isFinite(x) || !isFinite(y) || pins.some(q => q.at[0] === x && q.at[1] === y)) continue;
        const shape = String(pin[2] ?? 'line');
        pins.push({
          name: String((kid(pin, 'name') || [])[1] ?? '').replace(/^~$/, '').replace(/~\{([^}]*)\}/g, '$1'), number: String((kid(pin, 'number') || [])[1] ?? pins.length + 1), at: [x, y],
          // the pin points from its connection point into the body: 0° = body to the right of it
          side: ang === 180 ? 'r' : ang === 90 ? 'b' : ang === 270 ? 't' : 'l',
          role: KI_ROLE[String(pin[1])] ?? 'unspecified',
          ...(shape === 'inverted' || shape === 'clock' || shape === 'inverted_clock' ? { shape } : {}),
        });
      }
      for (const r of kids(p, 'rectangle')) {
        const a = kid(r, 'start') || [], b = kid(r, 'end') || [];
        const x0 = g(num(a[1])), y0 = g(-num(a[2])), x1 = g(num(b[1])), y1 = g(-num(b[2]));
        if ([x0, y0, x1, y1].every(isFinite)) graphics.push({ kind: 'rect', at: [Math.min(x0, x1), Math.min(y0, y1)], to: [Math.max(x0, x1), Math.max(y0, y1)] });
      }
      for (const l of kids(p, 'polyline')) {
        const pts = kids(kid(l, 'pts') || [], 'xy').map(q => [g(num(q[1])), g(-num(q[2]))] as [number, number]).filter(q => q.every(isFinite));
        if (pts.length >= 2) graphics.push({ kind: 'polyline', pts });
      }
      for (const c of kids(p, 'circle')) {
        const ce = kid(c, 'center') || [], r = g(num((kid(c, 'radius') || [])[1]));
        if (isFinite(r) && r > 0) graphics.push({ kind: 'circle', at: [g(num(ce[1])), g(-num(ce[2]))], r });
      }
      for (const a of kids(p, 'arc')) {
        const q = (head: string): [number, number] => { const k = kid(a, head) || []; return [num(k[1]) / 1.27, -num(k[2]) / 1.27]; };
        const arc = arcThrough(q('start'), q('mid'), q('end'));
        if (arc) graphics.push(arc);
      }
      for (const t of kids(p, 'text')) {
        const at = kid(t, 'at') || [], size = num((kid(kid(kid(t, 'effects') || [], 'font') || [], 'size') || [])[1]);
        if (typeof t[1] === 'string' && t[1] && isFinite(num(at[1])) && isFinite(num(at[2]))) graphics.push({ kind: 'text', at: [g(num(at[1])), g(-num(at[2]))], text: t[1], ...(isFinite(size) ? { size: Math.max(0.2, Math.min(4, g(size))) } : {}) });
      }
    }
    if (!pins.length && !graphics.length) continue; // "extends" another symbol: nothing of its own to draw
    // body: the graphics' extent, else the box the pins' inner ends span
    const xs: number[] = [], ys: number[] = [];
    for (const gr of graphics) {
      const pts: [number, number][] = gr.kind === 'rect' ? [gr.at, gr.to] : gr.kind === 'polyline' ? gr.pts : gr.kind === 'circle' ? [[gr.at[0] - gr.r, gr.at[1] - gr.r], [gr.at[0] + gr.r, gr.at[1] + gr.r]]
        : gr.kind === 'arc' ? (() => { const b = graphicBox(gr); return b ? [[b[0] / 20, b[1] / 20], [b[2] / 20, b[3] / 20]] as [number, number][] : []; })() : [];
      for (const q of pts) { xs.push(q[0]); ys.push(q[1]); }
    }
    const sym: SymbolDoc = { bssym: 1, id: name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'kicad-symbol', name, body: [-3, -2, 3, 2], title: '', pins };
    if (xs.length) sym.body = [round(Math.min(...xs)), round(Math.min(...ys)), round(Math.max(...xs)), round(Math.max(...ys))];
    else if (pins.length) sym.body = fitBody(sym);
    // a no-connect pin that KiCad hides inside the body (stacked NC pins) is not drawn and cannot sit on an outer edge: drop it
    sym.pins = sym.pins.filter(p => {
      if (p.role !== 'nc') return true;
      const [x0, y0, x1, y1] = sym.body;
      return p.side === 'l' ? p.at[0] <= x0 : p.side === 'r' ? p.at[0] >= x1 : p.side === 't' ? p.at[1] <= y0 : p.at[1] >= y1;
    });
    // a pin on the box's edge (an arc's extent can stop short of the pin's column): the body takes it in
    for (const p of sym.pins) {
      if (p.side === 'l' || p.side === 'r') { sym.body[1] = Math.min(sym.body[1], p.at[1]); sym.body[3] = Math.max(sym.body[3], p.at[1]); }
      else { sym.body[0] = Math.min(sym.body[0], p.at[0]); sym.body[2] = Math.max(sym.body[2], p.at[0]); }
    }
    const hides = (head: string) => { const k = kid(s, head); return !!k && (k.includes('hide') || (kid(k, 'hide') || [])[1] === 'yes'); };
    if (hides('pin_names')) sym.pinNames = 'hidden';
    if (hides('pin_numbers')) sym.pinNumbers = 'hidden';
    // a single rectangle is the body itself (drawn without a graphics list); anything more is kept as drawn
    if (graphics.length > 1 || (graphics.length === 1 && graphics[0].kind !== 'rect')) sym.graphics = graphics;
    out.push({ name, sym });
  }
  return out;
}

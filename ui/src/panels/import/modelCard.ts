// The "Model found" card's figures from the backend's answer (`import_model`, the same JSON as
// `bspice models import`): pure, so tests feed it the CLI's output. modelImport.ts runs the backend.

export const MODEL_ACCEPT = '.lib,.mod,.sub,.cir,.inc,.txt,.spi,.asy,.zip';

export interface PileEntry { name: string; size: number }
export interface Diag { severity: string; code: string; message: string; fix?: string }
export interface Outcome { ok: boolean; summary: any; part: any; written?: { part: string | null; library: string | null }; diags: Diag[] }

export type Role = 'model' | 'symbol' | 'ignored';
export interface Card {
  from: string;
  files: { name: string; size: string; role: Role; note?: string }[];
  name: string; type: string; maker: string;
  rows: [string, string, string?][];
  live: [string, string][];
  notes: { lvl: 'warn' | 'bad'; text: string }[];
  device: string;
  symbolFromFile: boolean;
  shelf: string;
}

const TYPE: Record<string, [string, string]> = {
  npn: ['NPN transistor', 'Transistors'], pnp: ['PNP transistor', 'Transistors'],
  nmos: ['N-channel MOSFET', 'MOSFETs'], pmos: ['P-channel MOSFET', 'MOSFETs'],
  njf: ['N-channel JFET', 'JFETs'], pjf: ['P-channel JFET', 'JFETs'],
  diode: ['Diode', 'Diodes'], zener: ['Zener diode', 'Diodes'], schottky: ['Schottky diode', 'Diodes'],
};

/** live-view parameter names as the datasheet writes them, with their unit */
const PARAM: Record<string, [string, string]> = {
  bf: ['hFE', ''], is: ['Is', 'A'], cjc: ['Cjc', 'F'], cje: ['Cje', 'F'], vje: ['Vje', 'V'], vjc: ['Vjc', 'V'], vaf: ['Vaf', 'V'],
  vto: ['Vth', 'V'], kp: ['Kp', 'A/V²'], rds: ['Rds', 'Ω'], rs: ['Rs', 'Ω'], rd: ['Rd', 'Ω'], n: ['n', ''], bv: ['Bv', 'V'],
  cjo: ['Cj0', 'F'], tt: ['tt', 's'], tf: ['tf', 's'], vj: ['Vj', 'V'], beta: ['β', 'A/V²'],
};
const LIVE_MAX = 6;

const PREFIX: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];
/** 1.8e-11 F -> "18 pF"; plain numbers keep up to 3 significant digits */
export function eng(v: number, unit: string): string {
  if (!isFinite(v)) return String(v);
  if (!unit) return String(+v.toPrecision(3));
  if (v === 0) return `0 ${unit}`;
  const a = Math.abs(v);
  const [m, p] = PREFIX.find(([m]) => a >= m * 0.9995) ?? PREFIX[PREFIX.length - 1];
  return `${+(v / m).toPrecision(3)} ${p}${unit}`;
}

export function kB(n: number): string { return n < 100 ? `${n} B` : `${(n / 1024).toFixed(1)} kB`; }

const ext = (n: string) => n.slice(n.lastIndexOf('.') + 1).toLowerCase();

export function toCard(o: Outcome, pile: PileEntry[]): Card {
  const s = o.summary ?? {};
  const [type, shelf] = TYPE[s.type] ?? [s.description || 'Part', 'My parts'];
  const symSrc: string | null = s.symbol?.source ?? null;
  const modelFile: string | null = s.provenance?.file ?? null;
  const zip = pile.find(f => ext(f.name) === 'zip');
  const files = pile.filter(f => f !== zip || pile.length === 1).map(f => {
    const role: Role = f.name === modelFile ? 'model' : f.name === symSrc ? 'symbol' : 'ignored';
    const d = role === 'ignored' ? o.diags.find(x => x.message.startsWith(f.name)) : undefined;
    return { name: f.name, size: kB(f.size), role, note: d ? d.message.slice(f.name.length).replace(/^[:\s]+/, '') : role === 'ignored' ? 'not used' : undefined };
  });
  if (zip && modelFile && !files.some(f => f.name === modelFile)) files.unshift({ name: modelFile, size: kB(s.provenance.bytes ?? 0), role: 'model', note: undefined });
  if (zip && symSrc && !files.some(f => f.name === symSrc)) files.splice(1, 0, { name: symSrc, size: '', role: 'symbol', note: undefined });
  const pins: string[] = (s.pins ?? []).map((p: any) => String(p.name).toUpperCase());
  const named = (s.pins ?? []).some((p: any) => p.name !== p.role);
  const dialect = s.dialect ? `${s.dialect === 'ltspice' ? 'LTspice' : s.dialect === 'pspice' ? 'PSpice' : s.dialect === 'spice3' ? 'SPICE' : s.dialect} syntax` : undefined;
  const rows: [string, string, string?][] = [
    ['Pins', pins.join('  '), named ? 'matched by name' : 'SPICE order'],
    ['Model', `${s.modelType === 'subckt' ? 'Subcircuit' : 'Model'} ${s.model ?? ''}`.trim(), dialect],
    ['Symbol', symSrc ?? 'Built-in', symSrc ? 'the maker’s drawing' : undefined],
    ['Stored', 'In the part', 'the circuit opens on any computer'],
  ];
  const params: Record<string, number> = s.live?.params ?? {};
  const live: [string, string][] = Object.keys(PARAM).filter(k => k in params).slice(0, LIVE_MAX).map(k => [PARAM[k][0], eng(params[k], PARAM[k][1])]);
  // the symbol's edge note is informational; the card lists only what needs a look
  const notes = o.diags.filter(d => d.code !== 'W_IMPORT_SYMBOL_EDGE' && !files.some(f => f.note && d.message.startsWith(f.name)))
    .map(d => ({ lvl: (d.severity === 'Error' ? 'bad' : 'warn') as 'bad' | 'warn', text: d.message }));
  return { from: zip?.name ?? modelFile ?? pile[0]?.name ?? '', files, name: s.mpn ?? 'Part', type, maker: s.manufacturer || 'maker not named in the file', rows, live, notes, device: s.type ?? '', symbolFromFile: !!symSrc, shelf };
}


/** The part with its pins set by hand: SPICE node i (package pin i) gets roles[i] (Pins > Edit on the card). The
 *  backend's part is not changed. */
export function withPinRoles(part: any, roles: string[]): any {
  const out = JSON.parse(JSON.stringify(part));
  const pins: any[] = out?.package?.pins ?? [];
  pins.forEach((p, i) => { if (roles[i]) { p.function = roles[i].toLowerCase(); p.name = roles[i].toUpperCase(); } });
  return out;
}

/** Datasheet values the card offers per part type: [label, electrical key, slot, unit] (Add missing values). */
export const DS_FIELDS: Record<string, [string, string, 'min' | 'typ' | 'max', string][]> = {
  npn: [['Vceo', 'vceo', 'max', 'V'], ['Ic max', 'ic_max', 'max', 'A'], ['Ptot', 'pd_max', 'max', 'W'], ['Vce(sat)', 'vce_sat', 'max', 'V'], ['hFE min', 'hfe', 'min', ''], ['Tj max', 'tj_max', 'max', '°C']],
  nmos: [['Vds max', 'vds_max', 'max', 'V'], ['Id max', 'id_max', 'max', 'A'], ['Rds(on) max', 'rds_on', 'max', 'Ω'], ['Qg', 'qg', 'typ', 'C'], ['Ptot', 'pd_max', 'max', 'W'], ['Tj max', 'tj_max', 'max', '°C']],
};
DS_FIELDS.pnp = DS_FIELDS.npn; DS_FIELDS.pmos = DS_FIELDS.nmos;

/** a datasheet value as typed: "800m", "0.8", "45 V", "2.5 nC" -> number (null when it is not one) */
export function parseValue(text: string): number | null {
  const m = /^\s*([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*([GMkmuµnpf]?)/i.exec(text);
  if (!m) return null;
  const mult: Record<string, number> = { G: 1e9, M: 1e6, k: 1e3, K: 1e3, m: 1e-3, u: 1e-6, µ: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, '': 1 };
  const v = parseFloat(m[1]) * (mult[m[2]] ?? 1);
  return isFinite(v) ? v : null;
}

/** the part with the datasheet values typed on the card (empty fields are left out). */
export function withDatasheet(part: any, device: string, typed: Record<string, string>): any {
  const out = JSON.parse(JSON.stringify(part));
  for (const [label, key, slot, unit] of DS_FIELDS[device] ?? []) {
    const t = typed[key];
    if (t === undefined || !t.trim()) continue;
    const v = parseValue(t);
    if (v === null) continue;
    out.electrical = out.electrical ?? {};
    out.electrical[key] = { ...(out.electrical[key] ?? {}), [slot]: v, ...(unit && unit !== '°C' ? { unit } : unit ? { unit: 'C' } : {}), source: { table: 'datasheet', row: label } };
  }
  return out;
}

// The "Model found" card's figures from the backend's answer (`import_model`, the same JSON as
// `bspice models import`): pure, so tests feed it the CLI's output. modelImport.ts runs the backend.

/** every model file the importer reads (bs_import::pile::MODEL_EXTS), the LTspice symbol and a zip of them */
export const MODEL_ACCEPT = '.lib,.mod,.sub,.subckt,.cir,.inc,.sp,.spi,.spice,.ckt,.model,.txt,.asy,.zip';

export interface PileEntry { name: string; size: number }
export interface Diag { severity: string; code: string; message: string; fix?: string }
export interface Outcome { ok: boolean; summary: any; part: any; written?: { part: string | null; library: string | null }; diags: Diag[] }

export type Role = 'model' | 'symbol' | 'picture' | 'ignored';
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
  bf: ['hFE', ''], is: ['Is', 'A'], ft: ['fT', 'Hz'], cjc: ['Cjc', 'F'], cje: ['Cje', 'F'], vje: ['Vje', 'V'], vjc: ['Vjc', 'V'], vaf: ['Vaf', 'V'],
  vto: ['Vth', 'V'], kp: ['Kp', 'A/V²'], rds: ['Rds', 'Ω'], rs: ['Rs', 'Ω'], rd: ['Rd', 'Ω'], n: ['n', ''], bv: ['Bv', 'V'],
  cjo: ['Cj0', 'F'], tt: ['tt', 's'], vj: ['Vj', 'V'], beta: ['β', 'A/V²'],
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

const LEFT_OUT = 'W_IMPORT_MODEL_LEFT_OUT';

export function kB(n: number): string { return n < 100 ? `${n} B` : `${(n / 1024).toFixed(1)} kB`; }

const ext = (n: string) => n.slice(n.lastIndexOf('.') + 1).toLowerCase();

export function toCard(o: Outcome, pile: PileEntry[]): Card {
  const s = o.summary ?? {};
  const [type, shelf] = TYPE[s.type] ?? [s.description || 'Part', 'My parts'];
  const symSrc: string | null = s.symbol?.source ?? null;
  const modelFile: string | null = s.provenance?.file ?? null;
  const zip = pile.find(f => ext(f.name) === 'zip');
  // the zip is where the files came from (the From pill), never a file of its own
  // the backend lists every file of the pile (a zip's too) with what it did with it
  const listed: { name: string; bytes: number; role: Role; encrypted?: boolean }[] | null = Array.isArray(s.files) ? s.files : null;
  const files = listed ? listed.map(f => ({ name: f.name, size: kB(f.bytes), role: f.role,
    note: f.encrypted ? 'encrypted, no tool can read it' : f.role === 'picture' ? 'a picture, no pins' : f.role === 'ignored' ? 'not used' : undefined }))
  : pile.filter(f => f !== zip).map(f => {
    const role: Role = f.name === modelFile ? 'model' : f.name === symSrc ? 'symbol' : 'ignored';
    const d = role === 'ignored' ? o.diags.find(x => x.message.startsWith(f.name)) : undefined;
    return { name: f.name, size: kB(f.size), role, note: d ? d.message.slice(f.name.length).replace(/^[:\s]+/, '') : role === 'ignored' ? 'not used' : undefined };
  });
  if (!listed && zip && modelFile && !files.some(f => f.name === modelFile)) files.unshift({ name: modelFile, size: kB(s.provenance.bytes ?? 0), role: 'model', note: undefined });
  if (!listed && zip && symSrc && !files.some(f => f.name === symSrc)) files.splice(1, 0, { name: symSrc, size: '', role: 'symbol', note: undefined });
  // pins by name only from a subcircuit whose node names say the role; else the roles in SPICE order
  const named = s.modelType === 'subckt' && !o.diags.some(d => d.code === 'W_IMPORT_PINS_BY_ORDER');
  const picture = files.find(f => f.role === 'picture');
  const pins: string[] = (s.pins ?? []).map((p: any) => String(named || !p.role ? p.name : p.role).toUpperCase());
  const dialect = s.dialect ? `${s.dialect === 'ltspice' ? 'LTspice' : s.dialect === 'pspice' ? 'PSpice' : s.dialect === 'spice3' ? 'SPICE' : s.dialect} syntax` : undefined;
  const rows: [string, string, string?][] = [
    ['Pins', pins.join('  '), named ? 'matched by name' : 'SPICE order'],
    ['Model', `${s.modelType === 'subckt' ? 'Subcircuit' : 'Model'} ${s.model ?? ''}`.trim(), dialect],
    ['Symbol', symSrc ?? (TYPE[s.type] ? `Built-in ${type.split(' ').pop()}` : 'Built-in'), symSrc ? 'the maker’s drawing' : picture ? `the .${ext(picture.name)} is only a picture` : undefined],
    ['Stored', 'In the part', 'the circuit opens on any computer'],
  ];
  const params: Record<string, number> = { ...(s.live?.params ?? {}) };
  // a BJT's transit time reads as the datasheet's transition frequency
  if (params.tf > 0) params.ft = 1 / (2 * Math.PI * params.tf);
  const live: [string, string][] = Object.keys(PARAM).filter(k => k in params).slice(0, LIVE_MAX).map(k => [PARAM[k][0], eng(params[k], PARAM[k][1])]);
  // a MOSFET subcircuit: its on-resistance at 10 V gate drive (an estimate) and its body diode
  if (typeof s.mos?.rdsOn === 'number') live.push(['Rds(on)', `about ${eng(s.mos.rdsOn, 'Ω')}`]);
  if (s.mos?.bodyDiode) live.push(['Body diode', 'yes']);
  // the symbol's edge note is informational; the card lists only what needs a look
  const notes = o.diags.filter(d => d.code !== 'W_IMPORT_SYMBOL_EDGE' && (d.code === LEFT_OUT || !files.some(f => f.note && d.message.startsWith(f.name))))
    .map(d => ({ lvl: (d.severity === 'Error' || d.code === LEFT_OUT ? 'bad' : 'warn') as 'bad' | 'warn', text: d.message, code: d.code }));
  // a MOSFET subcircuit: the live view runs its transistor alone, Simulate the whole subcircuit
  if (s.mos) notes.push({ lvl: 'warn', text: 'The live view uses a simpler MOSFET. Simulate runs the full model.', code: '' });
  // the file's warnings first, the files left out last
  notes.sort((a, b) => Number(a.code === LEFT_OUT) - Number(b.code === LEFT_OUT));
  return { from: zip?.name ?? modelFile ?? pile[0]?.name ?? '', files, name: s.mpn ?? 'Part', type, maker: s.manufacturer || 'maker not named in the file', rows, live, notes: notes.map(({ lvl, text }) => ({ lvl, text })), device: s.type ?? '', symbolFromFile: !!symSrc, shelf };
}


/** The device pins a part's model maps (C, B, E / D, G, S ...): what Pins > Edit offers for each SPICE node */
export const deviceRoles = (part: any): string[] => Object.keys(part?.model?.live?.pins ?? {}).map(r => r.toUpperCase());
/** the role of each SPICE node (package pin i is node i) as the part maps it now: '' for a node no device pin uses */
export function nodeRoles(part: any): string[] {
  const pins: any[] = part?.package?.pins ?? [], live: Record<string, unknown> = part?.model?.live?.pins ?? {};
  return pins.map(p => { const r = Object.keys(live).find(k => String(live[k]) === String(p.number)); return r ? r.toUpperCase() : ''; });
}

/** The part with its pins set by hand: SPICE node i (package pin i) gets roles[i] (Pins > Edit on the card), in the
 *  package pin's function and in the device pin map (model.live.pins) that the live view and Simulate read. A node
 *  with no role ('') keeps no device pin. The backend's part is not changed. */
export function withPinRoles(part: any, roles: string[]): any {
  const out = JSON.parse(JSON.stringify(part));
  const pins: any[] = out?.package?.pins ?? [];
  const live = out?.model?.live;
  const map: Record<string, string> = {};
  pins.forEach((p, i) => {
    const r = (roles[i] ?? '').toLowerCase();
    p.function = r || 'other';
    if (r) { p.name = r.toUpperCase(); map[r] = String(p.number); }
  });
  if (live) live.pins = { ...Object.fromEntries(Object.entries(live.pins ?? {}).filter(([k]) => !(k in map) && !roles.some(x => x.toLowerCase() === k))), ...map };
  return out;
}

/** model keys of an earlier model that must go when another model is assigned (its file, line, text and pin map) */
export const STALE_MODEL_KEYS = ['lib', 'libSource', 'modelId', 'modelLine', 'pinmap', 'equiv', 'modelText'];
/** the parameters an assigned model sets on a part that had `old`: the new ones, and the earlier model's keys cleared */
export function assignParams(old: Record<string, unknown> | undefined, next: Record<string, unknown>): Record<string, unknown> {
  const params: Record<string, unknown> = { ...next };
  for (const k of STALE_MODEL_KEYS) if (old?.[k] !== undefined && !(k in params)) params[k] = null;
  return params;
}

/** Datasheet values the card offers per part type: [label, key, slot, unit shown] (Add missing values). The section
 *  and the unit written are the template's (parts/templates): see DS_SECTION and DS_UNIT. */
export const DS_FIELDS: Record<string, [string, string, 'min' | 'typ' | 'max', string][]> = {
  npn: [['Vceo', 'vceo', 'max', 'V'], ['Ic max', 'ic_max', 'max', 'A'], ['Ptot', 'pd_max', 'max', 'W'], ['Vce(sat)', 'vce_sat', 'max', 'V'], ['hFE min', 'hfe', 'min', ''], ['Tj max', 'tj_max', 'max', '°C']],
  nmos: [['Vds max', 'vds_max', 'max', 'V'], ['Id max', 'id_max', 'max', 'A'], ['Rds(on) max', 'rds_on', 'max', 'Ω'], ['Qg', 'qg', 'typ', 'C'], ['Ptot', 'pd_max', 'max', 'W'], ['Tj max', 'tj_max', 'max', '°C']],
};
/** the template section of a datasheet key (template group Thermal); the rest are electrical */
export const DS_SECTION: Record<string, 'thermal'> = { pd_max: 'thermal', tj_max: 'thermal' };
/** the unit the template writes for a shown unit */
const DS_UNIT: Record<string, string> = { 'Ω': 'Ohm', '°C': 'C' };
/** a datasheet value of the part, from its template section */
export const dsValue = (part: any, key: string, slot: string): unknown => part?.[DS_SECTION[key] ?? 'electrical']?.[key]?.[slot];
DS_FIELDS.pnp = DS_FIELDS.npn; DS_FIELDS.pmos = DS_FIELDS.nmos;

/** a datasheet value as typed: "800m", "0.8", "0,8", "45 V", "2.5 nC", "150 °C" -> number. Anything after the number
 *  must be a prefix and a unit: "45 V 3 A" or "1 000" is not one value (null). */
export function parseValue(text: string): number | null {
  const m = /^\s*([-+]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][-+]?\d+)?)\s*(meg|[GMkKmuµnpf])?\s*([A-Za-zΩ°]*)\s*$/.exec(text);
  // a comma before exactly three digits is a thousands mark (1,000), not a decimal comma (0,8)
  if (!m || /,\d{3}$/.test(m[1].replace(/[eE].*$/, ''))) return null;
  const mult: Record<string, number> = { meg: 1e6, G: 1e9, M: 1e6, k: 1e3, K: 1e3, m: 1e-3, u: 1e-6, µ: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };
  const v = parseFloat(m[1].replace(',', '.')) * (m[2] ? mult[m[2]] : 1);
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
    const sec = DS_SECTION[key] ?? 'electrical', u = DS_UNIT[unit] ?? unit;
    out[sec] = out[sec] ?? {};
    out[sec][key] = { ...(out[sec][key] ?? {}), [slot]: v, ...(u ? { unit: u } : {}), source: { table: 'datasheet', row: label } };
  }
  return out;
}

/** Why an edited model text cannot be saved, or null: it must still define the model the part runs. */
export function modelTextProblem(text: string, name: string): string | null {
  if (!text.trim()) return 'The model text is empty';
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*\\.(subckt|model)\\s+${esc}(\\s|\\(|$)`, 'im').test(text) ? null : `The text no longer defines ${name}`;
}

/** The part with its model text edited on the card: the text and its hash change, the maker's file does not. */
export async function withModelText(part: any, text: string): Promise<any> {
  const p = JSON.parse(JSON.stringify(part));
  const bytes = new TextEncoder().encode(text);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  p.model.spice.text = text;
  p.model.spice.sha256 = Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
  return p;
}

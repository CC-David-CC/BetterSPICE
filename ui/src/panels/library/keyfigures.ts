// Key figures of a vendor model: gain-bandwidth and slew rate of an op-amp, Rds(on) of a MOSFET, the dropout of a regulator.
// One table (key-figures.json, also read by crates/bs-models/src/info.rs) says which figures a kind has and where each
// number comes from. This file turns stored bench results, model parameters and the maker's datasheet figures into rows
// that are written with units and marked with their source. Pure functions: no fetching here (see figureStore.ts).
import spec from './key-figures.json' with { type: 'json' };
import sheets from './datasheet-figures.json' with { type: 'json' };
import { eng, TS } from '@/shell/format';

/** Where a number comes from. bench: measured on the vendor model by the test circuits and stored with the catalog.
 *  measured: the same bench run now, in the desktop app. fit: the fitted live-view model. card: a parameter of the vendor
 *  model card as written. datasheet: the maker's datasheet. */
export type Source = 'bench' | 'measured' | 'fit' | 'card' | 'datasheet';
export type Read = 'fetched' | 'audit' | 'remembered';

export interface SheetValue { label?: string; text: string; read: Read; doc: string; url: string; cond?: string; typ?: number; min?: number; max?: number }
export interface KeyFigure {
  id: string; label: string;
  /** SI value (null for a word such as "Yes") and the same written with its unit */
  value: number | null; text: string; unit: string;
  source: Source; cond?: string;
  /** the maker's datasheet figure for the same quantity, when the table has one */
  sheet?: SheetValue;
}
export interface FigureInput {
  kind: string; mpn: string;
  /** stored (or freshly measured) bench results, with `_sim` when the simulator was not ngspice */
  m?: Record<string, number | string>;
  /** the live-view fit's parameters and class */
  params?: Record<string, number>; cls?: string;
  /** subcircuit pin names (an ADJ pin marks an adjustable regulator) */
  pins?: string[];
  /** the bench results were measured now (desktop app), not read from the catalog */
  measured?: boolean;
}
export interface KeyFigureSet {
  kind: string; title: string; mpn: string;
  figures: KeyFigure[];
  /** true when no figure comes from the model itself (only datasheet rows, or none) */
  noModelFigures: boolean;
  notMeasured: string[];
  sheet?: { doc: string; url: string; read: Read };
}

interface Row {
  digits?: number;
  id: string; label: string; unit: string; scale?: number; m?: string[]; abs?: boolean; p?: string; pcalc?: string; calc?: string; ds?: string;
  cond?: string; condBy?: Record<string, string>; onlyKinds?: string[]; dsLabel?: string;
  /** the datasheet table keeps this figure as a magnitude (Vgs(off) of a JFET): write it with the sign of the model's number */
  dsSign?: 'model';
}
interface KindSpec { title?: string; rows?: Row[]; notMeasured?: string[]; same?: string; vbrLabel?: string }
const kinds = (spec as { kinds: Record<string, KindSpec> }).kinds;
export const LEGEND = (spec as { legend: Record<Source, string> }).legend;

/** Kinds that have key figures. */
export const FIGURE_KINDS = Object.keys(kinds).filter(k => !['mosfet', 'bjt', 'diodes'].includes(k));
export const hasFigures = (kind: string) => FIGURE_KINDS.includes(kind);

function kindSpec(kind: string): { title: string; rows: Row[]; notMeasured: string[]; vbrLabel?: string } | undefined {
  const k = kinds[kind];
  if (!k) return undefined;
  const base = k.same ? kinds[k.same] : k;
  return { title: k.title ?? base.title ?? kind, rows: base.rows ?? [], notMeasured: base.notMeasured ?? [], vbrLabel: k.vbrLabel };
}

// ---------- datasheet table ----------
interface SheetEntry { kind: string; doc: string; url: string; read: Read; reads?: Record<string, Read>; fig: Record<string, { typ?: number; min?: number; max?: number }>; note?: Record<string, string>; text?: Record<string, string> }
const sheetParts = (sheets as { parts: Record<string, SheetEntry> }).parts;
const normMpn = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The datasheet entry for a model name: the whole name, then the part before a separator ("2N3904_C" is a 2N3904). */
export function sheetOf(mpn: string): SheetEntry | undefined {
  if (!mpn) return undefined;
  const whole = sheetParts[normMpn(mpn)];
  if (whole) return whole;
  const head = mpn.split(/[_\-./ ]/)[0];
  return head && head !== mpn ? sheetParts[normMpn(head)] : undefined;
}

// ---------- writing numbers ----------
const unitText = (u: string) => u.replace(/Ohm/g, 'Ω');
const plain = (x: number, digits = 3) => String(Number(x.toPrecision(digits)));
const BARE = (u: string) => u === '' || u.startsWith('ppm');

/** A value with its unit, three significant digits, SI prefix where the unit takes one. */
export function fmtValue(v: number, unit: string, scale?: number, digits = 3): string {
  if (!isFinite(v)) return '–';
  // a value far below what the unit can mean is the solver's rounding, not a figure: "-5.7 pV" of offset is 0 V
  if ((unit === 'V' && Math.abs(v) < 1e-9) || (unit === 'A' && Math.abs(v) < 1e-14)) return `0${TS}${unit}`;
  if (scale !== undefined) return `${plain(v * scale, digits)}${TS}${unitText(unit)}`;
  if (BARE(unit)) return unit ? `${plain(v, digits)}${TS}${unit}` : plain(v, digits);
  return eng(v, unitText(unit), digits);
}

function sheetValue(row: Row, e: SheetEntry, modelValue?: number | null): SheetValue | undefined {
  let f = row.ds ? e.fig[row.ds] : undefined;
  if (!f) return undefined;
  // a table of magnitudes beside a model number below zero (Vgs(off) of an N-channel JFET is -1.2 V, the sheet says 0.5 to 6 V): -6 to -0.5 V
  if (row.dsSign === 'model' && modelValue !== undefined && modelValue !== null && modelValue < 0) {
    const n = (x: number | undefined) => (x === undefined ? undefined : -x);
    f = Object.fromEntries(Object.entries({ typ: n(f.typ), min: n(f.max), max: n(f.min) }).filter(([, x]) => x !== undefined)) as typeof f;
  }
  const parts: string[] = [];
  const w = (x: number) => fmtValue(x, row.unit, row.scale, row.digits);
  if (f.min !== undefined && f.max !== undefined && f.typ === undefined) parts.push(`${w(f.min)} to ${w(f.max)}`);
  else {
    if (f.typ !== undefined) parts.push(`typ ${w(f.typ)}`);
    if (f.min !== undefined) parts.push(`min ${w(f.min)}`);
    if (f.max !== undefined) parts.push(`max ${w(f.max)}`);
  }
  if (parts.length === 1 && f.typ !== undefined && f.min === undefined && f.max === undefined) parts[0] = w(f.typ);
  return { label: row.dsLabel, text: parts.join(' · '), read: e.reads?.[row.ds!] ?? e.read, doc: e.doc, url: e.url, cond: e.note?.[row.ds!]?.replace(/Ohm/g, 'Ω'), ...f };
}

// ---------- calculations on bench results ----------
type M = Record<string, number | string>;
const num = (m: M | undefined, k: string): number | undefined => { const v = m?.[k]; return typeof v === 'number' && isFinite(v) ? v : undefined; };

interface Calc { value?: number; text?: string; cond?: string }
const ADJ_PIN = /^(adj|adjust|vadj|fb|feedback)$/i;
/** LM117 / 317, LM137 / 337, LM138 / 338, LM150 / 350 and LT1083 to LT1086 name an adjustable part (their pins are often just 1, 2, 3). */
const ADJ_NAME = /^(LM[123](17|37|38|50)|LT108[3-6])($|[^0-9])/i;
const isAdjustable = (i: FigureInput) => i.kind === 'regulator' && ((i.pins ?? []).some(p => ADJ_PIN.test(p)) || ADJ_NAME.test(i.mpn));
const CALCS: Record<string, (m: M, i: FigureInput) => Calc | undefined> = {
  opamp_hi: m => { const vs = num(m, 'vs'), hi = num(m, 'vout_max'); return vs !== undefined && hi !== undefined ? { value: Math.max(0, vs - hi) } : undefined; },
  opamp_lo: m => { const vs = num(m, 'vs'), lo = num(m, 'vout_min'); return vs !== undefined && lo !== undefined ? { value: Math.max(0, vs + lo) } : undefined; },
  opamp_r2r: m => {
    const vs = num(m, 'vs'), hi = num(m, 'vout_max'), lo = num(m, 'vout_min');
    if (vs === undefined || hi === undefined || lo === undefined) return undefined;
    return { text: vs - hi <= 0.25 && vs + lo <= 0.25 ? 'Yes' : 'No' };
  },
  opamp_tested: m => {
    const vs = num(m, 'vs');
    if (vs === undefined) return undefined;
    // `input_bias` is the input level the follower was biased at when it does not work at mid-supply (not a current)
    const cm = num(m, 'input_bias');
    return { text: (num(m, 'single_supply') ? `${plain(2 * vs)} V single supply` : `±${plain(vs)} V supply`) + (cm !== undefined ? `, input held at ${plain(cm)} V` : '') };
  },
  cmp_vos: m => {
    const t = num(m, 'vth');
    if (t === undefined) return undefined;
    const vref = num(m, 'vn') !== undefined ? 0 : (num(m, 'vp') ?? 5) / 2;
    return { value: t - vref };
  },
  cmp_tested: m => { const vp = num(m, 'vp') ?? 5; return num(m, 'vn') !== undefined ? { text: `${plain(vp)} V and ${plain(num(m, 'vn')!)} V supply` } : { text: `${plain(vp)} V supply` }; },
  reg_vdo: (m, i) => {
    const d = num(m, 'vdo'), v = num(m, 'vout');
    // an adjustable part also feeds the bench divider (240 + 720 Ohm)
    const load = v !== undefined && v > 0 ? v / 500 + (isAdjustable(i) ? v / 960 : 0) : undefined;
    return d === undefined ? undefined : { value: d, cond: load !== undefined ? `at ${eng(load, 'A')} load, Vout drops 2 %` : 'Vout drops 2 %' };
  },
  reg_ilim: m => (num(m, 'ilim_below_100m') ? { text: 'below 100 mA' } : undefined),
  logic_tt: m => { const t = num(m, 'tt'); return t === undefined ? undefined : { text: t >= 1 ? 'matches the gate function' : 'does not match' }; },
  logic_io: m => { const a = num(m, 'n_in'), b = num(m, 'n_out'); return a === undefined || b === undefined ? undefined : { text: `${a} in, ${b} out` }; },
};


/** The key figures of a model: rows with a number from the bench, a model parameter, a calculation or the datasheet. */
export function buildFigures(input: FigureInput): KeyFigureSet | undefined {
  const ks = kindSpec(input.kind);
  if (!ks) return undefined;
  const m: M = input.m ?? {};
  const haveBench = Object.keys(m).some(k => !k.startsWith('_'));
  const sheet = sheetOf(input.mpn);
  const adjustable = isAdjustable(input);
  const notMeasured = [...ks.notMeasured];
  const pspice = m._sim === 'pspice';
  const figures: KeyFigure[] = [];
  for (const row of ks.rows) {
    if (row.onlyKinds && !row.onlyKinds.includes(input.kind)) continue;
    // reverse "leakage" at 5 V of a part that breaks down below that is its breakdown current, not leakage
    // the bench divider of an adjustable regulator carries 5 mA of the input current: its quiescent current is not read from the bench
    if (adjustable && row.id === 'iq') { if (m.iq !== undefined) notMeasured.unshift('quiescent current (the 5 mA of the bench divider is in the bench result)'); continue; }
    if (row.id === 'ir' && (num(m, 'vbr_1m') ?? 99) <= 5.5) continue;
    let label = row.label === '@vbrLabel' ? (ks.vbrLabel ?? 'Breakdown voltage') : row.label;
    let value: number | null = null, text = '', source: Source = input.measured ? 'measured' : 'bench', cond = row.cond;
    let have = false;
    if (row.calc) {
      const c = haveBench ? CALCS[row.calc]?.(m, input) : undefined;
      if (c) { have = true; if (c.value !== undefined) { value = c.value; text = fmtValue(c.value, row.unit, row.scale, row.digits); } else text = c.text ?? ''; cond = c.cond ?? cond; }
    } else if (row.m) {
      for (const k of row.m) {
        const v = num(m, k);
        if (v === undefined) continue;
        value = row.abs ? Math.abs(v) : v; text = fmtValue(value, row.unit, row.scale, row.digits); have = true;
        if (row.condBy?.[k]) cond = row.condBy[k];
        break;
      }
    }
    if (!have && row.p && input.params) {
      const v = input.params[row.p];
      if (typeof v === 'number' && isFinite(v) && !(row.p === 'cjo' && v === 0)) {
        value = row.pcalc === 'db' ? 20 * Math.log10(Math.max(v, 1e-30)) : v;
        text = fmtValue(value, row.unit, row.scale, row.digits); have = true;
        source = input.cls === 'exact' ? 'card' : 'fit'; cond = row.cond && source === 'fit' ? row.cond : undefined;
      }
    }
    const sv = sheet ? sheetValue(row, sheet, have ? value : null) : undefined;
    const sword = row.ds && sheet?.text?.[row.ds];
    if (!have && !sv && !sword) continue;
    if (!have) {
      source = 'datasheet';
      if (row.dsLabel) label = row.dsLabel[0].toUpperCase() + row.dsLabel.slice(1);
      if (sword) { text = sword; value = null; }
      else { value = null; text = sv!.text; }
      cond = sv?.cond ?? cond;
    }
    if (adjustable && row.id === 'vout') { label = 'Output voltage with the bench divider'; cond = 'the divider sets about 5 V'; }
    if (adjustable && row.id === 'vout' && sv) continue;
    if (pspice && source === 'bench') cond = cond ? `${cond}, measured in PSpice` : 'measured in PSpice';
    figures.push({ id: row.id, label, value, text, unit: unitText(row.unit), source, cond: cond?.replace(/Ohm/g, 'Ω'), ...(have && sv ? { sheet: sv } : {}) });
  }
  return {
    kind: input.kind, title: ks.title, mpn: input.mpn, figures,
    noModelFigures: !figures.some(f => f.source !== 'datasheet'),
    notMeasured,
    ...(sheet ? { sheet: { doc: sheet.doc, url: sheet.url, read: sheet.read } } : {}),
  };
}

const SHORT: Record<string, string> = { gbw: 'GBW', slew: 'Slew', a0: 'Gain', vos: 'Vos', iq: 'Iq', ib: 'Ib', pm: 'PM', tpd: 'tpd', vout: 'Vout', vdo: 'Dropout', vref: 'Vref', vth: 'Vth', rds: 'Rds(on)', vf10m: 'Vf', vf1m: 'Vf', hfe1m: 'hFE', hfe10m: 'hFE', idss: 'Idss', vgsoff: 'Vgs(off)', vbr: 'Vbr', f: 'f', ir: 'Ir', vbe: 'Vbe' };
/** One line for a tooltip: the first few figures, "GBW 810 kHz, Slew 0.223 V/µs, ...". */
export function summaryLine(set: KeyFigureSet | undefined, n = 4): string {
  if (!set) return '';
  return set.figures.filter(f => f.source !== 'datasheet' || set.noModelFigures).slice(0, n)
    .map(f => `${SHORT[f.id] ?? f.label}${f.cond && /^If|^Ic|^Id/.test(f.cond) ? ' (' + f.cond.split(',')[0] + ')' : ''} ${f.text}`).join(', ').replace(/⁠ ⁠/g, ' ');
}

/** A figure as plain text, for the agent and the tests: "Slew rate 0.223 V/µs (bench; open loop)". */
export function figureLine(f: KeyFigure): string {
  const plainText = (s: string) => s.replace(new RegExp(TS, 'g'), ' ');
  return `${f.label} ${plainText(f.text)} [${f.source}]${f.cond ? ` (${f.cond})` : ''}${f.sheet ? `, datasheet ${f.sheet.label ? f.sheet.label + ' ' : ''}${plainText(f.sheet.text)}` : ''}`;
}

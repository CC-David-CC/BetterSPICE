// Calculators (Tools > Calculators): the contract every calculator follows.
// A calculator is a pure description (CalcDef): fields, how to solve them, the formulas to show, what to draw and
// what its buttons do to the circuit. The window (ui/src/calc/CalcWindow.tsx) renders any CalcDef the same way, so a
// calculator file holds math and pictures only, and is tested without a browser.
// Layout: filter and trace calculators, result windows.
import type { Op as EditOp } from '../editor/docops';

/** A unit choice for a field: label shown, multiplier to SI. */
export type UnitChoice = [label: string, mult: number];

export interface Field {
  key: string;
  label: string;
  /** SI unit symbol of the stored value ('Ω', 'F', 'Hz', 'A', '°C', 'mm', ''…); the stored value is always SI */
  unit: string;
  /** unit dropdown; absent: a fixed unit (unit) */
  units?: UnitChoice[];
  /** default in SI */
  value: number;
  /** this field can be the one that is solved from the others ("SOLVE" chip); the def's solve() handles it */
  solvable?: boolean;
  /** shown only when this returns true (e.g. inductance only for RL) */
  when?: (s: CalcState) => boolean;
  min?: number; max?: number;
  /** a value can come from the circuit: 'part:C' = the selected part's capacitance, 'signal:I' = a wire's current, ... */
  from?: string;
  note?: string;
}

/** A row of pill choices (configuration, order, layer...). */
export interface Choice {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  value: string;
  when?: (s: CalcState) => boolean;
  /** field values to start from when the user switches this choice (Buck -> Boost swaps the voltages): applied on the
   *  switch, over the current values; the fields keep what the user typed otherwise */
  defaults?: (c: Record<string, string>) => Partial<Record<string, number>>;
}

export interface CalcState {
  /** SI values by field key */
  v: Record<string, number>;
  /** choice values by choice key (tabs included under key 'tab') */
  c: Record<string, string>;
  /** the solvable field the user marked to be solved, if any */
  solve?: string;
}

/** One shown result. accent: the headline value (orange). text: shown instead of the formatted value (mm / mil, two
 *  values in one tile); value is then only used for copying when it is SI. */
export interface Output { label: string; value: number; unit: string; accent?: boolean; digits?: number; text?: string }

export interface Solved {
  /** the full state after solving (the solved field filled in) */
  v: Record<string, number>;
  outputs: Output[];
  /** plain-language warnings (out of range, beyond the formula's validity, ...) */
  warnings?: string[];
  /** plain-language notes that are no warning (how a value was found, what a result means), shown under the results */
  notes?: string[];
  /** anything the visuals / actions need (element lists, transfer function, ...) */
  extra?: any;
}

/** Formula box: each entry renders as `lhs = num / den` (den absent: no fraction) or as plain text. The strings may hold
 *  `<sub>`, `<sup>` and `<i>` markup (f<sub>c</sub>). */
export type Formula = { lhs: string; num: string; den?: string } | { text: string };

/** What to draw. The window renders each kind; 'svg' is free drawing (viewBox 0 0 w h, BetterSPICE colours). In the
 *  SVG kinds colours may be `var(--token)` (tokens.css) or the dark-theme hex colours of the mockup (#FF6B00, #888,
 *  #6E6E6E, #D0D0D0, #FFE14D, #22C55E, #3B82F6, #fff, #2A2A2A ...): the window maps those to the tokens, so a drawing
 *  follows the light theme. Text is drawn in Barlow whatever font-family it names. */
export type Visual =
  | { kind: 'bode'; title?: string; fStart: number; fStop: number; /** complex transfer at f (re, im), normalised */ h: (f: number) => [number, number]; markers?: { f: number; label: string }[]; minDb?: number }
  | { kind: 'xy'; title?: string; xLabel: string; yLabel: string; logX?: boolean; logY?: boolean; series: { name: string; pts: [number, number][]; color?: string }[]; markers?: { x: number; y?: number; label: string }[] }
  | { kind: 'schematic'; title?: string; svg: string; w: number; h: number }
  /** schematic, pcb, svg: `svg` is the INNER markup, without an <svg> element; the window wraps it in viewBox 0 0 w h */
  | { kind: 'pcb'; title?: string; svg: string; w: number; h: number }
  | { kind: 'svg'; title?: string; svg: string; w: number; h: number }
  | { kind: 'table'; title?: string; head: string[]; rows: (string | number)[][]; highlight?: number };

/** What a button does. The window runs it, then opens `open` (the views the result belongs in). */
export interface CalcAction {
  id: string;
  /** a text, or one made from the state and the selection ("Apply to selected parts (R3, C7)") */
  label: string | ((s: CalcState, ctx: CalcContext) => string);
  primary?: boolean;
  /** only offered when this holds (e.g. 'apply' needs a selection of the right part types) */
  when?: (s: CalcState, ctx: CalcContext) => boolean;
  /** document edits to apply as ONE undo step. Placed circuits follow the user-facing drawing rules: library symbols,
   *  wires (no label ties), no shorts, clean layout, a source and probes so the result can be seen at once.
   *  The window calls this once with placeAt [0, 0] to measure the circuit, then again with a free spot in view. Part ids,
   *  net label names and probe labels the open circuit already has are renamed (V1 -> V2, OUT -> OUT2) in the ops, in
   *  probe.part, in open.analysis.args.source and in the measurement signals (V(OUT), I(R1)): fixed ids are fine. */
  ops: (s: CalcState, r: Solved, ctx: CalcContext) => EditOp[];
  /** after the edit: open these views, run this analysis, add these measurements (limits from the calculator). A
   *  function gets the state the action runs with (a sweep or limits that follow the design). */
  open?: CalcOpen | ((s: CalcState, r: Solved, ctx: CalcContext) => CalcOpen);
}

/** What the window opens after an action's edit. */
export interface CalcOpen {
  view?: 'schematic' | 'analysis' | 'split';
  /** args: the setup fields as the circuit saves them, in the same undo step: ac {source, fStart, fStop, ppd},
   *  tran {stop, maxStep?, start?}, dc {source, start, stop, step}, op {}. A function gets the state (a stop time that
   *  follows a delay). */
  analysis?: { kind: 'ac' | 'tran' | 'op' | 'dc'; args: Record<string, any> | ((s: CalcState, r: Solved) => Record<string, any>) };
  /** saved in the circuit (replacing ones of the same name); args are merged in (at, level, low, high, band ...) */
  measurements?: { name: string; kind: string; signal: string; min?: number; max?: number; args?: Record<string, any> }[];
  live?: boolean;
  note?: string;
}

/** Facts from the open circuit the window passes in (selection, a hovered wire's current, ...). */
export interface CalcContext {
  selection: { id: string; type: string; p: Record<string, any> }[];
  /** free spot (grid) to place a new circuit at: the window picks it in view, away from existing parts */
  placeAt: [number, number];
  /** a measured value offered for a field with `from`: 'signal:I' (RMS current of the selected wire or two-pin part over
   *  the live view while the window is open), 'signal:Irms', 'signal:Ipk', 'part:P' (mean dissipation of the selected
   *  part), 'part:V' (its voltage, RMS) */
  measured?: Record<string, number>;
}

export interface CalcDef {
  id: string;
  title: string;
  group: 'Circuit' | 'Parts' | 'PCB' | 'Units';
  /** line icon, SVG inner markup on a 30 x 30 box, stroke = currentColor */
  icon: string;
  /** one or two sentences under the title */
  blurb: string;
  /** words the calculator search finds it by */
  keywords: string[];
  choices?: Choice[];
  fields: Field[];
  solve: (s: CalcState) => Solved;
  formulas?: (s: CalcState) => { title: string; items: Formula[] };
  visuals?: (s: CalcState, r: Solved) => Visual[];
  actions?: CalcAction[];
  /** ids of related calculators (right rail) */
  related?: string[];
  /** where the method comes from (IPC-2221, Hammerstad-Jensen, datasheet note, ...), shown small under the formulas */
  source?: string;
  /** the field solved when the calculator first opens (default: the last solvable field) */
  solveDefault?: string;
  /** "From your selection" in the picker: what this calculator makes of the selected parts (null: nothing). Without it
   *  the picker fills fields whose `from` is 'part:<key>' from a selected part with that parameter, or offers the
   *  calculator when a selected part's type is one of its keywords. */
  suggest?: (sel: CalcContext['selection']) => CalcSuggestion | null;
}

/** What a calculator makes of the selection: why (shown in the picker) and the values it opens with. */
export interface CalcSuggestion { why: string; v?: Record<string, number>; c?: Record<string, string>; solve?: string; /** ids shown on the row (default: the selected ids) */ parts?: string[] }

/** Registry: every calculator file adds itself here (ui/src/calc/defs/index.ts imports them all). */
export const CALCS: CalcDef[] = [];
export function register(d: CalcDef) { if (!CALCS.some(x => x.id === d.id)) CALCS.push(d); }

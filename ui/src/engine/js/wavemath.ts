// Waveform math for the JavaScript fallback engine: the twin of the engine's `wavemath` module and of the WASM
// `wavemath` export (`crates/bs-engine/src/wavemath.rs`, `crates/bs-wasm/src/lib.rs` `wave_math_json`). The six
// operators and their definitions, ported from the engine, not re-invented:
//
// * `ddt(x)` - the second-order three-point derivative on the run's real, non-uniform steps, a second-order one-sided
//   stencil at each end; a two-sample run uses the secant (first order, documented).
// * `integ(x)` - the cumulative trapezoid from the first sample, `I[0] = 0`; exact for a constant and for data linear
//   between samples.
// * `avg(x)` - the running time-weighted mean from the first sample: `I[k] / (t[k]-t[0])`, `A[0] = y[0]`.
// * `rms(x)` - the running RMS from the first sample: `sqrt(I2[k] / (t[k]-t[0]))`, `R[0] = |y[0]|`.
// * `db(x)` - sample-wise `20 log10 |x|`, NaN stays NaN, anything at or below `1e-20` in magnitude reads exactly
//   `-400 dB`; a series already in dB is the identity (the AC display floor is not re-floored).
// * `xy(a, b)` - a curve of pairs at one sample index, `{kind:"xy", xName, yName, xUnit, yUnit, x, y}`; it is a whole
//   result and cannot be an argument.
//
// The input is the WASM export's: `t` (the run's axis, one value per sample), `series` (each with `name`, `unit` and
// `values`) and `name` (a plain series name or an expression). The output is the same JSON text `wave_math_json`
// returns, so the UI can parse either engine's answer with one path:
//
//     {"kind":"series","name","unit","x","y"}   or   {"kind":"xy","name","xName","yName","xUnit","yUnit","x","y"}
//
// NaN is `null` (JSON has no NaN). A failure throws an `Error` whose `name` is `"EngineError"`, whose `message` is the
// first diagnostic's message plus its fix and whose `diags` array is the engine's one `E_PARAM` `Diag` - the same
// shape `bs_wasm` throws, so a caller can catch either engine the same way.
//
// The grammar is the engine's, with its one 32-level budget shared by brackets, unary minuses, calls and `+ - * /`
// operators, plain decimal numbers (no SI suffix), `V(a,b)` differences, bare nets, quoted names and `@part[key]`
// readouts.
//
// The run's axis is always "time" here, as `wave_math_json` fixes it: the WASM entry point takes no axis name, so the
// four time operators on a DC sweep or an AC frequency axis never reach this twin through that shape.

/** One series of the run: the WASM `wavemath` export reads the same three fields off each entry. */
export interface WaveMathSeries {
  name: string;
  unit: string;
  values: ArrayLike<number>;
}

/** One engine diagnostic, the JSON shape `bs_engine::Diag` serializes to (the `diags` array of the thrown error). */
export interface WaveMathDiag {
  severity: 'Error' | 'Warning';
  code: string;
  message: string;
  fix: string;
  parts: string[];
  at: [number, number][];
  time: number | null;
}

const MAX_DEPTH = 32;
/** The value a zero (or anything at or below `1e-20` in magnitude) reads as in dB: JSON cannot carry `-inf`. */
const DB_FLOOR = -400.0;
/** `20*log10(1e-20)` is exactly -400: at or below this magnitude the floor applies. */
const DB_FLOOR_MAG = 1e-20;

function param(message: string, fix: string): WaveMathDiag[] {
  return [{ severity: 'Error', code: 'E_PARAM', message, fix, parts: [], at: [], time: null }];
}

/** Throw the one error `bs_wasm` throws: name "EngineError", message = first message + " " + fix, and `diags`. */
function fail(d: WaveMathDiag[]): never {
  const first = d.find(x => x.severity === 'Error') ?? d[0];
  const message = first ? `${first.message} ${first.fix}` : 'The engine reported an error without details.';
  const e = new Error(message) as Error & { diags: WaveMathDiag[] };
  e.name = 'EngineError';
  e.diags = d;
  throw e;
}

function tooDeep(): never {
  fail(param(
    `The expression is more than ${MAX_DEPTH} levels deep: brackets, unary minuses, operators and calls share the limit.`,
    'Simplify it: fewer brackets, unary minuses or operators, or one ddt, integ, avg, rms or db per plot.',
  ));
}

function endsEarly(): never {
  fail(param('The expression ends early: an argument or a signal is missing.', 'Complete the expression, for example ddt(V(OUT)).'));
}

function xyInside(): never {
  fail(param(
    'xy is a curve of pairs, not a number or a signal: it cannot be inside another function or arithmetic.',
    'Use xy(V(A),V(B)) as the whole expression.',
  ));
}

function noSignalNamed(): never {
  fail(param('No signal is named.', 'Name a signal, for example V(OUT).'));
}

// ------------------------------------------------------------------------------------------------------- the call tree

type Func = 'ddt' | 'integ' | 'avg' | 'rms' | 'db';
type BinOp = 'add' | 'sub' | 'mul' | 'div';

type Node =
  | { t: 'num'; v: number }
  | { t: 'sig'; text: string }
  | { t: 'neg'; a: Node }
  | { t: 'bin'; op: BinOp; a: Node; b: Node }
  | { t: 'call'; f: Func; a: Node }
  | { t: 'xy'; a: Node; b: Node; aText: string; bText: string };

interface Expr {
  /** The trimmed source text: the name a function result reports. */
  src: string;
  root: Node;
}

function funcFromName(name: string): Func | null {
  if (eqIgnoreAscii(name, 'ddt')) return 'ddt';
  if (eqIgnoreAscii(name, 'integ')) return 'integ';
  if (eqIgnoreAscii(name, 'avg')) return 'avg';
  if (eqIgnoreAscii(name, 'rms')) return 'rms';
  if (eqIgnoreAscii(name, 'db')) return 'db';
  return null;
}

function hasSignal(n: Node): boolean {
  switch (n.t) {
    case 'num': return false;
    case 'sig': return true;
    case 'neg': return hasSignal(n.a);
    case 'call': return hasSignal(n.a);
    case 'bin': return hasSignal(n.a) || hasSignal(n.b);
    // a curve needs a signal on at least one axis: xy(1,2) is a curve of constants, not a waveform
    case 'xy': return hasSignal(n.a) || hasSignal(n.b);
  }
}

function containsXy(n: Node): boolean {
  switch (n.t) {
    case 'xy': return true;
    case 'neg': return containsXy(n.a);
    case 'call': return containsXy(n.a);
    case 'bin': return containsXy(n.a) || containsXy(n.b);
    case 'num': case 'sig': return false;
  }
}

// ----------------------------------------------------------------------------------------------------------- grammar

/** Parse one expression, exactly the engine's grammar and messages. */
function parse(src: string): Expr {
  const trimmed = src.trim();
  if (trimmed.length === 0) {
    fail(param('The expression is empty.', 'Write a signal or an expression, for example V(OUT), ddt(V(OUT)) or avg(I(R1)).'));
  }
  const p = new Parser(Array.from(trimmed));
  const root = p.expr(true);
  p.ws();
  if (p.i < p.b.length) {
    const rest = p.b.slice(p.i).join('');
    fail(param(`Unexpected "${rest}" after the expression.`, 'Check the operator and the brackets: for example 2*V(OUT) or db(ddt(V(OUT))).'));
  }
  if (root.t !== 'xy' && containsXy(root)) xyInside();
  if (!hasSignal(root)) {
    if (root.t === 'xy') {
      fail(param(
        'xy needs a signal: a curve of two numbers is not a waveform.',
        'Write xy(V(A),V(B)) with two signals of the run (one operand may be a number, a constant axis).',
      ));
    }
    fail(param('The expression is a number, not a waveform.', 'Use a signal name (V(OUT)) or an expression such as 2*V(OUT).'));
  }
  return { src: trimmed, root };
}

class Parser {
  b: string[];
  i = 0;
  /** Levels used so far: one per bracket, unary minus, waveform call and `+ - * /` operator. */
  private levels = 0;

  constructor(b: string[]) {
    this.b = b;
  }

  /** Take one level of the parser's one budget, or answer the depth `E_PARAM`. */
  private level(): void {
    this.levels += 1;
    if (this.levels > MAX_DEPTH) tooDeep();
  }

  ws(): void {
    while (this.i < this.b.length && isSpace(this.b[this.i])) this.i += 1;
  }

  peek(): string | undefined {
    return this.b[this.i];
  }

  /** `top`: the outermost expression, where `xy` is allowed (a bracket keeps it; a call or an operator clears it). */
  expr(top: boolean): Node {
    let v = this.term(top);
    for (;;) {
      this.ws();
      const c = this.peek();
      if (c === '+') {
        this.level();
        this.i += 1;
        v = { t: 'bin', op: 'add', a: v, b: this.term(false) };
      } else if (c === '-') {
        this.level();
        this.i += 1;
        v = { t: 'bin', op: 'sub', a: v, b: this.term(false) };
      } else {
        return v;
      }
    }
  }

  term(top: boolean): Node {
    let v = this.unary(top);
    for (;;) {
      this.ws();
      const c = this.peek();
      if (c === '*') {
        this.level();
        this.i += 1;
        v = { t: 'bin', op: 'mul', a: v, b: this.unary(false) };
      } else if (c === '/') {
        this.level();
        this.i += 1;
        v = { t: 'bin', op: 'div', a: v, b: this.unary(false) };
      } else {
        return v;
      }
    }
  }

  unary(top: boolean): Node {
    this.ws();
    if (this.peek() === '-') {
      this.level();
      this.i += 1;
      return { t: 'neg', a: this.unary(false) };
    }
    return this.atom(top);
  }

  atom(top: boolean): Node {
    this.ws();
    const c = this.peek();
    if (c === undefined) endsEarly();
    if (c === '(') {
      // a bracket is a level of the same budget as a call
      this.level();
      this.i += 1;
      const v = this.expr(top);
      this.ws();
      if (this.peek() !== ')') fail(param('Missing a closing bracket.', 'Close every ( with a ).'));
      this.i += 1;
      return v;
    }
    if (c === '"') {
      const s = this.i + 1;
      let e = s;
      while (e < this.b.length && this.b[e] !== '"') e += 1;
      if (e >= this.b.length) fail(param('Missing a closing quote.', 'Close the quoted series name with a second ".'));
      const name = this.b.slice(s, e).join('');
      this.i = e + 1;
      if (name.trim().length === 0) {
        fail(param('The quoted signal name is empty.', 'Write the series name between the quotes, for example "Output ripple".'));
      }
      return { t: 'sig', text: name };
    }
    if (isAsciiDigit(c) || c === '.') return this.number();
    if (c === '@') return this.readout();
    if (isAlphabetic(c) || c === '_') {
      const start = this.i;
      while (this.i < this.b.length && (isAsciiAlnum(this.b[this.i]) || this.b[this.i] === '_')) this.i += 1;
      const name = this.b.slice(start, this.i).join('');
      this.ws();
      if (this.peek() === '(') {
        const f = funcFromName(name);
        if (f) return this.call(f);
        if (eqIgnoreAscii(name, 'xy')) return this.xy(top);
        // only a voltage or a current is a series wrapper; anything else with ( is a function we do not have
        if (eqIgnoreAscii(name, 'v') || eqIgnoreAscii(name, 'i')) return this.parenSignal(start);
        fail(param(`Unknown waveform function "${name}".`, 'Use ddt, integ, avg, rms, db or xy, for example ddt(V(OUT)).'));
      }
      return { t: 'sig', text: name };
    }
    fail(param(`Unexpected "${c}" in the expression.`, 'Write a signal name, a number or a function such as ddt(V(OUT)).'));
  }

  /** `V(name)` / `I(name)` (and their lower case): the text up to the matching `)`, commas and all. */
  private parenSignal(start: number): Node {
    let d = 0;
    for (;;) {
      const c = this.b[this.i];
      if (c === undefined) {
        const open = this.b.slice(start).join('').trim();
        fail(param(`Missing the closing bracket of "${open}".`, 'Close the signal name, for example V(OUT).'));
      }
      this.i += 1;
      if (c === '(') d += 1;
      else if (c === ')') {
        d -= 1;
        if (d === 0) break;
      }
    }
    return { t: 'sig', text: this.b.slice(start, this.i).join('').trim() };
  }

  private readout(): Node {
    const start = this.i;
    this.i += 1;
    while (this.i < this.b.length && this.b[this.i] !== ']') this.i += 1;
    if (this.i >= this.b.length) {
      const open = this.b.slice(start).join('').trim();
      fail(param(`Missing the closing ] of "${open}".`, 'Write a readout like @M1[rpm].'));
    }
    this.i += 1;
    return { t: 'sig', text: this.b.slice(start, this.i).join('').trim() };
  }

  private number(): Node {
    const start = this.i;
    let dot = false;
    while (this.i < this.b.length) {
      const c = this.b[this.i];
      if (isAsciiDigit(c)) this.i += 1;
      else if (c === '.' && !dot) {
        dot = true;
        this.i += 1;
      } else break;
    }
    const e = this.peek();
    if (e === 'e' || e === 'E') {
      const save = this.i;
      this.i += 1;
      const sign = this.peek();
      if (sign === '+' || sign === '-') this.i += 1;
      const d0 = this.i;
      while (this.i < this.b.length && isAsciiDigit(this.b[this.i])) this.i += 1;
      if (this.i === d0) this.i = save;
    }
    const txt = this.b.slice(start, this.i).join('');
    const v = Number(txt);
    if (Number.isNaN(v)) fail(param(`"${txt}" is not a number.`, 'Write a plain decimal number, for example 0.001 or 1e-3.'));
    const c = this.peek();
    if (c !== undefined && isAsciiAlpha(c)) {
      fail(param(`Numbers have no SI suffix, so "${txt}${c}" is not a number.`, 'Write the value in plain units: 0.001 for 1 m, 1000 for 1 k, 1e6 for 1 meg.'));
    }
    return { t: 'num', v };
  }

  private call(f: Func): Node {
    this.level();
    // self.i is at '('
    this.i += 1;
    const arg = this.expr(false);
    this.ws();
    const c = this.peek();
    if (c === ')') {
      this.i += 1;
      return { t: 'call', f, a: arg };
    }
    if (c === undefined) fail(param(`Missing the closing bracket of ${f}(`, 'Close the call, for example ddt(V(OUT)).'));
    fail(param(`${f} takes one signal.`, `Call it as ${f}(V(OUT)).`));
  }

  private xy(top: boolean): Node {
    if (!top) xyInside();
    this.level();
    // self.i is at '('
    this.i += 1;
    this.ws();
    const a0 = this.i;
    const a = this.expr(false);
    this.ws();
    const aText = this.b.slice(a0, this.i).join('').trim();
    if (this.peek() !== ',') {
      fail(param('xy needs two signals: xy(V(A),V(B)).', 'Write xy(V(A),V(B)) with a comma between the two.'));
    }
    this.i += 1;
    this.ws();
    const b0 = this.i;
    const b = this.expr(false);
    this.ws();
    const bText = this.b.slice(b0, this.i).join('').trim();
    if (this.peek() !== ')') fail(param('Missing the closing bracket of xy(.', 'Write xy(V(A),V(B)).'));
    this.i += 1;
    return { t: 'xy', a, b, aText, bText };
  }
}

// ------------------------------------------------------------------------------------------------------------ results

interface Ctx {
  t: ArrayLike<number>;
  series: readonly WaveMathSeries[];
}

interface Resolved {
  name: string;
  unit: string;
  y: ArrayLike<number>;
}

interface CurveOperand {
  y: number[];
  unit: string;
}

type Val = { scalar: number } | { y: ArrayLike<number>; unit: string };

const isScalar = (v: Val): v is { scalar: number } => 'scalar' in v;

/** One eval result, before the run's `t` and the JSON keys are attached. */
type Wave =
  | { kind: 'series'; name: string; unit: string; y: ArrayLike<number> }
  | { kind: 'xy'; name: string; xName: string; yName: string; xUnit: string; yUnit: string; x: number[]; y: number[] };

function evalWave(ctx: Ctx, name: string): Wave {
  const asked = name.trim();
  if (asked.length === 0) noSignalNamed();
  // the existing meaning first: an exact series name (case-insensitive), borrowed whole
  const exact = named(ctx.series, asked);
  if (exact) {
    checkLen(exact.name, exact.values.length, ctx.t.length);
    return { kind: 'series', name: exact.name, unit: exact.unit, y: exact.values };
  }
  const e = parse(asked);
  if (e.root.t === 'xy') {
    const x = curveOperand(evalNode(e.root.a, ctx), ctx.t.length, "xy's x signal");
    const y = curveOperand(evalNode(e.root.b, ctx), ctx.t.length, "xy's y signal");
    return { kind: 'xy', name: e.src, xName: e.root.aText, yName: e.root.bText, xUnit: x.unit, yUnit: y.unit, x: x.y, y: y.y };
  }
  if (e.root.t === 'sig') {
    const r = resolveRun(ctx, e.root.text);
    return { kind: 'series', name: r.name, unit: r.unit, y: r.y };
  }
  const v = evalNode(e.root, ctx);
  if (isScalar(v)) return { kind: 'series', name: e.src, unit: '', y: fill(v.scalar, ctx.t.length) };
  return { kind: 'series', name: e.src, unit: v.unit, y: v.y };
}

/** A curve operand as one value per sample: a scalar operand (a number) is a constant axis. */
function curveOperand(v: Val, n: number, what: string): CurveOperand {
  if (isScalar(v)) return { y: fill(v.scalar, n), unit: '' };
  if (v.y.length === n) return { y: toArray(v.y), unit: v.unit };
  fail(param(`${what} has ${v.y.length} values but the run has ${n} samples.`, 'Use signals of the same transient.'));
}

function checkLen(name: string, got: number, want: number): void {
  if (got === want) return;
  fail(param(
    `The signal "${name}" has ${got} values but the run has ${want} samples.`,
    'Use a signal of this run (the result was recorded with one value per sample).',
  ));
}

// ---------------------------------------------------------------------------------------------------------- resolvers

const eqIgnoreAscii = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    let ca = a.charCodeAt(i), cb = b.charCodeAt(i);
    if (ca >= 65 && ca <= 90) ca += 32;
    if (cb >= 65 && cb <= 90) cb += 32;
    if (ca !== cb) return false;
  }
  return true;
};

const isAsciiDigit = (c: string): boolean => c >= '0' && c <= '9';
const isAsciiAlpha = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const isAsciiAlnum = (c: string): boolean => isAsciiAlpha(c) || isAsciiDigit(c);
const isAlphabetic = (c: string): boolean => /\p{L}/u.test(c);
const isSpace = (c: string): boolean => /\s/u.test(c);

/** The series a bare net/`V(a)` is stored under, exactly as the engine makes it. */
function named(series: readonly WaveMathSeries[], name: string): WaveMathSeries | undefined {
  return series.find(s => eqIgnoreAscii(s.name, name));
}

/** The inside of `V(...)` (any case), or the name itself when it has no wrapper. */
function vInner(s: string): string {
  const t = s.trim();
  return hasWrapper(t) ? t.slice(2, t.length - 1) : t;
}

function hasWrapper(s: string): boolean {
  const t = s.trim();
  return t.length > 2 && eqIgnoreAscii(t.slice(0, 2), 'v(') && t.endsWith(')');
}

function resolveRun(ctx: Ctx, text: string): Resolved {
  const asked = text.trim();
  if (asked.length === 0) noSignalNamed();
  const exact = named(ctx.series, asked);
  if (exact) {
    checkLen(exact.name, exact.values.length, ctx.t.length);
    return { name: exact.name, unit: exact.unit, y: exact.values };
  }
  // the difference V(a,b): a net name may itself hold a comma, so every split is tried
  if (hasWrapper(asked)) {
    const inner = vInner(asked);
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] !== ',') continue;
      const a = inner.slice(0, i).trim();
      const b = inner.slice(i + 1).trim();
      if (a.length === 0 || b.length === 0) continue;
      const sa = named(ctx.series, `V(${a})`);
      const sb = named(ctx.series, `V(${b})`);
      if (sa && sb) {
        checkLen(sa.name, sa.values.length, ctx.t.length);
        checkLen(sb.name, sb.values.length, ctx.t.length);
        const y = new Array<number>(sa.values.length);
        for (let k = 0; k < y.length; k++) y[k] = sa.values[k] - sb.values[k];
        return { name: `V(${a},${b})`, unit: sa.unit, y };
      }
    }
  }
  // a bare net name means its voltage
  if (!asked.includes('(') && !asked.startsWith('@')) {
    const s = named(ctx.series, `V(${asked})`);
    if (s) {
      checkLen(s.name, s.values.length, ctx.t.length);
      return { name: s.name, unit: s.unit, y: s.values };
    }
  }
  const have = ctx.series.slice(0, 8).map(s => s.name);
  const hint = have.length === 0 ? 'The result has no signals.' : `The result has ${have.join(', ')}.`;
  fail(param(
    `There is no signal "${asked}" in this result.`,
    `Name one of the result's signals (V(OUT), I(R1)), a net (OUT), or a difference (V(OUT,REF)). ${hint}`,
  ));
}

// --------------------------------------------------------------------------------------------------------- evaluation

function toArray(y: ArrayLike<number>): number[] {
  return Array.isArray(y) ? (y as number[]) : Array.from(y);
}

function mapVal(y: ArrayLike<number>, f: (x: number) => number): number[] {
  const a = toArray(y);
  const out = new Array<number>(a.length);
  for (let k = 0; k < a.length; k++) out[k] = f(a[k]);
  return out;
}

function fill(v: number, n: number): number[] {
  const out = new Array<number>(n);
  for (let k = 0; k < n; k++) out[k] = v;
  return out;
}

function binScalar(op: BinOp, a: number, b: number): number {
  switch (op) {
    case 'add': return a + b;
    case 'sub': return a - b;
    case 'mul': return a * b;
    case 'div': return a / b;
  }
}

function unitBin(op: BinOp, a: string, b: string): string {
  if (op === 'add' || op === 'sub') {
    if (a.length === 0) return b;
    if (b.length === 0 || a === b) return a;
    fail(param(`Cannot add or subtract ${a} and ${b}.`, 'Add signals of the same kind (V with V, A with A).'));
  }
  if (op === 'mul') {
    if (a.length === 0) return b;
    if (b.length === 0) return a;
    return `${a}*${b}`;
  }
  if (b.length === 0) return a;
  if (a === b) return '';
  return `${a}/${b}`;
}

function evalBin(op: BinOp, av: Val, bv: Val): Val {
  if (isScalar(av)) {
    if (isScalar(bv)) return { scalar: binScalar(op, av.scalar, bv.scalar) };
    return { y: mapVal(bv.y, v => binScalar(op, av.scalar, v)), unit: unitBin(op, '', bv.unit) };
  }
  if (isScalar(bv)) return { y: mapVal(av.y, v => binScalar(op, v, bv.scalar)), unit: unitBin(op, av.unit, '') };
  if (av.y.length !== bv.y.length) {
    fail(param('The two sides of the expression have a different number of points.', 'Use signals of the same run.'));
  }
  const unit = unitBin(op, av.unit, bv.unit);
  const a = toArray(av.y);
  const b = toArray(bv.y);
  const y = new Array<number>(a.length);
  for (let k = 0; k < a.length; k++) y[k] = binScalar(op, a[k], b[k]);
  return { y, unit };
}

function dbOne(x: number): number {
  if (Number.isNaN(x)) return NaN;
  const a = Math.abs(x);
  if (!(a > DB_FLOOR_MAG)) return DB_FLOOR;
  return 20.0 * Math.log10(a);
}

function dbVal(v: Val): Val {
  if (isScalar(v)) return { scalar: dbOne(v.scalar) };
  // an AC series is already in dB: db of a dB level is the identity, keeping the AC analysis' own -300 dB floor
  if (v.unit === 'dB') return { y: v.y, unit: 'dB' };
  return { y: mapVal(v.y, dbOne), unit: 'dB' };
}

function evalNode(n: Node, ctx: Ctx): Val {
  switch (n.t) {
    case 'num': return { scalar: n.v };
    case 'sig': {
      const r = resolveRun(ctx, n.text);
      return { y: r.y, unit: r.unit };
    }
    case 'neg': {
      const v = evalNode(n.a, ctx);
      return isScalar(v) ? { scalar: -v.scalar } : { y: mapVal(v.y, x => -x), unit: v.unit };
    }
    case 'bin': return evalBin(n.op, evalNode(n.a, ctx), evalNode(n.b, ctx));
    case 'call': {
      const v = evalNode(n.a, ctx);
      if (n.f === 'db') return dbVal(v);
      if (isScalar(v)) {
        fail(param(`${n.f} needs a signal, not a number.`, `Apply it to a signal, for example ${n.f}(V(OUT)).`));
      }
      const y = toArray(v.y);
      const unit = v.unit;
      const x = ctx.t;
      const nn = x.length;
      if (y.length !== nn) {
        fail(param(
          `${n.f} needs one value per sample: it has ${y.length} values on ${nn} samples.`,
          'Use a signal of this run (the result was recorded with one value per sample).',
        ));
      }
      if (nn < 2) {
        fail(param(`${n.f} needs at least 2 samples; this result has ${nn}.`, 'Run a longer transient (a derivative or an integral needs two samples).'));
      }
      for (let k = 1; k < nn; k++) {
        if (!(x[k] > x[k - 1])) {
          fail(param(
            "The run's x axis does not strictly increase, so the steps are not real sample intervals.",
            'Use a transient whose samples increase in time.',
          ));
        }
      }
      return { y: timeValue(n.f, y, x), unit: timeUnit(n.f, unit) };
    }
    // xy is handled before evaluation: it is not a number
    case 'xy': throw new Error('xy is not a number');
  }
}

function timeUnit(f: Func, unit: string): string {
  switch (f) {
    case 'ddt': return unit.length === 0 ? '1/s' : `${unit}/s`;
    case 'integ':
      if (unit === 'A') return 'C';
      return unit.length === 0 ? 's' : `${unit}*s`;
    case 'avg': case 'rms': return unit;
    case 'db': return 'dB';
  }
}

/** The values of one time operator on the real, non-uniform steps (the caller checked `n >= 2` and a growing x). */
function timeValue(f: Func, y: number[], x: ArrayLike<number>): number[] {
  const n = y.length;
  const out = new Array<number>(n).fill(0);
  switch (f) {
    case 'ddt': {
      if (n === 2) {
        const secant = (y[1] - y[0]) / (x[1] - x[0]);
        out[0] = secant;
        out[1] = secant;
      } else {
        // first sample: one-sided, second order
        {
          const h0 = x[1] - x[0];
          const h1 = x[2] - x[1];
          out[0] = -(2.0 * h0 + h1) / (h0 * (h0 + h1)) * y[0] + (h0 + h1) / (h0 * h1) * y[1] - h0 / (h1 * (h0 + h1)) * y[2];
        }
        // interior: the three-point Lagrange derivative on the real gaps
        for (let k = 1; k < n - 1; k++) {
          const h0 = x[k] - x[k - 1];
          const h1 = x[k + 1] - x[k];
          out[k] = -h1 / (h0 * (h0 + h1)) * y[k - 1] + (h1 - h0) / (h0 * h1) * y[k] + h0 / (h1 * (h0 + h1)) * y[k + 1];
        }
        // last sample: the mirror of the first stencil
        {
          const h0 = x[n - 2] - x[n - 3];
          const h1 = x[n - 1] - x[n - 2];
          out[n - 1] = h1 / (h0 * (h0 + h1)) * y[n - 3] - (h0 + h1) / (h0 * h1) * y[n - 2] + (h0 + 2.0 * h1) / (h1 * (h0 + h1)) * y[n - 1];
        }
      }
      return out;
    }
    case 'integ': {
      for (let k = 1; k < n; k++) {
        const h = x[k] - x[k - 1];
        out[k] = out[k - 1] + 0.5 * (y[k - 1] + y[k]) * h;
      }
      return out;
    }
    case 'avg': {
      out[0] = y[0];
      let acc = 0.0;
      for (let k = 1; k < n; k++) {
        const h = x[k] - x[k - 1];
        acc += 0.5 * (y[k - 1] + y[k]) * h;
        const span = x[k] - x[0];
        out[k] = span > 0.0 ? acc / span : y[0];
      }
      return out;
    }
    case 'rms': {
      out[0] = Math.abs(y[0]);
      let acc = 0.0;
      for (let k = 1; k < n; k++) {
        const h = x[k] - x[k - 1];
        acc += 0.5 * (y[k - 1] * y[k - 1] + y[k] * y[k]) * h;
        const span = x[k] - x[0];
        // f64::max(NaN, 0) is 0 in the engine; Math.max would keep the NaN
        out[k] = span > 0.0 ? Math.sqrt(f64max(acc / span, 0.0)) : Math.abs(y[0]);
      }
      return out;
    }
    case 'db': throw new Error('db is sample-wise');
  }
}

/** Rust f64::max: a NaN argument gives way to the other one (Math.max would answer NaN). */
function f64max(a: number, b: number): number {
  if (Number.isNaN(a)) return b;
  if (Number.isNaN(b)) return a;
  return a > b ? a : b;
}

// ------------------------------------------------------------------------------------------------------------- output

/** One value per sample as a plain array, so JSON.stringify writes numbers and `null` for NaN (the JSON shape). */
function jsonArray(y: ArrayLike<number>): number[] {
  return toArray(y);
}

/**
 * The twin of the WASM `wavemath` export: one waveform-math name over the run's typed arrays, as JSON text.
 *
 * @param t the run's x axis, strictly increasing, one value per sample.
 * @param series every series of the run, each with its name, unit and one value per sample.
 * @param name a plain series name or an expression (`ddt(V(OUT))`, `xy(V(A),V(B))`, ...).
 * @returns `{"kind":"series","name","unit","x","y"}` or the `xy` curve shape, NaN as `null`.
 * @throws an `Error` named `"EngineError"` whose `message` is the first `E_PARAM` message plus its fix and whose
 *   `diags` array is the engine's one-diagnostic array.
 */
export function waveMathJson(t: ArrayLike<number>, series: readonly WaveMathSeries[], name: string): string {
  const w = evalWave({ t, series }, name);
  if (w.kind === 'xy') {
    return JSON.stringify({
      kind: 'xy', name: w.name, xName: w.xName, yName: w.yName, xUnit: w.xUnit, yUnit: w.yUnit,
      x: jsonArray(w.x), y: jsonArray(w.y),
    });
  }
  return JSON.stringify({ kind: 'series', name: w.name, unit: w.unit, x: jsonArray(t), y: jsonArray(w.y) });
}

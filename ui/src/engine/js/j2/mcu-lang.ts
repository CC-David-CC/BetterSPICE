// The MCU language compiler, ported from crates/bs-engine/src/devices/ext/mcu_lang.rs (tokenize, the parser, compile):
// one instruction list per thread (the main program, each every, each when) that mcu.ts interprets against the pins. The
// same grammar, precedence, error texts and instruction set as the Rust compiler (docs/MCU_PERIPHERALS.md). A program in
// the Arduino style is lowered first (mcu-syntax.ts, mcu_syntax.rs) and its line numbers mapped back.
import { needsLowering, lower } from './mcu-syntax';

export type Tk = { k: 'id'; s: string } | { k: 'num'; v: number; u: string } | { k: 'str'; s: string } | { k: 'op'; s: string };
interface Tok { t: Tk; col: number }
export class LangErr extends Error { constructor(public line: number, public col: number, public msg: string) { super(msg); } }
const err = (line: number, col: number, msg: string): never => { throw new LangErr(line, col, msg); };

const OPS = ['<=', '>=', '==', '!=', '<<', '>>', '+', '-', '*', '/', '%', '(', ')', ',', '<', '>', '=', '&', '|', '.'];
// Rust char classes (char::is_alphabetic, is_alphanumeric, is_whitespace)
export const isAlpha = (c: string | undefined) => c !== undefined && /^\p{Alphabetic}$/u.test(c);
export const isAlnum = (c: string | undefined) => c !== undefined && /^[\p{Alphabetic}\p{N}]$/u.test(c);
export const isWs = (c: string | undefined) => c !== undefined && /^\s$/u.test(c);
export const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
export const isIdent = (s: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);

/** Rust's Display of an f64 (no exponent: 1e-7 is 0.0000001, 1e21 is 1000000000000000000000) */
export function rustF64(v: number): string {
  if (!isFinite(v)) return isNaN(v) ? 'NaN' : v > 0 ? 'inf' : '-inf';
  if (Object.is(v, -0)) return '-0';
  const s = String(v);
  if (!/e/.test(s)) return s;
  const neg = v < 0, [m, e] = Math.abs(v).toString().split('e'), ex = Number(e), [i, f = ''] = m.split('.');
  const digits = i + f;
  let out: string;
  if (ex >= 0) { const p = i.length + ex; out = digits.length <= p ? digits + '0'.repeat(p - digits.length) : digits.slice(0, p) + '.' + digits.slice(p); }
  else out = '0.' + '0'.repeat(-ex - 1) + digits;
  return (neg ? '-' : '') + out;
}

export function didYouMean(name: string, cands: string[]): string {
  const dist = (a0: string, b0: string) => {
    const a = [...a0], b = [...b0];
    const m: number[][] = Array.from({ length: a.length + 1 }, (_, i) => { const r = new Array(b.length + 1).fill(0); r[0] = i; return r; });
    for (let j = 0; j <= b.length; j++) m[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      m[i][j] = Math.min(m[i - 1][j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0), m[i - 1][j] + 1, m[i][j - 1] + 1);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) m[i][j] = Math.min(m[i][j], m[i - 2][j - 2] + 1);
    }
    return m[a.length][b.length];
  };
  const lim = Math.min(2, Math.max(1, Math.floor([...name].length / 3)));
  let best: [number, string] | null = null;
  const low = (s: string) => s.replace(/[A-Z]/g, c => c.toLowerCase());
  for (const c of cands) {
    if (c === name) continue;
    const d = dist(low(name), low(c));
    if (d <= lim && (!best || d < best[0])) best = [d, c];
  }
  return best ? ` Did you mean ${best[1]}?` : '';
}

function stripComment(line: string): string {
  let inStr = false;
  for (let k = 0; k < line.length; k++) {
    const b = line[k];
    if (b === '"') inStr = !inStr;
    else if (b === '\\' && inStr) k++;
    else if (b === '#' && !inStr) return line.slice(0, k);
    else if (b === '/' && !inStr && line[k + 1] === '/') return line.slice(0, k);
  }
  return line;
}

function unitScale(suffix: string): [number, string] | null {
  if (suffix === '') return [1, ' '];
  if (suffix === '%') return [0.01, '%'];
  const units: [string, string][] = [['baud', ' '], ['bps', ' '], ['bits', ' '], ['bit', ' '], ['Hz', 'H'], ['hz', 'H'], ['ohm', 'O'], ['Ohm', 'O'], ['Ω', 'O'], ['V', 'V'], ['v', 'V'], ['A', 'A'], ['s', 's'], ['S', 's']];
  let pre = suffix, unit = ' ';
  for (const [u, c] of units) if (suffix.endsWith(u)) { pre = suffix.slice(0, suffix.length - u.length); unit = c; break; }
  const m: Record<string, number> = { '': 1, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, meg: 1e6, G: 1e9 };
  if (!(pre in m)) return null;
  return [m[pre], unit];
}
/** Rust str::parse::<f64> of digits, dots and an exponent */
function parseF64(s: string): number | null { if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null; return Number(s); }

function tokenize(line: string, ln: number): Tok[] {
  const ch = [...stripComment(line)];
  const out: Tok[] = [];
  let i = 0;
  while (i < ch.length) {
    const c = ch[i], col = i + 1;
    if (isWs(c)) i++;
    else if (c === '"') {
      let v = '';
      i++;
      for (;;) {
        const o = ch[i];
        if (o === undefined) err(ln, col, 'the text has no closing quote. End it with "');
        if (o === '"') { i++; break; }
        if (o === '\\') { const n = ch[i + 1]; v += n === 'n' ? '\n' : n === 'r' ? '\r' : n === 't' ? '\t' : n === undefined ? '\\' : n; i += 2; }
        else { v += o; i++; }
      }
      out.push({ t: { k: 'str', s: v }, col });
    } else if (isDigit(c) || (c === '.' && isDigit(ch[i + 1]))) {
      const start = i;
      if (c === '0' && ['x', 'X', 'b', 'B'].includes(ch[i + 1] ?? '')) {
        const radix = ch[i + 1] === 'x' || ch[i + 1] === 'X' ? 16 : 2;
        i += 2;
        const ds = i;
        const ok = (d: string) => radix === 16 ? /^[0-9a-fA-F]$/.test(d) : d === '0' || d === '1';
        while (i < ch.length && (ok(ch[i]) || ch[i] === '_')) i++;
        const digits = ch.slice(ds, i).filter(d => d !== '_').join('');
        // u64::from_str_radix: an empty or too long text is not a number
        if (!digits.length || (radix === 16 ? digits.replace(/^0+/, '').length > 16 : digits.replace(/^0+/, '').length > 64)) err(ln, col, `${ch.slice(start, i).join('')} is not a number`);
        const v = Number(BigInt((radix === 16 ? '0x' : '0b') + digits));
        if (i < ch.length && isAlnum(ch[i])) err(ln, col, `${ch.slice(start, i + 1).join('')} is not a number. Hex numbers look like 0x3C`);
        out.push({ t: { k: 'num', v, u: ' ' }, col });
        continue;
      }
      while (i < ch.length && (isDigit(ch[i]) || ch[i] === '.' || ch[i] === '_')) i++;
      let text = ch.slice(start, i).filter(d => d !== '_').join('');
      if (i < ch.length && (ch[i] === 'e' || ch[i] === 'E') && (isDigit(ch[i + 1]) || ((ch[i + 1] === '-' || ch[i + 1] === '+') && isDigit(ch[i + 2])))) {
        const es = i;
        i += 2;
        while (i < ch.length && isDigit(ch[i])) i++;
        text += ch.slice(es, i).join('');
      }
      if (i + 1 < ch.length && 'pnumkKMGR'.includes(ch[i]) && isDigit(ch[i + 1]) && !text.includes('.')) {
        const p = ch[i];
        i++;
        const ds = i;
        while (i < ch.length && isDigit(ch[i])) i++;
        text = `${text}.${ch.slice(ds, i).join('')}`;
        let tail = '';
        while (i < ch.length && (isAlpha(ch[i]) || ch[i] === 'Ω')) { tail += ch[i]; i++; }
        const us = unitScale(`${p === 'R' ? '' : p}${tail}`);
        if (!us) err(ln, col, `${ch.slice(start, i).join('')} is not a number with a unit. Write e.g. 4k7, 10ms, 25kHz`);
        const x = parseF64(text);
        if (x === null) err(ln, col, `${text} is not a number`);
        out.push({ t: { k: 'num', v: x! * us![0], u: us![1] }, col });
        continue;
      }
      const x = parseF64(text);
      if (x === null) err(ln, col, `${text} is not a number`);
      // `50%` is a percentage, `7%3` is 7 modulo 3: a % right before a digit, a name or a bracket is the operator
      const pct = (k: number) => { const n = ch[k + 1]; return !(n !== undefined && (isAlnum(n) || n === '_' || n === '(' || n === '.')); };
      let e = i;
      while (e < ch.length && (isAlpha(ch[e]) || (ch[e] === '%' && pct(e)) || ch[e] === 'Ω' || ch[e] === 'µ')) e++;
      const tail = ch.slice(i, e).join('');
      i = e;
      const us = unitScale(tail);
      if (!us) err(ln, col, `${text}${tail} is not a number with a unit. Write e.g. 10ms, 100us, 25kHz, 3.3V, 4k7, 50%`);
      out.push({ t: { k: 'num', v: x! * us![0], u: us![1] }, col });
    } else if (isAlpha(c) || c === '_') {
      const start = i;
      while (i < ch.length && (isAlnum(ch[i]) || ch[i] === '_')) i++;
      out.push({ t: { k: 'id', s: ch.slice(start, i).join('') }, col });
    } else {
      const rest = ch.slice(i, i + 2).join('');
      const op = OPS.find(o => rest.startsWith(o));
      if (!op) err(ln, col, `'${c}' is not part of the language`);
      i += op!.length;
      out.push({ t: { k: 'op', s: op! }, col });
    }
  }
  return out;
}

/** The tokens of one piece of text (numbers with units become values), for mcu-syntax.ts; null when it does not tokenize. */
export function tokenizeForSyntax(s: string): Tk[] | null { try { return tokenize(s, 1).map(t => t.t); } catch { return null; } }

// ------------------------------------------------------------------ program
export type BusKind = 'uart' | 'i2c' | 'spi' | 'can';
export type PinKind =
  | { k: 'out'; od: boolean; high: boolean } | { k: 'in'; pull: number } | { k: 'analog'; bits: number } | { k: 'dac'; bits: number }
  | { k: 'pwm'; freq: number } | { k: 'comp'; of: number; dead: number } | { k: 'bus'; bus: number; line: number };
export interface PinDecl { name: string; kind: PinKind; line: number; phys: string | null }
export interface BusDecl { name: string; kind: BusKind; rate: number; pins: number[]; line: number }
export type Field = 'byte' | 'id' | 'len' | 'ack' | 'counts';
export type Func = 'min' | 'max' | 'abs' | 'clamp' | 'round' | 'floor' | 'map';
export type Bin = 'add' | 'sub' | 'mul' | 'div' | 'rem' | 'lt' | 'gt' | 'le' | 'ge' | 'eq' | 'ne' | 'and' | 'or' | 'band' | 'bor' | 'shl' | 'shr';
export type Expr =
  | { k: 'num'; v: number } | { k: 'var'; i: number } | { k: 'pin'; i: number } | { k: 'field'; i: number; bus: boolean; f: Field; arg: Expr | null }
  | { k: 'time' } | { k: 'neg'; a: Expr } | { k: 'not'; a: Expr } | { k: 'bin'; op: Bin; a: Expr; b: Expr } | { k: 'call'; f: Func; args: Expr[] };
export type Item = { k: 'str'; s: string } | { k: 'expr'; e: Expr } | { k: 'font'; s: string };
export type Ins =
  | { k: 'set'; pin: number; e: Expr } | { k: 'level'; pin: number; op: number } | { k: 'var'; v: number; e: Expr } | { k: 'wait'; e: Expr }
  | { k: 'jmp'; to: number } | { k: 'jz'; e: Expr; to: number } | { k: 'repInit'; s: number; e: Expr } | { k: 'repTest'; s: number; to: number }
  | { k: 'back'; to: number } | { k: 'loopBack'; to: number } | { k: 'print'; items: Item[]; nonl: boolean }
  | { k: 'send'; bus: number; items: Item[]; into: number | null } | { k: 'read'; bus: number; addr: Expr | null; n: Expr | null; v: number } | { k: 'end' };
export type Trig = { k: 'main' } | { k: 'every'; per: number } | { k: 'rise'; pin: number } | { k: 'fall'; pin: number } | { k: 'change'; pin: number } | { k: 'gets'; bus: number };
export interface Thread { trig: Trig; code: Ins[]; lines: number[] }
export interface Program { pins: PinDecl[]; buses: BusDecl[]; vars: string[]; threads: Thread[]; nslots: number }

const KEYWORDS = ['pin', 'bus', 'loop', 'every', 'when', 'end', 'if', 'else', 'while', 'repeat', 'wait', 'print', 'nonl', 'send', 'read', 'into', 'on', 'off', 'toggle', 'high', 'low', 'is', 'and', 'or', 'not', 'rises', 'falls', 'changes', 'gets', 'time',
  'true', 'false', 'font', 'out', 'in', 'analog', 'dac', 'pwm', 'pullup', 'pulldown', 'opendrain', 'bits', 'uart', 'i2c', 'spi', 'can'];
const FUNCS: Record<string, [Func, number]> = { min: ['min', 2], max: ['max', 2], abs: ['abs', 1], clamp: ['clamp', 3], round: ['round', 1], floor: ['floor', 1], map: ['map', 5] };
const funcOf = (s: string) => Object.prototype.hasOwnProperty.call(FUNCS, s) ? FUNCS[s] : null;

function tkText(t: Tk): string {
  if (t.k === 'id') return t.s;
  if (t.k === 'num') return rustF64(t.v);
  if (t.k === 'str') return `"${t.s}"`;
  return t.s;
}

class Cur {
  k = 0;
  constructor(public t: Tok[], public ln: number) {}
  peek(): Tk | undefined { return this.t[this.k]?.t; }
  col(): number { const x = this.t[this.k]; return x ? x.col : this.t.length ? this.t[this.t.length - 1].col + 1 : 1; }
  next(): Tk | undefined { const r = this.t[this.k]?.t; this.k++; return r; }
  isOp(o: string) { const p = this.peek(); return p?.k === 'op' && p.s === o; }
  isWord(w: string) { const p = this.peek(); return p?.k === 'id' && p.s === w; }
  done() { return this.k >= this.t.length; }
  word(what: string): string { const c = this.col(), n = this.next(); if (n?.k === 'id') return n.s; return err(this.ln, c, `expected ${what}`); }
  endOfLine(after: string) { if (!this.done()) err(this.ln, this.col(), `unexpected ${tkText(this.t[this.k].t)} after ${after}. Put one statement per line`); }
}

type Term = { k: 'end' } | { k: 'else'; cond: Expr | null } | { k: 'eof' };
const busWord = (k: BusKind) => k;

class Parser {
  li = 0;
  prog: Program = { pins: [], buses: [], vars: [], threads: [], nslots: 0 };
  assigned: boolean[] = [];
  firstRead: ([number, number] | null)[] = [];
  constructor(public lines: { n: number; toks: Tok[] }[]) {}
  pin(n: string) { const k = this.prog.pins.findIndex(p => p.name === n); return k < 0 ? null : k; }
  bus(n: string) { const k = this.prog.buses.findIndex(p => p.name === n); return k < 0 ? null : k; }
  var(n: string) {
    const k = this.prog.vars.indexOf(n);
    if (k >= 0) return k;
    this.prog.vars.push(n); this.assigned.push(false); this.firstRead.push(null);
    return this.prog.vars.length - 1;
  }
  checkNewName(n: string, ln: number, col: number) {
    if (KEYWORDS.includes(n) || funcOf(n)) err(ln, col, `${n} is a word of the language. Pick another name`);
    if (n === 'VDD' || n === 'GND') err(ln, col, `${n} is the supply pin. Pick another name`);
    if (['HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'INPUT_PULLDOWN', 'RISING', 'FALLING', 'CHANGE'].includes(n)) err(ln, col, `${n} is a constant of the Arduino-style language. Pick another name`);
    if (this.pin(n) !== null || this.bus(n) !== null) err(ln, col, `${n} is declared twice. Give every pin and bus its own name`);
  }

  declPin(c: Cur) {
    const col = c.col();
    const name = c.word('a pin name after pin, e.g. pin LED out');
    this.checkNewName(name, c.ln, col);
    let phys: string | null = null;
    if (c.isOp('=')) {
      c.next();
      const pc = c.col(), t = c.next();
      if (t?.k === 'id') phys = t.s; else err(c.ln, pc, `write the chip pin after =, e.g. pin ${name} = PA0 analog`);
    }
    const kc = c.col(), kt = c.next();
    if (kt?.k !== 'id') err(c.ln, kc, `say what ${name} is: pin ${name} out, in, analog, dac or pwm 1kHz`);
    const kw = (kt as { s: string }).s;
    let kind: PinKind;
    if (kw === 'out') {
      let od = false, high = false;
      for (let p = c.peek(); p?.k === 'id'; p = c.peek()) {
        if (p.s === 'opendrain') od = true; else if (p.s === 'high') high = true; else if (p.s === 'low') high = false;
        else err(c.ln, c.col(), `${p.s} is not an option of an output. Write opendrain or high`);
        c.next();
      }
      kind = { k: 'out', od, high };
    } else if (kw === 'in') {
      const p = c.peek();
      let pull = 0;
      if (p?.k === 'id' && p.s === 'pullup') pull = 1;
      else if (p?.k === 'id' && p.s === 'pulldown') pull = -1;
      else if (p !== undefined) err(c.ln, c.col(), 'an input takes pullup or pulldown, or nothing');
      if (pull !== 0) c.next();
      kind = { k: 'in', pull };
    } else if (kw === 'analog' || kw === 'dac') {
      let bits = 12;
      const p = c.peek();
      if (p?.k === 'num' && p.u === ' ') {
        const bc = c.col();
        if (p.v >= 1 && p.v <= 24 && Number.isInteger(p.v)) { bits = p.v; c.next(); } else err(c.ln, bc, 'bits takes a number from 1 to 24, e.g. 12bit');
      } else if (c.isWord('bits')) {
        c.next();
        const bc = c.col(), n = c.next();
        if (n?.k === 'num' && n.v >= 1 && n.v <= 24) bits = Math.trunc(n.v); else err(c.ln, bc, 'bits takes a number from 1 to 24, e.g. bits 10');
      }
      kind = kw === 'analog' ? { k: 'analog', bits } : { k: 'dac', bits };
    } else if (kw === 'pwm') {
      const fc = c.col(), n = c.next();
      let freq = 1e3;
      if (n?.k === 'num' && n.v > 0 && (n.u === 'H' || n.u === ' ')) freq = n.v;
      else if (n?.k === 'num') err(c.ln, fc, 'a pwm frequency is in Hz, e.g. pin FAN pwm 25kHz');
      kind = { k: 'pwm', freq };
    } else if (kw === 'complement') {
      const mc = c.col();
      const main = c.word(`the pwm pin ${name} complements, e.g. pin ${name} complement HI dead 200ns`);
      const m = this.pin(main);
      if (m === null) return err(c.ln, mc, `${main} is not declared. Declare the pwm pin first: pin ${main} pwm 20kHz`);
      if (this.prog.pins[m].kind.k !== 'pwm') err(c.ln, mc, `${main} is not a pwm pin. A complement follows a pin declared pin ${main} pwm 20kHz`);
      if (this.prog.pins.some(p => p.kind.k === 'comp' && p.kind.of === m)) err(c.ln, mc, `${main} already has a complementary pin. A pwm pin has at most one`);
      let dead = 0;
      if (c.isWord('dead')) {
        c.next();
        const dc = c.col(), n = c.next();
        if (n?.k === 'num' && n.u === 's' && n.v >= 0) dead = n.v;
        else if (n?.k === 'num' && n.u === ' ' && n.v === 0) dead = 0;
        else err(c.ln, dc, 'dead takes a time, e.g. dead 200ns');
      }
      kind = { k: 'comp', of: m, dead };
    } else if (kw === 'input' || kw === 'output' || kw === 'adc') return err(c.ln, kc, `write ${kw === 'input' ? 'in' : kw === 'output' ? 'out' : 'analog'} instead of ${kw}`);
    else return err(c.ln, kc, `${kw} is not a pin kind. Write out, in, analog, dac, pwm or complement`);
    c.endOfLine('the pin declaration');
    this.prog.pins.push({ name, kind, line: c.ln, phys });
  }

  declBus(c: Cur) {
    const col = c.col();
    const name = c.word('a bus name after bus, e.g. bus OLED i2c SDA SCL');
    this.checkNewName(name, c.ln, col);
    const kc = c.col();
    const kw = c.word('the bus kind: uart, i2c, spi or can');
    const T: Record<string, [BusKind, string[], number]> = { uart: ['uart', ['TX', 'RX'], 9600], i2c: ['i2c', ['SDA', 'SCL'], 100e3], spi: ['spi', ['SCK', 'MOSI', 'MISO', 'CS'], 1e6], can: ['can', ['TX', 'RX'], 500e3] };
    if (!Object.prototype.hasOwnProperty.call(T, kw)) err(c.ln, kc, `${kw} is not a bus kind. Write uart, i2c, spi or can`);
    const [kind, roles, def] = T[kw];
    const b = this.prog.buses.length, pins: number[] = [];
    for (let k = 0; k < roles.length; k++) {
      const pc = c.col(), p = c.peek();
      if (p?.k !== 'id') err(c.ln, pc, `name the ${kw} pins: bus ${name} ${kw} ${roles.join(' ')}`);
      const n = (p as { s: string }).s;
      c.next();
      this.checkNewName(n, c.ln, pc);
      pins.push(this.prog.pins.length);
      this.prog.pins.push({ name: n, kind: { k: 'bus', bus: b, line: k }, line: c.ln, phys: null });
    }
    const rc = c.col(), p = c.peek();
    let rate: number;
    if (p?.k === 'num' && p.v > 0) { rate = p.v; c.next(); }
    else if (p === undefined) rate = def;
    else return err(c.ln, rc, `the last word is the rate, e.g. ${({ uart: '115200', i2c: '400kHz', spi: '1MHz', can: '500k' } as const)[kind]}`);
    c.endOfLine('the bus declaration');
    this.prog.buses.push({ name, kind, rate, pins, line: c.ln });
  }

  // ---------------------------------------------------------- expressions
  expr(c: Cur): Expr { let a = this.andE(c); while (c.isWord('or')) { c.next(); const b = this.andE(c); a = { k: 'bin', op: 'or', a, b }; } return a; }
  andE(c: Cur): Expr { let a = this.notE(c); while (c.isWord('and')) { c.next(); const b = this.notE(c); a = { k: 'bin', op: 'and', a, b }; } return a; }
  notE(c: Cur): Expr { if (c.isWord('not')) { c.next(); return { k: 'not', a: this.notE(c) }; } return this.borE(c); }
  borE(c: Cur): Expr { let a = this.bandE(c); while (c.isOp('|')) { c.next(); const b = this.bandE(c); a = { k: 'bin', op: 'bor', a, b }; } return a; }
  bandE(c: Cur): Expr { let a = this.eqE(c); while (c.isOp('&')) { c.next(); const b = this.eqE(c); a = { k: 'bin', op: 'band', a, b }; } return a; }
  eqE(c: Cur): Expr {
    let a = this.relE(c);
    if (c.isWord('is')) {
      c.next();
      let neg = false;
      if (c.isWord('not')) { c.next(); neg = true; }
      const wc = c.col(), w = c.next();
      let hi: boolean;
      if (w?.k === 'id' && (w.s === 'high' || w.s === 'on')) hi = true;
      else if (w?.k === 'id' && (w.s === 'low' || w.s === 'off')) hi = false;
      else return err(c.ln, wc, 'write is high or is low');
      const e: Expr = { k: 'bin', op: hi ? 'ne' : 'eq', a, b: { k: 'num', v: 0 } };
      return neg ? { k: 'not', a: e } : e;
    }
    for (;;) {
      let op: Bin;
      if (c.isOp('==')) op = 'eq'; else if (c.isOp('!=')) op = 'ne';
      else if (c.isOp('=')) return err(c.ln, c.col(), 'to compare, write == (one = sets a value)');
      else return a;
      c.next();
      const b = this.relE(c);
      a = { k: 'bin', op, a, b };
    }
  }
  relE(c: Cur): Expr {
    let a = this.shiftE(c);
    for (;;) {
      const op: Bin | null = c.isOp('<') ? 'lt' : c.isOp('>') ? 'gt' : c.isOp('<=') ? 'le' : c.isOp('>=') ? 'ge' : null;
      if (!op) return a;
      c.next();
      a = { k: 'bin', op, a, b: this.shiftE(c) };
    }
  }
  shiftE(c: Cur): Expr { let a = this.addE(c); for (;;) { const op: Bin | null = c.isOp('<<') ? 'shl' : c.isOp('>>') ? 'shr' : null; if (!op) return a; c.next(); a = { k: 'bin', op, a, b: this.addE(c) }; } }
  addE(c: Cur): Expr { let a = this.mulE(c); for (;;) { const op: Bin | null = c.isOp('+') ? 'add' : c.isOp('-') ? 'sub' : null; if (!op) return a; c.next(); a = { k: 'bin', op, a, b: this.mulE(c) }; } }
  mulE(c: Cur): Expr { let a = this.unary(c); for (;;) { const op: Bin | null = c.isOp('*') ? 'mul' : c.isOp('/') ? 'div' : c.isOp('%') ? 'rem' : null; if (!op) return a; c.next(); a = { k: 'bin', op, a, b: this.unary(c) }; } }
  unary(c: Cur): Expr { if (c.isOp('-')) { c.next(); return { k: 'neg', a: this.unary(c) }; } return this.primary(c); }
  primary(c: Cur): Expr {
    const col = c.col(), ln = c.ln, t = c.next();
    if (t === undefined) return err(ln, col, 'the line ends where a value is expected');
    if (t.k === 'num') return { k: 'num', v: t.v };
    if (t.k === 'op' && t.s === '(') {
      const e = this.expr(c);
      if (!c.isOp(')')) err(ln, c.col(), 'a ( has no matching )');
      c.next();
      return e;
    }
    if (t.k === 'str') return err(ln, col, 'text can only be printed or sent: print "..." or send BUS "..."');
    if (t.k !== 'id') return err(ln, col, `expected a value, got ${tkText(t)}`);
    const w = t.s;
    if (w === 'true' || w === 'high' || w === 'on') return { k: 'num', v: 1 };
    if (w === 'false' || w === 'low' || w === 'off') return { k: 'num', v: 0 };
    if (w === 'time') return { k: 'time' };
    const fn = funcOf(w);
    if (fn) {
      const [f, n] = fn;
      if (!c.isOp('(')) err(ln, c.col(), `${w} needs its values in brackets, e.g. ${w}(${new Array(n).fill('x').join(', ')})`);
      c.next();
      const args: Expr[] = [];
      for (;;) { args.push(this.expr(c)); if (c.isOp(',')) { c.next(); continue; } break; }
      if (!c.isOp(')')) err(ln, c.col(), `${w}(...) is missing its )`);
      c.next();
      if (args.length !== n) err(ln, col, `${w} takes ${n} value${n === 1 ? '' : 's'}, got ${args.length}`);
      return { k: 'call', f, args };
    }
    const pin = this.pin(w), bus = this.bus(w);
    if (c.isOp('.')) {
      c.next();
      const fc = c.col();
      const f = c.word('a field after the dot, e.g. .byte');
      if (!['byte', 'id', 'len', 'ack', 'counts'].includes(f)) err(ln, fc, `${f} is not a field. Use .byte, .byte(k), .id, .len, .ack or .counts`);
      const field = f as Field;
      let arg: Expr | null = null;
      if (field === 'byte' && c.isOp('(')) {
        c.next();
        arg = this.expr(c);
        if (!c.isOp(')')) err(ln, c.col(), 'byte(k) is missing its )');
        c.next();
      }
      if (bus !== null) {
        const k = this.prog.buses[bus].kind;
        const ok = field === 'byte' ? true : field === 'id' || field === 'len' ? k === 'can' : field === 'ack' ? k === 'i2c' || k === 'can' : false;
        if (!ok) err(ln, fc, `${w} is a ${busWord(k)} bus. It has no .${f}`);
        return { k: 'field', i: bus, bus: true, f: field, arg };
      }
      if (pin !== null) {
        if (field !== 'counts' || this.prog.pins[pin].kind.k !== 'analog') err(ln, fc, `only analog pins have a field (.counts). ${w} has no .${f}`);
        return { k: 'field', i: pin, bus: false, f: field, arg: null };
      }
      return err(ln, col, `${w} is not a pin or bus`);
    }
    if (pin !== null) {
      const pk = this.prog.pins[pin].kind;
      if (pk.k === 'bus') { const bn = this.prog.buses[pk.bus].name; err(ln, col, `${w} is a line of bus ${bn}. Read data with ${bn}.byte`); }
      return { k: 'pin', i: pin };
    }
    if (bus !== null) err(ln, col, `${w} is a bus. Read a field like ${w}.byte`);
    if (KEYWORDS.includes(w)) err(ln, col, `${w} cannot be used as a value here`);
    if (!isIdent(w)) err(ln, col, `${w} is not a name`);
    const v = this.var(w);
    if (this.firstRead[v] === null) this.firstRead[v] = [ln, col];
    return { k: 'var', i: v };
  }
  items(c: Cur): Item[] {
    const v: Item[] = [];
    while (!c.done() && !c.isWord('into') && !c.isWord('nonl')) {
      const p = c.peek();
      if (p?.k === 'str') { v.push({ k: 'str', s: p.s }); c.next(); }
      else if (c.isWord('font')) {
        c.next();
        const sc = c.col(), n = c.next();
        if (n?.k === 'str') v.push({ k: 'font', s: n.s }); else err(c.ln, sc, 'font takes a text: font "HELLO"');
      } else {
        if (c.isOp(',')) { c.next(); continue; }
        v.push({ k: 'expr', e: this.expr(c) });
      }
    }
    return v;
  }
  intoVar(c: Cur, need: boolean, what: string): number | null {
    if (c.isWord('into')) {
      c.next();
      const vc = c.col();
      const n = c.word('a variable name after into');
      if (this.pin(n) !== null || this.bus(n) !== null || KEYWORDS.includes(n) || funcOf(n)) err(c.ln, vc, `${n} cannot hold a value. Use a variable name like x`);
      const v = this.var(n);
      this.assigned[v] = true;
      c.endOfLine('the variable');
      return v;
    }
    if (need) return err(c.ln, c.col(), `${what} needs into and a variable, e.g. ${what} into x`);
    c.endOfLine('the values');
    return null;
  }

  // ---------------------------------------------------------- statements
  static emit(seg: Thread, ins: Ins, ln: number) { seg.code.push(ins); seg.lines.push(ln); return seg.code.length - 1; }
  static patch(seg: Thread, at: number, to: number) { const i = seg.code[at]; if (i.k === 'jmp' || i.k === 'jz' || i.k === 'repTest') i.to = to; }
  stmts(seg: Thread, top: boolean, opener: string): Term {
    const afterLoop = { l: null as number | null };
    while (this.li < this.lines.length) {
      const li = this.li++;
      const ln = this.lines[li].n;
      const r = this.stmt(seg, top, this.lines[li].toks, ln, afterLoop);
      if (r) {
        if (top) err(ln, 1, `${r.k === 'end' ? 'end' : 'else'} without an open block (loop, every, when, if, while, repeat)`);
        return r;
      }
    }
    if (!top) { const ln = this.lines.length ? this.lines[this.lines.length - 1].n : 1; err(ln, 1, `the ${opener} block has no end. Close it with end`); }
    return { k: 'eof' };
  }
  block(seg: Thread, opener: string, ln: number) {
    const t = this.stmts(seg, false, opener);
    if (t.k === 'else') err(ln, 1, `else belongs to an if, not to ${opener}`);
    if (t.k === 'eof') err(ln, 1, `the ${opener} block has no end`);
  }
  ifChain(seg: Thread, cond: Expr, ln: number) {
    const jz = Parser.emit(seg, { k: 'jz', e: cond, to: 0 }, ln);
    const t = this.stmts(seg, false, 'if');
    if (t.k === 'end') Parser.patch(seg, jz, seg.code.length);
    else if (t.k === 'else' && t.cond === null) {
      const j = Parser.emit(seg, { k: 'jmp', to: 0 }, ln);
      Parser.patch(seg, jz, seg.code.length);
      const t2 = this.stmts(seg, false, 'else');
      if (t2.k !== 'end') err(this.lines[this.li - 1].n, 1, 'an if has only one else. Close it with end');
      Parser.patch(seg, j, seg.code.length);
    } else if (t.k === 'else') {
      const j = Parser.emit(seg, { k: 'jmp', to: 0 }, ln);
      Parser.patch(seg, jz, seg.code.length);
      const l2 = this.lines[this.li - 1].n;
      this.ifChain(seg, t.cond!, l2);
      Parser.patch(seg, j, seg.code.length);
    } else err(ln, 1, 'the if block has no end');
  }
  timeExpr(c: Cur, what: string): Expr {
    const col = c.col(), p = c.peek();
    if (p?.k === 'num' && c.t.length === c.k + 1) {
      if (p.u === 'H') err(c.ln, col, `${what} takes a time like 10ms, not a frequency`);
      if (p.u !== 's' && p.v !== 0) { const s = tkText(p); err(c.ln, col, `${what} ${s} needs a unit: write ${what} ${s}ms or ${what} ${s}s`); }
    }
    if (c.done()) err(c.ln, col, `${what} needs a time, e.g. ${what} 10ms`);
    return this.expr(c);
  }
  stmt(seg: Thread, top: boolean, toks: Tok[], ln: number, afterLoop: { l: number | null }): Term | null {
    if (!toks.length) return null;
    const c = new Cur(toks, ln);
    const col0 = c.col(), p0 = c.peek();
    if (p0 === undefined) return null;
    if (p0.k !== 'id') return err(ln, col0, `a line starts with a statement or a name, not ${tkText(p0)}`);
    const w = p0.s;
    const topOnly = (what: string) => { if (!top) err(ln, col0, `${what} only works at the top of the program, outside other blocks`); };
    const isDecl = ['pin', 'bus', 'every', 'when'].includes(w);
    if (top && !isDecl && afterLoop.l !== null) err(ln, col0, `this never runs: the loop on line ${afterLoop.l} repeats forever. Move it above the loop or into every / when`);
    switch (w) {
      case 'pin': case 'bus':
        topOnly(w); c.next();
        if (w === 'pin') this.declPin(c); else this.declBus(c);
        break;
      case 'loop': {
        topOnly('loop'); c.next(); c.endOfLine('loop');
        if (afterLoop.l !== null) err(ln, col0, 'a program has one loop. Use every for other periodic work');
        const start = seg.code.length;
        this.block(seg, 'loop', ln);
        Parser.emit(seg, { k: 'loopBack', to: start }, ln);
        afterLoop.l = ln;
        break;
      }
      case 'every': {
        topOnly('every'); c.next();
        const pc = c.col(), n = c.next(), done = c.done();
        let per: number;
        if (n?.k === 'num' && n.u === 's' && done && n.v > 0) per = n.v;
        else if (n?.k === 'num' && n.u === 'H' && done && n.v > 0) per = 1 / n.v;
        else return err(ln, pc, 'every takes a fixed time like every 1ms (or a rate like every 1kHz)');
        const t: Thread = { trig: { k: 'every', per }, code: [], lines: [] };
        this.block(t, 'every', ln);
        Parser.emit(t, { k: 'end' }, ln);
        this.prog.threads.push(t);
        break;
      }
      case 'when': {
        topOnly('when'); c.next();
        const nc = c.col();
        const n = c.word('a pin or bus name: when BTN falls, when UART gets');
        const ec = c.col();
        const ev = c.word('rises, falls, changes or gets');
        c.endOfLine('the event');
        let trig: Trig;
        const b = this.bus(n), p = this.pin(n);
        if (b !== null) {
          if (ev !== 'gets') err(ln, ec, `a bus event is gets: when ${n} gets`);
          const bk = this.prog.buses[b].kind;
          if (bk !== 'uart' && bk !== 'can') err(ln, nc, `${n} is the ${bk} master. Only uart and can buses receive on their own`);
          trig = { k: 'gets', bus: b };
        } else if (p !== null) {
          if (this.prog.pins[p].kind.k !== 'in') err(ln, nc, `${n} is not a digital input. Edge events need pin ${n} in`);
          if (ev === 'rises') trig = { k: 'rise', pin: p };
          else if (ev === 'falls') trig = { k: 'fall', pin: p };
          else if (ev === 'changes') trig = { k: 'change', pin: p };
          else return err(ln, ec, `a pin event is rises, falls or changes: when ${n} falls`);
        } else return err(ln, nc, `${n} is not declared. Declare it first (pin ${n} in)`);
        const t: Thread = { trig, code: [], lines: [] };
        this.block(t, 'when', ln);
        Parser.emit(t, { k: 'end' }, ln);
        this.prog.threads.push(t);
        break;
      }
      case 'end': c.next(); c.endOfLine('end'); return { k: 'end' };
      case 'else':
        c.next();
        if (c.isWord('if')) { c.next(); const e = this.expr(c); c.endOfLine('the condition'); return { k: 'else', cond: e }; }
        c.endOfLine('else');
        return { k: 'else', cond: null };
      case 'if': {
        c.next();
        if (c.done()) err(ln, c.col(), 'if needs a condition, e.g. if BTN is low');
        const e = this.expr(c);
        c.endOfLine('the condition');
        this.ifChain(seg, e, ln);
        break;
      }
      case 'while': {
        c.next();
        if (c.done()) err(ln, c.col(), 'while needs a condition, e.g. while BTN is high');
        const e = this.expr(c);
        c.endOfLine('the condition');
        const start = seg.code.length;
        const jz = Parser.emit(seg, { k: 'jz', e, to: 0 }, ln);
        this.block(seg, 'while', ln);
        Parser.emit(seg, { k: 'back', to: start }, ln);
        Parser.patch(seg, jz, seg.code.length);
        break;
      }
      case 'repeat': {
        c.next();
        if (c.done()) err(ln, c.col(), 'repeat needs a count, e.g. repeat 8');
        const e = this.expr(c);
        c.endOfLine('the count');
        const slot = this.prog.nslots++;
        Parser.emit(seg, { k: 'repInit', s: slot, e }, ln);
        const test = Parser.emit(seg, { k: 'repTest', s: slot, to: 0 }, ln);
        this.block(seg, 'repeat', ln);
        Parser.emit(seg, { k: 'back', to: test }, ln);
        Parser.patch(seg, test, seg.code.length);
        break;
      }
      case 'wait': {
        c.next();
        const e = this.timeExpr(c, 'wait');
        c.endOfLine('the time');
        Parser.emit(seg, { k: 'wait', e }, ln);
        break;
      }
      case 'print': {
        c.next();
        const it = this.items(c);
        if (c.isWord('into')) err(ln, c.col(), 'print shows values. It has no into');
        const nonl = c.isWord('nonl');
        if (nonl) c.next();
        c.endOfLine('the values');
        Parser.emit(seg, { k: 'print', items: it, nonl }, ln);
        break;
      }
      case 'send': case 'read': {
        c.next();
        const bc = c.col();
        const n = c.word(`a bus name after ${w}`);
        const b = this.bus(n);
        if (b === null) return err(ln, bc, `${n} is not a bus. Declare it, e.g. bus ${n} uart TX RX 9600`);
        const kind = this.prog.buses[b].kind;
        if (w === 'send') {
          const it = this.items(c);
          if (!it.length) err(ln, c.col(), `send ${n} needs something to send`);
          const into = this.intoVar(c, false, 'send');
          if (kind === 'i2c' || kind === 'can') {
            if (it[0].k !== 'expr') err(ln, bc, `the first value after send ${n} is the ${kind === 'i2c' ? 'address, e.g. send OLED 0x3C 0x00 0xAF' : 'frame id, e.g. send CAN 0x123 1 2 3'}`);
            if (into !== null) err(ln, bc, `send on ${kind} has no into. Read the answer with ${kind === 'i2c' ? 'read' : 'when ... gets'}`);
          } else if (kind === 'uart' && into !== null) err(ln, bc, 'a uart send has no into. Receive with read or when ... gets');
          Parser.emit(seg, { k: 'send', bus: b, items: it, into }, ln);
        } else {
          let addr: Expr | null = null, cnt: Expr | null = null;
          if (kind === 'i2c') {
            if (c.done() || c.isWord('into')) err(ln, c.col(), `write read ${n} ADDRESS COUNT into x, e.g. read ${n} 0x48 2 into t`);
            addr = this.borE(c);
            cnt = c.isWord('into') ? { k: 'num', v: 1 } : this.borE(c);
          } else if (kind === 'spi') cnt = c.isWord('into') || c.done() ? { k: 'num', v: 1 } : this.borE(c);
          else if (kind === 'can') err(ln, bc, `receive CAN frames with when ${n} gets`);
          const v = this.intoVar(c, true, `read ${n}`)!;
          Parser.emit(seg, { k: 'read', bus: b, addr, n: cnt, v }, ln);
        }
        break;
      }
      default: {
        c.next();
        const p = this.pin(w);
        if (p !== null) {
          const kind = this.prog.pins[p].kind, nx = c.peek();
          const kw = nx?.k === 'id' && ['on', 'off', 'toggle', 'high', 'low'].includes(nx.s) ? nx.s : null;
          if (kw) {
            if (kind.k !== 'out') err(ln, col0, pinHint(w, kind, true));
            c.next();
            c.endOfLine(kw);
            Parser.emit(seg, { k: 'level', pin: p, op: kw === 'on' || kw === 'high' ? 1 : kw === 'off' || kw === 'low' ? 0 : 2 }, ln);
          } else if (c.isOp('=')) {
            c.next();
            if (['in', 'analog', 'bus', 'comp'].includes(kind.k)) err(ln, col0, pinHint(w, kind, false));
            const e = this.expr(c);
            c.endOfLine('the value');
            Parser.emit(seg, { k: 'set', pin: p, e }, ln);
          } else err(ln, c.col(), pinHint(w, kind, false));
        } else if (this.bus(w) !== null) err(ln, col0, `${w} is a bus. Use send ${w} ... or read ${w} ...`);
        else if (c.isOp('=')) {
          if (KEYWORDS.includes(w) || funcOf(w)) err(ln, col0, `${w} is a word of the language. Pick another variable name`);
          c.next();
          const e = this.expr(c);
          c.endOfLine('the value');
          const v = this.var(w);
          this.assigned[v] = true;
          Parser.emit(seg, { k: 'var', v, e }, ln);
        } else {
          const nx2 = c.peek();
          if (nx2?.k === 'id' && ['on', 'off', 'toggle', 'high', 'low'].includes(nx2.s)) err(ln, col0, `${w} is not declared. Declare it first: pin ${w} out.${didYouMean(w, this.prog.pins.map(x => x.name))}`);
          err(ln, col0, `${w} is not a statement. See the syntax list (pin, loop, wait, if, NAME on, NAME = value ...).${didYouMean(w, KEYWORDS)}`);
        }
      }
    }
    return null;
  }
}

function pinHint(n: string, kind: PinKind, level: boolean): string {
  switch (kind.k) {
    case 'out': return `write ${n} on, ${n} off, ${n} toggle or ${n} = 1`;
    case 'pwm': return `${n} is a pwm pin. Write ${n} = 0.5 for 50 % duty`;
    case 'dac': return `${n} is a dac pin. Write ${n} = 1.2V`;
    case 'in': return `${n} is an input. It cannot be set${level ? ' on or off' : ''}. Declare it pin ${n} out to drive it`;
    case 'analog': return `${n} is an analog input. It cannot be set. Read it: x = ${n}`;
    case 'bus': return `${n} is a bus line. The bus drives it. Use send / read on the bus`;
    case 'comp': return `${n} is a complementary pwm pin. It follows its pwm pin. Set the duty on that pin`;
  }
}

/** Rust str::lines: split at \n, a \r before it dropped, no last empty line after a final \n */
export function rustLines(s: string): string[] {
  const v = s.split('\n');
  if (v.length && v[v.length - 1] === '') v.pop();
  return v.map(l => (l.endsWith('\r') ? l.slice(0, -1) : l));
}

/** Compile a program (mcu_lang.rs compile): errors name the line and column the user wrote. */
export function compile(code: string): Program {
  if (needsLowering(code)) {
    const lo = lower(code);
    let p: Program;
    try { p = compilePlain(lo.text()); } catch (e) { if (e instanceof LangErr) throw lo.remap(e); throw e; }
    for (const t of p.threads) t.lines = t.lines.map(l => lo.srcLine(l));
    for (const d of p.pins) d.line = lo.srcLine(d.line);
    for (const b of p.buses) b.line = lo.srcLine(b.line);
    return p;
  }
  return compilePlain(code);
}

function compilePlain(code: string): Program {
  const lines: { n: number; toks: Tok[] }[] = [];
  rustLines(code).forEach((l, k) => { const toks = tokenize(l, k + 1); if (toks.length) lines.push({ n: k + 1, toks }); });
  const p = new Parser(lines);
  const main: Thread = { trig: { k: 'main' }, code: [], lines: [] };
  p.stmts(main, true, 'program');
  const last = main.lines.length ? main.lines[main.lines.length - 1] : 1;
  Parser.emit(main, { k: 'end' }, last);
  p.prog.threads.unshift(main);
  for (let k = 0; k < p.prog.vars.length; k++) {
    if (p.assigned[k]) continue;
    const v = p.prog.vars[k];
    const [l, c] = p.firstRead[k] ?? [1, 1];
    const cands = [...p.prog.pins.map(x => x.name), ...p.prog.vars.filter((_, i) => p.assigned[i])];
    err(l, c, `${v} has no value: set it first (e.g. ${v} = 0) or declare it as a pin (pin ${v} in).${didYouMean(v, cands)}`);
  }
  return p.prog;
}

export const formatErr = (id: string, e: LangErr) => `${id} line ${e.line} col ${e.col}: ${e.msg}`;

/** 5x7 font, ASCII 0x20..0x5A, 5 column bytes each (bit 0 = top row) */
const FONT5X7: number[][] = [
  [0x00, 0x00, 0x00, 0x00, 0x00], [0x00, 0x00, 0x5F, 0x00, 0x00], [0x00, 0x07, 0x00, 0x07, 0x00], [0x14, 0x7F, 0x14, 0x7F, 0x14], [0x24, 0x2A, 0x7F, 0x2A, 0x12],
  [0x23, 0x13, 0x08, 0x64, 0x62], [0x36, 0x49, 0x55, 0x22, 0x50], [0x00, 0x05, 0x03, 0x00, 0x00], [0x00, 0x1C, 0x22, 0x41, 0x00], [0x00, 0x41, 0x22, 0x1C, 0x00],
  [0x08, 0x2A, 0x1C, 0x2A, 0x08], [0x08, 0x08, 0x3E, 0x08, 0x08], [0x00, 0x50, 0x30, 0x00, 0x00], [0x08, 0x08, 0x08, 0x08, 0x08], [0x00, 0x60, 0x60, 0x00, 0x00],
  [0x20, 0x10, 0x08, 0x04, 0x02], [0x3E, 0x51, 0x49, 0x45, 0x3E], [0x00, 0x42, 0x7F, 0x40, 0x00], [0x42, 0x61, 0x51, 0x49, 0x46], [0x21, 0x41, 0x45, 0x4B, 0x31],
  [0x18, 0x14, 0x12, 0x7F, 0x10], [0x27, 0x45, 0x45, 0x45, 0x39], [0x3C, 0x4A, 0x49, 0x49, 0x30], [0x01, 0x71, 0x09, 0x05, 0x03], [0x36, 0x49, 0x49, 0x49, 0x36],
  [0x06, 0x49, 0x49, 0x29, 0x1E], [0x00, 0x36, 0x36, 0x00, 0x00], [0x00, 0x56, 0x36, 0x00, 0x00], [0x00, 0x08, 0x14, 0x22, 0x41], [0x14, 0x14, 0x14, 0x14, 0x14],
  [0x41, 0x22, 0x14, 0x08, 0x00], [0x02, 0x01, 0x51, 0x09, 0x06], [0x32, 0x49, 0x79, 0x41, 0x3E], [0x7E, 0x11, 0x11, 0x11, 0x7E], [0x7F, 0x49, 0x49, 0x49, 0x36],
  [0x3E, 0x41, 0x41, 0x41, 0x22], [0x7F, 0x41, 0x41, 0x22, 0x1C], [0x7F, 0x49, 0x49, 0x49, 0x41], [0x7F, 0x09, 0x09, 0x01, 0x01], [0x3E, 0x41, 0x41, 0x51, 0x32],
  [0x7F, 0x08, 0x08, 0x08, 0x7F], [0x00, 0x41, 0x7F, 0x41, 0x00], [0x20, 0x40, 0x41, 0x3F, 0x01], [0x7F, 0x08, 0x14, 0x22, 0x41], [0x7F, 0x40, 0x40, 0x40, 0x40],
  [0x7F, 0x02, 0x04, 0x02, 0x7F], [0x7F, 0x04, 0x08, 0x10, 0x7F], [0x3E, 0x41, 0x41, 0x41, 0x3E], [0x7F, 0x09, 0x09, 0x09, 0x06], [0x3E, 0x41, 0x51, 0x21, 0x5E],
  [0x7F, 0x09, 0x19, 0x29, 0x46], [0x46, 0x49, 0x49, 0x49, 0x31], [0x01, 0x01, 0x7F, 0x01, 0x01], [0x3F, 0x40, 0x40, 0x40, 0x3F], [0x1F, 0x20, 0x40, 0x20, 0x1F],
  [0x7F, 0x20, 0x18, 0x20, 0x7F], [0x63, 0x14, 0x08, 0x14, 0x63], [0x03, 0x04, 0x78, 0x04, 0x03], [0x61, 0x51, 0x49, 0x45, 0x43],
];
/** column bytes of a text in the 5x7 font, one blank column after each character */
export function fontBytes(s: string, out: number[]) {
  for (const ch of s) {
    // char::to_ascii_uppercase leaves anything but a-z as it is
    const u = (ch >= 'a' && ch <= 'z' ? ch.toUpperCase() : ch).codePointAt(0)!;
    out.push(...(u >= 0x20 && u <= 0x5a ? FONT5X7[u - 0x20] : FONT5X7[31]), 0);
  }
}
/** text bytes as UTF-8 (Rust as_bytes) */
export function utf8(s: string): number[] { return [...new TextEncoder().encode(s)]; }

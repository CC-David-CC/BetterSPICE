// A SPICE model file read for the names it holds: every .SUBCKT (name, nodes) and .MODEL (name, type, parameters), whether it
// is encrypted, and the .PARAM values the parameter expressions may use. Pure text in, plain data out: no DOM, no network.
//
// The text is the user's own file and may be hostile or broken, so the reader is written to stay linear and bounded:
//  - it walks the text with indexOf, never splitting a 20 MB file into millions of line strings;
//  - a logical line (a card and its + continuation lines) is cut at LIMITS.lineChars, so a 5 MB line costs one slice;
//  - no regular expression here can backtrack: each is anchored, or has bounded repeats on bounded input;
//  - a parameter expression is read by a small recursive-descent parser (numbers, + - * / ^, a few functions, .PARAM names):
//    nothing is ever passed to eval or Function;
//  - a deadline (LIMITS.parseMs) ends the read; the caller refuses a file that hit it.
export const LIMITS = {
  /** one file, bytes */
  fileBytes: 20 * 1024 * 1024,
  /** .SUBCKT plus .MODEL cards in one file */
  models: 2000,
  /** every file kept in the browser together, bytes */
  totalBytes: 200 * 1024 * 1024,
  /** characters read of one logical line (the card and its continuation lines) */
  lineChars: 20_000,
  /** parameters kept per model card */
  paramsPerModel: 300,
  /** nodes kept per subcircuit */
  nodesPerSubckt: 2000,
  /** milliseconds for the read of one file */
  parseMs: 5000,
};

export interface ParsedSubckt { name: string; nodes: string[]; encrypted?: boolean; /** the enclosing subcircuit, for a nested one */ in?: string }
export interface ParsedModel { name: string; /** upper case: D, NPN, PNP, NMOS, PMOS, NJF, PJF, VDMOS, SW, ... */ type: string; /** lower-case key -> the text of the value */ params: Record<string, string>; /** defined inside this subcircuit (not usable alone) */ in?: string; encrypted?: boolean }
export interface ParseResult {
  subckts: ParsedSubckt[];
  models: ParsedModel[];
  /** .PARAM name -> text (top level and inside subcircuits, last one wins) */
  globals: Record<string, string>;
  encrypted: boolean;
  /** more than LIMITS.models cards: the read stopped */
  tooMany: boolean;
  /** the deadline passed: the read stopped */
  timedOut: boolean;
  /** logical lines longer than LIMITS.lineChars (cut) */
  longLines: number;
  /** physical lines seen */
  lines: number;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const isWs = (c: number) => c === 32 || c === 9 || c === 13 || c === 160;

/** Tokens of a card: split on white space, ( ) and commas; "=" is a token of its own; {...} and '...' stay whole (their
 *  spaces too); a ; or a " $ " starts a comment. At most `max` tokens. */
export function tokenize(s: string, max = 5000): string[] {
  const out: string[] = [];
  let i = 0;
  const n = s.length;
  while (i < n && out.length < max) {
    const c = s.charCodeAt(i);
    if (isWs(c) || c === 40 || c === 41 || c === 44) { i++; continue; }
    if (c === 59) break; // ;
    if (c === 36 && (i + 1 >= n || isWs(s.charCodeAt(i + 1)))) break; // " $ "
    if (c === 61) { out.push('='); i++; continue; }
    let j = i;
    let depth = 0;
    let quote = 0;
    while (j < n) {
      const d = s.charCodeAt(j);
      if (quote) { if (d === quote) quote = 0; j++; continue; }
      if (d === 39) { quote = 39; j++; continue; }
      if (d === 123) { depth++; j++; continue; }
      if (d === 125) { if (depth > 0) depth--; j++; continue; }
      if (depth === 0 && (isWs(d) || d === 40 || d === 41 || d === 44 || d === 61 || d === 59)) break;
      j++;
    }
    if (j === i) { i++; continue; }
    out.push(s.slice(i, j));
    i = j;
  }
  return out;
}

/** key = value pairs of the tokens from `from` on ("a = 1", "a= 1", "a =1" and "a=1" all give a -> 1); a lone word is a flag with value ''. */
function pairs(tok: string[], from: number): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  let n = 0;
  for (let i = from; i < tok.length && n < LIMITS.paramsPerModel; i++) {
    const k = tok[i];
    if (k === '=') continue;
    if (tok[i + 1] === '=') {
      const v = tok[i + 2];
      if (v !== undefined && v !== '=') { out[k.slice(0, 40).toLowerCase()] = v.slice(0, 200); i += 2; n++; continue; }
      i += 1; continue;
    }
    out[k.slice(0, 40).toLowerCase()] = '';
    n++;
  }
  return out;
}

/** The text of a line without its ; comment or its " $ " comment (an unclosed { or ' is not special here: the card is cut anyway). */
function cutComment(s: string): string {
  const a = s.indexOf(';');
  if (a >= 0) s = s.slice(0, a);
  const b = s.indexOf(' $');
  return b >= 0 && (b + 2 >= s.length || isWs(s.charCodeAt(b + 2))) ? s.slice(0, b) : s;
}

const ENC_HEAD = ['$CDNENCSTART', '*$ENCRYPTED', '$ENCRYPTED', '.PROTECT', '`PROTECT', '`PROTECTED'];
const isEncMarker = (head: string) => ENC_HEAD.some(m => head.startsWith(m)) || head.includes('BEGIN_PROTECTED') || head.includes('BEGIN PROTECTED');

/** Read a model file's text. Never throws; see the limits above. */
export function parseModelFile(text: string): ParseResult {
  const r: ParseResult = { subckts: [], models: [], globals: Object.create(null), encrypted: false, tooMany: false, timedOut: false, longLines: 0, lines: 0 };
  const t0 = now();
  const n = text.length;
  let pos = 0;
  let cur: string | null = null; // the open logical line (a dot card)
  let curLong = false;
  const stack: ParsedSubckt[] = [];
  let first = true;

  const flush = () => {
    if (cur === null) return;
    const line = cur;
    cur = null;
    const head = line.slice(0, 12).toLowerCase();
    if (head.startsWith('.subckt') || head.startsWith('.model') || head.startsWith('.param') || head.startsWith('.ends') || head.startsWith('.macro') || head.startsWith('.eom')) card(line);
  };
  const card = (line: string) => {
    const tok = tokenize(line, 5000);
    const cmd = (tok[0] ?? '').toLowerCase();
    if (cmd === '.subckt' || cmd === '.macro') {
      const name = tok[1];
      if (!name || name === '=') return;
      const nodes: string[] = [];
      for (let i = 2; i < tok.length && nodes.length < LIMITS.nodesPerSubckt; i++) {
        const k = tok[i];
        if (tok[i + 1] === '=' || k === '=' || /^params:?$/i.test(k) || k.toLowerCase().startsWith('params:') || k.toLowerCase().startsWith('text:')) break;
        nodes.push(k);
      }
      const s: ParsedSubckt = { name: name.slice(0, 120), nodes, ...(stack.length ? { in: stack[stack.length - 1].name } : {}) };
      r.subckts.push(s);
      stack.push(s);
      if (r.subckts.length + r.models.length > LIMITS.models) r.tooMany = true;
    } else if (cmd === '.ends' || cmd === '.eom') {
      stack.pop();
    } else if (cmd === '.model') {
      const name = tok[1], type = tok[2];
      if (!name || !type || name === '=' || type === '=') return;
      const m: ParsedModel = { name: name.slice(0, 120), type: type.toUpperCase().slice(0, 20), params: pairs(tok, 3), ...(stack.length ? { in: stack[stack.length - 1].name } : {}) };
      r.models.push(m);
      if (r.subckts.length + r.models.length > LIMITS.models) r.tooMany = true;
    } else if (cmd === '.param') {
      const p = pairs(tok, 1);
      for (const k of Object.keys(p)) if (p[k] !== '') r.globals[k] = p[k];
    }
  };

  let counter = 0;
  while (pos < n) {
    if ((++counter & 255) === 0 && now() - t0 > LIMITS.parseMs) { r.timedOut = true; break; }
    if (r.tooMany) break;
    let end = text.indexOf('\n', pos);
    if (end < 0) end = n;
    r.lines++;
    // the first non-blank character of the line
    let i = pos;
    while (i < end && isWs(text.charCodeAt(i))) i++;
    pos = end + 1;
    if (i >= end) continue;
    if (first) { first = false; if (text.charCodeAt(i) === 0xfeff) i++; }
    const c = text.charCodeAt(i);
    if (c === 36 || c === 96 || c === 42 || c === 46) { // $ ` * .
      const head = text.slice(i, Math.min(end, i + 48)).toUpperCase();
      if (isEncMarker(head)) { flush(); curLong = false; r.encrypted = true; if (stack.length) stack[stack.length - 1].encrypted = true; }
    }
    if (c === 42) continue; // * comment
    if (c === 43) { // + continuation of the card above
      if (cur !== null) {
        const room = LIMITS.lineChars - cur.length;
        if (room > 0) {
          const stop = Math.min(end, i + 1 + room);
          cur += ' ' + cutComment(text.slice(i + 1, stop));
          if (end > stop && !curLong) { curLong = true; r.longLines++; }
        } else if (!curLong) { curLong = true; r.longLines++; }
      }
      continue;
    }
    flush();
    curLong = false;
    if (c === 46) { // . a dot card
      const stop = Math.min(end, i + LIMITS.lineChars);
      cur = cutComment(text.slice(i, stop));
      if (end > stop) { curLong = true; r.longLines++; }
    }
  }
  if (!r.tooMany) flush();
  return r;
}

/* ------------------------------------------------------------ numbers and expressions */
/** A SPICE number with its scale suffix ("2.2u", "1meg", "5e-3", "10pF") or null. */
export function spiceNumber(s: string): number | null {
  const t = s.trim();
  if (!t || t.length > 60) return null;
  let i = 0;
  const n = t.length;
  if (t[i] === '+' || t[i] === '-') i++;
  const d0 = i;
  while (i < n && t.charCodeAt(i) >= 48 && t.charCodeAt(i) <= 57) i++;
  let digits = i - d0;
  if (t[i] === '.') { i++; const f0 = i; while (i < n && t.charCodeAt(i) >= 48 && t.charCodeAt(i) <= 57) i++; digits += i - f0; }
  if (!digits) return null;
  if ((t[i] === 'e' || t[i] === 'E')) {
    let j = i + 1;
    if (t[j] === '+' || t[j] === '-') j++;
    const e0 = j;
    while (j < n && t.charCodeAt(j) >= 48 && t.charCodeAt(j) <= 57) j++;
    if (j > e0) i = j;
  }
  const num = Number(t.slice(0, i));
  if (!Number.isFinite(num)) return null;
  const rest = t.slice(i).toLowerCase();
  if (rest && !/^[a-zµ]+$/.test(rest)) return null;
  let scale = 1;
  if (rest.startsWith('meg')) scale = 1e6;
  else if (rest.startsWith('mil')) scale = 25.4e-6;
  else if (rest) { const f = rest[0]; scale = f === 't' ? 1e12 : f === 'g' ? 1e9 : f === 'k' ? 1e3 : f === 'm' ? 1e-3 : f === 'u' || f === 'µ' ? 1e-6 : f === 'n' ? 1e-9 : f === 'p' ? 1e-12 : f === 'f' ? 1e-15 : 1; }
  return Number((num * scale).toPrecision(15));
}

const FUNCS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log, log10: Math.log10, sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan,
  floor: Math.floor, ceil: Math.ceil, int: Math.trunc, pow: Math.pow, pwr: (a, b) => Math.pow(Math.abs(a), b), min: Math.min, max: Math.max, sgn: Math.sign,
};

/** The value of a parameter text: a number, or an expression in {...} / '...' / bare, with names looked up in `globals`.
 *  Null when it cannot be worked out (an unknown name, a bad character, too long, too deep). */
export function evalParam(text: string, globals: Record<string, string> = {}, depth = 0): number | null {
  let s = text.trim();
  if (s.length > 400 || depth > 12) return null;
  if ((s[0] === '{' && s[s.length - 1] === '}') || (s[0] === "'" && s[s.length - 1] === "'")) s = s.slice(1, -1);
  const plain = spiceNumber(s);
  if (plain !== null) return plain;
  let i = 0;
  let steps = 0;
  let fail = false;
  const ws = () => { while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++; };
  const peek = () => { ws(); return s[i]; };
  const bump = () => { if (++steps > 2000) fail = true; return !fail; };
  const atom = (d: number): number => {
    if (d > 40 || !bump()) { fail = true; return NaN; }
    const c = peek();
    if (c === '(') { i++; const v = expr(d + 1); if (peek() === ')') i++; else fail = true; return v; }
    if (c !== undefined && ((c >= '0' && c <= '9') || c === '.')) {
      let j = i;
      while (j < s.length && ((s[j] >= '0' && s[j] <= '9') || s[j] === '.')) j++;
      if ((s[j] === 'e' || s[j] === 'E') && /[0-9+-]/.test(s[j + 1] ?? '')) { j++; if (s[j] === '+' || s[j] === '-') j++; while (j < s.length && s[j] >= '0' && s[j] <= '9') j++; }
      while (j < s.length && /[a-zA-Zµ]/.test(s[j])) j++;
      const v = spiceNumber(s.slice(i, j));
      i = j;
      if (v === null) { fail = true; return NaN; }
      return v;
    }
    if (c !== undefined && /[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < s.length && /[A-Za-z0-9_.]/.test(s[j])) j++;
      const name = s.slice(i, j).toLowerCase();
      i = j;
      if (peek() === '(') {
        i++;
        const args: number[] = [];
        if (peek() !== ')') { for (;;) { args.push(expr(d + 1)); if (peek() === ',') { i++; continue; } break; } }
        if (peek() === ')') i++; else fail = true;
        const f = Object.prototype.hasOwnProperty.call(FUNCS, name) ? FUNCS[name] : undefined;
        if (!f) { fail = true; return NaN; }
        return f(...args);
      }
      if (name === 'pi') return Math.PI;
      const g = Object.prototype.hasOwnProperty.call(globals, name) ? globals[name] : undefined;
      if (typeof g !== 'string') { fail = true; return NaN; }
      const v = evalParam(g, globals, depth + 1);
      if (v === null) { fail = true; return NaN; }
      return v;
    }
    fail = true;
    return NaN;
  };
  const unary = (d: number): number => { const c = peek(); if (c === '-') { i++; return -unary(d + 1); } if (c === '+') { i++; return unary(d + 1); } return atom(d); };
  const power = (d: number): number => {
    const a = unary(d);
    ws();
    if (s[i] === '^') { i++; return Math.pow(a, power(d + 1)); }
    if (s[i] === '*' && s[i + 1] === '*') { i += 2; return Math.pow(a, power(d + 1)); }
    return a;
  };
  const term = (d: number): number => {
    let a = power(d);
    for (;;) {
      ws();
      if (!bump()) return NaN;
      if (s[i] === '*' && s[i + 1] !== '*') { i++; a *= power(d); } else if (s[i] === '/') { i++; a /= power(d); } else return a;
    }
  };
  const expr = (d: number): number => {
    let a = term(d);
    for (;;) {
      ws();
      if (!bump()) return NaN;
      if (s[i] === '+') { i++; a += term(d); } else if (s[i] === '-') { i++; a -= term(d); } else return a;
    }
  };
  const v = expr(0);
  ws();
  if (fail || i < s.length || !Number.isFinite(v)) return null;
  return v;
}

/** A plain number followed by one lower-case `a` (`991.093a`, no exponent): the engineering notation of model generators. */
const ENG_ATTO = /^[+-]?(?:\d+\.?\d*|\.\d+)a$/;
/** A number with letters that are a unit, not only a scale factor (`35V`, `40ma`, `1.43PA`). */
const NUM_UNIT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?([a-zA-Z]+)$/;
const SCALE_ONLY = new Set(['t', 'g', 'k', 'm', 'u', 'n', 'p', 'f', 'a', 'meg', 'mil']);

/** The numbers of a card's parameters: `values` where the text could be worked out, `unresolved` the keys it could not.
 *  Letters after a number are a unit and ignored, as PSpice and LTspice read them (`IS=3E-4A` is 3e-4), except a lone
 *  lower-case `a` after a plain number on a card that writes no unit on any number: that is atto (`IS=991.093a
 *  N=980.509m`, Vishay VGSOT; IS = 991 A would be no diode at all), as the desktop app hands it to ngspice
 *  (bs-models ngcompat, AT1). */
export function numericParams(params: Record<string, string>, globals: Record<string, string> = {}): { values: Record<string, number>; unresolved: string[]; flags: string[] } {
  const values: Record<string, number> = {};
  const unresolved: string[] = [];
  const flags: string[] = [];
  const units = Object.values(params).some((t) => { const m = NUM_UNIT.exec(t.trim()); return !!m && !SCALE_ONLY.has(m[1].toLowerCase()); });
  for (const k of Object.keys(params)) {
    const t = params[k];
    if (t === '') { flags.push(k); continue; }
    if (!units && ENG_ATTO.test(t.trim())) { values[k] = Number((Number(t.trim().slice(0, -1)) * 1e-18).toPrecision(15)); continue; }
    const v = evalParam(t, globals);
    if (v === null) unresolved.push(k); else values[k] = v;
  }
  return { values, unresolved, flags };
}

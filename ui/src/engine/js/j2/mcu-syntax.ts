// The Arduino-flavoured surface of the MCU language, ported from crates/bs-engine/src/devices/ext/mcu_syntax.rs: lower()
// turns a program with braces, setup / loop, digitalWrite(PIN, HIGH), analogRead(PIN), fn name(a) { ... }, every(50us)
// { ... }, on(BTN, FALLING) { ... } into the line-based text mcu-lang.ts compiles, every lowered line keeping the source
// line and column of its tokens. The same lexer, pin-role inference, inlining of user functions and error texts.
import { didYouMean, tokenizeForSyntax, LangErr, isAlpha, isAlnum, isWs, isDigit } from './mcu-lang';

type K = 'id' | 'num' | 'str' | 'op';
interface T { k: K; s: string; line: number; col: number }
const isOp = (t: T | undefined, s: string) => !!t && t.k === 'op' && t.s === s;
const isId = (t: T | undefined, s: string) => !!t && t.k === 'id' && t.s === s;
function syn(s: string, at: T): T {
  const c = [...s][0];
  const k: K = c !== undefined && (isAlpha(c) || c === '_') ? 'id' : c !== undefined && (isDigit(c) || c === '-') && s.length > 1 ? 'num' : 'op';
  return { k, s, line: at.line, col: at.col };
}
const synId = (s: string, at: T): T => ({ k: 'id', s, line: at.line, col: at.col });
const synNum = (s: string, at: T): T => ({ k: 'num', s, line: at.line, col: at.col });
const err = (line: number, col: number, msg: string): never => { throw new LangErr(line, col, msg); };
const errAt = (t: T, msg: string): never => err(t.line, t.col, msg);

const OPS2 = ['&&', '||', '==', '!=', '<=', '>=', '<<', '>>', '+=', '-=', '*=', '/=', '++', '--'];

function lex(code: string): T[] {
  const ch = [...code];
  const out: T[] = [];
  let i = 0, line = 1, ls = 0;
  while (i < ch.length) {
    const c = ch[i], col = i - ls + 1;
    if (c === '\n') { line++; i++; ls = i; }
    else if (isWs(c)) i++;
    else if (c === '#' || (c === '/' && ch[i + 1] === '/')) { while (i < ch.length && ch[i] !== '\n') i++; }
    else if (c === '/' && ch[i + 1] === '*') {
      const l0 = line, c0 = col;
      i += 2;
      for (;;) {
        const a = ch[i], b = ch[i + 1];
        if (a === undefined) err(l0, c0, 'this /* comment has no closing */');
        if (a === '*' && b === '/') { i += 2; break; }
        if (a === '\n') { line++; i++; ls = i; } else i++;
      }
    } else if (c === "'" && ((ch[i + 2] === "'" && ch[i + 1] !== undefined && ch[i + 1] !== '\\' && ch[i + 1] !== "'") || (ch[i + 1] === '\\' && ch[i + 3] === "'"))) {
      // a C character constant: 'A' is 65, a backslash n is 10
      let code: number, len: number;
      if (ch[i + 1] === '\\') { const o = ch[i + 2]; code = o === 'n' ? 10 : o === 'r' ? 13 : o === 't' ? 9 : o === '0' ? 0 : o.codePointAt(0)!; len = 4; }
      else { code = ch[i + 1].codePointAt(0)!; len = 3; }
      out.push({ k: 'num', s: String(code), line, col });
      i += len;
    } else if (c === '"') {
      const st = i;
      i++;
      for (;;) {
        const o = ch[i];
        if (o === undefined || o === '\n') err(line, col, 'the text has no closing quote. End it with "');
        if (o === '"') { i++; break; }
        if (o === '\\') i += 2; else i++;
      }
      out.push({ k: 'str', s: ch.slice(st, i).join(''), line, col });
    } else if (isDigit(c) || (c === '.' && isDigit(ch[i + 1]))) {
      const st = i;
      const hex = c === '0' && ['x', 'X', 'b', 'B'].includes(ch[i + 1] ?? '');
      while (i < ch.length) {
        const d = ch[i];
        // `50%` is a percentage, `7%3` is 7 modulo 3
        const n = ch[i + 1];
        const pct = d === '%' && !(n !== undefined && (isAlnum(n) || n === '_' || n === '(' || n === '.'));
        if (isAlnum(d) || d === '_' || d === '.' || pct || d === 'µ' || d === 'Ω') {
          if (!hex && (d === 'e' || d === 'E') && (ch[i + 1] === '-' || ch[i + 1] === '+') && isDigit(ch[i + 2])) { i += 2; continue; }
          i++;
        } else break;
      }
      out.push({ k: 'num', s: ch.slice(st, i).join(''), line, col });
    } else if (isAlpha(c) || c === '_') {
      const st = i;
      while (i < ch.length && (isAlnum(ch[i]) || ch[i] === '_')) i++;
      out.push({ k: 'id', s: ch.slice(st, i).join(''), line, col });
    } else {
      const two = ch.slice(i, i + 2).join('');
      if (OPS2.includes(two)) { out.push({ k: 'op', s: two, line, col }); i += 2; }
      else if ('+-*/%()[]{},;:.=<>&|!?~^'.includes(c)) { out.push({ k: 'op', s: c, line, col }); i++; }
      else err(line, col, `'${c}' is not part of the language`);
    }
  }
  return out;
}

/** mcu_lang.rs blank: comments and strings blanked, newlines kept (the braces test of a program that does not lex) */
function blankBraces(code: string): boolean {
  const ch = [...code];
  let i = 0;
  while (i < ch.length) {
    const c = ch[i];
    if (c === '"') { i++; while (i < ch.length && ch[i] !== '"' && ch[i] !== '\n') { if (ch[i] === '\\') i++; i++; } if (ch[i] === '"') i++; }
    else if ((c === '/' && ch[i + 1] === '/') || (c === '#' && ch[i + 1] !== '{')) { while (i < ch.length && ch[i] !== '\n') i++; }
    else if (c === '/' && ch[i + 1] === '*') { i += 2; while (i < ch.length && !(ch[i] === '*' && ch[i + 1] === '/')) i++; if (i < ch.length) i += 2; }
    else { if (c === '{' || c === '}') return true; i++; }
  }
  return false;
}

/** Does this program use the Arduino-flavoured surface (and so need lower)? */
export function needsLowering(code: string): boolean {
  let toks: T[];
  try { toks = lex(code); } catch { return blankBraces(code); }
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    const start = k === 0 || toks[k - 1].line < t.line;
    if (t.k === 'op' && ['{', '}', ';', '++', '--', '+=', '-=', '*=', '/=', '&&', '||'].includes(t.s)) return true;
    if (t.k === 'op' && t.s === '!' && toks[k + 1] !== undefined && !isOp(toks[k + 1], '=')) return true;
    if (t.k === 'id' && start) {
      if (['let', 'const', 'fn', 'void', 'setup', 'int', 'float', 'double', 'long', 'bool', 'byte', 'var'].includes(t.s) && toks[k + 1] !== undefined) return true;
      if (isOp(toks[k + 1], '(') && !['if', 'while', 'else', 'repeat', 'print'].includes(t.s)) return true;
      if (isOp(toks[k + 1], '.') && isOp(toks[k + 3], '(')) return true;
    }
    if (t.k === 'id' && ['HIGH', 'LOW', 'digitalRead', 'digitalWrite', 'analogRead', 'millis', 'micros'].includes(t.s)) return true;
  }
  return false;
}

// ------------------------------------------------------------------ roles
type Role = 'out' | 'in' | 'analog' | 'pwm' | 'dac';
const PHRASE: Record<Role, string> = { out: 'a digital output', in: 'a digital input', analog: 'an analog input', pwm: 'a pwm output', dac: 'a dac output' };
type Use = 'write' | 'interrupt' | 'read' | 'analog' | 'pwm' | 'dac' | 'modeOut' | 'modeIn' | 'modePullup' | 'modePulldown';
interface PinInfo { name: string; phys: string | null; explicit: T[]; role: Role | null; pull: number; freq: string | null; uses: [Use, number, number][] }
type Decl = { k: 'pin'; p: PinInfo } | { k: 'bus'; kind: string; toks: T[]; pins: string[] };

function boardLike(s: string) { return /^[A-Za-z][A-Z0-9_]*$/.test(s) && /[0-9]/.test(s) && s.length <= 10; }
function stmtStart(toks: T[], k: number) { return k === 0 || toks[k - 1].line < toks[k].line || (toks[k - 1].k === 'op' && [';', '{', '}'].includes(toks[k - 1].s)); }
function stmtTokens(toks: T[], k: number): T[] {
  const line = toks[k].line;
  let e = k;
  while (e < toks.length && toks[e].line === line && !(toks[e].k === 'op' && [';', '{', '}'].includes(toks[e].s))) e++;
  return toks.slice(k, e);
}
const BUS_KINDS = ['uart', 'i2c', 'spi', 'can'];

function collect(toks: T[]): Decl[] {
  const decls: Decl[] = [];
  const assigned = new Set<string>();
  for (let k = 0; k < toks.length; k++) {
    if (toks[k].k === 'id' && isOp(toks[k + 1], '=') && !isOp(toks[k + 2], '=') && !(k > 0 && isOp(toks[k - 1], '.'))) {
      const st = stmtStart(toks, k) || (k > 0 && toks[k - 1].k === 'id' && stmtStart(toks, k - 1)) || (k > 1 && toks[k - 1].k === 'id' && toks[k - 2].k === 'id' && stmtStart(toks, k - 2));
      const isConstPin = k > 0 && isId(toks[k - 1], 'const') && toks[k + 2] !== undefined && toks[k + 2].k === 'id' && boardLike(toks[k + 2].s);
      if (st && !isConstPin) assigned.add(toks[k].s);
    }
  }
  const find = (name: string): PinInfo => {
    const d = decls.find(d => d.k === 'pin' && d.p.name === name);
    if (d && d.k === 'pin') return d.p;
    const p: PinInfo = { name, phys: null, explicit: [], role: null, pull: 0, freq: null, uses: [] };
    decls.push({ k: 'pin', p });
    return p;
  };
  let k = 0;
  while (k < toks.length) {
    const t = toks[k];
    if (t.k !== 'id') { k++; continue; }
    const start = stmtStart(toks, k);
    if (start && t.s === 'pin' && toks[k + 1]?.k === 'id' && toks[k + 2] !== undefined && stmtTokens(toks, k).length >= 3) {
      const st = stmtTokens(toks, k);
      const name = st[1].s, kindAt = isOp(st[2], '=') ? 4 : 2, kind = st[kindAt]?.s ?? '';
      if (['out', 'in', 'analog', 'dac', 'pwm', 'complement'].includes(kind)) {
        const p = find(name);
        p.explicit = st.slice();
        p.phys = kindAt === 4 ? st[3]?.s ?? null : null;
        p.role = kind === 'out' || kind === 'complement' ? 'out' : kind === 'in' ? 'in' : kind === 'analog' ? 'analog' : kind === 'dac' ? 'dac' : 'pwm';
      }
      k += st.length;
      continue;
    }
    if (start && t.s === 'bus' && toks[k + 1]?.k === 'id' && toks[k + 2] !== undefined && BUS_KINDS.includes(toks[k + 2].s) && stmtTokens(toks, k).length >= 3) {
      const st = stmtTokens(toks, k);
      const kind = st[2].s, roles = kind === 'uart' || kind === 'can' || kind === 'i2c' ? 2 : 4;
      const pins: string[] = [];
      for (const x of st.slice(3, 3 + roles)) { if (x.k !== 'id') break; pins.push(x.s); }
      decls.push({ k: 'bus', kind, toks: st.slice(), pins });
      k += st.length;
      continue;
    }
    if (start && t.s === 'const') {
      const st = stmtTokens(toks, k);
      const e = st.findIndex(x => isOp(x, '='));
      if (e >= 2 && st.length === e + 2 && st[e + 1].k === 'id' && boardLike(st[e + 1].s) && !assigned.has(st[e + 1].s) && st[e - 1].k === 'id') find(st[e - 1].s).phys = st[e + 1].s;
      k += Math.max(st.length, 1);
      continue;
    }
    if (isOp(toks[k + 1], '(') && !(k > 0 && isOp(toks[k - 1], '.'))) {
      const f = t.s;
      let u: Use | null = null;
      if (f === 'digitalWrite' || f === 'toggle') u = 'write';
      else if (f === 'digitalRead') u = 'read';
      else if (f === 'attachInterrupt' || f === 'on') u = 'interrupt';
      else if (f === 'analogRead' || f === 'volts') u = 'analog';
      else if (f === 'pwm' || f === 'analogWrite' || f === 'duty') u = 'pwm';
      else if (f === 'dac') u = 'dac';
      else if (f === 'pinMode') u = 'modeOut';
      const a = toks[k + 2];
      if (u && a) {
        const known = a.k === 'id' && a.s !== 'HIGH' && a.s !== 'LOW';
        if (known && (isOp(toks[k + 3], ',') || isOp(toks[k + 3], ')'))) {
          if (f === 'pinMode') { const m = toks[k + 4]?.s ?? ''; u = m === 'OUTPUT' ? 'modeOut' : m === 'INPUT' ? 'modeIn' : m === 'INPUT_PULLUP' ? 'modePullup' : m === 'INPUT_PULLDOWN' ? 'modePulldown' : 'modeIn'; }
          const p = find(a.s);
          p.uses.push([u, a.line, a.col]);
          if (f === 'pwm' && p.freq === null) {
            const c = toks[k + 3], fr = toks[k + 4], d = toks[k + 5];
            if (c && fr && d && isOp(c, ',') && fr.k === 'num' && isOp(d, ',')) p.freq = fr.s;
          }
        }
      }
    }
    k++;
  }
  return decls;
}

function resolveRoles(decls: Decl[]) {
  const strong = (u: Use) => u === 'write' || u === 'interrupt' || u === 'analog' || u === 'pwm' || u === 'dac';
  const roleOf = (u: Use): Role => u === 'write' || u === 'modeOut' ? 'out' : u === 'analog' ? 'analog' : u === 'pwm' ? 'pwm' : u === 'dac' ? 'dac' : 'in';
  for (const d of decls) {
    if (d.k !== 'pin') continue;
    const p = d.p;
    if (p.explicit.length) continue;
    const firstStrong = p.uses.find(u => strong(u[0]));
    let role: Role;
    if (firstStrong) role = roleOf(firstStrong[0]);
    else { const m = p.uses.find(u => ['modeOut', 'modeIn', 'modePullup', 'modePulldown'].includes(u[0])); role = m ? roleOf(m[0]) : 'in'; }
    for (const [u, l, c] of p.uses) {
      const fits = (role === 'out' && ['write', 'read', 'modeOut'].includes(u)) || (role === 'in' && ['interrupt', 'read', 'modeIn', 'modePullup', 'modePulldown'].includes(u))
        || (role === 'analog' && (u === 'analog' || u === 'modeIn')) || (role === 'pwm' && (u === 'pwm' || u === 'modeOut')) || (role === 'dac' && (u === 'dac' || u === 'modeOut'));
      if (!fits) {
        const fl = (firstStrong ?? p.uses[0])[1];
        const hint = role === 'analog' && u === 'read' ? ` Read it with analogRead(${p.name}) or volts(${p.name}).` : role === 'pwm' && u === 'read' ? ` Read its duty with duty(${p.name}).` : '';
        err(l, c, `${p.name} is ${PHRASE[role]} on line ${fl} and ${PHRASE[roleOf(u)]} here, but a pin has one role.${hint}`);
      }
    }
    p.pull = p.uses.some(u => u[0] === 'modePullup') ? 1 : p.uses.some(u => u[0] === 'modePulldown') ? -1 : 0;
    p.role = role;
  }
}

// ------------------------------------------------------------------ syntax tree
interface Node { head: T[]; body: Node[] | null; els: Node | null }
type End = 'semi' | 'brace' | 'line' | 'close' | 'eof';
class P {
  i = 0;
  unclosed: T | null = null;
  constructor(public toks: T[]) {}
  readStmt(): [T[], End] {
    const out: T[] = [], open: T[] = [];
    let depth = 0;
    while (this.i < this.toks.length) {
      const t = this.toks[this.i];
      if (depth > 0 && t.k === 'op' && (t.s === '{' || t.s === '}')) { this.unclosed = open[open.length - 1] ?? null; return [out, 'eof']; }
      const last = out[out.length - 1];
      if (last && depth === 0 && t.line > last.line && !(last.k === 'op' && [',', '+', '-', '*', '/', '&&', '||', '==', '!=', '<', '>', '<=', '>=', '&', '|', '=', '(', '!'].includes(last.s))) {
        if (isOp(t, '{')) { this.i++; return [out, 'brace']; }
        return [out, 'line'];
      }
      if (t.k === 'op') {
        if (t.s === '(' || t.s === '[') { depth++; open.push(t); }
        else if (t.s === ')' || t.s === ']') { depth--; open.pop(); }
        else if (t.s === ';' && depth <= 0) { this.i++; return [out, 'semi']; }
        else if (t.s === '{' && depth <= 0) { this.i++; return [out, 'brace']; }
        else if (t.s === '}' && depth <= 0) return [out, 'close'];
      }
      out.push(t);
      this.i++;
    }
    if (depth > 0) this.unclosed = open[open.length - 1] ?? null;
    return [out, 'eof'];
  }
  block(top: boolean, opener: T | null): Node[] {
    const nodes: Node[] = [];
    for (;;) {
      if (this.i >= this.toks.length) { if (top) return nodes; return errAt(opener!, 'this { has no matching }'); }
      if (isOp(this.toks[this.i], '}')) { if (top) errAt(this.toks[this.i], 'this } has no matching {'); this.i++; return nodes; }
      if (isOp(this.toks[this.i], ';')) { this.i++; continue; }
      const [head, end] = this.readStmt();
      const o = this.unclosed;
      if (o) { this.unclosed = null; errAt(o, `this ${o.s} has no matching ${o.s === '(' ? ')' : ']'}`); }
      if (!head.length) {
        if (end === 'brace') { const ob = this.toks[this.i - 1]; nodes.push(...this.block(false, ob)); }
        continue;
      }
      const node: Node = { head, body: null, els: null };
      if (end === 'brace') { const ob = this.toks[this.i - 1]; node.body = this.block(false, ob); }
      this.attachElse(node);
      nodes.push(node);
    }
  }
  attachElse(node: Node) {
    if (!isNewIf(node)) return;
    if (this.i < this.toks.length && isId(this.toks[this.i], 'else')) {
      const [head, end] = this.readStmt();
      const e: Node = { head, body: null, els: null };
      if (end === 'brace') { const o = this.toks[this.i - 1]; e.body = this.block(false, o); }
      if (e.body === null && e.head.length > 1 && !isId(e.head[1], 'if')) { const rest = e.head.splice(1); e.body = [{ head: rest, body: null, els: null }]; }
      this.attachElse(e);
      node.els = e;
    }
  }
}
function closeParen(h: T[], open: number): number | null {
  let d = 0;
  for (let k = open; k < h.length; k++) {
    if (isOp(h[k], '(')) d++;
    else if (isOp(h[k], ')')) { d--; if (d === 0) return k + 1; }
  }
  return null;
}
function tailStmt(h: T[]): number | null {
  const open = isId(h[0], 'else') ? 2 : 1;
  if (!isOp(h[open], '(')) return null;
  const after = closeParen(h, open);
  if (after === null) return null;
  const t = h[after];
  if (!t) return null;
  if (t.k === 'op' && t.s !== '(' && t.s !== '{') return null;
  if (t.k === 'id' && ['and', 'or', 'is', 'not'].includes(t.s)) return null;
  if (t.k === 'num' || t.k === 'str') return null;
  return after;
}
function isNewIf(n: Node) {
  const h = n.head;
  const ifish = isId(h[0], 'if') || (isId(h[0], 'else') && isId(h[1], 'if'));
  return ifish && (n.body !== null || tailStmt(h) !== null);
}

// ------------------------------------------------------------------ lowering
const TYPES = ['int', 'float', 'double', 'long', 'bool', 'boolean', 'byte', 'char', 'short', 'unsigned', 'uint8_t', 'uint16_t', 'uint32_t', 'int8_t', 'int16_t', 'int32_t', 'var'];
const isIntType = (w: string) => ['int', 'long', 'short', 'byte', 'char', 'unsigned', 'uint8_t', 'uint16_t', 'uint32_t', 'int8_t', 'int16_t', 'int32_t'].includes(w);
const BUILTINS = ['pinMode', 'digitalWrite', 'digitalRead', 'analogRead', 'analogWrite', 'analogReadResolution', 'volts', 'duty', 'pwm', 'dac', 'toggle', 'millis', 'micros', 'delay', 'delayMicroseconds', 'every', 'on', 'attachInterrupt', 'min', 'max', 'abs', 'clamp', 'round', 'floor'];
interface FnDef { params: string[]; body: Node[]; locals: Set<string>; at: T }
export interface OutLine { text: string; spans: [number, number, number][] }
export class Lowered {
  constructor(public lines: OutLine[]) {}
  text() { return this.lines.map(l => l.text).join('\n') + '\n'; }
  srcLine(n: number) { const l = this.lines[n - 1]; return l && l.spans.length ? l.spans[0][1] : 1; }
  remap(e: LangErr): LangErr {
    const l = this.lines[e.line - 1];
    if (!l) return e;
    let best = l.spans[0];
    for (const s of l.spans) if (s[0] <= e.col) best = s;
    return best ? new LangErr(best[1], best[2] + Math.max(0, e.col - best[0]), e.msg) : e;
  }
}
function lineOf(toks: T[]): OutLine {
  let text = '';
  const spans: [number, number, number][] = [];
  for (const t of toks) { if (text) text += ' '; spans.push([[...text].length + 1, t.line, t.col]); text += t.s; }
  return { text, spans };
}
function splitArgs(toks: T[]): T[][] {
  const out: T[][] = [];
  let cur: T[] = [], d = 0;
  for (const t of toks) {
    if (isOp(t, '(') || isOp(t, '[')) d++; else if (isOp(t, ')') || isOp(t, ']')) d--;
    if (d === 0 && isOp(t, ',')) { out.push(cur); cur = []; } else cur.push(t);
  }
  if (cur.length || out.length) out.push(cur);
  return out;
}
function joinCommas(args: T[][], at: T): T[] { const v: T[] = []; args.forEach((a, k) => { if (k > 0) v.push(syn(',', at)); v.push(...a); }); return v; }
function withUnit(num: T, unit: string): T {
  const plain = /^[0-9._]*$/.test(num.s) || (/[eE]/.test(num.s) && /^[0-9.eE+-]*$/.test(num.s));
  return plain ? { k: 'num', s: num.s + unit, line: num.line, col: num.col } : num;
}
function periodOf(t: T): number | null {
  const toks = tokenizeForSyntax(t.s);
  const f = toks?.[0];
  if (f?.k === 'num' && f.u === 's' && f.v > 0) return f.v;
  if (f?.k === 'num' && f.u === 'H' && f.v > 0) return 1 / f.v;
  return null;
}
function periodUnitIsFreq(t: T) { const f = tokenizeForSyntax(t.s)?.[0]; return f?.k === 'num' && f.u === 'H'; }
function declaredFreq(explicit: T[]): string | null { const at = explicit.findIndex(t => isId(t, 'pwm')); if (at < 0) return null; const n = explicit[at + 1]; return n && n.k === 'num' ? n.s : null; }
function freqHz(s: string): number | null { const f = tokenizeForSyntax(s)?.[0]; return f?.k === 'num' ? f.v : null; }

class Em {
  out: OutLine[] = []; top: OutLine[] = []; threads: OutLine[] = []; loop: OutLine[] = []; inits: OutLine[] = [];
  callId = 0; stack: string[] = []; scopes: [Map<string, string>, string | null][] = [];
  dt: T[] | null = null; depth = 0; dbId = 0; seenLoop: number | null = null; ints = new Set<string>();
  constructor(public fns: Map<string, FnDef>, public pins: PinInfo[], public userVars: Set<string>, public adcBits: number | null) {}
  emit(toks: T[]) { this.out.push(lineOf(toks)); }
  rename(name: string) { const s = this.scopes[this.scopes.length - 1]; if (s) { const n = s[0].get(name); if (n !== undefined) return n; } return name; }
  pinArg(a: T[], what: string, at: T): string {
    if (a.length === 1 && a[0].k === 'id') {
      if (['HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'INPUT_PULLDOWN', 'RISING', 'FALLING', 'CHANGE'].includes(a[0].s)) errAt(a[0], `${a[0].s} is a level or a mode, not a pin. The pin comes first: ${what}(PIN, ...)`);
      return a[0].s;
    }
    return errAt(a[0] ?? at, `${what} takes a pin name first, e.g. ${what}(LED, ...)`);
  }
  pinInfo(n: string) { return this.pins.find(p => p.name === n); }
  rx(toks: T[]): T[] {
    const out: T[] = [];
    let k = 0;
    while (k < toks.length) {
      const t = toks[k];
      if (t.k === 'op') {
        if (t.s === '&&') out.push(synId('and', t));
        else if (t.s === '||') out.push(synId('or', t));
        else if (t.s === '!') {
          let e = k + 1;
          if (e < toks.length && toks[e].k === 'id') {
            e++;
            if (e < toks.length && isOp(toks[e], '(')) e = closeParen(toks, e) ?? toks.length;
            if (e + 1 < toks.length && isOp(toks[e], '.') && toks[e + 1].k === 'id') e += 2;
          } else if (e < toks.length && isOp(toks[e], '(')) e = closeParen(toks, e) ?? toks.length;
          else if (e < toks.length) e++;
          if (e === k + 1) errAt(t, '! needs something to negate, e.g. !done');
          const inner = this.rx(toks.slice(k + 1, e));
          out.push(syn('(', t), synId('not', t), ...inner, syn(')', t));
          k = e;
          continue;
        } else if (['++', '--', '+=', '-=', '*=', '/='].includes(t.s)) errAt(t, `${t.s} is a statement, not a value. Write it on its own line`);
        else if (t.s === '?' || t.s === ':') errAt(t, 'there is no a ? b : c. Use if ... else');
        else if (t.s === '[' || t.s === ']') errAt(t, 'arrays are not part of the language yet. Use one variable per value');
        else if (t.s === '^' || t.s === '~') errAt(t, `${t.s} is not part of the language. Use & | << >> for bits`);
        else out.push(t);
      } else if (t.k === 'id') {
        const afterDot = k > 0 && isOp(toks[k - 1], '.');
        const call = isOp(toks[k + 1], '(') && !afterDot;
        if (afterDot) out.push(t);
        else if (call) {
          const close = closeParen(toks, k + 1);
          if (close === null) errAt(t, `${t.s}( has no closing )`);
          const inner = toks.slice(k + 2, close! - 1), rawArgs = splitArgs(inner), name = t.s;
          if (['digitalRead', 'volts', 'duty', 'analogRead'].includes(name)) {
            if (rawArgs.length !== 1) errAt(t, `${name} takes one pin, e.g. ${name}(PIN)`);
            const p = this.pinArg(rawArgs[0], name, t);
            out.push(synId(p, t));
            if (name === 'analogRead') out.push(syn('.', t), synId('counts', t));
          } else if (name === 'millis' || name === 'micros') {
            if (rawArgs.length) errAt(t, `${name}() takes nothing`);
            for (const s of ['(', 'floor', '(', 'time', '*', name === 'millis' ? '1000' : '1000000', '+', '0.001', ')', ')']) out.push(syn(s, t));
          } else if (['min', 'max', 'abs', 'clamp', 'round', 'floor', 'map', 'constrain'].includes(name)) {
            const args = rawArgs.map(a => this.rx(a));
            out.push(synId(name === 'constrain' ? 'clamp' : name, t), syn('(', t), ...joinCommas(args, t), syn(')', t));
          } else if (this.fns.has(name)) {
            const args = rawArgs.map(a => this.rx(a));
            out.push(synId(this.inlineCall(name, args, t), t));
          } else if (['pinMode', 'digitalWrite', 'analogWrite', 'pwm', 'dac', 'toggle', 'delay', 'delayMicroseconds', 'attachInterrupt', 'analogReadResolution', 'on', 'every'].includes(name)) {
            errAt(t, `${name}(...) does something and gives no value. Write it on a line of its own`);
          } else errAt(t, `${name} is not a function of the language.${didYouMean(name, [...BUILTINS, ...this.fns.keys()])}`);
          k = close!;
          continue;
        } else if (t.s === 'HIGH') out.push(synNum('1', t));
        else if (t.s === 'LOW') out.push(synNum('0', t));
        else if (t.s === 'dt' && this.dt !== null && !this.userVars.has('dt')) { for (const d of this.dt) out.push({ k: d.k, s: d.s, line: t.line, col: t.col }); }
        else out.push({ k: 'id', s: this.rename(t.s), line: t.line, col: t.col });
      } else out.push(t);
      k++;
    }
    return out;
  }
  inlineCall(name: string, args: T[][], at: T): string {
    const fd = this.fns.get(name)!;
    if (fd.params.length !== args.length) errAt(at, `${name} takes ${fd.params.length} value${fd.params.length === 1 ? '' : 's'}, got ${args.length}`);
    if (this.stack.includes(name)) errAt(at, `${name} calls itself. A function cannot call itself, use a loop`);
    if (this.stack.length >= 16) errAt(at, 'functions call each other more than 16 deep');
    this.callId++;
    const pre = `${name}_${this.callId}_`;
    fd.params.forEach((p, k) => this.emit([synId(`${pre}${p}`, at), syn('=', at), ...args[k]]));
    const ret = `${pre}ret`;
    this.emit([synId(ret, at), syn('=', at), synNum('0', at)]);
    const map = new Map<string, string>();
    for (const p of [...fd.params, ...fd.locals]) map.set(p, `${pre}${p}`);
    this.scopes.push([map, ret]);
    this.stack.push(name);
    try { this.nodes(fd.body, true); } finally { this.stack.pop(); this.scopes.pop(); }
    return ret;
  }
  nodes(ns: Node[], tail: boolean) { ns.forEach((n, k) => this.node(n, tail && k + 1 === ns.length)); }
  body(n: Node, tail: boolean) { if (n.body) { this.depth++; try { this.nodes(n.body, tail); } finally { this.depth--; } } }
  condTokens(h: T[], from: number): [T[], number] {
    if (!isOp(h[from], '(')) errAt(h[Math.min(from, h.length - 1)], `${h[0].s} needs its condition in brackets: ${h[0].s} (...) {`);
    const after = closeParen(h, from);
    if (after === null) err(h[from].line, h[from].col, 'a ( has no matching )');
    return [h.slice(from + 1, after! - 1), after!];
  }
  hasUserCall(toks: T[]) { return toks.some((t, k) => t.k === 'id' && this.fns.has(t.s) && isOp(toks[k + 1], '(')); }
  ifChain(n: Node, tail: boolean) {
    let cur: Node = n, first = true;
    for (;;) {
      const h = cur.head, isElse = isId(h[0], 'else');
      if (isElse && !isId(h[1], 'if')) { this.emit([h[0]]); this.blockOrStmt(cur, tail); break; }
      const from = isElse ? 2 : 1;
      const [c0] = this.condTokens(h, from);
      if (!first && this.hasUserCall(c0)) errAt(h[0], 'else if cannot call your own functions. Compute the value in a variable before the if');
      const c = this.rx(c0);
      const line: T[] = [];
      if (isElse) line.push(h[0]);
      line.push(synId('if', h[from - 1]), syn('(', h[from]), ...c, syn(')', h[from]));
      this.emit(line);
      this.blockOrStmt(cur, tail);
      first = false;
      if (cur.els) cur = cur.els; else break;
    }
    this.emit([synId('end', n.head[0])]);
  }
  blockOrStmt(n: Node, tail: boolean) {
    if (n.body) return this.body(n, tail);
    const after = tailStmt(n.head);
    if (after !== null) this.simple(n.head.slice(after), tail, n.head[0]);
  }
  node(n: Node, tail: boolean) {
    const h = n.head;
    if (!h.length) return;
    const w = h[0].k === 'id' ? h[0].s : '';
    const hasBody = n.body !== null;
    if ((w === 'pin' || w === 'bus') && h[1]?.k === 'id') {
      if (this.depth > 0 || this.scopes.length) errAt(h[0], `${w} only works at the top of the program, outside blocks and functions`);
      return;
    }
    if ((w === 'fn' || w === 'void') && hasBody) {
      const name = h[1]?.s ?? '';
      if (name === 'setup') return this.setupBlock(n);
      if (name === 'loop') return this.loopBlock(n);
      return;
    }
    if (TYPES.includes(w) && hasBody && h[1]?.k === 'id' && isOp(h[2], '(')) return;
    if (w === 'setup' && hasBody) return this.setupBlock(n);
    if (w === 'loop' && hasBody) return this.loopBlock(n);
    if (w === 'every' && hasBody) return this.everyBlock(n);
    if (w === 'on' && hasBody && isOp(h[1], '(')) return this.onBlock(n);
    if (w === 'if' && isNewIf(n)) return this.ifChain(n, tail);
    if (w === 'while' && (hasBody || tailStmt(h) !== null)) {
      const [c0] = this.condTokens(h, 1);
      if (this.hasUserCall(c0)) errAt(h[0], 'a while condition cannot call your own functions. Call it inside the loop and keep the result in a variable');
      const c = this.rx(c0);
      this.emit([h[0], syn('(', h[0]), ...c, syn(')', h[0])]);
      this.blockOrStmt(n, false);
      this.emit([synId('end', h[0])]);
      return;
    }
    if (w === 'repeat' && (hasBody || tailStmt(h) !== null)) {
      const [c0] = this.condTokens(h, 1);
      const c = this.rx(c0);
      this.emit([h[0], ...c]);
      this.blockOrStmt(n, false);
      this.emit([synId('end', h[0])]);
      return;
    }
    if (['for', 'do', 'switch', 'break', 'continue', 'goto'].includes(w)) {
      const hint = w === 'for' ? 'use repeat (n) { ... } or a while loop' : w === 'do' ? 'use a while loop' : w === 'switch' ? 'use if / else if / else' : 'restructure the loop with an if';
      errAt(h[0], `${w} is not part of the language. ${hint}`);
    }
    if (hasBody) errAt(h[0], `${h[0].s} does not take a { block. Blocks belong to setup, loop, every, on, if, while, repeat and fn`);
    this.simple(h, tail, h[0]);
  }
  setupBlock(n: Node) {
    if (this.depth > 0 || this.scopes.length) errAt(n.head[0], 'setup only works at the top of the program');
    if (n.body) this.nodes(n.body, false);
  }
  loopBlock(n: Node) {
    if (this.depth > 0 || this.scopes.length) errAt(n.head[0], 'loop only works at the top of the program');
    if (this.seenLoop !== null) errAt(n.head[0], `a program has one loop (line ${this.seenLoop}). Use every(...) for other periodic work`);
    this.seenLoop = n.head[0].line;
    const saved = this.out;
    this.out = [];
    this.emit([synId('loop', n.head[0])]);
    try { this.body(n, false); } finally {
      this.emit([synId('end', n.head[0])]);
      const blk = this.out; this.out = saved; this.loop.push(...blk);
    }
  }
  everyBlock(n: Node) {
    const h = n.head;
    if (this.depth > 0 || this.scopes.length) errAt(h[0], 'every only works at the top of the program');
    const [c] = this.condTokens(h, 1);
    if (c.length !== 1 || c[0].k !== 'num') errAt(h[0], 'every takes a fixed time like every(50us) or a rate like every(20kHz)');
    if (periodOf(c[0]) === null) errAt(c[0], 'every takes a fixed time like every(50us) or a rate like every(20kHz)');
    const saved = this.out;
    this.out = [];
    this.emit([h[0], c[0]]);
    this.dt = freqHz(c[0].s) !== null && periodUnitIsFreq(c[0]) ? [syn('(', c[0]), synNum('1', c[0]), syn('/', c[0]), c[0], syn(')', c[0])] : [c[0]];
    try { this.body(n, false); } finally {
      this.dt = null;
      this.emit([synId('end', h[0])]);
      const blk = this.out; this.out = saved; this.threads.push(...blk);
    }
  }
  static edgeWord(t: T): string { return t.s === 'RISING' ? 'rises' : t.s === 'FALLING' ? 'falls' : t.s === 'CHANGE' ? 'changes' : errAt(t, 'the edge is RISING, FALLING or CHANGE'); }
  onBlock(n: Node) {
    const h = n.head;
    if (this.depth > 0 || this.scopes.length) errAt(h[0], 'on(...) only works at the top of the program');
    const [c] = this.condTokens(h, 1);
    const args = splitArgs(c);
    if (args.length < 2 || args.length > 3 || args[0].length !== 1 || args[1].length !== 1) errAt(h[0], 'write on(PIN, FALLING) { ... } or on(PIN, FALLING, debounce: 20ms) { ... }');
    const pin = args[0][0], ev = Em.edgeWord(args[1][0]), deb = this.debounceArg(args[2] ?? null, h[0]);
    const saved = this.out;
    this.out = [];
    try { this.whenBlock(pin, ev, deb, () => this.body(n, false), h[0]); } finally { const blk = this.out; this.out = saved; this.threads.push(...blk); }
  }
  debounceArg(a: T[] | null, at: T): T | null {
    if (!a) return null;
    const v = a.filter(t => !(isId(t, 'debounce') || isOp(t, ':')));
    if (v.length !== 1 || v[0].k !== 'num') errAt(a[0] ?? at, 'debounce takes a time like debounce: 20ms');
    return withUnit(v[0], 'ms');
  }
  whenBlock(pin: T, ev: string, deb: T | null, f: () => void, at: T) {
    if (!this.pinInfo(pin.s)) errAt(pin, `${pin.s} is not a pin`);
    this.emit([synId('when', at), pin, synId(ev, at)]);
    if (deb) {
      this.dbId++;
      const v = `db_${pin.s}_${this.dbId}`;
      this.inits.push(lineOf([synId(v, at), syn('=', at), syn('-1000', at)]));
      this.emit([synId('if', at), synId('time', at), syn('-', at), synId(v, at), syn('>=', at), deb]);
      this.emit([synId(v, at), syn('=', at), synId('time', at)]);
      try { f(); } finally { this.emit([synId('end', at)]); this.emit([synId('end', at)]); }
      return;
    }
    try { f(); } finally { this.emit([synId('end', at)]); }
  }
  truncAfter(target: string, at: T) {
    if (this.ints.has(target)) { const x = () => synId(target, at); this.emit([x(), syn('=', at), x(), syn('-', at), x(), syn('%', at), synNum('1', at)]); }
  }
  simple(h: T[], tail: boolean, _anchor: T) {
    if (!h.length) return;
    const t0 = h[0], w = t0.k === 'id' ? t0.s : '';
    if (w === 'let' || w === 'const' || w === 'var' || TYPES.includes(w)) {
      let k = 1;
      while (k < h.length && h[k].k === 'id' && (TYPES.includes(h[k].s) || h[k].s === 'const') && h[k + 1]?.k === 'id') k++;
      const head = h.slice(0, k);
      const isInt = head.some(t => t.k === 'id' && isIntType(t.s)) && !head.some(t => t.k === 'id' && (t.s === 'float' || t.s === 'double'));
      for (const p of splitArgs(h.slice(k))) {
        if (!p.length) continue;
        if (p[0].k !== 'id') errAt(p[0], 'a declaration names a variable: let level = 0');
        const name = p[0];
        const pi = this.pinInfo(name.s);
        if (pi && pi.phys !== null && w === 'const') continue;
        const l: T[] = [{ k: 'id', s: this.rename(name.s), line: name.line, col: name.col }, syn('=', name)];
        if (p.length >= 3 && isOp(p[1], '=')) l.push(...this.rx(p.slice(2)));
        else if (p.length === 1) l.push(synNum('0', name));
        else errAt(p[1], 'write let x = 5 (a variable takes its value with =)');
        const tname = l[0].s;
        this.emit(l);
        if (isInt) { this.ints.add(tname); this.truncAfter(tname, name); }
      }
      return;
    }
    if (w === 'return') {
      const sc = this.scopes[this.scopes.length - 1];
      if (!sc || sc[1] === null) errAt(t0, 'return only works inside a function');
      if (!tail) errAt(t0, 'return must be the last statement of its branch. Put the rest in an else');
      if (h.length > 1) this.emit([synId(sc[1]!, t0), syn('=', t0), ...this.rx(h.slice(1))]);
      return;
    }
    if (t0.k === 'id' && isOp(h[1], '(')) {
      const close = closeParen(h, 1);
      if (close !== null && close === h.length) return this.callStmt(t0.s, h.slice(2, close - 1), t0);
    }
    if (w === 'Serial' && isOp(h[1], '.') && h[2]?.k === 'id' && isOp(h[3], '(')) {
      const close = closeParen(h, 3) ?? h.length;
      const inner = h.slice(4, Math.max(Math.max(0, close - 1), 4));
      const m = h[2].s;
      if (m === 'begin' || m === 'flush' || m === 'end') return;
      if (m === 'print' || m === 'write') return this.printStmt(inner, t0, true);
      if (m === 'println') return this.printStmt(inner, t0, false);
      errAt(h[2], `Serial.${m} is not available. Use Serial.println(a, b) to write to the Console`);
    }
    if (t0.k === 'id' && h.length >= 2 && h[1].k === 'op' && ['++', '--', '+=', '-=', '*=', '/='].includes(h[1].s)) {
      const target = this.rename(t0.s), op = h[1].s[0];
      let rhs: T[];
      if (h[1].s === '++' || h[1].s === '--') { if (h.length !== 2) errAt(h[2], 'x++ stands alone on its line'); rhs = [synNum('1', h[1])]; }
      else { if (h.length < 3) errAt(h[1], `${h[1].s} needs a value after it`); rhs = this.rx(h.slice(2)); }
      this.emit([{ k: 'id', s: target, line: t0.line, col: t0.col }, syn('=', h[1]), { k: 'id', s: target, line: t0.line, col: t0.col }, syn(op, h[1]), syn('(', h[1]), ...rhs, syn(')', h[1])]);
      this.truncAfter(this.rename(t0.s), t0);
      return;
    }
    if (t0.k === 'id' && isOp(h[1], '=')) {
      const target = this.rename(t0.s), rhs = this.rx(h.slice(2));
      this.emit([{ k: 'id', s: target, line: t0.line, col: t0.col }, h[1], ...rhs]);
      this.truncAfter(this.rename(t0.s), t0);
      return;
    }
    if (['end', 'else', 'loop', 'pin', 'bus'].includes(w)) { this.emit(h.slice()); return; }
    this.emit(this.rx(h.slice()));
  }
  printStmt(inner: T[], at: T, open: boolean) {
    const line: T[] = [synId('print', at)];
    let first = true;
    for (const a of splitArgs(inner)) {
      if (!a.length) continue;
      if (!first) line.push(syn(',', at));
      first = false;
      if (a.length === 1 && a[0].k === 'str') line.push(a[0]);
      else line.push(syn('(', at), ...this.rx(a), syn(')', at));
    }
    if (open) line.push(synId('nonl', at));
    this.emit(line);
  }
  callStmt(name: string, inner: T[], at: T) {
    const args = splitArgs(inner);
    const need = (n: number, usage: string) => { if (args.length !== n) errAt(at, `${name} takes ${n} value${n === 1 ? '' : 's'}: ${usage}`); };
    switch (name) {
      case 'pinMode':
        need(2, 'pinMode(PIN, OUTPUT)');
        this.pinArg(args[0], name, at);
        if (!(args[1].length === 1 && ['OUTPUT', 'INPUT', 'INPUT_PULLUP', 'INPUT_PULLDOWN'].includes(args[1][0].s))) errAt(args[1][0] ?? at, 'the mode is OUTPUT, INPUT, INPUT_PULLUP or INPUT_PULLDOWN');
        return;
      case 'analogReadResolution': need(1, 'analogReadResolution(12)'); return;
      case 'digitalWrite': {
        need(2, 'digitalWrite(PIN, HIGH)');
        const p = this.pinArg(args[0], name, at), v = args[1];
        if (v.length === 1 && ['HIGH', '1', 'true'].includes(v[0].s)) this.emit([synId(p, at), synId('on', at)]);
        else if (v.length === 1 && ['LOW', '0', 'false'].includes(v[0].s)) this.emit([synId(p, at), synId('off', at)]);
        else this.emit([synId(p, at), syn('=', at), ...this.rx(v)]);
        return;
      }
      case 'toggle': { need(1, 'toggle(PIN)'); const p = this.pinArg(args[0], name, at); this.emit([synId(p, at), synId('toggle', at)]); return; }
      case 'pwm': {
        need(3, 'pwm(PIN, 25kHz, 0.4)');
        const p = this.pinArg(args[0], name, at), f = args[1], pi = this.pinInfo(p);
        if (pi) {
          const want = pi.freq ?? declaredFreq(pi.explicit);
          if (want !== null) {
            const num = f.length === 1 && f[0].k === 'num';
            const same = num && freqHz(f[0].s) === freqHz(want);
            if (!same && num) errAt(f[0], `${p} already runs at ${want}. A pwm pin has one frequency, set where it is first used`);
            if (!same && !num) errAt(f[0] ?? at, `the frequency of ${p} is fixed (${want}). It cannot be an expression. Use duty(${p}, d) to change the duty`);
          }
        }
        this.emit([synId(p, at), syn('=', at), ...this.rx(args[2])]);
        return;
      }
      case 'duty': case 'dac': {
        need(2, `${name}(PIN, value)`);
        const p = this.pinArg(args[0], name, at);
        this.emit([synId(p, at), syn('=', at), ...this.rx(args[1])]);
        return;
      }
      case 'analogWrite': {
        need(2, 'analogWrite(PIN, 0..255)');
        const p = this.pinArg(args[0], name, at);
        this.emit([synId(p, at), syn('=', at), syn('(', at), ...this.rx(args[1]), syn(')', at), syn('/', at), synNum('255', at)]);
        return;
      }
      case 'delay': case 'delayMicroseconds': {
        need(1, `${name}(500)`);
        const unit = name === 'delay' ? 'ms' : 'us', a = args[0];
        if (a.length === 1 && a[0].k === 'num') this.emit([synId('wait', at), withUnit(a[0], unit)]);
        else this.emit([synId('wait', at), syn('(', at), ...this.rx(a), syn(')', at), syn('*', at), synNum(name === 'delay' ? '0.001' : '0.000001', at)]);
        return;
      }
      case 'attachInterrupt': {
        if (this.depth > 0 || this.scopes.length) errAt(at, 'attachInterrupt only works at the top of the program or in setup');
        if (args.length < 3 || args.length > 4 || args[0].length !== 1 || args[1].length !== 1 || args[2].length !== 1) errAt(at, 'write attachInterrupt(PIN, handler, FALLING) or attachInterrupt(PIN, handler, FALLING, 20ms)');
        const h = args[1][0];
        if (!this.fns.has(h.s)) errAt(h, `${h.s} is not a function. Write fn ${h.s}() { ... } first.${didYouMean(h.s, [...this.fns.keys()])}`);
        const ev = Em.edgeWord(args[2][0]), deb = this.debounceArg(args[3] ?? null, at), pin = args[0][0];
        const saved = this.out;
        this.out = [];
        try { this.whenBlock(pin, ev, deb, () => { this.inlineCall(h.s, [], h); }, at); } finally { const blk = this.out; this.out = saved; this.threads.push(...blk); }
        return;
      }
      case 'print': case 'println': case 'log': return this.printStmt(inner, at, false);
    }
    if (this.fns.has(name)) { this.inlineCall(name, args.map(a => this.rx(a)), at); return; }
    if (['every', 'on', 'setup', 'loop', 'if', 'while', 'repeat'].includes(name)) errAt(at, `${name}(...) needs a { block after it`);
    errAt(at, `${name} is not a statement or function of the language.${didYouMean(name, [...BUILTINS, ...this.fns.keys(), 'Serial.println', 'print', 'toggle'])}`);
  }
}

function collectLocals(ns: Node[], out: Set<string>) {
  for (const n of ns) {
    const h = n.head, t = h[0];
    if (t) {
      const w = t.s;
      if (t.k === 'id' && (w === 'let' || w === 'var' || TYPES.includes(w))) {
        let k = 1;
        while (k < h.length && h[k].k === 'id' && TYPES.includes(h[k].s) && h[k + 1]?.k === 'id') k++;
        for (const p of splitArgs(h.slice(k))) if (p[0] && p[0].k === 'id') out.add(p[0].s);
      }
    }
    if (n.body) collectLocals(n.body, out);
    if (n.els) collectLocals([n.els], out);
  }
}
function collectFns(ns: Node[], fns: Map<string, FnDef>) {
  for (const n of ns) {
    const h = n.head, t = h[0];
    if (!t) continue;
    const isFn = n.body !== null && t.k === 'id' && (((t.s === 'fn' || t.s === 'void') && h[1]?.k === 'id') || (TYPES.includes(t.s) && h[1]?.k === 'id' && isOp(h[2], '(')));
    if (!isFn) continue;
    const name = h[1].s;
    if (name === 'setup' || name === 'loop') continue;
    const open = h.findIndex(x => isOp(x, '('));
    if (open < 0) err(t.line, t.col, `write fn ${name}(a, b) { ... }`);
    const close = closeParen(h, open);
    if (close === null) err(t.line, t.col, 'a ( has no matching )');
    const params: string[] = [];
    for (const a of splitArgs(h.slice(open + 1, close! - 1))) {
      const p = [...a].reverse().find(x => x.k === 'id');
      if (p) params.push(p.s); else errAt(a[0], 'a parameter is a name, e.g. fn f(x, y)');
    }
    if (fns.has(name)) errAt(h[1], `${name} is defined twice`);
    if (BUILTINS.includes(name) || ['map', 'constrain', 'print', 'log', 'volts'].includes(name)) errAt(h[1], `${name} is a word of the language. Pick another function name`);
    const body = n.body!;
    const locals = new Set<string>();
    collectLocals(body, locals);
    for (const p of params) locals.delete(p);
    fns.set(name, { params, body, locals, at: t });
  }
}
function userVars(toks: T[]): Set<string> {
  const s = new Set<string>();
  for (let k = 0; k < toks.length; k++) if (toks[k].k === 'id' && isOp(toks[k + 1], '=')) s.add(toks[k].s);
  return s;
}

/** Lower a program in the new style to the line-based MCU language (mcu_syntax.rs lower). */
export function lower(code: string): Lowered {
  const toks = lex(code);
  const decls = collect(toks);
  resolveRoles(decls);
  const tree = new P(toks).block(true, null);
  const fns = new Map<string, FnDef>();
  collectFns(tree, fns);
  const pins = decls.filter(d => d.k === 'pin').map(d => (d as { p: PinInfo }).p);
  let adcBits: number | null = null;
  for (let k = 0; k < toks.length; k++) {
    if (isId(toks[k], 'analogReadResolution') && toks[k + 2]?.k === 'num' && /^[0-9]+$/.test(toks[k + 2].s)) {
      const v = Number(toks[k + 2].s);
      if (v >= 1 && v <= 24) adcBits = v;
    }
  }
  const em = new Em(fns, pins, userVars(toks), adcBits);
  em.nodes(tree, false);
  const lines: OutLine[] = [];
  for (const d of decls) {
    if (d.k === 'bus') { lines.push(lineOf(d.toks)); continue; }
    const pi = d.p;
    if (pi.explicit.length) { lines.push(lineOf(pi.explicit)); continue; }
    const at: T = { k: 'id', s: '', line: pi.uses[0]?.[1] ?? 1, col: pi.uses[0]?.[2] ?? 1 };
    const l = [synId('pin', at), synId(pi.name, at)];
    if (pi.phys !== null) l.push(syn('=', at), synId(pi.phys, at));
    switch (pi.role ?? 'in') {
      case 'out': l.push(synId('out', at)); break;
      case 'in': l.push(synId('in', at)); if (pi.pull > 0) l.push(synId('pullup', at)); else if (pi.pull < 0) l.push(synId('pulldown', at)); break;
      case 'analog': l.push(synId('analog', at)); if (em.adcBits !== null) l.push(synId('bits', at), synNum(String(em.adcBits), at)); break;
      case 'dac': l.push(synId('dac', at)); break;
      case 'pwm': l.push(synId('pwm', at), synNum(pi.freq ?? '490Hz', at)); break;
    }
    lines.push(lineOf(l));
  }
  lines.push(...em.inits, ...em.out, ...em.top, ...em.threads, ...em.loop);
  if (!lines.length) lines.push({ text: '', spans: [] });
  return new Lowered(lines);
}

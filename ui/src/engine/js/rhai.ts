// Minimal Rhai-subset interpreter for `ctrl` blocks in the JS live engine (the WASM engine runs real Rhai 1.26, the
// engine's features: checked arithmetic, i64 integers and f64 floats).
// Supports: fn definitions, let/const, assignment (incl. s.x, a[i], += -= *= /= %= **= and the bit op=), if / else if /
// else (also as expression), while, loop, for x in a..b / a..=b / range(a, b) / range(a, b, step) / array, break, continue, return, numbers,
// strings, bools, (), arrays [..], maps #{ k: v }, member access, indexing, calls, unary - + !, binary ** * / % + - < > <=
// >= == != && ||, the bit operators & | ^ << >>, the array / string methods len push pop shift clear insert remove truncate
// contains is_empty and the number functions of Rhai's standard packages.
// Numbers are Rhai's two types: an integer literal (123, 0x1F, 0o17, 0b101, 1_000) is an i64, held as a bigint; one with a
// period or an exponent (2.0, 5., 1e3) is an f64, held as a number; a decimal literal too big for an i64 is an f64.
// Their rules are Rhai's (rhai 1.26.1 func/builtin.rs, packages/arithmetic.rs, logic.rs, math_basic.rs, string_basic.rs,
// types/float.rs): i64 op i64 stays an i64 (division toward zero, % with the sign of the dividend, ** by a non-negative
// power) and overflow, division by zero and a negative power are errors with Rhai's texts; a mixed operation is f64;
// shifts by a negative count go the other way, by 64 or more give 0 (or the sign); f64 comparisons are Rhai's checked
// ones (equal within a relative f64::EPSILON, so 0.1 + 0.2 == 0.3); an f64 prints with ".0" when whole and in exponent
// form beyond 1e13 or below 1e-13, inside an array or map as Rust's f64 Debug; a function is found by the types of its
// arguments (no i64 to f64 conversion: tan(1) is not found, as in Rhai).
// Errors carry line and column (Rhai gives none for a built-in operator evaluated with fast operators on, which is the
// case when the code has no "**" or "eval"); an operation budget stops runaway scripts.

export class ScriptError extends Error {
  constructor(msg: string, public line: number, public col: number) { super(msg); }
}

// 'istr' is the text of a backtick string up to a "${" (the block follows), 'iend' its text after the last block
type Tok = { t: 'num' | 'str' | 'istr' | 'iend' | 'id' | 'p' | 'eof'; v: string; line: number; col: number; float?: boolean; radix?: number; raw?: string };

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
const isAlpha = (c: string | undefined) => c !== undefined && /[A-Za-z]/.test(c);
const isWs = (c: string) => /\s/u.test(c);

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  // col is the column of the next character; Rhai's position of the last character read is col - 1 - lag, where lag
  // counts the characters Rhai's tokenizer read on this line without advancing its position (the "$" of a "\${")
  let i = 0, line = 1, col = 1, lag = 0;
  const adv = (n: number) => { for (let k = 0; k < n; k++) { if (src[i] === '\n') { line++; col = 1; lag = 0; } else col++; i++; } };
  /** the braces open around the lexer: 'T' the brace of a backtick string's "${", 'B' any other */
  const braces: string[] = [];
  /** tokenizer.rs parse_string_literal from just after the opening character (or after the "}" of an interpolation):
   *  escapes (not in a verbatim string), a doubled terminator for one, line continuation in a "..." string, "${"
   *  interpolation in a backtick string; Rhai's error texts and positions */
  const strLit = (term: string, verbatim: boolean, cont: boolean, interp: boolean): { s: string; interpolated: boolean; first: [number, number] | null; open: boolean } => {
    const start: [number, number] = [line, col - 1 - lag];
    let s = '', esc = '', first: [number, number] | null = null, skipUntil = 0;
    for (;;) {
      if (i >= src.length) {
        if (verbatim || (cont && esc)) return { s, interpolated: false, first, open: true };
        throw new ScriptError('Open string is not terminated', start[0], start[1]);
      }
      // Rhai's position after reading this character: its own column
      let here: [number, number] = [line, col - lag];
      let ch = src[i]; adv(1);
      if (interp && !esc) {
        if (ch === '$' && src[i] === '{') return { s, interpolated: true, first, open: false };
        // "\${" is a "$" (Rhai reads that "$" without advancing its position), "\$" before anything else stays "\$"
        if (ch === '\\' && src[i] === '$' && src[i + 1] === '{') { i++; col++; lag++; ch = '$'; }
      }
      if (ch === term && !esc) {
        if (src[i] !== term) return { s, interpolated: false, first, open: false };
        here = [line, col - lag]; adv(1);
      }
      if (!first) first = here;
      if (ch === '\r' && src[i] === '\n') continue;
      if (esc) {
        if (ch === 'r') { esc = ''; s += '\r'; continue; }
        if (ch === 'n') { esc = ''; s += '\n'; continue; }
        if (ch === '\\') { esc = ''; s += '\\'; continue; }
        if (ch === 't') { esc = ''; s += '\t'; continue; }
        if (ch === 'x' || ch === 'u' || ch === 'U') {
          let seq = esc + ch, v = 0;
          esc = '';
          for (let k = 0, n = ch === 'x' ? 2 : ch === 'u' ? 4 : 8; k < n; k++) {
            if (i >= src.length) throw new ScriptError(`Invalid escape sequence: '${seq}'`, here[0], here[1]);
            here = [line, col - lag];
            const h = src[i]; adv(1); seq += h;
            if (!/^[0-9a-fA-F]$/.test(h)) throw new ScriptError(`Invalid escape sequence: '${seq}'`, here[0], here[1]);
            v = v * 16 + parseInt(h, 16);
          }
          if (v > 0x10ffff || (v >= 0xd800 && v <= 0xdfff)) throw new ScriptError(`Invalid escape sequence: '${seq}'`, here[0], here[1]);
          s += String.fromCodePoint(v);
          continue;
        }
      } else if (ch === '\\' && !verbatim) { esc = '\\'; continue; }
      if (ch === '\n') {
        if (verbatim) { s += '\n'; continue; }
        if (cont && esc) { esc = ''; skipUntil = start[1] + 1; continue; }
        throw new ScriptError('Open string is not terminated', start[0], start[1]);
      }
      if (esc) {
        if (ch === term) { esc = ''; s += term; continue; }
        throw new ScriptError(`Invalid escape sequence: '${esc + ch}'`, here[0], here[1]);
      }
      if (isWs(ch) && here[1] < skipUntil) continue;
      s += ch; skipUntil = 0;
    }
  };
  /** a backtick string's text from here: 'istr' when a "${" follows (its "{" is the next token), else 'iend' / 'str' */
  const tplText = (L: number, C: number, kind: 'str' | 'iend') => {
    const r = strLit('`', true, false, true);
    const at = kind === 'str' ? [L, C] : (r.first ?? [0, 0]);
    // tokenizer.rs TokenIterator: a verbatim string that meets the end of the script is not terminated
    if (r.open) throw new ScriptError('Open string is not terminated', at[0], at[1]);
    if (r.interpolated) {
      out.push({ t: 'istr', v: r.s, line: at[0], col: at[1] });
      out.push({ t: 'p', v: '{', line, col: col - lag });
      adv(1); braces.push('T');
    } else out.push({ t: kind, v: r.s, line: at[0], col: at[1] });
  };
  const P3 = ['..=', '<<=', '>>=', '**='], P2 = ['==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '..', '#{', '=>', '::', '**'];
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { adv(1); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') adv(1); continue; }
    if (c === '/' && src[i + 1] === '*') {
      // tokenizer.rs scan_block_comment: block comments nest; one open at the end of the script ends there
      adv(2);
      for (let level = 1; i < src.length && level > 0;) {
        if (src[i] === '/' && src[i + 1] === '*') { adv(2); level++; } else if (src[i] === '*' && src[i + 1] === '/') { adv(2); level--; } else adv(1);
      }
      continue;
    }
    const L = line, C = col - lag;
    if (isDigit(c)) {
      // tokenizer.rs: digits and _ separators, a period followed by a digit (or by a symbol: "5." is 5.0, but not "1..5"
      // nor "1.max"), an exponent with digits or a sign after e, 0x / 0o / 0b integers
      let j = i, s = '', float = false, hasE = false, radix = 10;
      const r = /^0[xXoObB]/.exec(src.slice(i, i + 2));
      if (r) {
        radix = { x: 16, o: 8, b: 2 }[src[i + 1].toLowerCase() as 'x' | 'o' | 'b'];
        const ok = radix === 16 ? /[0-9a-fA-F]/ : radix === 8 ? /[0-7]/ : /[01]/;
        j = i + 2;
        while (j < src.length && (src[j] === '_' || ok.test(src[j]))) { if (src[j] !== '_') s += src[j]; j++; }
        if (!s) throw new ScriptError(`malformed number '${src.slice(i, j)}'`, L, C);
      } else {
        while (j < src.length) {
          const ch = src[j];
          if (ch === '_') { j++; continue; }
          if (isDigit(ch)) { s += ch; j++; continue; }
          if (ch === '.' && !float) {
            const nx = src[j + 1];
            if (isDigit(nx)) { s += '.'; j++; float = true; continue; }
            if (nx === undefined || nx === '_' || nx === '.' || isAlpha(nx)) break;
            // a symbol (or the end) after the period: a float
            s += '.0'; j++; float = true; break;
          }
          if ((ch === 'e' || ch === 'E') && !hasE) {
            const nx = src[j + 1];
            if (isDigit(nx)) { s += 'e'; j++; hasE = true; float = true; continue; }
            if ((nx === '+' || nx === '-') && isDigit(src[j + 2])) { s += 'e' + nx; j += 2; hasE = true; float = true; continue; }
            break;
          }
          break;
        }
      }
      out.push({ t: 'num', v: s, line: L, col: C, float, radix, raw: src.slice(i, j) }); adv(j - i); continue;
    }
    if (/[A-Za-z_]/.test(c)) { const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!; out.push({ t: 'id', v: m[0], line: L, col: C }); adv(m[0].length); continue; }
    if (c === '"') {
      adv(1);
      const r = strLit('"', false, true, false);
      if (r.open) throw new ScriptError('Open string is not terminated', L, C);
      out.push({ t: 'str', v: r.s, line: L, col: C }); continue;
    }
    if (c === '`') {
      adv(1);
      // tokenizer.rs: a backtick at the end of its line starts the text on the next line
      if (src[i] === '\r') { adv(1); if (src[i] === '\n') adv(1); else { line++; col = 1; lag = 0; } }
      else if (src[i] === '\n') adv(1);
      tplText(L, C, 'str'); continue;
    }
    if (c === '#' && (src[i + 1] === '"' || src[i + 1] === '#')) {
      // tokenizer.rs parse_raw_string_literal: #"..."#, ##"..."## ..., no escapes, may span lines
      let h = 0;
      while (src[i] === '#') { adv(1); h++; }
      if (src[i] !== '"') { if (i >= src.length) throw new ScriptError('Open string is not terminated', L, C); throw new ScriptError(`Unexpected '${src[i]}'`, L, C); }
      adv(1);
      const close = '"' + '#'.repeat(h), end = src.indexOf(close, i);
      if (end < 0) throw new ScriptError('Open string is not terminated', L, C);
      out.push({ t: 'str', v: src.slice(i, end), line: L, col: C }); adv(end + close.length - i); continue;
    }
    if (c === '}' && braces.length) {
      const b = braces.pop();
      out.push({ t: 'p', v: '}', line: L, col: C }); adv(1);
      if (b === 'T') tplText(0, 0, 'iend');
      continue;
    }
    const p3 = P3.find(p => src.startsWith(p, i)), p2 = P2.find(p => src.startsWith(p, i));
    const p = p3 || p2 || c;
    if (!p3 && !p2 && !'+-*/%<>=!(){}[],;.:?&|^'.includes(c)) throw new ScriptError(`unexpected character '${c}'`, L, C);
    if (p === '{' || p === '#{') braces.push('B');
    out.push({ t: 'p', v: p, line: L, col: C }); adv(p.length);
  }
  out.push({ t: 'eof', v: '', line, col: col - lag });
  return out;
}

const I64_MIN = -(1n << 63n), I64_MAX = (1n << 63n) - 1n;
/** the value of a number token ("-" in front for a negated literal): an i64 as a bigint, else an f64 */
function numLit(t: Tok, neg: boolean): bigint | number {
  if (t.radix && t.radix !== 10) {
    const u = BigInt((t.radix === 16 ? '0x' : t.radix === 8 ? '0o' : '0b') + t.v);
    if (u >= 1n << 64n) throw new ScriptError(`malformed number '${t.v}'`, t.line, t.col);
    // tokenizer.rs: parsed as u64, taken as an i64
    const v = BigInt.asIntN(64, u);
    return neg ? checkedNeg(v, t) : v;
  }
  const s = (neg ? '-' : '') + t.v;
  if (!t.float) {
    const v = BigInt(s);
    if (v >= I64_MIN && v <= I64_MAX) return v;
  }
  return Number(s);
}
function checkedNeg(v: bigint, n: { line: number; col: number }): bigint {
  if (v === I64_MIN) throw new ScriptError(`Negation overflow: -${v}`, n.line, n.col);
  return -v;
}

type Node = { k: string; line: number; col: number; [x: string]: any };

class Parser {
  i = 0;
  /** the variables in scope (parser.rs ParseState stack): a function sees only its parameters and its own lets */
  vars: Map<string, boolean>[] = [new Map()];
  /** the script functions defined so far (parser.rs access_var: a function's name is not an undefined variable) */
  fnNames = new Set<string>();
  constructor(public toks: Tok[]) {}
  get cur() { return this.toks[this.i]; }
  peek(n = 1) { return this.toks[this.i + n]; }
  is(v: string) { const t = this.cur; return t.t === 'p' || t.t === 'id' ? t.v === v : false; }
  eat(v: string) { if (this.is(v)) { this.i++; return true; } return false; }
  expect(v: string): Tok {
    if (!this.is(v)) { const t = this.cur; throw new ScriptError(`expected '${v}' but found ${t.t === 'eof' ? 'end of script' : `'${t.v}'`}`, t.line, t.col); }
    return this.toks[this.i++];
  }
  node(k: string, t: Tok, extra: Record<string, any>): Node { return { k, line: t.line, col: t.col, ...extra }; }

  program(): { fns: Record<string, Node>; body: Node[] } {
    const fns: Record<string, Node> = {}, body: Node[] = [];
    while (this.cur.t !== 'eof') {
      if (this.is('fn') || (this.is('private') && this.peek().v === 'fn')) {
        this.eat('private');
        const t = this.expect('fn');
        const name = this.ident();
        this.expect('(');
        const params: string[] = [];
        while (!this.is(')')) { params.push(this.ident()); if (!this.eat(',')) break; }
        this.expect(')');
        const outer = this.vars;
        this.vars = [new Map(params.map(q => [q, false]))];
        try { fns[name] = this.node('fn', t, { name, params, body: this.block() }); } finally { this.vars = outer; }
        this.fnNames.add(name);
        continue;
      }
      const st = this.stmt();
      if (st.k === 'nop') continue;
      body.push(st);
      // parser.rs parse_global_level: a statement that is not self-terminated needs a ";" before the next one
      if ((this.cur as Tok).t === 'eof') break;
      if (this.is(';')) { if (!selfTerminated(st)) this.i++; continue; }
      if (!selfTerminated(st)) throw new ScriptError("Expecting ';' to terminate this statement", this.cur.line, this.cur.col);
    }
    return { fns, body };
  }
  ident(): string {
    const t = this.cur;
    if (t.t !== 'id') throw new ScriptError(`expected a name but found '${t.v || 'end of script'}'`, t.line, t.col);
    this.i++; return t.v;
  }
  block(): Node {
    const t = this.expect('{');
    const body: Node[] = [];
    this.vars.push(new Map());
    try {
      // parser.rs parse_block: statements, each one not self-terminated followed by ";" or the closing "}"
      for (;;) {
        if (this.is('}')) break;
        if (this.cur.t === 'eof') throw new ScriptError("Expecting '}' to terminate this block", this.cur.line, this.cur.col);
        const st = this.stmt();
        if (st.k === 'nop') continue;
        body.push(st);
        if (this.is('}')) break;
        if (this.eat(';')) continue;
        if (!selfTerminated(st)) throw new ScriptError("Expecting ';' to terminate this statement", this.cur.line, this.cur.col);
      }
    } finally { this.vars.pop(); }
    this.expect('}');
    return this.node('block', t, { body });
  }
  stmt(): Node {
    const t = this.cur;
    if (this.eat(';')) return this.node('nop', t, {});
    if (this.is('let') || this.is('const')) {
      this.i++;
      const name = this.ident();
      const init = this.eat('=') ? this.expr() : null;
      this.vars[this.vars.length - 1].set(name, t.v === 'const');
      return this.node('let', t, { name, init });
    }
    if (this.is('if')) return this.ifNode();
    if (this.eat('while')) { const cond = this.expr(); return this.node('while', t, { cond, body: this.block() }); }
    if (this.eat('loop')) return this.node('while', t, { cond: null, body: this.block() });
    if (this.eat('for')) {
      const v = this.ident(); this.expect('in');
      const it = this.expr();
      this.vars.push(new Map([[v, false]]));
      try { return this.node('for', t, { v, it, body: this.block() }); } finally { this.vars.pop(); }
    }
    if (this.eat('return')) { const e = this.is(';') || this.is('}') || this.cur.t === 'eof' ? null : this.expr(); return this.node('return', t, { e }); }
    if (this.eat('break')) return this.node('break', t, {});
    if (this.eat('continue')) return this.node('continue', t, {});
    if (this.is('{')) return this.block();
    const e = this.expr();
    if (['=', '+=', '-=', '*=', '/=', '%=', '**=', '&=', '|=', '^=', '<<=', '>>='].includes(this.cur.v) && this.cur.t === 'p') {
      const ot = this.cur, op = ot.v; this.i++;
      if (!['id', 'member', 'index'].includes(e.k)) throw new ScriptError('cannot assign to this expression', e.line, e.col);
      // parser.rs: assigning to a constant is refused when the code loads
      if (e.k === 'id') {
        const f = [...this.vars].reverse().find(m => m.has(e.name));
        if (f?.get(e.name)) throw new ScriptError(`Cannot assign to constant ${e.name}`, e.line, e.col);
      }
      const v = this.expr();
      // an op= error is reported at its operator (Rhai's op-assignment position)
      return this.node('assign', t, { target: e, op, v, opLine: ot.line, opCol: ot.col });
    }
    return this.node('expr', t, { e });
  }
  ifNode(): Node {
    const t = this.expect('if');
    const cond = this.expr();
    const then = this.block();
    let els: Node | null = null;
    if (this.eat('else')) els = this.is('if') ? this.ifNode() : this.block();
    return this.node('if', t, { cond, then, els });
  }
  expr(): Node { return this.binary(0); }
  // Rhai's precedence (tokenizer.rs precedence): || | ^ lowest, then && &, == !=, comparisons, ranges, + -, * / %, ** (binds
  // to the right) and the shifts highest
  static PREC: Record<string, number> = { '||': 1, '|': 1, '^': 1, '&&': 2, '&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '..': 5, '..=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7, '**': 7.5, '<<': 8, '>>': 8 };
  binary(min: number): Node {
    let l = this.unary();
    for (;;) {
      const t = this.cur;
      const p = t.t === 'p' ? Parser.PREC[t.v] : undefined;
      if (p === undefined || p <= min) return l;
      this.i++;
      const r = this.binary(t.v === '**' ? p - 0.01 : p);
      l = this.node('bin', t, { op: t.v, l, r });
    }
  }
  unary(): Node {
    const t = this.cur;
    // tokenizer.rs: a "-" right before a digit where an expression starts is part of the number (-9223372036854775808 is
    // an i64, -2 ** 2 is 4)
    const nx = this.peek();
    if (t.t === 'p' && t.v === '-' && nx.t === 'num' && nx.line === t.line && nx.col === t.col + 1) {
      // tokenizer.rs reads a negated number as decimal: "-0x10" is "Invalid number: 'x10'"
      if (nx.radix && nx.radix !== 10) throw new ScriptError(`Invalid number: '${(nx.raw ?? '').slice(1)}'`, t.line, t.col);
      this.i += 2;
      return this.postfix(this.node('lit', t, { v: numLit(nx, true) }));
    }
    if (t.t === 'p' && (t.v === '-' || t.v === '!' || t.v === '+')) { this.i++; return this.node('un', t, { op: t.v, e: this.unary() }); }
    return this.postfix(this.primary());
  }
  postfix(e: Node): Node {
    for (;;) {
      const t = this.cur;
      if (this.eat('.')) {
        const nt = this.cur;
        const name = this.ident();
        if (this.is('(')) { e = this.node('call', nt, { name, args: [e, ...this.args()] }); continue; } // method call: x.abs(), placed at its name
        // a property is placed at its name (Rhai's Expr::Property position)
        e = this.node('member', nt, { o: e, name });
      } else if (this.eat('[')) { const idx = this.expr(); this.expect(']'); e = this.node('index', t, { o: e, idx }); }
      else return e;
    }
  }
  args(): Node[] {
    this.expect('(');
    const a: Node[] = [];
    while (!this.is(')')) { a.push(this.expr()); if (!this.eat(',')) break; }
    this.expect(')');
    return a;
  }
  primary(): Node {
    const t = this.cur;
    if (t.t === 'num') { this.i++; return this.node('lit', t, { v: numLit(t, false) }); }
    if (t.t === 'str') { this.i++; return this.node('lit', t, { v: t.v }); }
    if (t.t === 'istr') {
      // parser.rs: an interpolated string is its texts and the values of its "${ ... }" blocks
      this.i++;
      const segs: (string | Node)[] = t.v ? [t.v] : [];
      for (;;) {
        segs.push(this.node('blockx', this.cur, { b: this.block() }));
        const n = this.cur;
        if (n.t !== 'istr' && n.t !== 'iend') throw new ScriptError(`unexpected '${n.v}'`, n.line, n.col);
        this.i++;
        if (n.v) segs.push(n.v);
        if (n.t === 'iend') break;
      }
      return this.node('interp', t, { segs });
    }
    if (this.is('(') && this.peek().t === 'p' && this.peek().v === ')') { this.i += 2; return this.node('lit', t, { v: undefined }); }
    if (this.eat('(')) { const e = this.expr(); this.expect(')'); return e; }
    if (this.eat('[')) { const items: Node[] = []; while (!this.is(']')) { items.push(this.expr()); if (!this.eat(',')) break; } this.expect(']'); return this.node('arr', t, { items }); }
    if (this.eat('#{')) {
      const ent: [string, Node][] = [];
      while (!this.is('}')) {
        const kt = this.cur; const key = kt.t === 'str' ? (this.i++, kt.v) : this.ident();
        this.expect(':'); ent.push([key, this.expr()]);
        if (!this.eat(',')) break;
      }
      this.expect('}');
      return this.node('map', t, { ent });
    }
    if (this.is('if')) return this.ifNode();
    // a statement block as an expression: its last statement's value
    if (this.is('{')) return this.node('blockx', t, { b: this.block() });
    if (t.t === 'id') {
      this.i++;
      if (t.v === 'true' || t.v === 'false') return this.node('lit', t, { v: t.v === 'true' });
      if (this.is('(')) return this.node('call', t, { name: t.v, args: this.args() });
      // ctrl.rs compiles with strict variables: a variable that no let, parameter or loop defines in scope is an error
      // when the code loads (parser.rs PERR::VariableUndefined)
      if (!this.fnNames.has(t.v) && !this.vars.some(f => f.has(t.v))) throw new ScriptError(`Undefined variable: ${t.v}`, t.line, t.col);
      return this.node('id', t, { name: t.v });
    }
    throw new ScriptError(t.t === 'eof' ? 'Script is incomplete' : `Unexpected '${t.v}'`, t.line, t.col);
  }
}

/** ast/stmt.rs is_self_terminated: if, switch, while / loop, for and a block need no ";" after them */
const selfTerminated = (n: Node) => n.k === 'if' || n.k === 'while' || n.k === 'for' || n.k === 'block';

class Brk {}
class Cont {}
class Ret { constructor(public v: any) {} }
/** thrown by a builtin whose argument types do not match it: the next candidate is tried, else "Function not found" */
export const NO_FN: unique symbol = Symbol('no matching function');

export interface ScriptHost {
  builtins: Record<string, (...a: any[]) => any>;
  /** max operations per top-level call */
  budget: number;
}

/** an arithmetic error at an operator (no position: fast operators) */
class ArithErr { constructor(public msg: string) {} }

export class Script {
  fns: Record<string, Node>;
  body: Node[];
  ops = 0;
  host: ScriptHost;
  /** ctrl.rs turns Rhai's fast operators off for code that can reach "**" (reaches_pow_operator); built-in operators
   *  evaluated fast report their errors without a position */
  fastOps: boolean;
  constructor(src: string, host: ScriptHost) {
    const p = new Parser(lex(src)).program();
    this.fns = p.fns; this.body = p.body;
    this.host = host;
    this.fastOps = !(src.includes('**') || src.includes('eval'));
  }
  has(name: string) { return !!this.fns[name]; }
  /** Call a script function. Throws ScriptError. */
  call(name: string, args: any[]): any {
    this.ops = 0;
    return this.invoke(name, args, null);
  }
  private notFound(name: string, args: any[], at: Node | null): ScriptError {
    return new ScriptError(`Function not found: ${name} (${args.map(sigType).join(', ')})`, at?.line ?? 0, at?.col ?? 0);
  }
  private invoke(name: string, args: any[], at: Node | null): any {
    const f = this.fns[name];
    if (f && args.length === f.params.length) {
      const scope: Record<string, any>[] = [Object.fromEntries(f.params.map((p: string, i: number) => [p, args[i]]))];
      try { return this.exec(f.body, scope); } catch (e) {
        if (e instanceof Ret) return e.v;
        // func/script.rs: an error inside a function called from the script is wrapped (ErrorInFunctionCall) and placed
        // at the call; the operation budget passes straight through
        if (at && e instanceof ScriptError && !/^exceeded /.test(e.message)) {
          throw new ScriptError(`${e.message}${e.line ? ` (line ${e.line}, position ${e.col})` : ''}
in call to function '${name}'`, at.line, at.col);
        }
        throw e;
      }
    }
    const b = this.host.builtins[name];
    if (b) {
      try {
        const r = b(...args);
        if (r !== NO_FN) return r;
      } catch (e) {
        if (e === NO_FN) { /* the next candidate */ }
        else if (e instanceof ScriptError) throw e;
        else if (e instanceof ArithErr) throw new ScriptError(e.msg, at?.line ?? 0, at?.col ?? 0);
        else throw new ScriptError(e instanceof Error ? e.message : String(e), at?.line ?? 0, at?.col ?? 0);
      }
    }
    let r: any;
    try { r = stdCall(name, args); } catch (e) { if (e instanceof ArithErr) throw new ScriptError(e.msg, at?.line ?? 0, at?.col ?? 0); throw e; }
    if (r !== NO_FN) return r;
    // Rhai's own array and string methods (x.len(), list.push(v), ...): the examples' bit-bang scripts use them (D49: the
    // WS2812 chain and both stepper drives halted with E_SCRIPT at their first step)
    const o = args[0];
    if (Array.isArray(o) || typeof o === 'string') {
      const k = (i: bigint) => { const n = Number(i); return n < 0 ? o.length + n : n; };
      switch (name) {
        case 'len': if (args.length === 1) return BigInt(o.length); break;
        case 'is_empty': if (args.length === 1) return o.length === 0; break;
        case 'contains': if (args.length === 2) return Array.isArray(o) ? o.some(x => eq(x, args[1])) : typeof args[1] === 'string' && o.includes(args[1]); break;
      }
      if (Array.isArray(o)) {
        switch (name) {
          case 'push': if (args.length === 2) { o.push(args[1]); return undefined; } break;
          case 'pop': if (args.length === 1) return o.length ? o.pop() : undefined; break;
          case 'shift': if (args.length === 1) return o.length ? o.shift() : undefined; break;
          case 'clear': if (args.length === 1) { o.length = 0; return undefined; } break;
          case 'insert': if (args.length === 3 && typeof args[1] === 'bigint') { o.splice(Math.max(0, Math.min(o.length, k(args[1]))), 0, args[2]); return undefined; } break;
          case 'remove': if (args.length === 2 && typeof args[1] === 'bigint') { const i = k(args[1]); return i >= 0 && i < o.length ? o.splice(i, 1)[0] : undefined; } break;
          case 'truncate': if (args.length === 2 && typeof args[1] === 'bigint') { o.length = Math.max(0, Math.min(o.length, Number(args[1]))); return undefined; } break;
        }
      }
    }
    throw this.notFound(name, args, at);
  }
  private tick(n: Node) {
    if (++this.ops > this.host.budget) throw new ScriptError(`exceeded ${this.host.budget.toLocaleString('en-US').replace(/,/g, ' ')} operations`, n.line, n.col);
  }
  private lookup(scope: Record<string, any>[], name: string, n: Node): Record<string, any> {
    for (let i = scope.length - 1; i >= 0; i--) if (name in scope[i]) return scope[i];
    throw new ScriptError(`variable '${name}' not found`, n.line, n.col);
  }
  private exec(n: Node, scope: Record<string, any>[]): any {
    this.tick(n);
    switch (n.k) {
      case 'block': {
        scope.push({});
        // a block's value is its last statement's (a function's result without return, with or without a ";")
        try { let v: any; for (const s of n.body) v = this.exec(s, scope); return v; } finally { scope.pop(); }
      }
      case 'nop': return undefined;
      case 'let': scope[scope.length - 1][n.name] = n.init ? this.eval(n.init, scope) : undefined; return undefined;
      case 'expr': return this.eval(n.e, scope);
      case 'if': return this.eval(n, scope);
      case 'while': {
        for (;;) {
          if (n.cond && !this.truthy(this.eval(n.cond, scope), n.cond)) break;
          try { this.exec(n.body, scope); } catch (e) { if (e instanceof Brk) break; if (e instanceof Cont) continue; throw e; }
        }
        return undefined;
      }
      case 'for': {
        const it = this.eval(n.it, scope);
        const run = (x: any) => {
          scope.push({ [n.v]: x });
          try { this.exec(n.body, scope); } catch (e) { if (e instanceof Brk) return false; if (!(e instanceof Cont)) throw e; } finally { scope.pop(); }
          return true;
        };
        if (Array.isArray(it)) { for (const x of it.slice()) if (!run(x)) break; }
        else if (it && it.__range) {
          // an i64 range yields i64s (a range of plain numbers from an older builtin yields numbers)
          const big = typeof it.a === 'bigint';
          const a = BigInt(it.a), b = BigInt(it.b) + (it.incl ? 1n : 0n);
          for (let x = a; x < b; x++) if (!run(big ? x : Number(x))) break;
        } else if (it && it.__step) {
          // range(from, to, step): packages/iter_basic.rs StepRange::next, an overflowing step ends it before its value
          let cur = it.from, dir = it.dir;
          while (dir !== 0) {
            const v = cur, nx = stepAdd(cur, it.step);
            if (nx === null) break;
            cur = nx;
            if ((dir > 0 && cur >= it.to) || (dir < 0 && cur <= it.to)) dir = 0;
            if (!run(v)) break;
          }
        } else throw new ScriptError('for-loop needs a range or an array', n.it.line, n.it.col);
        return undefined;
      }
      case 'return': throw new Ret(n.e ? this.eval(n.e, scope) : undefined);
      case 'break': throw new Brk();
      case 'continue': throw new Cont();
      case 'assign': {
        let v = this.eval(n.v, scope);
        if (n.op !== '=') v = this.binop(n.op.slice(0, -1), this.eval(n.target, scope), v, { line: n.opLine, col: n.opCol }, true);
        const t = n.target;
        if (t.k === 'id') { this.lookup(scope, t.name, t)[t.name] = v; return undefined; }
        const o = this.eval(t.o, scope);
        if (t.k === 'member') {
          if (!o || typeof o !== 'object' || Array.isArray(o) || o.__range || o.__step) throw new ScriptError(`No writable property '${t.name}' - a setter is not registered for type '${typeName(o)}' to handle '${typeName(v)}'`, t.line, t.col);
          o[t.name] = v; return undefined;
        }
        const idx = this.eval(t.idx, scope);
        if (Array.isArray(o)) { o[arrayIdx(o, idx, t.idx)] = v;
        } else if (o && typeof o === 'object' && !o.__range && !o.__step) o[String(idx)] = v;
        else throw new ScriptError(`cannot index ${typeName(o)}`, t.line, t.col);
        return undefined;
      }
    }
    throw new ScriptError(`unknown statement ${n.k}`, n.line, n.col);
  }
  private truthy(v: any, n: Node): boolean {
    if (typeof v !== 'boolean') throw new ScriptError(`expected a boolean condition, got ${typeName(v)}`, n.line, n.col);
    return v;
  }
  /** a binary operator as Rhai evaluates it (func/builtin.rs, then the packages' functions) */
  private binop(op: string, a: any, b: any, n: { line: number; col: number }, assign = false): any {
    try {
      const r = binary(op, a, b);
      if (r !== NO_FN) return r;
    } catch (e) {
      if (e instanceof ArithErr) {
        const at = assign || !this.fastOps;
        throw new ScriptError(e.msg, at ? n.line : 0, at ? n.col : 0);
      }
      throw e;
    }
    throw new ScriptError(`Function not found: ${op} (${sigType(a)}, ${sigType(b)})`, n.line, n.col);
  }
  private eval(n: Node, scope: Record<string, any>[]): any {
    this.tick(n);
    switch (n.k) {
      case 'lit': return n.v;
      case 'id': return this.lookup(scope, n.name, n)[n.name];
      case 'arr': return n.items.map((x: Node) => this.eval(x, scope));
      case 'map': return Object.fromEntries(n.ent.map(([k, v]: [string, Node]) => [k, this.eval(v, scope)]));
      case 'member': {
        const o = this.eval(n.o, scope);
        if ((Array.isArray(o) || typeof o === 'string') && n.name === 'len') return BigInt(o.length);
        if ((Array.isArray(o) || typeof o === 'string') && n.name === 'is_empty') return o.length === 0;
        // the getters of Rhai's number packages (x.floor, n.is_even ...)
        if (typeof o === 'number' || typeof o === 'bigint') {
          const r = GETTERS.has(n.name) ? stdCall(n.name, [o]) : NO_FN;
          if (r !== NO_FN) return r;
        }
        if (!o || typeof o !== 'object' || Array.isArray(o) || o.__range || o.__step) throw new ScriptError(`Unknown property '${n.name}' - a getter is not registered for type '${typeName(o)}'`, n.line, n.col);
        // a map without the property gives () (Rhai without fail_on_invalid_map_property)
        return Object.prototype.hasOwnProperty.call(o, n.name) ? o[n.name] : undefined;
      }
      case 'index': {
        const o = this.eval(n.o, scope), idx = this.eval(n.idx, scope);
        if (Array.isArray(o)) return o[arrayIdx(o, idx, n.idx)];
        if (o && typeof o === 'object' && !o.__range && !o.__step) { const key = String(idx); return Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined; }
        throw new ScriptError(`cannot index ${typeName(o)}`, n.line, n.col);
      }
      case 'un': {
        const v = this.eval(n.e, scope);
        if (n.op === '!') return !this.truthy(v, n.e);
        if (typeof v === 'bigint') return n.op === '-' ? checkedNeg(v, n) : v;
        if (typeof v === 'number') return n.op === '-' ? -v : v;
        throw new ScriptError(`Function not found: ${n.op} (${sigType(v)})`, n.line, n.col);
      }
      case 'bin': {
        if (n.op === '&&') return this.truthy(this.eval(n.l, scope), n.l) && this.truthy(this.eval(n.r, scope), n.r);
        if (n.op === '||') return this.truthy(this.eval(n.l, scope), n.l) || this.truthy(this.eval(n.r, scope), n.r);
        return this.binop(n.op, this.eval(n.l, scope), this.eval(n.r, scope), n);
      }
      case 'call': return this.invoke(n.name, n.args.map((a: Node) => this.eval(a, scope)), n);
      case 'blockx': return this.exec(n.b, scope);
      case 'interp': {
        // eval/expr.rs InterpolatedString: a string as it is, any other value by its to_string
        let s = '';
        for (const x of n.segs) {
          if (typeof x === 'string') { s += x; continue; }
          const v = this.eval(x, scope);
          s += typeof v === 'string' ? v : toStr(v);
        }
        return s;
      }
      case 'if': {
        if (this.truthy(this.eval(n.cond, scope), n.cond)) return this.exec(n.then, scope);
        return n.els ? (n.els.k === 'if' ? this.eval(n.els, scope) : this.exec(n.els, scope)) : undefined;
      }
    }
    throw new ScriptError(`unknown expression ${n.k}`, n.line, n.col);
  }
}

/** an array position as Rhai takes it (negative from the end), its errors at the index expression */
function arrayIdx(o: any[], idx: any, at: Node): number {
  if (typeof idx !== 'bigint') throw new ScriptError(`Data type incorrect: ${typeName(idx)} (expecting i64)`, at.line, at.col);
  const k = idx < 0n ? BigInt(o.length) + idx : idx;
  if (k < 0n || k >= BigInt(o.length)) throw new ScriptError(`Array index ${idx} out of bounds: only ${o.length} element${o.length === 1 ? '' : 's'} in array`, at.line, at.col);
  return Number(k);
}

// ------------------------------------------------------------------ Rhai's operators on its types

const EPS = 2.220446049250313e-16;
/** Rust f64::max: NaN gives the other argument */
const rmax = (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : a >= b ? a : b);
const rmin = (a: number, b: number) => (Number.isNaN(a) ? b : Number.isNaN(b) ? a : a <= b ? a : b);
/** func/builtin.rs impl_float, checked: comparisons relative to the larger magnitude (absolute when one side is 0) */
function fcmp(op: string, x: number, y: number): boolean {
  const max = x * y === 0 ? 1 : rmax(Math.abs(x), Math.abs(y));
  if (max === 0) return op === '==' || op === '>=' || op === '<=';
  switch (op) {
    case '==': return Math.abs(x - y) / max <= EPS;
    case '!=': return Math.abs(x - y) / max > EPS;
    case '>': return (x - y) / max > EPS;
    case '>=': return (x - y) / max > -EPS;
    case '<': return (y - x) / max > EPS;
    default: return (y - x) / max > -EPS;
  }
}
const isNum = (v: any) => typeof v === 'number' || typeof v === 'bigint';
const kind = (v: any) => (v === undefined || v === null ? 'unit' : Array.isArray(v) ? 'array' : typeof v === 'object' ? (v.__range ? (v.incl ? 'rangei' : 'range') : 'map') : typeof v);
/** Rhai's == of two values (arrays and maps element by element, i64 and f64 compared as f64, other mixed types unequal) */
function eq(a: any, b: any): boolean {
  if (typeof a === 'bigint' && typeof b === 'bigint') return a === b;
  if (isNum(a) && isNum(b)) return fcmp('==', Number(a), Number(b));
  const ka = kind(a), kb = kind(b);
  if (ka !== kb) return false;
  switch (ka) {
    case 'unit': return true;
    case 'array': return a.length === b.length && a.every((x: any, i: number) => eq(x, b[i]));
    case 'map': { const k1 = Object.keys(a), k2 = Object.keys(b); return k1.length === k2.length && k1.every(k => Object.prototype.hasOwnProperty.call(b, k) && eq(a[k], b[k])); }
    case 'range': case 'rangei': return a.a === b.a && a.b === b.b;
    default: return a === b;
  }
}
function arith(msg: string): never { throw new ArithErr(msg); }
const ovf = (v: bigint) => v < I64_MIN || v > I64_MAX;
/** packages/arithmetic.rs shift_left / shift_right (checked) */
function shl(x: bigint, y: bigint): bigint {
  if (y > 0xffffffffn) return 0n;
  if (y < 0n) return shr(x, y === I64_MIN ? I64_MAX : -y);
  if (y >= 64n) return 0n;
  return BigInt.asIntN(64, x << y);
}
function shr(x: bigint, y: bigint): bigint {
  if (y > 0xffffffffn) return x >> 63n;
  if (y < 0n) return shl(x, y === I64_MIN ? I64_MAX : -y);
  if (y >= 64n) return x >> 63n;
  return x >> y;
}
function binary(op: string, a: any, b: any): any {
  if (typeof a === 'bigint' && typeof b === 'bigint') {
    switch (op) {
      case '+': { const r = a + b; return ovf(r) ? arith(`Addition overflow: ${a} + ${b}`) : r; }
      case '-': { const r = a - b; return ovf(r) ? arith(`Subtraction overflow: ${a} - ${b}`) : r; }
      case '*': { const r = a * b; return ovf(r) ? arith(`Multiplication overflow: ${a} * ${b}`) : r; }
      case '/': if (b === 0n) arith(`Division by zero: ${a} / ${b}`); { const r = a / b; return ovf(r) ? arith(`Division overflow: ${a} / ${b}`) : r; }
      case '%': if (b === 0n || (a === I64_MIN && b === -1n)) arith(`Modulo division by zero or overflow: ${a} % ${b}`); return a % b;
      case '**': {
        if (b > 0xffffffffn) arith(`Exponential overflow: ${a} ** ${b}`);
        if (b < 0n) arith(`Integer raised to a negative power: ${a} ** ${b}`);
        if (a === 0n) return b === 0n ? 1n : 0n;
        if (a === 1n) return 1n;
        if (a === -1n) return b % 2n === 0n ? 1n : -1n;
        // |a| >= 2 overflows within 63 factors
        let r = 1n;
        for (let k = 0n; k < b; k++) { r *= a; if (ovf(r)) arith(`Exponential overflow: ${a} ** ${b}`); }
        return r;
      }
      case '<<': return shl(a, b);
      case '>>': return shr(a, b);
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '==': return a === b;
      case '!=': return a !== b;
      case '<': return a < b;
      case '>': return a > b;
      case '<=': return a <= b;
      case '>=': return a >= b;
      case '..': return { __range: true, a, b, incl: false };
      case '..=': return { __range: true, a, b, incl: true };
    }
    return NO_FN;
  }
  if (isNum(a) && isNum(b)) {
    const x = Number(a), y = Number(b);
    switch (op) {
      case '+': return x + y;
      case '-': return x - y;
      case '*': return x * y;
      case '/': return x / y;
      case '%': return x % y;
      case '**': return Math.pow(x, y);
      case '==': case '!=': case '<': case '>': case '<=': case '>=': return fcmp(op, x, y);
    }
    return NO_FN;
  }
  const ka = kind(a), kb = kind(b);
  if (ka === 'boolean' && kb === 'boolean') {
    switch (op) {
      case '==': return a === b; case '!=': return a !== b;
      case '<': return a < b; case '>': return a > b; case '<=': return a <= b; case '>=': return a >= b;
      case '&': return a && b; case '|': return a || b; case '^': return a !== b;
    }
    return NO_FN;
  }
  if (ka === 'string' && kb === 'string') {
    switch (op) {
      case '+': return a + b;
      case '==': return a === b; case '!=': return a !== b;
      case '<': return a < b; case '>': return a > b; case '<=': return a <= b; case '>=': return a >= b;
    }
    return NO_FN;
  }
  if (op === '+') {
    // string_more.rs: a string and any other value joined by its to_string (() adds nothing)
    if (ka === 'string') return kb === 'unit' ? a : a + toStr(b);
    if (kb === 'string') return ka === 'unit' ? b : toStr(a) + b;
    if (ka === 'array' && kb === 'array') return [...a, ...b];
  }
  if (op === '==' || op === '!=') {
    if (ka === kb && (ka === 'unit' || ka === 'array' || ka === 'map' || ka === 'range' || ka === 'rangei')) return op === '==' ? eq(a, b) : !eq(a, b);
    if (ka === 'unit' && kb === 'unit') return op === '==';
  }
  if (ka === 'unit' && kb === 'unit' && ['<', '>', '<=', '>='].includes(op)) return false;
  // func/builtin.rs: comparisons of two different types (not both numbers) are false, != true
  if (ka !== kb && ['==', '!=', '<', '>', '<=', '>='].includes(op)) return op === '!=';
  return NO_FN;
}

// ------------------------------------------------------------------ Rhai's standard functions on numbers

const GETTERS = new Set(['floor', 'ceiling', 'round', 'int', 'fraction', 'is_nan', 'is_finite', 'is_infinite', 'is_zero', 'is_odd', 'is_even']);
const F1: Record<string, (x: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, asin: Math.asin, acos: Math.acos,
  atan: Math.atan, asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh, sqrt: Math.sqrt, exp: Math.exp, ln: Math.log, log: Math.log10,
  floor: Math.floor, ceiling: Math.ceil, int: Math.trunc, fraction: x => x - Math.trunc(x), abs: Math.abs,
  // Rust f64::round: half away from zero
  round: x => (x < 0 ? -Math.round(-x) : Math.round(x)),
  to_radians: x => x * (Math.PI / 180), to_degrees: x => x * (180 / Math.PI), to_float: x => x,
};
/** Rust `x as i64` of an f64: toward zero, saturating, NaN 0 */
export function f64ToI64(x: number): bigint {
  if (Number.isNaN(x)) return 0n;
  if (x >= 9223372036854775807) return I64_MAX;
  if (x <= -9223372036854775808) return I64_MIN;
  return BigInt(Math.trunc(x));
}
/** a function of Rhai's packages for these argument types, NO_FN when there is none */
function stdCall(name: string, a: any[]): any {
  const x = a[0], y = a[1];
  if (a.length === 0) { if (name === 'PI') return Math.PI; if (name === 'E') return Math.E; }
  if (a.length === 1) {
    if (typeof x === 'number') {
      const f = F1[name];
      if (f) return f(x);
      switch (name) {
        case 'sign': if (x === 0) return 0n; if (Number.isNaN(x)) arith('Sign of NaN is undefined'); return x > 0 ? 1n : -1n;
        case 'is_nan': return Number.isNaN(x);
        case 'is_finite': return Number.isFinite(x);
        case 'is_infinite': return x === Infinity || x === -Infinity;
        case 'is_zero': return x === 0;
        case 'to_int': if (x > 9223372036854775807 || x < -9223372036854775808) arith(`Integer overflow: to_int(${rustDisplay(x)})`); return f64ToI64(x);
      }
    }
    if (typeof x === 'bigint') {
      switch (name) {
        case 'abs': return x < 0n ? checkedAbs(x) : x;
        case 'sign': return x > 0n ? 1n : x < 0n ? -1n : 0n;
        case 'is_zero': return x === 0n;
        case 'is_odd': return x % 2n !== 0n;
        case 'is_even': return x % 2n === 0n;
        case 'to_int': return x;
        case 'to_float': return Number(x);
        case 'to_hex': return BigInt.asUintN(64, x).toString(16);
        case 'to_octal': return BigInt.asUintN(64, x).toString(8);
        case 'to_binary': return BigInt.asUintN(64, x).toString(2);
      }
    }
    if (name === 'to_string') return toStr(x);
    if (name === 'to_debug') return toDebug(x);
  }
  if (a.length === 3 && name === 'range') {
    const z = a[2];
    if ((typeof x === 'bigint' && typeof y === 'bigint' && typeof z === 'bigint') || (typeof x === 'number' && typeof y === 'number' && typeof z === 'number')) return stepRange(x, y, z);
  }
  if (a.length === 2) {
    if (typeof x === 'number' && typeof y === 'number') {
      switch (name) {
        case 'atan': return Math.atan2(x, y);
        case 'hypot': return Math.hypot(x, y);
        case 'log': return Math.log(x) / Math.log(y);
        case 'max': return x >= y ? x : y;
        case 'min': return x <= y ? x : y;
      }
    }
    if (typeof x === 'bigint' && typeof y === 'bigint') {
      switch (name) {
        case 'max': return x >= y ? x : y;
        case 'min': return x <= y ? x : y;
        case 'range': return { __range: true, a: x, b: y, incl: false };
      }
    }
    if (isNum(x) && isNum(y) && (name === 'max' || name === 'min')) { const p = Number(x), q = Number(y); return name === 'max' ? (p >= q ? p : q) : (p <= q ? p : q); }
  }
  return NO_FN;
}
/** from + step for a StepRange: checked for i64 (null on overflow), plain for f64 (packages/iter_basic.rs) */
function stepAdd(p: any, q: any): any {
  if (typeof p === 'bigint') { const r = p + (q as bigint); return ovf(r) ? null : r; }
  return p + q;
}
/** range(from, to, step) of i64 or f64 (packages/iter_basic.rs StepRange::new): a step that does not move `from` is an
 *  error, a step away from `to` (or from == to) gives an empty range */
function stepRange(from: any, to: any, step: any) {
  let dir = 0;
  const n = stepAdd(from, step);
  if (n !== null) {
    if (n === from) arith("step value cannot be zero\nin call to function 'range'");
    if (from < to && n > from) dir = 1;
    else if (from > to && n < from) dir = -1;
  }
  return { __step: true, from, to, step, dir };
}
function checkedAbs(x: bigint): bigint { if (x === I64_MIN) arith(`Negation overflow: -${x}`); return -x; }
export { rmax as rustMax, rmin as rustMin };

// ------------------------------------------------------------------ printing (to_string, to_debug)

/** the shortest digits of a finite non-zero |x| and the power of ten of the first one */
function digitsOf(x: number): [string, number] {
  const [m, e] = Math.abs(x).toExponential().split('e');
  return [m.replace('.', ''), Number(e)];
}
function plain(d: string, e: number): string {
  if (e < 0) return '0.' + '0'.repeat(-e - 1) + d;
  if (d.length <= e + 1) return d + '0'.repeat(e + 1 - d.length);
  return d.slice(0, e + 1) + '.' + d.slice(e + 1);
}
const lowerExp = (d: string, e: number) => d[0] + (d.length > 1 ? '.' + d.slice(1) : '') + 'e' + e;
/** Rust's Display of an f64: plain decimal, the shortest digits ("-0" for -0.0) */
export function rustDisplay(x: number): string {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0' : '0';
  const [d, e] = digitsOf(x);
  return (x < 0 ? '-' : '') + plain(d, e);
}
const MAX_NATURAL = Math.fround(1e13), MIN_NATURAL = Math.fround(1e-13);
/** types/float.rs FloatWrapper Display (to_string, print of an f64) */
export function floatStr(x: number): string {
  const ax = Math.abs(x);
  if (ax === 0) return '0.0';
  if (ax > MAX_NATURAL || ax < MIN_NATURAL) {
    if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
    const [d, e] = digitsOf(x);
    return (x < 0 ? '-' : '') + lowerExp(d, e);
  }
  const s = rustDisplay(x);
  return Number.isInteger(x) ? s + '.0' : s;
}
/** Rust's Debug of an f64 (an f64 inside an array or a map): exponent form below 1e-4 and from 1e16 */
export function floatDebug(x: number): string {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (x === 0) return Object.is(x, -0) ? '-0.0' : '0.0';
  const ax = Math.abs(x), [d, e] = digitsOf(x), sg = x < 0 ? '-' : '';
  if (ax < 1e-4 || ax >= 1e16) return sg + lowerExp(d, e);
  const s = plain(d, e);
  return sg + (s.includes('.') ? s : s + '.0');
}
/** Rust's Debug of a str */
function strDebug(s: string): string {
  let o = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    o += ch === '"' ? '\\"' : ch === '\\' ? '\\\\' : ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t' : ch === '\0' ? '\\0'
      : c < 0x20 || c === 0x7f ? `\\u{${c.toString(16)}}` : ch;
  }
  return o + '"';
}
const rangeStr = (r: any) => `${r.a}${r.incl ? '..=' : '..'}${r.b}`;
const items = (v: any) => (Array.isArray(v) ? `[${v.map(toDebug).join(', ')}]`
  : `#{${Object.keys(v).sort((p, q) => (p < q ? -1 : p > q ? 1 : 0)).map(k => `${strDebug(k)}: ${toDebug(v[k])}`).join(', ')}}`);
/** Rhai's to_string of a value (print, log, string + value) */
export function toStr(v: any): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') return floatStr(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'object') return v.__range ? rangeStr(v) : v.__step ? 'range' : items(v);
  return String(v);
}
/** Rhai's to_debug of a value (the items of an array or a map) */
export function toDebug(v: any): string {
  if (v === undefined || v === null) return '()';
  if (typeof v === 'string') return strDebug(v);
  if (typeof v === 'number') return floatDebug(v);
  return toStr(v);
}

function typeName(v: any): string {
  if (v === undefined || v === null) return '()';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'object') return v.__range || v.__step ? 'range' : 'map';
  if (typeof v === 'bigint') return 'i64';
  if (typeof v === 'number') return 'f64';
  if (typeof v === 'boolean') return 'bool';
  return typeof v === 'string' ? 'string' : typeof v;
}
/** a type in a "Function not found" signature (func/call.rs gen_fn_call_signature) */
const sigType = (v: any) => (typeof v === 'string' ? '&str | ImmutableString | String' : typeName(v));
export const rangeOf = (a: bigint, b: bigint) => ({ __range: true, a, b, incl: false });

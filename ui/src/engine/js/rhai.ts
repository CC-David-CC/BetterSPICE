// Minimal Rhai-subset interpreter for `ctrl` blocks in the JS live engine (the WASM engine runs real Rhai).
// Supports: fn definitions, let/const, assignment (incl. s.x, a[i], += -= *= /=), if / else if / else (also as
// expression), while, loop, for x in a..b / range(a, b) / array, break, continue, return, numbers, strings,
// bools, arrays [..], maps #{ k: v }, member access, indexing, calls, unary - !, binary * / % + - < > <= >= == != && ||,
// the bit operators & | ^ << >> (and their op=), the array / string methods len push pop shift clear insert remove truncate
// contains is_empty.
// Errors carry line and column; an operation budget stops runaway scripts.

export class ScriptError extends Error {
  constructor(msg: string, public line: number, public col: number) { super(msg); }
}

type Tok = { t: 'num' | 'str' | 'id' | 'p' | 'eof'; v: string; line: number; col: number };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0, line = 1, col = 1;
  const adv = (n: number) => { for (let k = 0; k < n; k++) { if (src[i] === '\n') { line++; col = 1; } else col++; i++; } };
  const P3 = ['..=', '<<=', '>>='], P2 = ['==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '..', '#{', '=>', '::'];
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { adv(1); continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') adv(1); continue; }
    if (c === '/' && src[i + 1] === '*') { adv(2); while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) adv(1); adv(2); continue; }
    const L = line, C = col;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || '') && out[out.length - 1]?.v !== '.')) {
      const m = /^(?:0x[0-9a-fA-F_]+|[0-9_]*\.?[0-9_]+(?:[eE][-+]?[0-9]+)?)/.exec(src.slice(i))!;
      let s = m[0];
      // "1..5" must lex as 1, .., 5
      if (s.includes('.') && src[i + s.indexOf('.') + 1] === '.') s = s.slice(0, s.indexOf('.'));
      out.push({ t: 'num', v: s.replace(/_/g, ''), line: L, col: C }); adv(s.length); continue;
    }
    if (/[A-Za-z_]/.test(c)) { const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!; out.push({ t: 'id', v: m[0], line: L, col: C }); adv(m[0].length); continue; }
    if (c === '"' || c === '`') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') { const n = src[j + 1]; s += n === 'n' ? '\n' : n === 't' ? '\t' : n; j += 2; } else s += src[j++]; }
      if (j >= src.length) throw new ScriptError('unterminated string', L, C);
      out.push({ t: 'str', v: s, line: L, col: C }); adv(j + 1 - i); continue;
    }
    const p3 = P3.find(p => src.startsWith(p, i)), p2 = P2.find(p => src.startsWith(p, i));
    const p = p3 || p2 || c;
    if (!p3 && !p2 && !'+-*/%<>=!(){}[],;.:?&|^'.includes(c)) throw new ScriptError(`unexpected character '${c}'`, L, C);
    out.push({ t: 'p', v: p, line: L, col: C }); adv(p.length);
  }
  out.push({ t: 'eof', v: '', line, col });
  return out;
}

type Node = { k: string; line: number; col: number; [x: string]: any };

class Parser {
  i = 0;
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
        fns[name] = this.node('fn', t, { name, params, body: this.block() });
      } else body.push(this.stmt());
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
    while (!this.is('}')) { if (this.cur.t === 'eof') throw new ScriptError("missing '}'", t.line, t.col); body.push(this.stmt()); }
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
      this.eat(';');
      return this.node('let', t, { name, init });
    }
    if (this.is('if')) return this.ifNode();
    if (this.eat('while')) { const cond = this.expr(); return this.node('while', t, { cond, body: this.block() }); }
    if (this.eat('loop')) return this.node('while', t, { cond: null, body: this.block() });
    if (this.eat('for')) {
      const v = this.ident(); this.expect('in');
      const it = this.expr();
      return this.node('for', t, { v, it, body: this.block() });
    }
    if (this.eat('return')) { const e = this.is(';') || this.is('}') ? null : this.expr(); this.eat(';'); return this.node('return', t, { e }); }
    if (this.eat('break')) { this.eat(';'); return this.node('break', t, {}); }
    if (this.eat('continue')) { this.eat(';'); return this.node('continue', t, {}); }
    if (this.is('{')) return this.block();
    const e = this.expr();
    if (['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='].includes(this.cur.v) && this.cur.t === 'p') {
      const op = this.cur.v; this.i++;
      if (!['id', 'member', 'index'].includes(e.k)) throw new ScriptError('cannot assign to this expression', e.line, e.col);
      const v = this.expr();
      this.eat(';');
      return this.node('assign', t, { target: e, op, v });
    }
    this.eat(';');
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
  // Rhai's precedence: || | ^ lowest, then && &, comparisons, ranges, + -, * / %, and the shifts highest
  static PREC: Record<string, number> = { '||': 1, '|': 1, '^': 1, '&&': 2, '&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '..': 5, '..=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7, '<<': 8, '>>': 8 };
  binary(min: number): Node {
    let l = this.unary();
    for (;;) {
      const t = this.cur;
      const p = t.t === 'p' ? Parser.PREC[t.v] : undefined;
      if (p === undefined || p <= min) return l;
      this.i++;
      const r = this.binary(p);
      l = this.node('bin', t, { op: t.v, l, r });
    }
  }
  unary(): Node {
    const t = this.cur;
    if (t.t === 'p' && (t.v === '-' || t.v === '!' || t.v === '+')) { this.i++; return this.node('un', t, { op: t.v, e: this.unary() }); }
    return this.postfix(this.primary());
  }
  postfix(e: Node): Node {
    for (;;) {
      const t = this.cur;
      if (this.eat('.')) {
        const name = this.ident();
        if (this.is('(')) { e = this.node('call', t, { name, args: [e, ...this.args()] }); continue; } // method call: x.abs()
        e = this.node('member', t, { o: e, name });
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
    if (t.t === 'num') { this.i++; return this.node('lit', t, { v: Number(t.v) }); }
    if (t.t === 'str') { this.i++; return this.node('lit', t, { v: t.v }); }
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
    if (t.t === 'id') {
      this.i++;
      if (t.v === 'true' || t.v === 'false') return this.node('lit', t, { v: t.v === 'true' });
      if (this.is('(')) return this.node('call', t, { name: t.v, args: this.args() });
      return this.node('id', t, { name: t.v });
    }
    throw new ScriptError(t.t === 'eof' ? 'unexpected end of script' : `unexpected '${t.v}'`, t.line, t.col);
  }
}

class Brk {}
class Cont {}
class Ret { constructor(public v: any) {} }

export interface ScriptHost {
  builtins: Record<string, (...a: any[]) => any>;
  /** max operations per top-level call */
  budget: number;
}

export class Script {
  fns: Record<string, Node>;
  body: Node[];
  ops = 0;
  host: ScriptHost;
  constructor(src: string, host: ScriptHost) {
    const p = new Parser(lex(src)).program();
    this.fns = p.fns; this.body = p.body;
    this.host = host;
  }
  has(name: string) { return !!this.fns[name]; }
  /** Call a script function. Throws ScriptError. */
  call(name: string, args: any[]): any {
    this.ops = 0;
    return this.invoke(name, args, null);
  }
  private invoke(name: string, args: any[], at: Node | null): any {
    const f = this.fns[name];
    if (f) {
      if (args.length !== f.params.length) throw new ScriptError(`function '${name}' takes ${f.params.length} arguments, got ${args.length}`, at?.line ?? f.line, at?.col ?? f.col);
      const scope: Record<string, any>[] = [Object.fromEntries(f.params.map((p: string, i: number) => [p, args[i]]))];
      try { this.exec(f.body, scope); } catch (e) { if (e instanceof Ret) return e.v; throw e; }
      return undefined;
    }
    const b = this.host.builtins[name];
    if (b) {
      try { return b(...args); } catch (e) {
        if (e instanceof ScriptError) throw e;
        throw new ScriptError(e instanceof Error ? e.message : String(e), at?.line ?? 0, at?.col ?? 0);
      }
    }
    // Rhai's own array and string methods (x.len(), list.push(v), ...): the examples' bit-bang scripts use them (D49: the
    // WS2812 chain and both stepper drives halted with E_SCRIPT at their first step)
    const o = args[0];
    if (Array.isArray(o) || typeof o === 'string') {
      const k = (i: any) => { const n = Math.trunc(Number(i)); return n < 0 ? o.length + n : n; };
      switch (name) {
        case 'len': if (args.length === 1) return o.length; break;
        case 'is_empty': if (args.length === 1) return o.length === 0; break;
        case 'contains': if (args.length === 2) return o.includes(args[1]); break;
      }
      if (Array.isArray(o)) {
        switch (name) {
          case 'push': if (args.length === 2) { o.push(args[1]); return undefined; } break;
          case 'pop': if (args.length === 1) return o.length ? o.pop() : undefined; break;
          case 'shift': if (args.length === 1) return o.length ? o.shift() : undefined; break;
          case 'clear': if (args.length === 1) { o.length = 0; return undefined; } break;
          case 'insert': if (args.length === 3) { o.splice(Math.max(0, Math.min(o.length, k(args[1]))), 0, args[2]); return undefined; } break;
          case 'remove': if (args.length === 2) { const i = k(args[1]); return i >= 0 && i < o.length ? o.splice(i, 1)[0] : undefined; } break;
          case 'truncate': if (args.length === 2) { o.length = Math.max(0, Math.min(o.length, Math.trunc(Number(args[1])))); return undefined; } break;
        }
      }
    }
    throw new ScriptError(`function '${name}' not found`, at?.line ?? 0, at?.col ?? 0);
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
        const items: any[] = Array.isArray(it) ? it : it && it.__range ? range(it.a, it.b) : null as any;
        if (!items) throw new ScriptError('for-loop needs a range or an array', n.it.line, n.it.col);
        for (const x of items) {
          scope.push({ [n.v]: x });
          try { this.exec(n.body, scope); } catch (e) { if (e instanceof Brk) { scope.pop(); break; } if (!(e instanceof Cont)) { scope.pop(); throw e; } }
          scope.pop();
        }
        return undefined;
      }
      case 'return': throw new Ret(n.e ? this.eval(n.e, scope) : undefined);
      case 'break': throw new Brk();
      case 'continue': throw new Cont();
      case 'assign': {
        let v = this.eval(n.v, scope);
        if (n.op !== '=') v = this.binop(n.op.slice(0, -1), this.eval(n.target, scope), v, n);
        const t = n.target;
        if (t.k === 'id') { this.lookup(scope, t.name, t)[t.name] = v; return undefined; }
        const o = this.eval(t.o, scope);
        if (t.k === 'member') {
          if (!o || typeof o !== 'object' || Array.isArray(o)) throw new ScriptError(`cannot set property '${t.name}' on ${typeName(o)}`, t.line, t.col);
          o[t.name] = v; return undefined;
        }
        const idx = this.eval(t.idx, scope);
        if (Array.isArray(o)) { const k = idx < 0 ? o.length + idx : idx; if (k < 0 || k >= o.length) throw new ScriptError(`array index ${idx} out of bounds (length ${o.length})`, t.line, t.col); o[k] = v; }
        else if (o && typeof o === 'object') o[String(idx)] = v;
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
  private binop(op: string, a: any, b: any, n: Node): any {
    switch (op) {
      case '+':
        if (typeof a === 'string' || typeof b === 'string') return String(a) + String(b);
        if (typeof a === 'number' && typeof b === 'number') return a + b;
        if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
        break;
      case '-': if (typeof a === 'number' && typeof b === 'number') return a - b; break;
      case '*': if (typeof a === 'number' && typeof b === 'number') return a * b; break;
      case '/':
        if (typeof a === 'number' && typeof b === 'number') {
          if (b === 0 && Number.isInteger(a) && Number.isInteger(b)) throw new ScriptError('division by zero', n.line, n.col);
          return a / b;
        }
        break;
      case '%': if (typeof a === 'number' && typeof b === 'number') return a % b; break;
      case '<': case '>': case '<=': case '>=':
        if (typeof a === 'number' && typeof b === 'number') return op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
        break;
      case '==': return a === b;
      case '!=': return a !== b;
      // bit operators on integers (Rhai's i64), logical on booleans (both sides evaluated)
      case '&': case '|': case '^': case '<<': case '>>':
        if (typeof a === 'boolean' && typeof b === 'boolean' && op.length === 1) return op === '&' ? a && b : op === '|' ? a || b : a !== b;
        // this subset has one number type: a float that real Rhai holds as an integer (s.res / 3 is integer division
        // there) is taken toward zero, as Rhai's integer division would have left it
        if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
          const x = BigInt(Math.trunc(a)), y = BigInt(Math.trunc(b));
          const r = op === '&' ? x & y : op === '|' ? x | y : op === '^' ? x ^ y : op === '<<' ? x << BigInt.asUintN(6, y) : x >> BigInt.asUintN(6, y);
          return Number(BigInt.asIntN(64, r));
        }
        break;
      case '..': return { __range: true, a, b };
      case '..=': return { __range: true, a, b: b + 1 };
    }
    throw new ScriptError(`operator '${op}' cannot be used on ${typeName(a)} and ${typeName(b)}`, n.line, n.col);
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
        if (Array.isArray(o) && n.name === 'len') return o.length;
        if (!o || typeof o !== 'object') throw new ScriptError(`cannot read property '${n.name}' of ${typeName(o)}`, n.line, n.col);
        if (!(n.name in o)) throw new ScriptError(`property '${n.name}' not found`, n.line, n.col);
        return o[n.name];
      }
      case 'index': {
        const o = this.eval(n.o, scope), idx = this.eval(n.idx, scope);
        if (Array.isArray(o)) { const k = idx < 0 ? o.length + idx : idx; if (typeof k !== 'number' || k < 0 || k >= o.length) throw new ScriptError(`array index ${idx} out of bounds (length ${o.length})`, n.line, n.col); return o[k]; }
        if (o && typeof o === 'object') return o[String(idx)];
        throw new ScriptError(`cannot index ${typeName(o)}`, n.line, n.col);
      }
      case 'un': {
        const v = this.eval(n.e, scope);
        if (n.op === '!') return !this.truthy(v, n.e);
        if (typeof v !== 'number') throw new ScriptError(`operator '${n.op}' cannot be used on ${typeName(v)}`, n.line, n.col);
        return n.op === '-' ? -v : v;
      }
      case 'bin': {
        if (n.op === '&&') return this.truthy(this.eval(n.l, scope), n.l) && this.truthy(this.eval(n.r, scope), n.r);
        if (n.op === '||') return this.truthy(this.eval(n.l, scope), n.l) || this.truthy(this.eval(n.r, scope), n.r);
        return this.binop(n.op, this.eval(n.l, scope), this.eval(n.r, scope), n);
      }
      case 'call': return this.invoke(n.name, n.args.map((a: Node) => this.eval(a, scope)), n);
      case 'if': {
        if (this.truthy(this.eval(n.cond, scope), n.cond)) return this.exec(n.then, scope);
        return n.els ? (n.els.k === 'if' ? this.eval(n.els, scope) : this.exec(n.els, scope)) : undefined;
      }
    }
    throw new ScriptError(`unknown expression ${n.k}`, n.line, n.col);
  }
}

function range(a: number, b: number): number[] { const out: number[] = []; for (let i = a; i < b; i++) out.push(i); return out; }
function typeName(v: any): string {
  if (v === undefined || v === null) return '()';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'object') return v.__range ? 'range' : 'map';
  if (typeof v === 'number') return Number.isInteger(v) ? 'i64' : 'f64';
  if (typeof v === 'boolean') return 'bool';
  return typeof v === 'string' ? 'string' : typeof v;
}
export const rangeOf = (a: number, b: number) => ({ __range: true, a, b });

// What the editor needs to know about the code of an `mcu` part without the engine: which language it is in, which
// pins it declares (with their roles and aliases) and the Arduino / board names of the preset chips.
// Mirror of crates/bs-engine/src/devices/ext/mcu_lang.rs (detect, pin_specs, board_alias) and mcu_syntax.rs (needs_lowering,
// scan_pins). Keep the two in step: ui/tests/mcu-code.test.mjs and crates/bs-engine/tests/mcu_arduino.rs use the same cases.

export type McuRole = 'out' | 'in' | 'analog' | 'dac' | 'pwm' | 'bus';
export interface McuPin { name: string; side: 'l' | 'r'; /** the chip pin it is wired to (`pin VOUT = PA0 analog`) */ phys?: string; role: McuRole; /** 1-based line of the first mention */ line: number; /** extra text of the declaration: pwm frequency, adc bits */ note?: string }

/** Code with comments and strings blanked (newlines kept). `#{` is a Rhai map and stays. */
export function blank(code: string): string {
  let out = '', i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    if (c === '"') {
      out += ' '; i++;
      while (i < n && code[i] !== '"' && code[i] !== '\n') { if (code[i] === '\\') { out += ' '; i++; } out += ' '; i++; }
      if (i < n && code[i] === '"') { out += ' '; i++; }
    } else if ((c === '/' && code[i + 1] === '/') || (c === '#' && code[i + 1] !== '{')) {
      while (i < n && code[i] !== '\n') { out += ' '; i++; }
    } else if (c === '/' && code[i + 1] === '*') {
      out += '  '; i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) { out += code[i] === '\n' ? '\n' : ' '; i++; }
      if (i < n) { out += '  '; i += 2; }
    } else { out += c; i++; }
  }
  return out;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function fnDefs(b: string): string[] {
  const out: string[] = [];
  const re = /(^|[^A-Za-z0-9_])fn\s+([A-Za-z0-9_]+)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(b))) out.push(m[2]);
  return out;
}

function hasMcuMarker(b: string): boolean {
  if (['pinMode(', 'digitalWrite(', 'digitalRead(', 'analogRead(', 'attachInterrupt(', 'Serial.', 'millis(', 'micros(', 'delayMicroseconds(', 'analogWrite(', 'analogReadResolution(', 'delay(', 'duty(', 'toggle(', 'volts('].some(c => b.includes(c))) return true;
  for (const line of b.split('\n')) {
    const t = line.trim();
    const w = t.split(/\s+/).filter(Boolean);
    if (w.length >= 3 && w[0] === 'pin' && IDENT.test(w[1]) && (w[2] === '=' || ['out', 'in', 'analog', 'dac', 'pwm', 'complement'].includes(w[2]))) return true;
    if (w.length >= 3 && w[0] === 'bus' && IDENT.test(w[1]) && ['uart', 'i2c', 'spi', 'can'].includes(w[2])) return true;
    if (t === 'loop' || t === 'setup' || t.startsWith('loop {') || t.startsWith('loop{') || t.startsWith('on(') || t.startsWith('on (') || t.startsWith('setup {') || t.startsWith('setup{') || t.startsWith('setup(') || t.startsWith('void setup') || t.startsWith('void loop') || t.startsWith('every ') || t.startsWith('every(') || t.startsWith('when ') || (w.length >= 2 && w[0] === 'wait' && !t.includes('('))) return true;
  }
  return false;
}

/** The language of an `mcu` part's code: the part's `lang` tag ('mcu' | 'rhai'), else by the code (comments and strings never count). */
export function detectLang(code: string, tag?: unknown): 'mcu' | 'rhai' {
  if (tag === 'rhai') return 'rhai';
  if (tag === 'mcu') return 'mcu';
  const b = blank(code);
  const fns = fnDefs(b);
  if (!fns.length) return 'mcu';
  if (fns.some(f => f === 'step' || f === 'init')) return 'rhai';
  return hasMcuMarker(b) ? 'mcu' : 'rhai';
}

/* ------------------------------------------------------------------ tokens */

interface Tk { k: 'id' | 'num' | 'str' | 'op'; s: string; line: number; col: number }
const OPS2 = ['&&', '||', '==', '!=', '<=', '>=', '<<', '>>', '+=', '-=', '*=', '/=', '++', '--'];

export function lexMcu(code: string): Tk[] | null {
  const out: Tk[] = [];
  let i = 0, line = 1, ls = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i], col = i - ls + 1;
    if (c === '\n') { line++; i++; ls = i; }
    else if (/\s/.test(c)) i++;
    else if (c === '#' || (c === '/' && code[i + 1] === '/')) { while (i < n && code[i] !== '\n') i++; }
    else if (c === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) { if (code[i] === '\n') { line++; ls = i + 1; } i++; }
      i += 2;
    } else if (c === '"') {
      const st = i; i++;
      while (i < n && code[i] !== '"' && code[i] !== '\n') i += code[i] === '\\' ? 2 : 1;
      if (code[i] !== '"') return null;
      i++;
      out.push({ k: 'str', s: code.slice(st, i), line, col });
    } else if (c === "'" && ((code[i + 2] === "'" && code[i + 1] !== '\\' && code[i + 1] !== "'") || (code[i + 1] === '\\' && code[i + 3] === "'"))) {
      // a C character constant: 'A' is 65
      const esc = code[i + 1] === '\\';
      const ch = esc ? ({ n: 10, r: 13, t: 9, '0': 0 } as Record<string, number>)[code[i + 2]] ?? code.charCodeAt(i + 2) : code.charCodeAt(i + 1);
      out.push({ k: 'num', s: String(ch), line, col });
      i += esc ? 4 : 3;
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(code[i + 1] || ''))) {
      const st = i;
      const hex = c === '0' && /[xXbB]/.test(code[i + 1] || '');
      while (i < n) {
        const d = code[i];
        // `50%` is a percentage, `7%3` is 7 modulo 3
        const pct = d === '%' && !/[\p{L}\p{N}_(.]/u.test(code[i + 1] || '');
        if (/[\p{L}\p{N}_.µΩ]/u.test(d) || pct) {
          if (!hex && (d === 'e' || d === 'E') && /[-+]/.test(code[i + 1] || '') && /[0-9]/.test(code[i + 2] || '')) { i += 2; continue; }
          i++;
        } else break;
      }
      out.push({ k: 'num', s: code.slice(st, i), line, col });
    } else if (/[\p{L}_]/u.test(c)) {
      const st = i;
      while (i < n && /[\p{L}\p{N}_]/u.test(code[i])) i++;
      out.push({ k: 'id', s: code.slice(st, i), line, col });
    } else {
      const two = code.slice(i, i + 2);
      if (OPS2.includes(two)) { out.push({ k: 'op', s: two, line, col }); i += 2; }
      else if ('+-*/%()[]{},;:.=<>&|!?~^'.includes(c)) { out.push({ k: 'op', s: c, line, col }); i++; }
      else return null;
    }
  }
  return out;
}

const isOp = (t: Tk | undefined, s: string) => !!t && t.k === 'op' && t.s === s;

/** Does the program use the Arduino-flavoured surface (braces, `;`, `setup`, `digitalWrite(...)`, `fn`...)? */
export function needsLowering(code: string): boolean {
  const toks = lexMcu(code);
  // a program that does not lex but has braces is in the new style (the engine then reports the bad character where it is)
  if (!toks) return /[{}]/.test(blank(code));
  const TYPES = ['let', 'const', 'fn', 'void', 'setup', 'int', 'float', 'double', 'long', 'bool', 'byte', 'var'];
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    const start = k === 0 || toks[k - 1].line < t.line;
    if (t.k === 'op' && ['{', '}', ';', '++', '--', '+=', '-=', '*=', '/=', '&&', '||'].includes(t.s)) return true;
    if (t.k === 'op' && t.s === '!' && toks[k + 1] && !isOp(toks[k + 1], '=')) return true;
    if (t.k === 'id' && start) {
      if (TYPES.includes(t.s) && toks[k + 1]) return true;
      if (isOp(toks[k + 1], '(') && !['if', 'while', 'else', 'repeat', 'print'].includes(t.s)) return true;
      if (isOp(toks[k + 1], '.') && isOp(toks[k + 3], '(')) return true;
    }
    if (t.k === 'id' && ['HIGH', 'LOW', 'digitalRead', 'digitalWrite', 'analogRead', 'millis', 'micros'].includes(t.s)) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ pins */

type Use = 'write' | 'interrupt' | 'read' | 'analog' | 'pwm' | 'dac' | 'modeOut' | 'modeIn' | 'modePullup' | 'modePulldown';
interface Info { name: string; phys?: string; explicit: boolean; role?: McuRole; uses: [Use, number, number][]; line: number; note?: string; freq?: string }
type Decl = { pin: Info } | { bus: { kind: string; pins: string[]; line: number } };

const boardLike = (s: string) => /^[A-Za-z][A-Z0-9_]*$/.test(s) && /^[A-Z]/.test(s) && /[0-9]/.test(s) && s.length <= 10 && s === s.toUpperCase();

const stmtStart = (t: Tk[], k: number) => k === 0 || t[k - 1].line < t[k].line || (t[k - 1].k === 'op' && [';', '{', '}'].includes(t[k - 1].s));
function stmtTokens(t: Tk[], k: number): Tk[] {
  const line = t[k].line; let e = k;
  while (e < t.length && t[e].line === line && !(t[e].k === 'op' && [';', '{', '}'].includes(t[e].s))) e++;
  return t.slice(k, e);
}

function collect(toks: Tk[]): Decl[] {
  const decls: Decl[] = [];
  const assigned = new Set<string>();
  for (let k = 0; k < toks.length; k++) {
    if (toks[k].k === 'id' && isOp(toks[k + 1], '=') && !isOp(toks[k + 2], '=') && !(k > 0 && isOp(toks[k - 1], '.'))) {
      const st = stmtStart(toks, k) || (k > 0 && toks[k - 1].k === 'id' && stmtStart(toks, k - 1)) || (k > 1 && toks[k - 1].k === 'id' && toks[k - 2].k === 'id' && stmtStart(toks, k - 2));
      const constPin = k > 0 && toks[k - 1].s === 'const' && toks[k + 2]?.k === 'id' && boardLike(toks[k + 2].s);
      if (st && !constPin) assigned.add(toks[k].s);
    }
  }
  const find = (name: string, line: number): Info => {
    for (const d of decls) if ('pin' in d && d.pin.name === name) return d.pin;
    const p: Info = { name, explicit: false, uses: [], line };
    decls.push({ pin: p });
    return p;
  };
  let k = 0;
  while (k < toks.length) {
    const t = toks[k];
    if (t.k !== 'id') { k++; continue; }
    const start = stmtStart(toks, k);
    if (start && t.s === 'pin' && toks[k + 1]?.k === 'id' && toks[k + 2] && stmtTokens(toks, k).length >= 3) {
      const st = stmtTokens(toks, k);
      const kindAt = isOp(st[2], '=') ? 4 : 2;
      const kind = st[kindAt]?.s ?? '';
      if (['out', 'in', 'analog', 'dac', 'pwm', 'complement'].includes(kind)) {
        const p = find(st[1].s, st[1].line);
        p.explicit = true;
        p.phys = kindAt === 4 ? st[3]?.s : undefined;
        p.role = kind === 'out' || kind === 'complement' ? 'out' : (kind as McuRole);
        const rest = st.slice(kindAt + 1).map(x => x.s).join(' ');
        if (rest) p.note = rest;
      }
      k += st.length; continue;
    }
    if (start && t.s === 'bus' && toks[k + 1]?.k === 'id' && toks[k + 2] && ['uart', 'i2c', 'spi', 'can'].includes(toks[k + 2].s) && stmtTokens(toks, k).length >= 3) {
      const st = stmtTokens(toks, k);
      const kind = st[2].s;
      const n = kind === 'spi' ? 4 : 2;
      const pins: string[] = [];
      for (const x of st.slice(3, 3 + n)) { if (x.k !== 'id') break; pins.push(x.s); }
      decls.push({ bus: { kind, pins, line: t.line } });
      k += st.length; continue;
    }
    if (start && t.s === 'const') {
      const st = stmtTokens(toks, k);
      const e = st.findIndex(x => isOp(x, '='));
      if (e >= 2 && st.length === e + 2 && st[e + 1].k === 'id' && boardLike(st[e + 1].s) && !assigned.has(st[e + 1].s) && st[e - 1].k === 'id') {
        find(st[e - 1].s, st[e - 1].line).phys = st[e + 1].s;
      }
      k += Math.max(st.length, 1); continue;
    }
    if (isOp(toks[k + 1], '(') && !(k > 0 && isOp(toks[k - 1], '.'))) {
      const f = t.s;
      const U: Record<string, Use> = { digitalWrite: 'write', toggle: 'write', digitalRead: 'read', attachInterrupt: 'interrupt', on: 'interrupt', analogRead: 'analog', volts: 'analog', pwm: 'pwm', analogWrite: 'pwm', duty: 'pwm', dac: 'dac', pinMode: 'modeOut' };
      let u = U[f];
      const a = toks[k + 2];
      if (u && a && a.k === 'id' && a.s !== 'HIGH' && a.s !== 'LOW' && (isOp(toks[k + 3], ',') || isOp(toks[k + 3], ')'))) {
        if (f === 'pinMode') {
          const m = toks[k + 4]?.s ?? '';
          u = m === 'OUTPUT' ? 'modeOut' : m === 'INPUT_PULLUP' ? 'modePullup' : m === 'INPUT_PULLDOWN' ? 'modePulldown' : 'modeIn';
        }
        const p = find(a.s, a.line);
        p.uses.push([u, a.line, a.col]);
        if (f === 'pwm' && !p.freq && toks[k + 3] && isOp(toks[k + 3], ',') && toks[k + 4]?.k === 'num' && isOp(toks[k + 5], ',')) p.freq = toks[k + 4].s;
      }
    }
    k++;
  }
  return decls;
}

function resolve(decls: Decl[]): void {
  for (const d of decls) {
    if (!('pin' in d) || d.pin.explicit) continue;
    const p = d.pin;
    const strong = (u: Use) => ['write', 'interrupt', 'analog', 'pwm', 'dac'].includes(u);
    const roleOf = (u: Use): McuRole => u === 'write' || u === 'modeOut' ? 'out' : u === 'analog' ? 'analog' : u === 'pwm' ? 'pwm' : u === 'dac' ? 'dac' : 'in';
    const fs = p.uses.find(u => strong(u[0]));
    const weak = p.uses.find(u => ['modeOut', 'modeIn', 'modePullup', 'modePulldown'].includes(u[0]));
    p.role = fs ? roleOf(fs[0]) : weak ? roleOf(weak[0]) : 'in';
    if (p.role === 'pwm' && p.freq) p.note = 'pwm ' + p.freq;
  }
}

/** The pins a program declares or uses, in order of first appearance (tolerant: never throws). */
export function mcuSpecs(code: string): McuPin[] {
  const out: McuPin[] = [];
  const push = (name: string, side: 'l' | 'r', role: McuRole, line: number, phys?: string, note?: string) => {
    if (name === 'VDD' || name === 'GND' || out.some(x => x.name === name)) return;
    out.push({ name, side, role, line, phys, note });
  };
  if (needsLowering(code)) {
    const toks = lexMcu(code);
    if (!toks) return [];
    const decls = collect(toks);
    resolve(decls);
    for (const d of decls) {
      if ('pin' in d) push(d.pin.name, d.pin.role === 'in' || d.pin.role === 'analog' ? 'l' : 'r', d.pin.role ?? 'in', d.pin.line, d.pin.phys, d.pin.note);
      else {
        const sides = d.bus.kind === 'uart' || d.bus.kind === 'can' ? ['r', 'l'] : d.bus.kind === 'i2c' ? ['r', 'r'] : ['r', 'r', 'l', 'r'];
        d.bus.pins.forEach((n, i) => push(n, sides[i] as 'l' | 'r', 'bus', d.bus.line));
      }
    }
    return out;
  }
  const BUS: Record<string, ('l' | 'r')[]> = { uart: ['r', 'l'], i2c: ['r', 'r'], spi: ['r', 'r', 'l', 'r'], can: ['r', 'l'] };
  const lines = code.split('\n');
  lines.forEach((raw, ln) => {
    let line = raw, q = false;
    for (let k = 0; k < raw.length; k++) {
      const c = raw[k];
      if (c === '"') q = !q; else if (c === '\\' && q) k++;
      else if (!q && (c === '#' || (c === '/' && raw[k + 1] === '/'))) { line = raw.slice(0, k); break; }
    }
    const t = line.trim().split(/\s+/);
    if (t.length < 3) return;
    if (t[0] === 'pin' && IDENT.test(t[1])) {
      const eq = t[2] === '=' && t.length >= 5;
      const kind = eq ? t[4] : t[2];
      const role: McuRole = kind === 'in' ? 'in' : kind === 'analog' ? 'analog' : kind === 'dac' ? 'dac' : kind === 'pwm' ? 'pwm' : 'out';
      push(t[1], role === 'in' || role === 'analog' ? 'l' : 'r', role, ln + 1, eq ? t[3] : undefined, t.slice(eq ? 5 : 3).join(' ') || undefined);
    } else if (t[0] === 'bus' && BUS[t[2]]) {
      BUS[t[2]].forEach((s, i) => { if (IDENT.test(t[3 + i] || '')) push(t[3 + i], s, 'bus', ln + 1); });
    }
  });
  return out;
}

/** Arduino and board names of the preset chips (mirror of `board_alias` in mcu_lang.rs). */
export function boardAlias(variant: string, name: string): string | undefined {
  const num = (p: string) => (name.startsWith(p) && /^\d+$/.test(name.slice(p.length)) ? Number(name.slice(p.length)) : undefined);
  if (variant === 'atmega328p_tqfp32') {
    if (name === 'LED_BUILTIN') return 'PB5';
    const d = num('D'); if (d !== undefined) return d <= 7 ? 'PD' + d : d <= 13 ? 'PB' + (d - 8) : undefined;
    const a = num('A'); if (a !== undefined) return a <= 5 ? 'PC' + a : a === 6 ? 'ADC6' : a === 7 ? 'ADC7' : undefined;
  } else if (variant === 'attiny85_dip8') {
    return ({ D0: 'PB0', D1: 'PB1', LED_BUILTIN: 'PB1', D2: 'PB2', A1: 'PB2', D3: 'PB3', A3: 'PB3', D4: 'PB4', A2: 'PB4', D5: 'PB5', A0: 'PB5' } as Record<string, string>)[name];
  } else if (variant === 'stm32f103c8_lqfp48') {
    if (name === 'LED_BUILTIN') return 'PC13';
    const a = num('A'); if (a !== undefined) return a <= 7 ? 'PA' + a : a <= 9 ? 'PB' + (a - 8) : undefined;
  }
  return undefined;
}

/** Names of a preset chip that the program uses: chip pin -> the pins of the program wired to it. */
export function presetBindings(variant: string, chipPins: string[], specs: McuPin[]): Map<string, McuPin> {
  const m = new Map<string, McuPin>();
  for (const s of specs) {
    const by = (n: string) => chipPins.includes(n) ? n : boardAlias(variant, n);
    const chip = s.phys ? (by(s.phys) ?? by(s.name)) : by(s.name);
    if (chip && chipPins.includes(chip) && !m.has(chip)) m.set(chip, s);
  }
  return m;
}

/** Candidate words for autocomplete and "did you mean": the language keywords and Arduino names. */
export function didYouMean(name: string, cands: string[]): string | undefined {
  const dist = (a: string, b: string) => {
    const m: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 0; j <= b.length; j++) m[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      m[i][j] = Math.min(m[i - 1][j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0), m[i - 1][j] + 1, m[i][j - 1] + 1);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) m[i][j] = Math.min(m[i][j], m[i - 2][j - 2] + 1);
    }
    return m[a.length][b.length];
  };
  const lim = Math.min(2, Math.max(1, Math.floor(name.length / 3)));
  let best: [number, string] | undefined;
  for (const c of cands) {
    if (c === name) continue;
    const d = dist(name.toLowerCase(), c.toLowerCase());
    if (d <= lim && (!best || d < best[0])) best = [d, c];
  }
  return best?.[1];
}

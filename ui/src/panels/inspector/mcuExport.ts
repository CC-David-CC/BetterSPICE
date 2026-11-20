// Export of an `mcu` program as firmware source: an Arduino sketch (.ino) or an STM32 HAL main.c skeleton, with the same pin names
// as in the schematic, so the same logic can be flashed. Works on programs in the Arduino style (braces, setup / loop, every, on, fn).
// A program in the line style (`LED on`, `wait 10ms`, `end`) is refused with a sentence that says so: it has no braces to carry over.
// The sketch is a starting point: PWM frequency, ADC and timer setup are the board's (Arduino) or left as marked TODO lines (HAL).
import { lexMcu, mcuSpecs, needsLowering, boardAlias, blank, type McuPin } from '@/editor/symbols/mcu-code';

type Tk = NonNullable<ReturnType<typeof lexMcu>>[number];
export type ExportKind = 'arduino' | 'stm32';

const UNIT = /^([0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)([pnuµmkKMG]?)(s|Hz|hz|V|v|A|%|ohm|Ω|bits?)?$/;
const MULT: Record<string, number> = { '': 1, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };

/** A number with a unit as a plain number in SI units (10ms -> 0.01, 25kHz -> 25000, 50% -> 0.5). */
export function plainNumber(s: string): string {
  const m = UNIT.exec(s);
  if (!m) return s;
  if (m[3] === '%') return String(parseFloat(m[1]) / 100);
  if (!m[3]) return m[2] ? String(parseFloat(m[1]) * MULT[m[2]]) : s;
  if (/^bits?$/.test(m[3])) return m[1];
  return String(+(parseFloat(m[1]) * MULT[m[2]]).toPrecision(12));
}

/** Milliseconds of a delay value: 500 is 500 ms, 5ms is 5, 1s is 1000. */
function delayMs(s: string): string | null {
  const m = UNIT.exec(s);
  if (!m) return null;
  if (!m[3] && !m[2]) return m[1];
  if (m[3] === 's' || m[3] === undefined) return String(+(parseFloat(m[1]) * MULT[m[2]] * 1000).toPrecision(12));
  return null;
}

interface Pin { spec: McuPin; id: string; port?: string; num?: string; arduino: string }

/** PA5 -> GPIOA / GPIO_PIN_5 */
const hal = (p: string | undefined) => { const m = /^P([A-K])(\d+)$/.exec(p ?? ''); return m ? { port: 'GPIO' + m[1], num: 'GPIO_PIN_' + m[2] } : null; };

/** Arduino pin number or A-name of a chip pin (the reverse of the board names of the ATmega328P, the Uno). */
function arduinoPin(chip: string | undefined, name: string): string {
  for (const n of [...Array.from({ length: 14 }, (_, k) => 'D' + k), ...Array.from({ length: 8 }, (_, k) => 'A' + k)]) {
    if (chip && boardAlias('atmega328p_tqfp32', n) === chip) return n.startsWith('D') ? n.slice(1) : n;
  }
  const d = /^D(\d+)$/.exec(name); if (d) return d[1];
  return /^A\d+$/.test(name) ? name : '/* TODO: the board pin of ' + (chip ?? name) + ' */ 0';
}

interface Ctx { kind: ExportKind; pins: Map<string, Pin>; dt?: string; vref: string; /** the full-scale count of an analog pin: 2^bits - 1 */ adcMax: (pin: string) => string }

const isStart = (t: Tk[], k: number) => k === 0 || t[k - 1].line < t[k].line || (t[k - 1].k === 'op' && [';', '{', '}'].includes(t[k - 1].s));
const close = (t: Tk[], open: number) => { let d = 0; for (let k = open; k < t.length; k++) { if (t[k].s === '(' && t[k].k === 'op') d++; else if (t[k].s === ')' && t[k].k === 'op') { d--; if (!d) return k; } } return t.length - 1; };
const splitArgs = (t: Tk[]): Tk[][] => { const out: Tk[][] = []; let cur: Tk[] = [], d = 0; for (const x of t) { if (x.k === 'op' && (x.s === '(' || x.s === '[')) d++; if (x.k === 'op' && (x.s === ')' || x.s === ']')) d--; if (d === 0 && x.k === 'op' && x.s === ',') { out.push(cur); cur = []; } else cur.push(x); } if (cur.length || out.length) out.push(cur); return out; };

const TYPE_WORDS = ['let', 'var', 'float', 'double', 'bool', 'boolean', 'signed', 'int', 'long', 'byte', 'short', 'char', 'unsigned', 'uint8_t', 'uint16_t', 'uint32_t', 'int8_t', 'int16_t', 'int32_t'];
const PIN_FNS = ['attachInterrupt', 'volts', 'analogRead', 'digitalRead', 'digitalWrite', 'toggle', 'duty', 'analogWrite', 'pwm', 'dac'];

/** `a % b` on floats: fmodf(a, b). The operands are a name, a number or a bracket group (with a call in front). */
function fixMod(t: Tk[]): Tk[] {
  const out = t.slice();
  for (let k = 1; k < out.length - 1; k++) {
    if (!(out[k].k === 'op' && out[k].s === '%')) continue;
    let ls = k - 1;
    if (out[ls].k === 'op' && out[ls].s === ')') {
      let d = 0;
      for (; ls >= 0; ls--) { if (out[ls].s === ')' && out[ls].k === 'op') d++; else if (out[ls].s === '(' && out[ls].k === 'op') { d--; if (!d) break; } }
      if (ls > 0 && out[ls - 1].k === 'id') ls--;
    }
    let re = k + 1;
    if (out[re].k === 'op' && out[re].s === '(') re = close(out, re);
    else if (out[re].k === 'id' && out[re + 1]?.k === 'op' && out[re + 1].s === '(') re = close(out, re + 1);
    const at = out[k], mk = (s: string, kind: 'id' | 'op'): Tk => ({ k: kind, s, line: at.line, col: at.col });
    const left = out.slice(ls, k), right = out.slice(k + 1, re + 1);
    out.splice(ls, re + 1 - ls, mk('fmodf', 'id'), mk('(', 'op'), ...left, mk(',', 'op'), ...right, mk(')', 'op'));
    k = ls;
  }
  return out;
}

/** The statements get their semicolons (the source has none): every line that does not end a block, a list or an unfinished expression. */
function semis(text: string): string {
  return text.split('\n').map(l => {
    const tr = l.trimEnd();
    // a trailing /* note */ is not the end of the statement: `x++` and `pwm(...) /* note */` still need their `;`
    const note = /\s*\/\*(?:(?!\*\/).)*\*\/$/.exec(tr);
    const code = note && note.index > 0 ? tr.slice(0, note.index) : tr, b = code.trim();
    const tail = tr.slice(code.length);
    // a line that goes on: an operator at its end, but not `++` / `--`
    const open = /(&&|\|\||[-+*/=<>!?:])$/.test(b) && !/(\+\+|--)$/.test(b);
    if (!b || /[;{},(]$/.test(b) || open || b.startsWith('//') || b.startsWith('/*') || b.startsWith('#') || b === 'else') return tr;
    // an if / while header on its own line: its brackets close at the end of the line
    if (/^(?:else\s+)?(if|while|for)\b/.test(b)) {
      const o = b.indexOf('(');
      let d = 0, e = -1;
      for (let i = o; i < b.length; i++) { if (b[i] === '(') d++; else if (b[i] === ')') { d--; if (!d) { e = i; break; } } }
      if (e === b.length - 1) return tr;
    }
    return code + ';' + tail;
  }).join('\n');
}

/** Rewrite a run of tokens into C text. */
function rw(t0: Tk[], c: Ctx): string {
  return semis(rw1(fixMod(t0), c));
}

function rw1(t: Tk[], c: Ctx): string {
  let out = '', line = t.length ? t[0].line : 0;
  const put = (s: string, at: Tk) => { if (s === '}' && at.line === line && /[^;{}\s]\s*$/.test(out)) out += ';'; if (at.line !== line) { out += '\n'; line = at.line; } else if (out && !/[\s(]$/.test(out) && !/^[,;).]/.test(s) && !out.endsWith('.')) out += ' '; out += s; };
  let declWord = false;
  for (let k = 0; k < t.length; k++) {
    const x = t[k];
    if (x.k === 'num') { put(plainNumber(x.s), x); continue; }
    if (x.k !== 'id') { put(x.s, x); continue; }
    const prev = t[k - 1];
    const after = (prev && prev.k === 'op' && prev.s === '.');
    // declarations: the variable is a global of the program, so only the assignment stays
    // (the words of a declaration, one or several: `int x`, `unsigned long x`)
    if ((isStart(t, k) || declWord) && TYPE_WORDS.includes(x.s) && t[k + 1]?.k === 'id') { declWord = true; continue; }
    declWord = false;
    if (x.s === 'dt' && c.dt) { put(c.dt, x); continue; }
    if (x.s === 'Serial' && t[k + 1]?.s === '.' && t[k + 3]?.s === '(') {
      const m = t[k + 2].s, e = close(t, k + 3), args = splitArgs(t.slice(k + 4, e));
      if (m === 'begin' || m === 'flush' || m === 'end') { k = e; if (t[k + 1]?.s === ';') k++; continue; }
      // Serial.print leaves the line open, Serial.println ends it
      const nl = m === 'println';
      const parts = args.map(a => (a.length === 1 && a[0].k === 'str' ? a[0].s : rw1(a, c)));
      if (c.kind === 'arduino') put(parts.map((p, i) => `Serial.print(${p});${i < parts.length - 1 ? ' Serial.print(\' \');' : ''}`).join(' ') + (nl ? (parts.length ? ' ' : '') + 'Serial.println();' : ''), x);
      else put(`printf(${JSON.stringify(parts.map(p => (p.startsWith('"') ? '%s' : '%g')).join(' ') + (nl ? '\n' : ''))}${parts.map(p => ', ' + (p.startsWith('"') ? p : `(double)(${p})`)).join('')});`, x);
      k = e; if (t[k + 1]?.s === ';') k++; continue;
    }
    const call = t[k + 1]?.k === 'op' && t[k + 1].s === '(' && !after;
    if (call) {
      const e = close(t, k + 1), rawArgs = splitArgs(t.slice(k + 2, e));
      // the pin of a pin function is its name as written, the other arguments are expressions
      const args = rawArgs.map((a, i) => (i === 0 && PIN_FNS.includes(x.s) && a.length === 1 && a[0].k === 'id' ? a[0].s : rw1(a, c)));
      let r: string | null = null;
      switch (x.s) {
        case 'pinMode': case 'analogReadResolution': r = ''; break;
        case 'attachInterrupt': r = c.kind === 'arduino' ? `attachInterrupt(digitalPinToInterrupt(${args[0]}), ${args[1]}, ${args[2] ?? 'FALLING'})${args[3] ? ' /* debounce ' + args[3] + ': not applied, add a millis() test in the handler */' : ''}` : `/* TODO: enable the EXTI line of ${args[0]} (${args[2] ?? 'FALLING'}) in CubeMX and call ${args[1]}() from HAL_GPIO_EXTI_Callback */`; break;
        case 'volts': r = c.kind === 'arduino' ? `(analogRead(${args[0]}) * ${c.vref} / ${c.adcMax(args[0])})` : `(read_adc(${args[0]}) * ${c.vref} / ${c.adcMax(args[0])})`; break;
        case 'analogRead': r = c.kind === 'arduino' ? `analogRead(${args[0]})` : `read_adc(${args[0]})`; break;
        case 'digitalRead': r = c.kind === 'arduino' ? `digitalRead(${args[0]})` : `HAL_GPIO_ReadPin(${args[0]}_PORT, ${args[0]}_PIN)`; break;
        case 'digitalWrite': r = c.kind === 'arduino' ? `digitalWrite(${args[0]}, ${args[1]})` : `HAL_GPIO_WritePin(${args[0]}_PORT, ${args[0]}_PIN, (${args[1]}) ? GPIO_PIN_SET : GPIO_PIN_RESET)`; break;
        case 'toggle': r = c.kind === 'arduino' ? `digitalWrite(${args[0]}, !digitalRead(${args[0]}))` : `HAL_GPIO_TogglePin(${args[0]}_PORT, ${args[0]}_PIN)`; break;
        case 'duty': r = args.length === 1 ? `duty_${args[0]}` : c.kind === 'arduino' ? `(duty_${args[0]} = (${args[1]}), analogWrite(${args[0]}, duty_${args[0]} * 255))` : `(duty_${args[0]} = (${args[1]}), set_pwm_duty(${args[0]}, duty_${args[0]}))`; break;
        case 'analogWrite': r = c.kind === 'arduino' ? `analogWrite(${args[0]}, ${args[1]})` : `set_pwm_duty(${args[0]}, (${args[1]}) / 255.0f)`; break;
        case 'pwm': r = c.kind === 'arduino' ? `(duty_${args[0]} = (${args[2]}), analogWrite(${args[0]}, duty_${args[0]} * 255)) /* Arduino fixes the PWM frequency per pin: ${args[1]} Hz was simulated */` : `(duty_${args[0]} = (${args[2]}), set_pwm_duty(${args[0]}, duty_${args[0]}))`; break;
        case 'dac': r = `/* TODO: dac(${args.join(', ')}) needs a DAC peripheral */ 0`; break;
        case 'delay': { const ms = t.slice(k + 2, e).length === 1 ? delayMs(t[k + 2].s) : null; const v = ms ?? `(${args[0]})`; r = c.kind === 'arduino' ? `delay(${v})` : `HAL_Delay(${v})`; break; }
        case 'delayMicroseconds': r = c.kind === 'arduino' ? `delayMicroseconds(${args[0]})` : `delay_us(${args[0]})`; break;
        case 'millis': r = c.kind === 'arduino' ? 'millis()' : 'HAL_GetTick()'; break;
        case 'micros': r = c.kind === 'arduino' ? 'micros()' : 'micros()'; break;
        case 'clamp': case 'constrain': r = `fclamp(${args.join(', ')})`; break;
        case 'map': r = `fmap(${args.join(', ')})`; break;
        case 'round': r = c.kind === 'arduino' ? `round(${args[0]})` : `roundf(${args[0]})`; break;
        case 'floor': r = c.kind === 'arduino' ? `floor(${args[0]})` : `floorf(${args[0]})`; break;
        case 'repeat': r = `for (int rep_${x.line}_${x.col} = 0; rep_${x.line}_${x.col} < (${args[0]}); rep_${x.line}_${x.col}++)`; break;
        case 'abs': r = c.kind === 'arduino' ? `fabs(${args[0]})` : `fabsf(${args[0]})`; break;
        case 'min': r = c.kind === 'arduino' ? `fmin(${args.join(', ')})` : `fminf(${args.join(', ')})`; break;
        case 'max': r = c.kind === 'arduino' ? `fmax(${args.join(', ')})` : `fmaxf(${args.join(', ')})`; break;
        default: r = null;
      }
      if (r !== null) { put(r, x); k = e; if (r === '' && t[k + 1]?.s === ';') k++; continue; }
    }
    // a pin by its bare name in an expression: its reading
    const p = c.pins.get(x.s);
    if (p && !after && !(t[k + 1]?.k === 'op' && t[k + 1].s === '(')) {
      const role = p.spec.role;
      if (isStart(t, k) && t[k + 1]?.k === 'op' && t[k + 1].s === '=') {
        const e = t.findIndex((y, j) => j > k && ((y.k === 'op' && y.s === ';') || y.line !== x.line));
        const rhs = rw1(t.slice(k + 2, e < 0 ? t.length : e), c);
        put(role === 'pwm' ? (c.kind === 'arduino' ? `analogWrite(${x.s}, (${rhs}) * 255);` : `set_pwm_duty(${x.s}, ${rhs});`) : c.kind === 'arduino' ? `digitalWrite(${x.s}, ${rhs});` : `HAL_GPIO_WritePin(${x.s}_PORT, ${x.s}_PIN, (${rhs}) ? GPIO_PIN_SET : GPIO_PIN_RESET);`, x);
        k = e < 0 ? t.length : t[e].s === ';' ? e : e - 1; continue;
      }
      put(role === 'analog' ? (c.kind === 'arduino' ? `(analogRead(${x.s}) * ${c.vref} / ${c.adcMax(x.s)})` : `(read_adc(${x.s}) * ${c.vref} / ${c.adcMax(x.s)})`) : role === 'pwm' ? `duty_${x.s}` : c.kind === 'arduino' ? `digitalRead(${x.s})` : `HAL_GPIO_ReadPin(${x.s}_PORT, ${x.s}_PIN)`, x);
      continue;
    }
    put(x.s, x);
  }
  return out;
}

/** Variables the program declares with let / int / float ..., all global in the language. */
const INT_TYPES = ['int', 'long', 'byte', 'short', 'char', 'unsigned', 'uint8_t', 'uint16_t', 'uint32_t', 'int8_t', 'int16_t', 'int32_t'];
function globals(t: Tk[], pins: Map<string, Pin>): { name: string; int: boolean; unsigned: boolean }[] {
  const names: { name: string; int: boolean; unsigned: boolean }[] = [];
  for (let k = 0; k < t.length; k++) {
    if (t[k].k === 'id' && TYPE_WORDS.includes(t[k].s) && t[k + 1]?.k === 'id' && isStart(t, k)) {
      let d = 0;
      let lead = k;
      while (TYPE_WORDS.includes(t[lead + 1]?.s) && t[lead + 2]?.k === 'id' && lead < k + 3) lead++;
      const words = t.slice(k, lead + 1).map(w => w.s);
      const isInt = words.some(w => INT_TYPES.includes(w)) && !words.some(w => w === 'float' || w === 'double');
      const unsigned = words.some(w => w === 'unsigned' || /^uint/.test(w));
      for (let j = lead + 1; j < t.length && t[j].line === t[k].line; j++) {
        if (t[j].k === 'op' && (t[j].s === '(' || t[j].s === '[')) d++; else if (t[j].k === 'op' && (t[j].s === ')' || t[j].s === ']')) d--;
        if (d === 0 && t[j].k === 'id' && (j === lead + 1 || (t[j - 1].k === 'op' && t[j - 1].s === ',')) && !pins.has(t[j].s) && !names.some(n => n.name === t[j].s)) names.push({ name: t[j].s, int: isInt, unsigned });
      }
    }
  }
  return names;
}

interface Block { head: Tk[]; body: Tk[] }

/** Split the top level into blocks (head { body }) and plain statements. */
function items(t: Tk[]): { blocks: Block[]; plain: Tk[][] } {
  const blocks: Block[] = [], plain: Tk[][] = [];
  let k = 0;
  while (k < t.length) {
    const st: Tk[] = [];
    let d = 0;
    while (k < t.length) {
      const x = t[k];
      if (x.k === 'op' && (x.s === '(' || x.s === '[')) d++;
      if (x.k === 'op' && (x.s === ')' || x.s === ']')) d--;
      if (d <= 0 && x.k === 'op' && x.s === ';') { k++; break; }
      if (d <= 0 && x.k === 'op' && x.s === '{') break;
      if (d <= 0 && st.length && x.line > st[st.length - 1].line && !(t[k]?.k === 'op' && t[k].s === '{') && !(st[st.length - 1].k === 'op' && [',', '+', '-', '*', '/', '(', '=', '&&', '||'].includes(st[st.length - 1].s))) {
        // Allman brace on the next line belongs to this statement
        if (!(t[k].k === 'op' && t[k].s === '{')) break;
      }
      st.push(x); k++;
    }
    if (k < t.length && t[k].k === 'op' && t[k].s === '{') {
      let depth = 0; const b = k;
      for (; k < t.length; k++) { if (t[k].k === 'op' && t[k].s === '{') depth++; else if (t[k].k === 'op' && t[k].s === '}') { depth--; if (!depth) break; } }
      blocks.push({ head: st, body: t.slice(b + 1, k) }); k++;
    } else if (st.length) plain.push(st);
  }
  return { blocks, plain };
}

/** Lines trimmed and indented by their brace depth, `n` spaces to start with. */
const indent = (s: string, n = 2) => {
  let depth = 0;
  return s.split('\n').map(l => {
    const b = l.trim();
    if (!b) return '';
    const opens = (b.match(/\{/g) ?? []).length, closes = (b.match(/\}/g) ?? []).length;
    if (b.startsWith('}')) depth = Math.max(0, depth - 1);
    const out = ' '.repeat(n + 2 * depth) + b;
    depth = Math.max(0, depth + opens - closes + (b.startsWith('}') ? 1 : 0));
    return out;
  }).join('\n');
};

/** The firmware source for the program, or an error sentence. */
export function exportFirmware(code: string, kind: ExportKind, opts: { variant?: string; vdd?: number; title?: string } = {}): { ok: true; text: string; file: string } | { ok: false; error: string } {
  if (!needsLowering(code)) return { ok: false, error: 'Export needs a program in the Arduino style (braces, setup and loop). A program in the line style has no braces to carry over: start from the Arduino-style template.' };
  const toks = lexMcu(code);
  if (!toks) return { ok: false, error: 'The program has a character the language does not know, so it cannot be exported.' };
  const specs = mcuSpecs(code);
  const vdd = opts.vdd ?? 3.3;
  const pins = new Map<string, Pin>();
  for (const s of specs) {
    const chip = s.phys ?? s.name;
    const h = hal(chip) ?? hal(boardAlias(opts.variant ?? '', chip));
    pins.set(s.name, { spec: s, id: s.name, port: h?.port, num: h?.num, arduino: arduinoPin(chip, s.name) });
  }
  // ADC counts as the simulation reads them: the bits of the pin, else analogReadResolution(N), else 12
  const strip = blank(code);
  const globalBits = /analogReadResolution\s*\(\s*(\d+)\s*\)/.exec(strip)?.[1];
  const bitsOf = (name: string): number => { const m = /(\d+)\s*bits?|bits?\s*(\d+)/.exec(pins.get(name)?.spec.note ?? ''); return Number(m?.[1] ?? m?.[2] ?? globalBits ?? 12); };
  const c: Ctx = { kind, pins, vref: String(vdd), adcMax: n => `${2 ** bitsOf(n) - 1}.0` };
  const { blocks, plain } = items(toks);
  // `const int ledPin = 13;` is the Arduino pin number of ledPin
  for (const st of plain) {
    if (st[0]?.s !== 'const') continue;
    const eq = st.findIndex(x => x.s === '=' && x.k === 'op');
    const p = eq > 0 ? pins.get(st[eq - 1].s) : undefined;
    if (p && st.length === eq + 2 && st[eq + 1].k === 'num' && /^\d+$/.test(st[eq + 1].s) && p.arduino.includes('TODO')) p.arduino = st[eq + 1].s;
  }
  const names = globals(toks, pins);
  const fns = blocks.filter(b => (b.head[0]?.s === 'fn' || b.head[0]?.s === 'void' || ['int', 'float', 'double', 'long', 'bool'].includes(b.head[0]?.s)) && b.head.some(x => x.s === '(') && !['setup', 'loop'].includes(b.head[1]?.s));
  const named = (b: Block, w: string) => b.head[0]?.s === w || (b.head[0]?.s === 'void' && b.head[1]?.s === w);
  const setup = blocks.filter(b => named(b, 'setup')), loop = blocks.filter(b => named(b, 'loop'));
  const everys = blocks.filter(b => b.head[0]?.s === 'every'), ons = blocks.filter(b => b.head[0]?.s === 'on');
  const L: string[] = [];
  const cw = kind === 'arduino' ? '//' : '//';
  L.push(`${cw} ${opts.title ?? 'Program'}: exported from BetterSPICE. The pin names are the ones in the schematic.`);
  if (kind === 'stm32') L.push('#include "main.h"', '#include <math.h>', '#include <stdio.h>', '#include <stdint.h>', '', '#define HIGH 1', '#define LOW 0');
  L.push('');
  // pins
  let pinIndex = 0;
  for (const p of pins.values()) {
    if (kind === 'arduino') L.push(`#define ${p.id} ${p.arduino}${p.spec.phys ? `  // wired to ${p.spec.phys} in the circuit` : ''}`);
    else L.push(p.port ? `#define ${p.id}_PORT ${p.port}\n#define ${p.id}_PIN ${p.num}` : `#define ${p.id}_PORT NULL  /* TODO: the GPIO port of ${p.id} */\n#define ${p.id}_PIN 0`, `#define ${p.id} ${pinIndex++}  /* the pin as an argument of read_adc and set_pwm_duty */`);
  }
  L.push('', `static const float VREF = ${vdd};`, '');
  for (const p of pins.values()) if (p.spec.role === 'pwm') L.push(`static float duty_${p.id} = 0;`);
  for (const n of names) L.push(n.int ? `static ${n.unsigned ? 'uint32_t' : 'int32_t'} ${n.name} = 0;` : `static float ${n.name} = 0;`);
  L.push('static inline float fclamp(float x, float lo, float hi) { return x < lo ? lo : x > hi ? hi : x; }');
  L.push('static inline float fmap(float x, float a, float b, float c2, float d) { return b == a ? c2 : c2 + (x - a) * (d - c2) / (b - a); }');
  if (kind === 'stm32') L.push('extern ADC_HandleTypeDef hadc1;', 'extern TIM_HandleTypeDef htim1;', 'static float read_adc(int channel) { /* TODO: select the ADC channel of the pin, start and poll hadc1 */ (void)channel; return 0; }',
    'static void set_pwm_duty(int pin, float duty) { /* TODO: __HAL_TIM_SET_COMPARE(&htim1, TIM_CHANNEL_x, duty * (htim1.Init.Period + 1)) for the timer channel of the pin */ (void)pin; (void)duty; }',
    'static uint32_t micros(void) { return HAL_GetTick() * 1000u; /* TODO: use a timer counter for microseconds */ }', 'static void delay_us(uint32_t us) { /* TODO */ (void)us; }');
  L.push('');
  // constants and other plain statements at the top level
  const consts: string[] = [];
  for (const st of plain) {
    const w = st[0]?.s;
    if (['pin', 'bus'].includes(w)) continue;
    if (w === 'const') {
      const eq = st.findIndex(x => x.s === '=' && x.k === 'op');
      if (eq > 0 && st[eq - 1].k === 'id' && !pins.has(st[eq - 1].s)) consts.push(`static const float ${st[eq - 1].s} = ${rw(st.slice(eq + 1), c)}`);
      continue;
    }
    // every other statement at the top level (a declaration, `n = 0`, `attachInterrupt(...)`, `pwm(...)`) runs once at start
    const text = rw(st, c).trim();
    if (text) consts.push('/* in setup: */ ' + text);
  }
  const initTop = consts.filter(x => x.startsWith('/* in setup: */')).map(x => x.slice(15).trim());
  L.push(...consts.filter(x => !x.startsWith('/* in setup: */')), '');
  // user functions
  for (const f of fns) {
    const open = f.head.findIndex(x => x.s === '('), e = close(f.head, open);
    const name = f.head[open - 1].s;
    const params = splitArgs(f.head.slice(open + 1, e)).map(a => 'float ' + a[a.length - 1].s).join(', ');
    const value = f.body.some((x, i) => x.k === 'id' && x.s === 'return' && f.body[i + 1] && !(f.body[i + 1].k === 'op' && (f.body[i + 1].s === ';' || f.body[i + 1].s === '}')));
    L.push(`static ${value ? 'float' : 'void'} ${name}(${params || 'void'}) {`, indent(rw(f.body, c), 2), '}', '');
  }
  // event handlers
  const handlers: string[] = [], attach: string[] = [];
  ons.forEach((b, i) => {
    const e = close(b.head, b.head.findIndex(x => x.s === '('));
    const args = splitArgs(b.head.slice(b.head.findIndex(x => x.s === '(') + 1, e));
    const pin = args[0]?.[0]?.s ?? '?', edge = args[1]?.[0]?.s ?? 'FALLING';
    const deb = args[2]?.filter(x => x.k === 'num')[0]?.s;
    const name = `on_${pin}_${i}`;
    const ms = deb ? (delayMs(deb) ?? '20') : '';
    handlers.push(`static void ${name}(void) {`, ...(deb ? [`  static uint32_t last = 0;`, `  if (${kind === 'arduino' ? 'millis()' : 'HAL_GetTick()'} - last < ${ms} && last != 0) return;`, `  last = ${kind === 'arduino' ? 'millis()' : 'HAL_GetTick()'};`] : []), indent(rw(b.body, c), 2), '}', '');
    attach.push(kind === 'arduino' ? `attachInterrupt(digitalPinToInterrupt(${pin}), ${name}, ${edge});` : `/* TODO: enable the EXTI line of ${pin} (${edge}) in CubeMX and call ${name}() from HAL_GPIO_EXTI_Callback */`);
  });
  L.push(...handlers);
  // setup
  const setupBody: string[] = [];
  for (const p of pins.values()) {
    const r = p.spec.role, pu = /pullup/.test(p.spec.note ?? '') ;
    if (kind === 'arduino') setupBody.push(r === 'out' || r === 'pwm' ? `pinMode(${p.id}, OUTPUT);` : r === 'in' ? `pinMode(${p.id}, ${pu ? 'INPUT_PULLUP' : 'INPUT'});` : `// ${p.id}: ${r}`);
    else setupBody.push(`/* ${p.id}: ${r}${pu ? ', pull-up' : ''}: configure ${p.port ?? 'the port'} ${p.num ?? ''} in CubeMX */`);
  }
  const analogBits = [...pins.values()].filter(p => p.spec.role === 'analog').map(p => bitsOf(p.id));
  if (kind === 'arduino') setupBody.push(`Serial.begin(${/Serial\.begin\s*\(\s*(\d+)/.exec(strip)?.[1] ?? 115200});`);
  if (analogBits.length) setupBody.push(kind === 'arduino' ? `analogReadResolution(${analogBits[0]});  // the simulation reads ${analogBits[0]}-bit counts` : `/* ADC: ${analogBits[0]}-bit conversions (the simulation reads ${analogBits[0]}-bit counts): set the resolution of hadc1 in CubeMX */`);
  setupBody.push(...initTop, ...attach, ...setup.map(b => rw(b.body, c)));
  const loopBody: string[] = [];
  everys.forEach((b, i) => {
    const e = close(b.head, b.head.findIndex(x => x.s === '('));
    const arg = b.head.slice(b.head.findIndex(x => x.s === '(') + 1, e)[0];
    const per = arg ? plainNumber(arg.s) : '0.001';
    const isHz = arg && /Hz$/i.test(arg.s);
    const us = isHz ? `${(1e6 / parseFloat(per)).toFixed(3)}` : `${(parseFloat(per) * 1e6).toFixed(3)}`;
    loopBody.push(`{`, `static uint32_t next${i} = ${Math.round(parseFloat(us))};`, `if ((int32_t)(micros() - next${i}) >= 0) {`, `next${i} += (uint32_t)${us};`, rw(b.body, { ...c, dt: `(${us} * 1e-6f)` }), '}', '}');
  });
  loopBody.push(...loop.map(b => rw(b.body, c)));
  if (kind === 'arduino') L.push('void setup() {', indent(setupBody.join('\n')), '}', '', 'void loop() {', indent(loopBody.join('\n')), '}', '');
  else L.push('void app_init(void) {  /* call after MX_..._Init() in main() */', indent(setupBody.join('\n')), '}', '', 'void app_loop(void) {  /* call in the while (1) of main() */', indent(loopBody.join('\n')), '}', '',
    '/* In main.c: HAL_Init(); SystemClock_Config(); MX_GPIO_Init(); MX_ADC1_Init(); MX_TIM1_Init(); app_init(); while (1) { app_loop(); } */', '');
  return { ok: true, text: L.join('\n').replace(/\n{3,}/g, '\n\n'), file: kind === 'arduino' ? 'sketch.ino' : 'main_app.c' };
}

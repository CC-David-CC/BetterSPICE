// Minimal Rhai tokenizer for syntax colouring in the ctrl block editor.
export type Tok = { t: 'kw' | 'fn' | 'num' | 'str' | 'com' | 'op' | 'id' | 'ws'; s: string };

const KW = new Set(['fn', 'let', 'const', 'if', 'else', 'while', 'loop', 'for', 'in', 'return', 'break', 'continue', 'true', 'false', 'switch', 'do', 'until', 'private', 'import', 'export', 'as', 'throw', 'try', 'catch']);
export const BUILTINS = new Set(['pwm', 'dout', 'dac', 'clamp', 'min', 'max', 'abs', 'sqrt', 'exp', 'ln', 'sin', 'cos', 'pi', 'log', 'init', 'step']);

export function tokenize(line: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    let m: RegExpExecArray | null;
    if (rest.startsWith('//')) { out.push({ t: 'com', s: rest }); break; }
    if ((m = /^\s+/.exec(rest))) out.push({ t: 'ws', s: m[0] });
    else if ((m = /^"(?:[^"\\]|\\.)*"?/.exec(rest))) out.push({ t: 'str', s: m[0] });
    else if ((m = /^(?:\d[\d_]*\.?[\d_]*(?:e[-+]?\d+)?)/i.exec(rest))) out.push({ t: 'num', s: m[0] });
    else if ((m = /^[A-Za-z_]\w*/.exec(rest))) out.push({ t: KW.has(m[0]) ? 'kw' : BUILTINS.has(m[0]) ? 'fn' : 'id', s: m[0] });
    else { m = /^./.exec(rest)!; out.push({ t: 'op', s: m[0] }); }
    i += m![0].length;
  }
  return out;
}

export const DEFAULT_CODE = `fn init(s) { s.integ = 0.0; }

fn step(s, t, ain) {
    let err = 5.0 - ain[0] * 6.0;      // divider 1/6 on the output
    s.integ = clamp(s.integ + 0.002 * err, 0.0, 0.95);
    pwm(0, 200e3, s.integ);            // channel, frequency, duty
    dout(1, err > 0.5);
}
`;

/** Parses "U3 line 4 col 18: message" from an E_SCRIPT diag message. */
export function parseScriptPos(msg: string): { line: number; col: number } | null {
  const m = /line\s+(\d+)\s+col(?:umn)?\s+(\d+)/i.exec(msg);
  return m ? { line: Number(m[1]), col: Number(m[2]) } : null;
}

// What a result card shows (the design mockup): the plot drawn into a 640 x 240 box, its axis
// ticks, the chips under it and the card's title line. Pure: tests/mcp-app-view.test.mjs runs it in node.
import type { ViewPlot, ViewSeries, ViewTask, ViewTol } from './view';

/** The plot box (viewBox 0 0 640 240): the traces fill x 48..628, y 14..210. */
export const BOX = { w: 640, h: 240, x0: 48, x1: 628, y0: 14, y1: 210 };
/** Trace colours: the first (probed) signal in brand orange, then the rest. */
export const COLORS = ['#FF6B00', '#e5c34a', '#5b9bff', '#5fd07a', '#c084fc', '#f472b6', '#22d3ee', '#a3a3a3'];

const PREFIX: [number, string][] = [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];
/** The prefix of a magnitude: 1000 is k, 0.5 stays plain (0.5 V, as the mockup), 0.05 is m. */
const prefixOf = (m: number): [number, string] => PREFIX.find(([s]) => m >= (s === 1 ? 0.1 : s) * 0.9995) ?? PREFIX[PREFIX.length - 1];
const trim = (s: string) => (s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s);
const space = (unit: string) => (unit === '%' || unit === '°' || unit === '' ? '' : ' ');

/** One value with an SI prefix and three figures: 1162 Hz, 0.589 V, 25.4 nF. */
export function si(v: number, unit = '', digits = 3): string {
  if (!isFinite(v)) return '–';
  if (v === 0) return `0${space(unit)}${unit}`;
  if (unit === 'dB' || unit === '°' || unit === '%') return `${trim(v.toFixed(Math.max(0, digits - 1 - Math.floor(Math.log10(Math.max(Math.abs(v), 1e-9))))))}${space(unit)}${unit}`;
  const [s, p] = prefixOf(Math.abs(v));
  const x = v / s;
  const dec = Math.max(0, digits - 1 - Math.floor(Math.log10(Math.abs(x) + 1e-12)));
  return `${trim(x.toFixed(Math.min(dec, 6)))}${space(unit + p)}${p}${unit}`;
}

/** A frequency as the mockup writes a corner: whole hertz up to 10 kHz (1162 Hz), else three figures. */
export function hz(f: number): string {
  return f >= 100 && f < 10000 ? `${Math.round(f)} Hz` : si(f, 'Hz');
}

/** A 1, 2 or 5 step that cuts `span` into about `n` parts. */
export function niceStep(span: number, n = 4): number {
  if (!(span > 0)) return 1;
  const raw = span / n, e = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / e;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * e;
}

export interface Tick { v: number; label: string }

/** Linear ticks over [lo, hi]: every label in one prefix, as 0 ms, 1 ms ... 5 ms. */
export function linTicks(lo: number, hi: number, unit: string, n = 4): Tick[] {
  const step = niceStep(hi - lo, n);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  const big = Math.max(...out.map(Math.abs), 1e-30);
  const [s, p] = unit === 'dB' || unit === '°' || unit === '%' ? [1, ''] : prefixOf(big);
  const dec = Math.max(0, -Math.floor(Math.log10(step / s) + 1e-9));
  return out.map(v => ({ v, label: `${trim((v / s).toFixed(Math.min(dec, 6)))}${space(unit + p)}${p}${unit}` }));
}

/** Log ticks: each decade (10 Hz, 100 Hz, 1 kHz); 2 and 5 between when the range is under two decades. */
export function logTicks(lo: number, hi: number, unit: string): Tick[] {
  const out: Tick[] = [];
  const few = Math.log10(hi / lo) < 2;
  for (let d = Math.floor(Math.log10(lo)); Math.pow(10, d) <= hi * 1.0001; d++) {
    for (const m of few ? [1, 2, 5] : [1]) {
      const v = m * Math.pow(10, d);
      if (v >= lo * 0.9999 && v <= hi * 1.0001) out.push({ v, label: si(v, unit) });
    }
  }
  return out;
}

/** The range of the y axis: the data plus a little room, with ticks on a 1, 2 or 5 step. */
export function yAxis(lo: number, hi: number, unit: string): { lo: number; hi: number; ticks: Tick[] } {
  if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 1; }
  if (hi - lo < Math.max(Math.abs(hi), 1e-12) * 1e-6) { const d = Math.abs(hi) * 0.1 || 1; lo -= d; hi += d; }
  const pad = (hi - lo) * 0.08;
  const a = lo - pad, b = hi + pad;
  return { lo: a, hi: b, ticks: linTicks(a, b, unit) };
}

/** A gain axis: a line every 20 dB from the peak down at most 80 dB, 5 dB of room over the top line. */
export function dbAxis(lo: number, hi: number): { lo: number; hi: number; ticks: Tick[] } {
  if (!isFinite(lo) || !isFinite(hi)) { lo = -80; hi = 0; }
  const top = Math.ceil((hi - 1) / 20 - 1e-9) * 20, floor = Math.max(Math.floor(lo / 20 + 1e-9) * 20, top - 80);
  const bottom = floor === top ? top - 20 : floor;
  const ticks: Tick[] = [];
  for (let v = top; v >= bottom - 1e-9; v -= 20) ticks.push({ v, label: `${v === 0 ? 0 : v} dB` });
  return { lo: bottom, hi: top + (top - bottom) * 0.0625, ticks };
}

export interface Drawn {
  xTicks: (Tick & { at: number; anchor: 'start' | 'middle' | 'end' })[];
  yTicks: (Tick & { at: number })[];
  traces: { name: string; color: string; points: string; primary: boolean }[];
  sx: (x: number) => number;
  sy: (y: number) => number;
}

/** The series one plot shows, the main one last. With probes: the first and the last probed signal (input and
 *  output), only the last for an AC run (its gain); without: the first signals of the first unit. */
export function shown(p: ViewPlot): ViewSeries[] {
  const sigs: string[] = [];
  for (const s of p.series) { const n = signalOf(s.name); if (!sigs.includes(n)) sigs.push(n); }
  if (!sigs.length) return [];
  const ac = p.analysis === 'ac' || p.series[0].unit === 'dB';
  const probed = Math.min(p.probed ?? 0, sigs.length);
  const main = probed > 0 ? sigs[probed - 1] : sigs[0];
  const pick = (n: string) => p.series.find(s => signalOf(s.name) === n && (!ac || s.unit === 'dB'));
  const first = pick(main);
  if (!first) return [];
  let names: string[];
  if (ac) names = [main];
  else if (probed >= 2) names = [sigs[0], main];
  else if (probed === 1) names = [main];
  else names = sigs.filter(n => pick(n)?.unit === first.unit).slice(0, 4).reverse();
  return names.map(pick).filter((s): s is ViewSeries => !!s && s.unit === first.unit);
}

/** Draw a plot into the box: ticks, and one polyline per series (gaps split nothing: a null is skipped). */
export function draw(p: ViewPlot): Drawn {
  const xs = p.x, ser = shown(p);
  const log = !!p.xLog && xs[0] > 0;
  const xlo = xs[0], xhi = xs[xs.length - 1];
  let lo = Infinity, hi = -Infinity;
  for (const s of ser) for (const v of s.y) if (v !== null && isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const ya = ser[0]?.unit === 'dB' ? dbAxis(lo, hi) : yAxis(lo, hi, ser[0]?.unit ?? '');
  const fx = log ? (x: number) => Math.log10(x) : (x: number) => x;
  const X0 = fx(xlo), X1 = fx(xhi) === X0 ? X0 + 1 : fx(xhi);
  const sx = (x: number) => BOX.x0 + ((fx(x) - X0) / (X1 - X0)) * (BOX.x1 - BOX.x0);
  // a gain under the dB axis's floor runs along it
  const sy = (y: number) => BOX.y1 - ((Math.max(y, ya.lo) - ya.lo) / (ya.hi - ya.lo)) * (BOX.y1 - BOX.y0);
  const xt = log ? logTicks(xlo, xhi, p.xUnit) : linTicks(xlo, xhi, p.xUnit, 5);
  const xTicks = xt.map(t => {
    const at = sx(t.v), half = t.label.length * 3.2;
    return { ...t, at, anchor: (at + half > BOX.w ? 'end' : at - half < 0 ? 'start' : 'middle') as 'start' | 'middle' | 'end' };
  });
  const yTicks = ya.ticks.map(t => ({ ...t, at: sy(t.v) })).filter(t => t.at >= BOX.y0 - 0.5 && t.at <= BOX.y1 + 0.5);
  const traces = ser.map((s, i) => {
    const pts: string[] = [];
    for (let k = 0; k < xs.length; k++) { const v = s.y[k]; if (v !== null && isFinite(v) && (!log || xs[k] > 0)) pts.push(`${sx(xs[k]).toFixed(1)},${sy(v).toFixed(1)}`); }
    const primary = i === ser.length - 1;
    return { name: s.name, color: primary ? COLORS[0] : COLORS[1 + (i % (COLORS.length - 1))], points: pts.join(' '), primary };
  });
  return { xTicks, yTicks, traces, sx, sy };
}

/** A chip under the plot: a muted name and a bold value; `ok` draws it green. */
export interface Chip { k: string; v: string; ok?: boolean }

const finite = (s: ViewSeries, x: number[]) => s.y.map((v, i) => [x[i], v] as [number, number | null]).filter((p): p is [number, number] => p[1] !== null && isFinite(p[1]));

/** Where the gain crosses `level` between points i-1 and i, on a log axis. */
const crossAt = (a: [number, number], b: [number, number], level: number) => {
  const t = (level - a[1]) / (b[1] - a[1]);
  return Math.pow(10, Math.log10(a[0]) + t * (Math.log10(b[0]) - Math.log10(a[0])));
};

/** An AC run's corner: where the gain first falls 3 dB under its peak (after it, else before it). */
export function corner(s: ViewSeries, x: number[]): { f: number; db: number } | null {
  const p = finite(s, x).filter(q => q[0] > 0);
  if (p.length < 2) return null;
  let m = 0;
  for (let i = 1; i < p.length; i++) if (p[i][1] > p[m][1]) m = i;
  const level = p[m][1] - 3;
  for (let i = m + 1; i < p.length; i++) if (p[i][1] <= level) return { f: crossAt(p[i - 1], p[i], level), db: level };
  for (let i = m - 1; i >= 0; i--) if (p[i][1] <= level) return { f: crossAt(p[i + 1], p[i], level), db: level };
  return null;
}

/** The gain at frequency f (log interpolation), or NaN outside the run. */
function gainAt(s: ViewSeries, x: number[], f: number): number {
  const p = finite(s, x);
  for (let i = 1; i < p.length; i++) if (p[i - 1][0] <= f && p[i][0] >= f) {
    const t = (Math.log10(f) - Math.log10(p[i - 1][0])) / (Math.log10(p[i][0]) - Math.log10(p[i - 1][0]) || 1);
    return p[i - 1][1] + t * (p[i][1] - p[i - 1][1]);
  }
  return NaN;
}

/** The name of the signal a series shows: "V(OUT) dB" is V(OUT). */
export const signalOf = (n: string) => n.replace(/ (dB|phase)$/, '');

/** The chips of a plot, as the mockup's: the corner, ripple and the gain a decade on (AC); max and overshoot (tran). */
export function chips(p: ViewPlot): Chip[] {
  const s = shown(p).at(-1);
  if (!s) return [];
  const name = signalOf(s.name);
  const out: Chip[] = [];
  if (p.analysis === 'ac' || s.unit === 'dB') {
    const c = corner(s, p.x);
    if (c) {
      out.push({ k: '−3 dB', v: hz(c.f), ok: true });
      // ripple: the passband up to its last peak before the corner (a flat passband has no peak)
      const pass = finite(s, p.x).filter(q => q[0] <= c.f && q[0] > 0).map(q => q[1]);
      let last = -1;
      for (let i = 1; i < pass.length - 1; i++) if (pass[i] > pass[i - 1] && pass[i] >= pass[i + 1]) last = i;
      if (last > 0) {
        const band = pass.slice(0, last + 1), r = Math.max(...band) - Math.min(...band);
        if (r >= 0.05 && r < 3) out.push({ k: 'Passband ripple', v: `${r.toFixed(2)} dB` });
      }
      const xs = p.x, f10 = c.f * 10 <= xs[xs.length - 1] ? decade(c.f * 10) : c.f / 10 >= xs[0] ? decade(c.f / 10) : NaN;
      const g = isFinite(f10) ? gainAt(s, xs, f10) : NaN;
      if (isFinite(g)) out.push({ k: `at ${si(f10, 'Hz')}`, v: `${g.toFixed(1)} dB` });
    } else {
      const v = finite(s, p.x);
      if (v.length) out.push({ k: `${name} gain`, v: `${v[0][1].toFixed(1)} dB` });
    }
    return out;
  }
  const v = finite(s, p.x);
  if (!v.length) return out;
  const ys = v.map(q => q[1]);
  let mi = 0;
  for (let i = 1; i < ys.length; i++) if (ys[i] > ys[mi]) mi = i;
  const max = ys[mi];
  if (p.analysis === 'dc') {
    out.push({ k: `${name} at ${si(v[0][0], p.xUnit)}`, v: si(v[0][1], s.unit, 4) });
    out.push({ k: `at ${si(v[v.length - 1][0], p.xUnit)}`, v: si(v[v.length - 1][1], s.unit, 4) });
    return out;
  }
  out.push({ k: `${name} max`, v: si(max, s.unit) });
  // overshoot of the first step: (peak - level at the end of the step) / (that level - start). The step ends where the
  // input (the first trace drawn) next switches, else where the output falls back through its middle, else at the end.
  const sh = shown(p), inp = sh.length > 1 ? sh[0] : null;
  let end = ys.length;
  if (inp) {
    const iy = p.x.map((x, k) => [x, inp.y[k]] as const).filter(q => q[1] !== null && isFinite(q[1] as number)).map(q => q[1] as number);
    const lvl = iy.length ? iy[Math.min(mi, iy.length - 1)] : NaN, sw = iy.length ? (Math.max(...iy) - Math.min(...iy)) / 2 : 0;
    for (let k = mi + 1; k < Math.min(iy.length, ys.length); k++) if (sw > 0 && Math.abs(iy[k] - lvl) > sw) { end = k; break; }
  }
  const mid = (max + Math.min(...ys)) / 2;
  if (end === ys.length) for (let k = mi + 1; k < ys.length; k++) if (ys[k] < mid) { end = k; break; }
  const settle = ys[Math.max(mi, end - 1)], lo = ys[0];
  const step = settle - lo, ov = step > 0 ? ((max - settle) / step) * 100 : 0;
  const span = max - Math.min(...ys);
  if (ov >= 0.5 && step > span * 0.05) out.push({ k: 'Overshoot', v: `${ov.toFixed(1)} %` });
  else out.push({ k: `${name} end`, v: si(ys[ys.length - 1], s.unit) });
  return out;
}

/** A round frequency near f: 10 kHz, 2 kHz, 500 Hz. */
function decade(f: number): number {
  const e = Math.pow(10, Math.floor(Math.log10(f))), m = f / e;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * e;
}

const INPUT: Record<string, string> = { vsquare: 'square-wave input', vsin: 'sine input', vpulse: 'pulse input', vpwl: 'PWL input' };

/** The card's title for a plot: "AC sweep 10 Hz to 100 kHz · V(OUT)", "Transient 0 to 5 ms · square-wave input". */
export function plotTitle(p: ViewPlot, parts: { type?: string }[] = []): string {
  const kind: Record<string, string> = { tran: 'Transient', ac: 'AC sweep', dc: 'DC sweep', noise: 'Noise', op: 'Operating point' };
  const x = p.x, a = x[0], b = x[x.length - 1];
  const range = `${a === 0 ? '0' : si(a, p.xUnit)} to ${si(b, p.xUnit)}`;
  const sweep = p.analysis === 'dc' && p.xName ? `${p.xName} ` : '';
  const sig = shown(p).at(-1);
  const input = p.analysis === 'tran' ? parts.map(q => INPUT[q.type ?? '']).find(Boolean) : undefined;
  const tail = input ?? (sig ? signalOf(sig.name) : '');
  return `${kind[p.analysis] ?? p.analysis} ${sweep}${range}${tail ? ' · ' + tail : ''}`;
}

/** The plot tab's name: Bode for an AC run, else the run's kind. */
export function plotTab(analysis: string): string {
  return ({ ac: 'Bode', tran: 'Transient', dc: 'DC sweep', noise: 'Noise' } as Record<string, string>)[analysis] ?? 'Plot';
}

const KIND_WORD: Record<string, string> = {
  res: 'R', resistor: 'R', cap: 'C', capacitor: 'C', ind: 'L', inductor: 'L', opamp: 'op-amp', diode: 'diode', led: 'LED', zener: 'zener', schottky: 'diode',
  npn: 'BJT', pnp: 'BJT', nmos: 'MOSFET', pmos: 'MOSFET', njf: 'JFET', pjf: 'JFET', gate: 'gate', comparator: 'comparator',
  timer555: '555', ldo: 'LDO', mcu: 'MCU', xfmr: 'transformer', relay: 'relay',
};
const SKIP = new Set(['gnd', 'ground', 'label', 'probe', 'netlabel', 'power']);

/** The circuit's input in a few words: "200 Hz square in", "1 kHz sine in", "12 V in". */
export function sourceWords(parts: { type?: string; p?: Record<string, unknown> }[]): string {
  const s = parts.find(p => /^(vsquare|vsin|vpulse|vpwl|vdc|vfunc)$/.test(p.type ?? ''));
  if (!s) return '';
  const n = (k: string) => Number(s.p?.[k]);
  switch (s.type) {
    case 'vsquare': return isFinite(n('freq')) ? `${hz(n('freq'))} square in` : 'square in';
    case 'vsin': return isFinite(n('freq')) ? `${hz(n('freq'))} sine in` : 'sine in';
    case 'vpulse': return 'pulse in';
    case 'vpwl': return 'PWL in';
    case 'vdc': return isFinite(n('v')) ? `${si(n('v'), 'V')} in` : '';
    default: return '';
  }
}

/** The parts of a circuit in a few words: "3 R, 3 C, 1 op-amp" (sources and grounds left out). */
export function partCounts(parts: { type?: string }[]): string {
  const n = new Map<string, number>();
  for (const p of parts) {
    const t = (p.type ?? '').toLowerCase();
    if (SKIP.has(t) || /^(v|i)(dc|sin|pulse|pwl|func|ac|exp|sffm|am|noise|square)?$/.test(t) || t.startsWith('vsrc') || t.startsWith('isrc')) continue;
    const w = KIND_WORD[t] ?? (t.includes('opamp') ? 'op-amp' : null);
    if (!w) continue;
    n.set(w, (n.get(w) ?? 0) + 1);
  }
  return [...n.entries()].map(([w, k]) => `${k} ${w}`).join(', ');
}

// ---- the card of a background tolerance run (the design mockup)

const UNIT: Record<string, string> = { r: 'Ω', c: 'F', l: 'H', v: 'V', i: 'A' };

/** A plain number without trailing zeros: 1050, 4.9. */
const plain = (v: number) => String(+v.toPrecision(6));

/** One statistic. A frequency keeps its hertz and the decimals of the nominal (1162.1 Hz); other units get four figures. */
export function figure(v: number | null | undefined, unit: string, nominal: number | null | undefined): string {
  if (v === null || v === undefined || !isFinite(v)) return '–';
  const ref = Math.abs(nominal ?? v);
  if (unit === 'Hz' && ref >= 1 && ref < 1e4) return `${v.toFixed(Math.max(0, Math.min(3, 4 - Math.floor(Math.log10(ref)))))} Hz`;
  return si(v, unit, 4);
}

/** The limits as the chip says them: "1050 to 1280 Hz", "at most 1280 Hz". */
export function limitsText(t: ViewTol): string {
  const { limitMin: lo, limitMax: hi, unit } = t;
  const u = unit ? ` ${unit}` : '';
  if (lo !== null && hi !== null) return `${plain(lo)} to ${plain(hi)}${u}`;
  if (hi !== null) return `at most ${plain(hi)}${u}`;
  if (lo !== null) return `at least ${plain(lo)}${u}`;
  return '';
}

export interface TolChip { k: string; v: string; note?: string; ok?: boolean }

/** The chips of the Done card: Yield (only when limits were set), Nominal, Mean, σ, Lowest, Highest. */
export function tolChips(t: ViewTol): TolChip[] {
  const f = (v: number | null | undefined) => figure(v, t.unit, t.nominal);
  const out: TolChip[] = [];
  if (t.yieldPct !== null && isFinite(t.yieldPct)) {
    const all = t.runs ?? t.count;
    out.push({ k: 'Yield', v: `${+t.yieldPct.toFixed(1)} %`, note: t.pass !== null ? `${t.pass} of ${all} in ${limitsText(t)}` : undefined, ok: t.yieldPct >= 100 });
  }
  out.push({ k: 'Nominal', v: f(t.nominal) });
  if (t.mode === 'mc') { out.push({ k: 'Mean', v: f(t.mean) }); out.push({ k: 'σ', v: f(t.sigma) }); }
  const run = (r: number | null) => (r === null ? undefined : `run ${r + 1}`);
  out.push({ k: 'Lowest', v: f(t.min), note: run(t.minRun) });
  out.push({ k: 'Highest', v: f(t.max), note: run(t.maxRun) });
  return out;
}

export interface SensRow { id: string; value: string; share: string; width: number }

/** "What moves the corner": the parts by their share of the spread, the biggest first. */
export function sensRows(t: ViewTol): SensRow[] {
  return t.sens.map(s => {
    const unit = UNIT[s.key] ?? '';
    const value = s.nominal === null ? '' : si(s.nominal, unit, 3);
    const tol = s.tolPct === null ? '' : ` ±${+s.tolPct.toPrecision(3)} %`;
    return { id: s.id, value: `${value}${tol}`.trim(), share: `${s.share.toFixed(1)} %`, width: Math.max(0, Math.min(100, s.share)) };
  });
}

/** The heading over the bars: the corner for a -3 dB measurement, else the measurement's name; and its aside. */
export function sensTitle(t: ViewTol): { head: string; aside: string } {
  return { head: `What moves ${t.kind === 'bw3db' ? 'the corner' : t.name || 'the result'}`, aside: 'share of the spread' };
}

/** The footer of the Done card. */
export function footText(task: ViewTask): string {
  const t = task.tol;
  if (!t) return '';
  const spread = t.dist === 'uniform' ? 'Uniform spread' : t.dist === 'mixed' ? 'Mixed spreads' : t.dist === 'gauss' ? 'Gaussian spread' : '';
  const parts = t.mode === 'worst' ? ['Worst case'] : [`Seed ${t.seed}`, spread];
  parts.push(`failed runs ${t.failed}`);
  if (task.async) parts.push('the same result as the plain call, only collected later');
  return parts.filter(Boolean).join(' · ');
}

/** Runs done so far, counted from the engine's share (null while it cannot count). */
export function runsDone(task: ViewTask): number | null {
  if (task.fraction === null || task.runs === null) return null;
  return Math.max(0, Math.min(task.runs, Math.round(task.fraction * task.runs)));
}

/** The line under the bar. */
export function progressLine(task: ViewTask): string {
  const k = runsDone(task);
  if (k !== null) return `Run ${k} of ${task.runs} · progress is shown only when the run can count it honestly`;
  if (task.fraction !== null) return `${Math.round(task.fraction * 100)} %`;
  return 'Starting';
}

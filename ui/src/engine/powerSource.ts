// A power flag with a voltage (`v`) is an ideal DC source from its net to the main ground (0.6.1). The Rust engine adds the
// source itself while netlisting (crates/bs-engine/src/circuit.rs, power_sources); this is the same rule for the JS
// fallback engine and for the editor's checks and labels. A flag without `v` is only a net name, as before.
import type { BscDoc, BscPower, BscPart } from './types';

/** The flag's voltage in volts, or null for a plain flag, a ground flag and anything that is not a finite number. */
export function powerFlagVoltage(pw: BscPower): number | null {
  if (pw.style === 'gnd' || /^(gnd|0)$/i.test(pw.net.trim())) return null;
  const raw = pw.v;
  const v = typeof raw === 'number' ? raw : typeof raw === 'string' ? parseVoltageText(raw) : null;
  return v !== null && Number.isFinite(v) ? v : null;
}

/** "5V", "+3.3V", "-12 V", "3V3", "5" (digits only counts when `bare`) to volts; null when the text is not a voltage. */
export function parseVoltageText(text: string, bare = true): number | null {
  const t = text.trim().replace(/\s+/g, '');
  let m = /^([+-]?\d+(?:\.\d+)?)[Vv]$/.exec(t);
  if (m) return Number(m[1]);
  m = /^([+-]?)(\d+)[Vv](\d+)$/.exec(t); // 3V3 = 3.3 V
  if (m) return Number(`${m[1]}${m[2]}.${m[3]}`);
  if (bare && /^[+-]?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  return null;
}

/** A voltage the way a flag shows it: "+3.3V", "-12V", "+0.5V". */
export function formatFlagVoltage(v: number): string {
  const a = Math.abs(v);
  const s = a >= 100 ? String(+a.toPrecision(5)) : String(+a.toPrecision(4));
  return `${v < 0 ? '-' : '+'}${s}V`;
}

/** The part id of a net's implicit source, the same as the Rust engine's (circuit.rs power_source_id): a sign becomes a letter
 *  (`+` P, `-` N, so +5V and -5V are PWR_P5V and PWR_N5V, W1-01), anything else but letters, digits and `_` becomes `_`. */
export const powerSourceId = (net: string) =>
  `PWR_${net.trim().replace(/\+/g, 'P').replace(/-/g, 'N').replace(/[^A-Za-z0-9_]/gu, '_')}`;

export interface PowerConflict { net: string; a: { v: number; at: [number, number] }; b: { v: number; at: [number, number] } }

/** The nets whose flags give two voltages. */
export function powerConflicts(doc: BscDoc): PowerConflict[] {
  const first = new Map<string, { v: number; at: [number, number] }>();
  const out: PowerConflict[] = [];
  for (const pw of doc.power || []) {
    const v = powerFlagVoltage(pw);
    if (v === null) continue;
    const net = pw.net.trim();
    const f = first.get(net);
    if (!f) first.set(net, { v, at: [pw.at[0], pw.at[1]] });
    else if (Math.abs(f.v - v) > 1e-12 * Math.max(1, Math.abs(f.v), Math.abs(v)) && !out.some(o => o.net === net)) out.push({ net, a: f, b: { v, at: [pw.at[0], pw.at[1]] } });
  }
  return out;
}

/** The document with one `vdc` (and its ground) per net whose flags carry a voltage; the same object when none does. */
export function withPowerSources(doc: BscDoc): BscDoc {
  const seen = new Set<string>();
  const add: BscPart[] = [];
  let k = 0;
  for (const pw of doc.power || []) {
    const v = powerFlagVoltage(pw);
    const net = pw.net.trim();
    if (v === null || seen.has(net)) continue;
    seen.add(net);
    const gp: [number, number] = [-1_000_000 - k, -1_000_000];
    k++;
    add.push({ id: powerSourceId(net), type: 'vdc', pins: [[pw.at[0], pw.at[1]], gp], p: { v } } as BscPart);
    add.push({ id: `${powerSourceId(net)}_G`, type: 'gnd', pins: [gp], p: {} } as BscPart);
  }
  return add.length ? { ...doc, parts: [...doc.parts, ...add] } : doc;
}

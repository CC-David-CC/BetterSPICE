// Part Wizard "Verify": the part as it will be placed (the editor's .bspart loader) in a small test circuit for its
// device type, solved at the DC operating point by the WASM engine, and the measured value set against the datasheet
// value typed in the wizard. Device types without a DC test are checked for loading and solving with every pin
// tied to ground through 1 MΩ.
import { loadWasmModule } from '@/engine/wasm';
import { CATALOG } from '@/editor/symbols/catalog';
import { bspartToDraft, qval, type PartDraft } from '@/editor/bspart';
import { eng } from '@/shell/format';

export interface VerifyLine { label: string; measured: string; expected?: string; status: 'ok' | 'warn' | 'info' }
export interface VerifyResult { ok: boolean; title: string; lines: VerifyLine[]; error?: string }

type El = { id: string; type: string; nodes: string[]; p?: Record<string, any>; variant?: string };
const GND = '0';

/** One test circuit: elements between named nodes ("0" = ground); returns node voltages and element pin currents. */
async function solve(els: El[]): Promise<{ v: (n: string) => number; i: (id: string, pin: number) => number }> {
  const m = await loadWasmModule();
  const names = [...new Set(els.flatMap(e => e.nodes))].filter(n => n !== GND);
  const at = (n: string): [number, number] => (n === GND ? [0, 40] : [(names.indexOf(n) + 1) * 4, 0]);
  const parts: any[] = els.map(e => ({ id: e.id, type: e.type, ...(e.variant ? { variant: e.variant } : {}), pins: e.nodes.map(at), p: e.p ?? {} }));
  parts.push({ id: 'GND0', type: 'gnd', pins: [at(GND)] });
  const doc = { bsc: 1, name: 'verify', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts, wires: [], labels: [], probes: [] };
  const r = m.op(JSON.stringify(doc));
  const nets: string[] = Array.from(r.net_names), nv: number[] = Array.from(r.node_v);
  const ids: string[] = Array.from(r.part_ids);
  return {
    v: n => { if (n === GND) return 0; const [x, y] = at(n); const k = nets.indexOf(`N@${x},${y}`); return k >= 0 ? nv[k] : NaN; },
    i: (id, pin) => { const k = ids.indexOf(id); return k >= 0 ? Number((r.pin_i[k] as ArrayLike<number>)[pin]) : NaN; },
  };
}

const field = (bs: any, k: string) => { for (const s of ['electrical', 'noise', 'thermal']) if (bs?.[s]?.[k] !== undefined) return bs[s][k]; return bs?.package?.fields?.[k]; };
const cond = (q: any, k: string) => (q && typeof q === 'object' && typeof q.conditions?.[k] === 'number' ? q.conditions[k] : undefined);
const near = (a: number, b: number, rel: number, abs = 0) => Math.abs(a - b) <= Math.max(abs, rel * Math.abs(b));
function cmp(label: string, measured: number, unit: string, expected: number | undefined, rel = 0.1, abs = 0): VerifyLine {
  if (!isFinite(measured)) return { label, measured: 'did not solve', status: 'warn' };
  if (expected === undefined || !isFinite(expected)) return { label, measured: eng(measured, unit), status: 'info' };
  return { label, measured: eng(measured, unit), expected: eng(expected, unit), status: near(measured, expected, rel, abs) ? 'ok' : 'warn' };
}

/** Runs the test circuit for the part's device type. Never throws: problems come back as `error`. */
export async function verifyPart(bs: any): Promise<VerifyResult> {
  let d: PartDraft;
  try { d = bspartToDraft({ ...bs, symbol: undefined }); } catch (e) { return { ok: false, title: 'The part does not load', lines: [], error: e instanceof Error ? e.message : String(e) }; }
  const dut = (nodes: string[]): El => ({ id: 'DUT', type: d.type, variant: d.variant, p: d.p, nodes });
  const q = (k: string) => field(bs, k);
  const val = (k: string) => qval(q(k));
  const lines: VerifyLine[] = [];
  let title = '';
  try {
    switch (d.type) {
      case 'res': {
        title = '1 V across the resistor';
        const s = await solve([{ id: 'V1', type: 'vdc', nodes: ['a', GND], p: { v: 1 } }, dut(['a', GND])]);
        lines.push(cmp('Resistance', 1 / Math.abs(s.i('DUT', 0)), 'Ω', val('resistance'), 0.01));
        break;
      }
      case 'diode': case 'led': {
        const it = cond(q('vf'), 'if') ?? (d.type === 'led' ? 0.02 : 0.01);
        title = `Forward current ${eng(it, 'A')} into the anode`;
        const s = await solve([{ id: 'I1', type: 'idc', nodes: ['a', GND], p: { i: it } }, dut(['a', GND])]);
        lines.push(cmp(`V_F at ${eng(it, 'A')}`, s.v('a'), 'V', val('vf'), 0.1, 0.03));
        const bvKey = d.variant === 'zener' ? 'vz' : d.variant === 'tvs' ? 'vbr' : null;
        if (bvKey) {
          const iz = cond(q(bvKey), 'iz') ?? (d.variant === 'zener' ? 0.005 : 1e-3);
          title += `; reverse ${eng(iz, 'A')} into the cathode`;
          const r = await solve([{ id: 'I1', type: 'idc', nodes: ['k', GND], p: { i: iz } }, dut([GND, 'k'])]);
          lines.push(cmp(`${d.variant === 'zener' ? 'V_Z' : 'V_BR'} at ${eng(iz, 'A')}`, r.v('k'), 'V', val(bvKey), 0.05, 0.05));
        }
        break;
      }
      case 'npn': case 'pnp': {
        const pnp = d.type === 'pnp', hfe = val('hfe') ?? Number(d.p.bf) ?? 100, ic = Math.abs(cond(q('hfe'), 'ic') ?? 0.01), ib = ic / (hfe || 100);
        title = `V_CE = ${pnp ? '−' : ''}5 V, base current ${eng(ib, 'A')}`;
        const s = await solve([{ id: 'V1', type: 'vdc', nodes: ['c', GND], p: { v: pnp ? -5 : 5 } }, { id: 'I1', type: 'idc', nodes: pnp ? [GND, 'b'] : ['b', GND], p: { i: ib } }, dut(['c', 'b', GND])]);
        lines.push(cmp('h_FE (I_C / I_B)', Math.abs(s.i('DUT', 0)) / ib, '', val('hfe'), 0.15));
        lines.push(cmp('V_BE', Math.abs(s.v('b')), 'V', val('vbe') !== undefined ? Math.abs(val('vbe')!) : undefined, 0.1, 0.05));
        break;
      }
      case 'nmos': case 'pmos': {
        const p = d.type === 'pmos', vgs = Math.abs(cond(q('rds_on'), 'vgs') ?? 10), vds = 0.05;
        title = `V_GS = ${p ? '−' : ''}${eng(vgs, 'V')}, V_DS = ${p ? '−' : ''}${eng(vds, 'V')}`;
        const nodes = d.variant === '4pin' ? ['d', 'g', GND, GND] : ['d', 'g', GND];
        const s = await solve([{ id: 'V1', type: 'vdc', nodes: ['d', GND], p: { v: p ? -vds : vds } }, { id: 'V2', type: 'vdc', nodes: ['g', GND], p: { v: p ? -vgs : vgs } }, dut(nodes)]);
        lines.push(cmp(`R_DS(on) at V_GS ${eng(vgs, 'V')}`, vds / Math.abs(s.i('DUT', 0)), 'Ω', val('rds_on'), 0.15));
        const vth = val('vgs_th');
        if (vth !== undefined) {
          const t = await solve([{ id: 'V1', type: 'vdc', nodes: ['d', GND], p: { v: p ? -5 : 5 } }, { id: 'V2', type: 'vdc', nodes: ['g', GND], p: { v: p ? -Math.abs(vth) * 0.8 : Math.abs(vth) * 0.8 } }, dut(nodes)]);
          lines.push({ label: `Off below V_GS(th): I_D at 0.8 × ${eng(Math.abs(vth), 'V')}`, measured: eng(Math.abs(t.i('DUT', 0)), 'A'), status: Math.abs(t.i('DUT', 0)) < 1e-3 ? 'ok' : 'warn' });
        }
        break;
      }
      case 'njf': case 'pjf': {
        const p = d.type === 'pjf';
        title = `V_GS = 0, V_DS = ${p ? '−' : ''}10 V`;
        const s = await solve([{ id: 'V1', type: 'vdc', nodes: ['d', GND], p: { v: p ? -10 : 10 } }, dut(['d', GND, GND])]);
        lines.push(cmp('I_DSS', Math.abs(s.i('DUT', 0)), 'A', val('idss'), 0.15));
        break;
      }
      case 'opamp': {
        const vs = 12;
        title = `Voltage follower on ±${vs} V with 1 V in`;
        const names = CATALOG.opamp.pinNames(d.variant, d.p);
        const nodes = names.map(n => n === 'in+' ? 'ip' : n === 'in-' || n === 'in−' ? 'o' : n === 'out' ? 'o' : n === 'v+' ? 'vp' : n === 'v-' || n === 'v−' ? 'vn' : n === 'en' ? 'vp' : GND);
        const s = await solve([{ id: 'V1', type: 'vdc', nodes: ['vp', GND], p: { v: vs } }, { id: 'V2', type: 'vdc', nodes: [GND, 'vn'], p: { v: vs } }, { id: 'V3', type: 'vdc', nodes: ['ip', GND], p: { v: 1 } }, dut(nodes)]);
        lines.push(cmp('Output (follows 1 V)', s.v('o'), 'V', 1 + (val('vos') ?? 0), 0, 0.01 + Math.abs(val('vos') ?? 0)));
        break;
      }
      case 'comparator': {
        title = 'in+ 1 V above in−, 10 kΩ pull-up to 5 V';
        const s = await solve([{ id: 'V1', type: 'vdc', nodes: ['vp', GND], p: { v: 5 } }, { id: 'V2', type: 'vdc', nodes: ['ip', GND], p: { v: 2 } }, { id: 'V3', type: 'vdc', nodes: ['in', GND], p: { v: 1 } },
          { id: 'R1', type: 'res', nodes: ['vp', 'o'], p: { r: 1e4 } }, dut(['ip', 'in', 'o', 'vp', GND])]);
        lines.push({ label: 'Output high', measured: eng(s.v('o'), 'V'), status: s.v('o') > 2.5 ? 'ok' : 'warn' });
        const t = await solve([{ id: 'V1', type: 'vdc', nodes: ['vp', GND], p: { v: 5 } }, { id: 'V2', type: 'vdc', nodes: ['ip', GND], p: { v: 1 } }, { id: 'V3', type: 'vdc', nodes: ['in', GND], p: { v: 2 } },
          { id: 'R1', type: 'res', nodes: ['vp', 'o'], p: { r: 1e4 } }, dut(['ip', 'in', 'o', 'vp', GND])]);
        lines.push({ label: 'Output low (inputs swapped)', measured: eng(t.v('o'), 'V'), status: t.v('o') < 1 ? 'ok' : 'warn' });
        break;
      }
      case 'reg': {
        const kind = String(d.p.kind ?? d.variant ?? 'ldo'), vset = Number(d.p.vset ?? 3.3);
        if (kind === 'chargepump' || kind === 'ref') return generic();
        const vin = kind === 'boost' ? Math.max(vset / 2, 1) : vset + Math.max(Number(d.p.vdo ?? 0.5), 0.5) + 1.5;
        const iload = Math.min(0.1, Number(d.p.ilim ?? 1) * 0.1) || 0.01, rl = Math.abs(vset) / iload;
        title = `V_IN = ${eng(vin, 'V')}, load ${eng(rl, 'Ω')} (${eng(iload, 'A')})`;
        const s = await solve([{ id: 'V1', type: 'vdc', nodes: ['in', GND], p: { v: vin } }, { id: 'R1', type: 'res', nodes: ['o', GND], p: { r: rl } }, dut(['in', 'o', GND])]);
        lines.push(cmp('Output voltage', s.v('o'), 'V', val('vout') ?? vset, 0.03));
        break;
      }
      case 'vref': {
        if (d.variant === 'shunt') {
          title = 'Shunt: 1 kΩ from 10 V, ref tied to the cathode';
          const s = await solve([{ id: 'V1', type: 'vdc', nodes: ['s', GND], p: { v: 10 } }, { id: 'R1', type: 'res', nodes: ['s', 'k'], p: { r: 1000 } }, dut(['k', GND, 'k'])]);
          lines.push(cmp('Reference voltage', s.v('k'), 'V', val('vref'), 0.02));
        } else {
          title = 'Series reference, 10 kΩ load';
          const names = CATALOG.vref.pinNames(d.variant, d.p);
          const nodes = names.map(n => n === 'out' ? 'o' : n === 'in' || n === 'vin' ? 'in' : GND);
          const els: El[] = [{ id: 'R1', type: 'res', nodes: ['o', GND], p: { r: 1e4 } }, dut(nodes)];
          if (nodes.includes('in')) els.push({ id: 'V1', type: 'vdc', nodes: ['in', GND], p: { v: Number(d.p.v ?? 2.5) + 3 } });
          const s = await solve(els);
          lines.push(cmp('Reference voltage', s.v('o'), 'V', val('vref'), 0.02));
        }
        break;
      }
      default: return generic();
    }
  } catch (e) {
    return { ok: false, title: title || 'Test circuit', lines, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: lines.every(l => l.status !== 'warn'), title, lines };

  async function generic(): Promise<VerifyResult> {
    const info = CATALOG[d.type];
    const names = info?.pinNames(d.variant, d.p) ?? [];
    const els: El[] = [dut(names.map((_, k) => 'n' + k))];
    names.forEach((_, k) => els.push({ id: 'R' + k, type: 'res', nodes: ['n' + k, GND], p: { r: 1e6 } }));
    try {
      const s = await solve(els);
      const vs = names.map((n, k) => `${n} ${eng(s.v('n' + k), 'V')}`);
      return { ok: true, title: `${info?.name ?? d.type}: every pin to ground through 1 MΩ`, lines: [
        { label: 'Loads into the engine and solves', measured: `${names.length} pins`, status: 'ok' },
        { label: 'Pin voltages', measured: vs.join(', ') || '–', status: 'info' },
        { label: 'No DC datasheet test for this type', measured: 'place it and run the circuit it is meant for', status: 'info' },
      ] };
    } catch (e) {
      return { ok: false, title: `${info?.name ?? d.type}: every pin to ground through 1 MΩ`, lines: [], error: e instanceof Error ? e.message : String(e) };
    }
  }
}

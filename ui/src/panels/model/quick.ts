// Quick model: datasheet basics per kind -> device params (docs/ARCHITECTURE.md "Draft parts and model assignment").
// The real fitter is bs-parts `quick_model(kind, fields)` exposed through bs-wasm; until the WASM package exports it,
// a local fit with the same rules as docs/BSPART.md §10 is used and labelled as such.
import { wasmAvailable, loadWasmModule } from '@/engine/wasm';
import type { BscPart } from '@/engine/types';

export type QuickKind = 'diode' | 'zener' | 'led' | 'bjt' | 'mosfet' | 'opamp' | 'comparator' | 'relay' | 'inductor' | 'capacitor' | 'switch' | 'resistor';
export interface QField { key: string; label: string; unit: string; def: number; help: string }

/** Field keys follow parts/templates/*.json so .bspart values map 1:1; "_at" keys are test conditions. */
export const QUICK: Record<QuickKind, QField[]> = {
  diode: [
    { key: 'vf', label: 'Forward voltage V_F', unit: 'V', def: 1.0, help: 'Electrical Characteristics, "Forward Voltage".' },
    { key: 'vf_if', label: 'at forward current I_F', unit: 'A', def: 1, help: 'The test current V_F is quoted at.' },
    { key: 'vrrm', label: 'Breakdown voltage V_BR', unit: 'V', def: 1000, help: 'Maximum Ratings, "Peak Repetitive Reverse Voltage".' },
    { key: 'ir', label: 'Reverse current I_R', unit: 'A', def: 5e-6, help: 'Leakage at the rated reverse voltage.' },
    { key: 'cj', label: 'Junction capacitance C_J', unit: 'F', def: 15e-12, help: '"Typical Junction Capacitance", usually at 4 V.' },
    { key: 'trr', label: 'Reverse recovery t_rr', unit: 's', def: 2e-6, help: '"Reverse Recovery Time". 0 if not given.' },
  ],
  zener: [
    { key: 'vz', label: 'Zener voltage V_Z', unit: 'V', def: 5.1, help: '"Zener Voltage" at the test current.' },
    { key: 'vz_iz', label: 'at test current I_Z', unit: 'A', def: 0.049, help: 'I_ZT from the same row.' },
    { key: 'zzt', label: 'Dynamic impedance Z_Z', unit: 'Ω', def: 7, help: '"Zener Impedance" Z_ZT at I_ZT.' },
  ],
  led: [
    { key: 'vf', label: 'Forward voltage V_F', unit: 'V', def: 2.0, help: '"Forward Voltage" (typ).' },
    { key: 'vf_if', label: 'at forward current I_F', unit: 'A', def: 0.02, help: 'Usually 20 mA.' },
    { key: 'rs', label: 'Series resistance', unit: 'Ω', def: 2, help: 'Slope of the I-V curve at high current. 2 Ω if unknown.' },
  ],
  bjt: [
    { key: 'hfe', label: 'Current gain h_FE', unit: '', def: 200, help: '"DC Current Gain" at the stated I_C.' },
    { key: 'vbe', label: 'V_BE(on)', unit: 'V', def: 0.65, help: '"Base-Emitter On Voltage".' },
    { key: 'vbe_ic', label: 'at collector current I_C', unit: 'A', def: 0.01, help: 'The test current of V_BE(on).' },
    { key: 'vce_sat', label: 'V_CE(sat)', unit: 'V', def: 0.2, help: '"Collector-Emitter Saturation Voltage".' },
    { key: 'ft', label: 'Transition frequency f_T', unit: 'Hz', def: 300e6, help: '"Current-Gain-Bandwidth Product".' },
  ],
  mosfet: [
    { key: 'vgs_th', label: 'Threshold V_GS(th)', unit: 'V', def: 2, help: '"Gate Threshold Voltage" (typ).' },
    { key: 'rds_on', label: 'R_DS(on)', unit: 'Ω', def: 0.02, help: '"Static Drain-Source On-Resistance".' },
    { key: 'rds_vgs', label: 'at V_GS', unit: 'V', def: 10, help: 'The gate voltage R_DS(on) is quoted at.' },
    { key: 'id_max', label: 'I_D max', unit: 'A', def: 30, help: '"Continuous Drain Current" at 25 °C.' },
    { key: 'ciss', label: 'Input capacitance C_iss', unit: 'F', def: 1.5e-9, help: '"Input Capacitance", or Q_G / V_GS.' },
    { key: 'vsd', label: 'Body diode V_SD', unit: 'V', def: 0.9, help: '"Diode Forward Voltage".' },
  ],
  opamp: [
    { key: 'gbw', label: 'Gain-bandwidth', unit: 'Hz', def: 1e6, help: '"Gain Bandwidth Product".' },
    { key: 'slew', label: 'Slew rate', unit: 'V/s', def: 0.5e6, help: '"Slew Rate". Datasheets give V/µs: 0.5 V/µs = 500k.' },
    { key: 'vos', label: 'Offset voltage', unit: 'V', def: 2e-3, help: '"Input Offset Voltage" (typ).' },
    { key: 'vout_swing_headroom', label: 'Output headroom to rails', unit: 'V', def: 1.5, help: 'Supply minus maximum output swing, 0 for rail-to-rail.' },
    { key: 'iq', label: 'Supply current', unit: 'A', def: 0.5e-3, help: '"Supply Current" per amplifier.' },
  ],
  comparator: [
    { key: 'tpd', label: 'Propagation delay', unit: 's', def: 1e-7, help: '"Propagation Delay" (typ), e.g. 1.3 µs for an LM393.' },
    { key: 'hyst', label: 'Hysteresis', unit: 'V', def: 0, help: 'Built-in input hysteresis. 0 if not given.' },
    { key: 'opendrain', label: 'Open-collector output', unit: '', def: 0, help: '1 for an open-collector / open-drain output (needs a pull-up), 0 for push-pull.' },
  ],
  relay: [
    { key: 'v_coil', label: 'Coil voltage', unit: 'V', def: 5, help: 'Nominal coil voltage.' },
    { key: 'r_coil', label: 'Coil resistance', unit: 'Ω', def: 125, help: '"Coil Resistance".' },
    { key: 'v_pickup', label: 'Pick-up voltage', unit: 'V', def: 3.75, help: '"Must Operate Voltage".' },
    { key: 'v_dropout', label: 'Drop-out voltage', unit: 'V', def: 0.5, help: '"Must Release Voltage".' },
    { key: 'contact_resistance', label: 'Contact resistance', unit: 'Ω', def: 0.1, help: '"Contact Resistance" (initial).' },
  ],
  inductor: [
    { key: 'inductance', label: 'Inductance', unit: 'H', def: 10e-6, help: 'Nominal inductance.' },
    { key: 'dcr', label: 'DC resistance', unit: 'Ω', def: 0.05, help: '"DCR" (max).' },
    { key: 'isat', label: 'Saturation current', unit: 'A', def: 3, help: '"I_sat": current where L drops by the stated percentage.' },
  ],
  capacitor: [
    { key: 'capacitance', label: 'Capacitance', unit: 'F', def: 10e-6, help: 'Nominal capacitance.' },
    { key: 'esr', label: 'ESR', unit: 'Ω', def: 0.01, help: '"ESR" at 100 kHz.' },
    { key: 'esl', label: 'ESL', unit: 'H', def: 1e-9, help: '"ESL". About 1 nH for small ceramics.' },
  ],
  switch: [
    { key: 'ron', label: 'On resistance', unit: 'Ω', def: 0.01, help: 'Contact or channel resistance when closed.' },
    { key: 'roff', label: 'Off resistance', unit: 'Ω', def: 1e9, help: 'Leakage path when open.' },
  ],
  resistor: [
    { key: 'resistance', label: 'Resistance', unit: 'Ω', def: 1000, help: 'Nominal value.' },
  ],
};

/** The quick-model kind worth offering ("Quick model…" in the menus, the dialog tab, the inspector): none for resistors
 *  and capacitors, whose datasheet basics are just the value the inspector already edits. */
export function quickKindOf(p: Pick<BscPart, 'type' | 'variant' | 'p'>): QuickKind | null {
  const k = kindOf(p);
  return k === 'resistor' || k === 'capacitor' ? null : k;
}

export function kindOf(p: Pick<BscPart, 'type' | 'variant' | 'p'>): QuickKind | null {
  switch (p.type) {
    case 'diode': return p.variant === 'zener' ? 'zener' : 'diode';
    case 'led': return 'led';
    case 'npn': case 'pnp': return 'bjt';
    case 'nmos': case 'pmos': return 'mosfet';
    case 'opamp': return 'opamp';
    case 'comparator': return 'comparator';
    case 'vswitch': return p.variant === 'relay' ? 'relay' : 'switch';
    case 'relay': return 'relay';
    case 'ind': return 'inductor';
    case 'cap': return 'capacitor';
    case 'switch': return 'switch';
    case 'res': return 'resistor';
    default: return null;
  }
}

const VT = 0.025852;
const pos = (v: number | undefined, d: number) => (v !== undefined && isFinite(v) && v > 0 ? v : d);

/** Local fit (BSPART.md §10 rules); `type` is the part's type (a P-channel threshold is negative, a relay part reads
 *  its coil and contacts under its own keys). */
export function fitLocal(kind: QuickKind, f: Record<string, number>, type?: string): Record<string, number> {
  switch (kind) {
    case 'diode': {
      const n = 1.8, vf = pos(f.vf, 1), iF = pos(f.vf_if, 1);
      return { n, is: iF / (Math.exp(vf / (n * VT)) - 1), bv: pos(f.vrrm, 1000), ibv: pos(f.ir, 5e-6), cj0: f.cj ?? 0, tt: (f.trr ?? 0) / 1.5 };
    }
    case 'zener': return { n: 1.5, is: 1e-14, bv: pos(f.vz, 5.1), ibv: pos(f.vz_iz, 0.01), rs: f.zzt ?? 1 };
    case 'led': { const n = 1.9, vf = pos(f.vf, 2), iF = pos(f.vf_if, 0.02), rs = f.rs ?? 2; return { n, rs, is: iF / (Math.exp((vf - iF * rs) / (n * VT)) - 1) }; }
    case 'bjt': {
      const bf = pos(f.hfe, 200), ic = pos(f.vbe_ic, 0.01), vbe = pos(f.vbe, 0.65);
      return { bf, is: ic / Math.exp(vbe / VT), tf: 1 / (2 * Math.PI * pos(f.ft, 300e6)), ...(f.vce_sat ? { rc: Math.max(0, (f.vce_sat - 0.05) / ic) } : {}) };
    }
    case 'mosfet': {
      // as bs-parts quick_model: level-1 triode 1/Rds = kp (Vgs - Vth); C_rss about 0.1 C_iss; a body diode on parts rated 1 A or more
      const vth = Math.abs(pos(Math.abs(f.vgs_th), 2)), vgs = Math.abs(pos(Math.abs(f.rds_vgs), 10)), r = pos(f.rds_on, 0.02), ci = f.ciss ?? 0;
      return { vto: type === 'pmos' ? -vth : vth, kp: 1 / (r * Math.max(0.2, vgs - vth)), lambda: 0.01, cgs: 0.9 * ci, cgd: 0.1 * ci, ...(pos(f.id_max, 0) >= 1 ? { bodyDiode: 1 } : {}) };
    }
    case 'opamp': return { gbw: pos(f.gbw, 1e6), slew: pos(f.slew, 5e5), vos: f.vos ?? 0, rail: f.vout_swing_headroom ?? 0, iq: f.iq ?? 1e-3 };
    case 'comparator': return { tpd: pos(f.tpd, 1e-7), hyst: Math.max(0, f.hyst ?? 0), opendrain: f.opendrain ? 1 : 0 };
    // a relay part (ext/relay.rs) reads vcoil / rcoil / vpick / vdrop; a voltage-controlled switch von / voff
    case 'relay': return type === 'vswitch'
      ? { von: pos(f.v_pickup, 3.75), voff: f.v_dropout ?? 0.5, ron: pos(f.contact_resistance, 0.1), roff: 1e9 }
      : { vcoil: pos(f.v_coil, 5), rcoil: pos(f.r_coil, 125), vpick: pos(f.v_pickup, 3.75), vdrop: f.v_dropout ?? 0.5, ron: pos(f.contact_resistance, 0.1) };
    case 'inductor': return { l: pos(f.inductance, 1e-5), dcr: f.dcr ?? 0, isat: f.isat ?? 0 };
    case 'capacitor': return { c: pos(f.capacitance, 1e-5), esr: f.esr ?? 0, esl: f.esl ?? 0 };
    case 'switch': return { ron: pos(f.ron, 0.01), roff: pos(f.roff, 1e9) };
    case 'resistor': return { r: pos(f.resistance, 1000) };
  }
}

/** Our quick-field keys -> bs-parts quick_model keys (crates/bs-parts/src/quick.rs). */
const WASM_KEYS: Record<string, string> = {
  vf_if: 'if', vrrm: 'vbr', ir: 'ibr', vz_iz: 'iz', zzt: 'zz', vgs_th: 'vth', rds_vgs: 'vgs', vout_swing_headroom: 'rail',
  v_pickup: 'v_pick', v_dropout: 'v_drop', contact_resistance: 'r_contact', inductance: 'l', capacitance: 'c', resistance: 'r',
};
/** bs-parts kind for a part (npn / pnp, nmos / pmos, schottky keep their own fit). */
export function wasmKind(kind: QuickKind, p?: Pick<BscPart, 'type' | 'variant'>): string {
  if ((kind === 'bjt' || kind === 'mosfet') && p) return p.type;
  if (kind === 'diode' && p?.variant === 'schottky') return 'schottky';
  return kind;
}

/** WASM bs-parts quickModel when the package exports it (same fit as the CLI and the AI tools), else the local fit. */
export async function quickModel(kind: QuickKind, f: Record<string, number>, part?: Pick<BscPart, 'type' | 'variant'> & Partial<Pick<BscPart, 'p'>>):
  Promise<{ params: Record<string, number>; source: 'wasm' | 'local'; notes?: string[]; error?: string }> {
  // the keys depend on the part: a relay part reads vcoil / rcoil / vpick / vdrop (bs-parts gives these), a voltage-controlled
  // switch von / voff, so both take the local fit for their own type
  if (kind === 'relay' && part) return { params: fitLocal(kind, f, part.type), source: 'local' };
  if (wasmAvailable()) {
    try {
      const m = await loadWasmModule();
      const fn = m.quickModel ?? m.quick_model;
      if (typeof fn === 'function') {
        const fields: Record<string, number> = {};
        for (const [k, v] of Object.entries(f)) fields[WASM_KEYS[k] ?? k] = v;
        const r = fn(wasmKind(kind, part), JSON.stringify(fields));
        const q = typeof r === 'string' ? JSON.parse(r) : r;
        const params = (q?.p ?? q?.params ?? q) as Record<string, number>;
        if (params && typeof params === 'object') {
          // the fitter fills in an LED's colour and a switch's state: those belong to the part, not to the datasheet
          // (Apply turned a green LED red and closed an open switch)
          for (const k of ['color', 'closed']) if (k in params && part?.p?.[k] !== undefined) params[k] = part.p[k] as number;
          let notes: string[] | undefined = Array.isArray(q?.notes) ? q.notes.map(String) : undefined;
          // an engine package built before bs-parts set TF from fT: the BJT does have a transit time
          if (kind === 'bjt' && params.tf === undefined && f.ft > 0) { params.tf = 1 / (2 * Math.PI * f.ft); notes = notes?.filter(n => !/^fT recorded/.test(n)); }
          return { params, source: 'wasm', notes };
        }
      }
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err?.name === 'QuickModelError') return { params: fitLocal(kind, f, part?.type), source: 'local', error: err.message };
    }
  }
  return { params: fitLocal(kind, f, part?.type), source: 'local' };
}

/** Quick keys that are test conditions of another quantity: key -> [quantity, condition]. */
export const COND: Record<string, [string, string]> = { vf_if: ['vf', 'if'], vz_iz: ['vz', 'iz'], vbe_ic: ['vbe', 'ic'], rds_vgs: ['rds_on', 'vgs'] };

/** Quick fields read back from a .bspart document (typ, else max, else min; conditions from the quantity). */
export function fieldsFromBspart(j: any, kind: QuickKind): Record<string, number> {
  const out: Record<string, number> = {};
  const secs: Record<string, any> = { ...(j?.electrical ?? {}), ...(j?.noise ?? {}) };
  for (const f of QUICK[kind]) {
    const c = COND[f.key];
    if (c) { const v = secs[c[0]]?.conditions?.[c[1]]; if (typeof v === 'number') out[f.key] = v; continue; }
    const q = secs[f.key];
    const v = q?.typ ?? q?.max ?? q?.min;
    if (typeof v === 'number') out[f.key] = v;
  }
  return out;
}

/** .bspart electrical section from quick fields (conditions folded into their quantity). */
export function bspartElectrical(kind: QuickKind, f: Record<string, number>): Record<string, unknown> {
  const el: Record<string, any> = {};
  for (const q of QUICK[kind]) {
    if (COND[q.key] || f[q.key] === undefined) continue;
    el[q.key] = { typ: f[q.key], unit: q.unit === 'Ω' ? 'Ohm' : q.unit };
  }
  for (const [k, [base, cond]] of Object.entries(COND)) if (f[k] !== undefined && el[base]) el[base].conditions = { [cond]: f[k] };
  return el;
}

export const BSPART_KIND: Record<QuickKind, string> = {
  diode: 'diode.rectifier', zener: 'diode.zener', led: 'diode.led', bjt: 'transistor.npn', mosfet: 'transistor.nmos', opamp: 'analog.opamp', comparator: 'analog.comparator',
  relay: 'electromech.relay', inductor: 'passive.inductor', capacitor: 'passive.capacitor', switch: 'electromech.switch', resistor: 'passive.resistor',
};
/** .bspart kind for a part: PNP / P-MOSFET / Schottky keep their own (a pnp saved as transistor.npn fails validation). */
export function bspartKind(kind: QuickKind, p: Pick<BscPart, 'type' | 'variant'>): string {
  if (p.type === 'pnp' || p.type === 'pmos') return `transistor.${p.type}`;
  if (kind === 'diode' && p.variant === 'schottky') return 'diode.schottky';
  return BSPART_KIND[kind];
}

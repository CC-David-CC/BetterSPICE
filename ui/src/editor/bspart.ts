// .bspart (docs/BSPART.md) -> placeable part: draft device type + variant + live parameters + model name, and the
// custom symbol (`symbol` section, docs/SYMBOL_FORMAT.md) with its device-pin mapping. Every failure throws an
// Error with the exact reason, so AI agents (create_part / place_part) and the library show it unchanged.
import { CATALOG, mosFitDefaults } from './symbols/catalog';
import { auditSymbol, type SymbolDoc } from './symbols/usersym';

import TEMPLATE_INDEX from '../../../parts/templates/index.json';

/** Variants the device needs for a kind (the template index only names the device). */
const KIND_VARIANT: Record<string, string> = {
  'diode.rectifier': 'rectifier', 'diode.signal': 'signal', 'diode.schottky': 'schottky', 'diode.zener': 'zener', 'diode.tvs': 'tvs',
  'analog.opamp': '5pin', 'regulator.ldo': 'ldo', 'regulator.buck': 'buck', 'regulator.boost': 'boost', 'regulator.chargepump': 'chargepump',
};
interface IndexEntry { kind: string; device: string; params?: Record<string, string>; percent?: string[] }
/** kind -> [device, variant]: every template in parts/templates/index.json (docs/BSPART.md §3, DEVICES / DEVICES_EXT types). */
export const KIND_DEVICE: Record<string, [string, string | null]> = {};
/** kind -> field key -> device parameter (extended templates: the generic mapping of docs/BSPART.md §9) */
const KIND_PARAMS: Record<string, { params: Record<string, string>; percent: Set<string> }> = {};
for (const t of TEMPLATE_INDEX as IndexEntry[]) {
  if (!t?.kind) continue;
  if (t.device) KIND_DEVICE[t.kind] = [t.device, KIND_VARIANT[t.kind] ?? null];
  if (t.params) KIND_PARAMS[t.kind] = { params: t.params, percent: new Set(t.percent ?? []) };
}
// kinds used by older .bspart files and generic subcircuits; generic.device: any device type, named by model.live.device
for (const [k, v] of Object.entries({ 'diode.signal': ['diode', 'signal'], 'transistor.njf': ['njf', null], 'transistor.pjf': ['pjf', null], 'generic.subckt': ['subckt', null], 'generic.device': ['subckt', null] } as Record<string, [string, string | null]>)) if (!KIND_DEVICE[k]) KIND_DEVICE[k] = v;

/** Every known kind with its device type and whether this build has that device (e2e: all must be true). */
export function kindDeviceReport(): { kind: string; type: string; known: boolean }[] {
  return Object.entries(KIND_DEVICE).map(([kind, [type]]) => ({ kind, type, known: !!CATALOG[type] }));
}

export interface PartDraft {
  /** reference used by place_part (identity.mpn) */
  ref: string;
  type: string;
  variant?: string;
  p: Record<string, any>;
  /** custom symbol (from the .bspart `symbol` section), with its id */
  symbol?: SymbolDoc;
  /** symbol pin numbers per device pin (device order); a list ties several package pins to one device pin */
  symPins?: (string | string[])[];
  name: string;
  description?: string;
}

const Vt = 0.025852;
/** typ, else the midpoint of min / max, else min or max; bare numbers are typ. */
export function qval(q: any): number | undefined {
  if (typeof q === 'number') return q;
  if (!q || typeof q !== 'object') return undefined;
  if (typeof q.typ === 'number') return q.typ;
  if (typeof q.min === 'number' && typeof q.max === 'number') return (q.min + q.max) / 2;
  if (typeof q.max === 'number') return q.max;
  if (typeof q.min === 'number') return q.min;
  return undefined;
}
const cond = (q: any, k: string): number | undefined => (q && typeof q === 'object' && typeof q.conditions?.[k] === 'number' ? q.conditions[k] : undefined);
/** typ, else max, else min (the value bs-parts reads for V_F and R_DS(on)) */
const tmm = (q: any): number | undefined => (typeof q === 'number' ? q : q && typeof q === 'object' ? (typeof q.typ === 'number' ? q.typ : typeof q.max === 'number' ? q.max : typeof q.min === 'number' ? q.min : undefined) : undefined);

/** Device type, variant and live parameters a .bspart maps to: the rules of crates/bs-parts `to_bsc_part` (docs/BSPART.md
 *  §10, and §9 for the extended kinds, whose fields name the parameter they fill), so a part placed in the editor
 *  simulates with the values the Part Wizard or an agent wrote. model.live (device, variant, p) is applied by the caller. */
export function liveMapping(bs: any): { type?: string; variant?: string; p: Record<string, any> } {
  // every section the reader looks in (bs-parts Part::get): electrical, noise, thermal, package.fields
  const e = { ...(bs.package?.fields || {}), ...(bs.thermal || {}), ...(bs.noise || {}), ...(bs.electrical || {}) };
  const v = (k: string) => qval(e[k]);
  const p: Record<string, any> = {};
  const put = (k: string, x: number | undefined) => { if (x !== undefined && isFinite(x)) p[k] = x; };
  const id = bs.identity || {};
  const kind = String(bs.kind);
  let type: string | undefined, variant: string | undefined = KIND_VARIANT[kind];
  const diodeIs = (n: number) => {
    const vf = tmm(e.vf);
    if (vf === undefined) return undefined;
    const i = cond(e.vf, 'if') ?? 0.01;
    return i / (Math.exp(vf / (n * Vt)) - 1);
  };
  switch (kind) {
    case 'passive.resistor': put('r', v('resistance')); break;
    case 'passive.capacitor': put('c', v('capacitance')); put('esr', v('esr')); break;
    case 'passive.inductor': put('l', v('inductance')); put('dcr', v('dcr')); break;
    case 'passive.transformer': {
      put('lp', v('lp')); put('ratio', v('turns_ratio'));
      const ll = v('leakage_inductance'), lp = v('lp');
      put('k', v('coupling') ?? (ll !== undefined && lp !== undefined && lp > 0 && ll < lp ? Math.sqrt(1 - ll / lp) : undefined));
      break;
    }
    case 'diode.rectifier': case 'diode.schottky': case 'diode.signal': {
      const sch = kind === 'diode.schottky';
      variant = sch ? 'schottky' : kind === 'diode.signal' || (v('if_avg') ?? 1) < 0.5 ? 'signal' : 'rectifier';
      const n = v('n_ideality') ?? (sch ? 1.0 : 1.8);
      p.n = n; put('is', diodeIs(n)); put('rs', v('rs')); put('bv', v('vrrm')); put('cj0', v('cj'));
      const trr = v('trr'); if (trr !== undefined) p.tt = trr / 1.5;
      break;
    }
    case 'diode.zener': {
      const q = e.vf, vf = (q && typeof q === 'object' ? q.typ ?? q.max : undefined) ?? 0.8, i = cond(q, 'if') ?? 0.01;
      p.n = 1.5; put('is', i / (Math.exp(vf / (1.5 * Vt)) - 1));
      // V_Z is quoted at I_ZT across the whole part: the junction breaks down at V_Z − I_ZT·Z_ZT, the rest drops in rs
      const vz = v('vz'), iz = cond(e.vz, 'iz') ?? 0.005, zz = v('zzt');
      put('bv', vz !== undefined ? vz - iz * (zz ?? 0) : undefined); p.ibv = iz; put('rs', zz);
      break;
    }
    case 'diode.tvs': {
      const vbr = v('vbr'), vc = v('vc'), ipp = v('ipp');
      p.n = 1.5; p.is = 1e-12; put('bv', vbr); p.ibv = cond(e.vbr, 'iz') ?? 1e-3;
      if (vbr !== undefined && vc !== undefined && ipp) put('rs', Math.max(0, (vc - vbr) / ipp));
      put('cj0', v('cj'));
      break;
    }
    case 'diode.led': {
      const n = v('n_ideality') ?? 1.9, rs = v('rs') ?? 2, vf = v('vf') ?? 2, i = cond(e.vf, 'if') ?? 0.02;
      const vj = Math.max(vf - i * rs, 0.3);
      put('is', i / (Math.exp(vj / (n * Vt)) - 1)); p.n = n; p.rs = rs;
      if (id.color) p.color = id.color;
      break;
    }
    case 'transistor.npn': case 'transistor.pnp': {
      put('bf', v('hfe')); put('vaf', v('vaf'));
      if (e.vbe !== undefined) { const vbe = Math.abs(v('vbe') ?? 0.65), ic = Math.abs(cond(e.vbe, 'ic') ?? 0.01); put('is', ic / Math.exp(vbe / Vt)); }
      put('cjc', v('cob')); put('cje', v('cib'));
      break;
    }
    case 'transistor.nmos': case 'transistor.pmos': {
      const nch = kind.endsWith('nmos'), vt0 = v('vgs_th');
      const rds = tmm(e.rds_on) ?? 1, vgs = Math.abs(cond(e.rds_on, 'vgs') ?? 10);
      if (vt0 !== undefined) {
        const vth = Math.abs(vt0);
        p.vto = nch ? vth : -vth;
        put('kp', vgs > vth ? 1 / (rds * (vgs - vth)) : 1 / rds);
      }
      const ciss = v('ciss'), crss = v('crss');
      if (ciss !== undefined && crss !== undefined) { p.cgs = Math.max(0, ciss - crss); p.cgd = crss; }
      const pins: any[] = Array.isArray(bs.package?.pins) ? bs.package.pins : [];
      const power = (v('id_max') ?? 0) >= 1;
      if (power || pins.filter(x => x?.number !== 'tab').length === 3) p.bodyDiode = 1;
      variant = power ? 'power' : 'enh';
      break;
    }
    case 'transistor.jfet': {
      type = id.polarity === 'p' ? 'pjf' : 'njf';
      const voff = v('vgs_off'), idss = v('idss');
      put('vto', voff); if (voff && idss !== undefined) put('beta', idss / (voff * voff));
      break;
    }
    case 'transistor.igbt': {
      const vth = v('vge_th'); put('vth', vth); put('vce_sat', v('vce_sat'));
      const ic = cond(e.vce_sat, 'ic'), vge = cond(e.vce_sat, 'vgs');
      if (vth !== undefined && ic !== undefined && vge !== undefined && vge > vth) put('kp', 2 * ic / ((vge - vth) * (vge - vth)));
      break;
    }
    case 'analog.opamp': {
      const a = v('avol'); if (a !== undefined) p.gain = Math.pow(10, a / 20);
      put('gbw', v('gbw')); put('slew', v('slew')); put('vos', v('vos')); put('iq', v('iq')); put('rout', v('rout')); put('rail', v('vout_swing_headroom'));
      break;
    }
    case 'analog.comparator': put('tpd', v('tpd')); put('hyst', v('hyst')); p.opendrain = (v('output_type') ?? 0) >= 0.5 ? 1 : 0; break;
    case 'analog.reference': if (id.topology === 'shunt') variant = 'shunt'; put('v', v('vref')); put('rout', v('zout')); break;
    case 'analog.timer555': break;
    case 'regulator.ldo': put('vset', v('vout')); put('vdo', v('vdo')); put('iq', v('iq')); put('ilim', v('ilim') ?? v('iout_max')); put('psrr_db', v('psrr')); put('noise_vrms', v('noise')); break;
    case 'regulator.buck': case 'regulator.boost': {
      const vout = v('vout'); put('vset', vout); put('eff', v('eff')); put('fsw', v('fsw')); put('ilim', v('iout_max')); put('iq', v('iq'));
      const r = v('vripple'); if (r !== undefined && vout) put('ripple', r / Math.abs(vout));
      const tss = v('t_ss'); if (tss !== undefined) put('tau', tss / 3);
      break;
    }
    case 'regulator.chargepump': put('mode', v('mode')); put('rout', v('rout')); put('iq', v('iq')); put('ilim', v('ilim')); put('fsw', v('fsw')); break;
    case 'logic.gate': if (id.function) type = String(id.function); put('vdd', v('vcc')); put('tpd', v('tpd')); break;
    case 'digital.mcu':
      p.inputs = 1; p.outputs = 1; put('bits', v('adc_bits')); put('fs', v('adc_rate')); put('vref', v('vref')); put('vhi', v('vdd')); put('rout', v('io_rout')); put('tr', v('t_rise'));
      p.code = '// write the firmware here\nfn init(s) { }\nfn step(s, t, ain) { }\n';
      break;
    case 'controller.pwm': {
      variant = id.variant || 'vmode';
      for (const k of ['vref', 'fsw', 'dmax', 'dmin', 'ea_gm', 'ea_gbw', 'cs_limit', 'cs_gain', 'slope', 'ss_time', 'uvlo_on', 'uvlo_off', 'deadtime', 'ton', 'blanking']) put(k, v(k));
      const g = v('ea_gain'); if (g !== undefined) put('ea_gain', Math.pow(10, g / 20));
      put('gate_drive', v('gate_source'));
      // the engine checks uvlo_off < uvlo_on with uvlo_off defaulting to 4 V: an EN-pin threshold (1.2 V) alone failed
      if (p.uvlo_on !== undefined && p.uvlo_off === undefined) p.uvlo_off = Math.max(p.uvlo_on - 0.5, 0);
      break;
    }
    case 'driver.gate': variant = id.variant || 'low'; for (const k of ['src_a', 'snk_a', 'tpd', 'vdd_uvlo', 'deadtime']) put(k, v(k)); break;
    case 'controller.led': variant = id.variant || 'buck_cc'; put('vcs', v('vcs')); put('fsw', v('fsw')); break;
    case 'controller.charger': variant = id.variant || 'cccv'; for (const k of ['vfloat', 'ichg', 'iterm', 'precharge']) put(k, v(k)); break;
    case 'converter.adc': put('bits', v('bits')); put('fs', v('fs')); put('vref', v('vref')); p.arch = (v('arch_sd') ?? 0) >= 0.5 ? 'sigma_delta' : 'sar'; break;
    case 'converter.dac': put('bits', v('bits')); put('vref', v('vref')); put('tsettle', v('tsettle')); break;
    case 'timing.pll': put('f0', v('f0')); put('kvco', v('kvco')); put('vhi', v('vhi')); break;
    default: {
      // extended kinds (and relay / fuse / crystal): each template field names the device parameter it fills
      const m = KIND_PARAMS[kind];
      if (m) for (const [key, param] of Object.entries(m.params)) { const x = v(key); put(param, x !== undefined && m.percent.has(key) ? x / 100 : x); }
      if (id.variant) variant = String(id.variant);
    }
  }
  return { type, variant, p };
}

/** Live parameters from datasheet quantities (kept for callers that only want the parameters). */
export function deriveParams(bs: any, _type?: string, _variant?: string): Record<string, any> { return liveMapping(bs).p; }

const norm = (s: string) => String(s).toLowerCase().replace(/−/g, '-').replace(/\s+/g, '');
/** bspart pin function names that differ from the catalog's device pin names */
const FN_ALIAS: Record<string, Record<string, string>> = { ctrl: { ain: 'ain0', out: 'out0' } };

/** The vendor model a part carries (model.spice, an imported model), as to_bsc_part (bs-parts) sets it: p.model is the
 *  model's name (else the MPN), p.modelText its text, and for a subcircuit p.pinmap, the node each device pin connects
 *  to (model.live.pins: device pin -> package pin; model.spice.pins: node order -> package pin). The circuit then carries
 *  the model and Simulate runs it on any computer. */
function spiceInto(bs: any, p: Record<string, any>, devNames: string[], type: string) {
  const sp = bs.model?.spice;
  if (!sp || typeof sp !== 'object') return;
  if (typeof sp.name === 'string' && sp.name.trim()) p.model = sp.name;
  if (typeof sp.text === 'string' && sp.text.trim()) p.modelText = sp.text;
  if (sp.type !== 'subckt') return;
  const live = bs.model?.live?.pins && typeof bs.model.live.pins === 'object' ? bs.model.live.pins : {};
  const pkg: any[] = Array.isArray(bs.package?.pins) ? bs.package.pins : [];
  const nodes: string[] = Array.isArray(sp.pins) ? sp.pins.map(String) : [];
  const alias = FN_ALIAS[type] || {};
  const pinOf = (dn: string, k: number): string | undefined => {
    if (Object.keys(live).length) { const v = live[dn] ?? live[norm(dn)] ?? live[dn.replace(/−/g, '-')]; return v === undefined ? undefined : String(Array.isArray(v) ? v[0] : v); }
    const f = pkg.find(x => { const fn = norm(x.function || ''); return fn === norm(dn) || alias[fn] === dn; });
    if (f) return String(f.number);
    return type === 'subckt' && pkg[k] ? String(pkg[k].number) : undefined;
  };
  p.pinmap = devNames.map((dn, k) => { const num = pinOf(dn, k), i = num === undefined ? -1 : nodes.indexOf(num); return i >= 0 ? i : k; });
}

/** Validate a .bspart object for placing and turn it into a part draft. Throws with the exact problem. */
export function bspartToDraft(bs: any): PartDraft {
  if (!bs || typeof bs !== 'object' || Array.isArray(bs)) throw new Error('bspart: expected a JSON object (docs/BSPART.md)');
  if (typeof bs.bspart !== 'string' || !/^1\./.test(bs.bspart)) throw new Error(`bspart: version ${JSON.stringify(bs.bspart)} is not supported. This reader handles 1.x`);
  const mpn = bs.identity?.mpn;
  if (typeof mpn !== 'string' || !mpn.trim()) throw new Error('identity.mpn: missing. Every part needs its manufacturer part number');
  const kd = KIND_DEVICE[bs.kind];
  if (!kd) throw new Error(`kind: ${JSON.stringify(bs.kind)} is not a known kind. Expected one of ${Object.keys(KIND_DEVICE).join(', ')}`);
  const live = bs.model?.live || {};
  const mapped = liveMapping(bs);
  if (bs.kind === 'generic.device' && !(typeof live.device === 'string' && live.device)) throw new Error('model.live.device: missing. A generic.device part names the device type it simulates as (docs/BSPART.md §3)');
  const type: string = typeof live.device === 'string' && live.device ? live.device : mapped.type ?? kd[0];
  const info = CATALOG[type];
  if (!info) throw new Error(`model.live.device: "${type}" is not a device type of this build`);
  let variant: string | undefined = live.variant ?? mapped.variant ?? bs.identity?.variant ?? undefined;
  if (variant && info.variants && !info.variants.some(x => x.id === variant)) variant = info.variants[0].id;
  if (!variant && info.variants) variant = type === 'opamp' ? '5pin' : info.variants[0].id;
  const vp = variant ? info.variantParams?.[variant] : undefined;
  const own = { ...mapped.p, ...(live.p && typeof live.p === 'object' ? live.p : {}) };
  // a MOSFET's datasheet values are its whole model: not mixed with the generic part's presets (a power symbol's VDMOS one)
  const p: Record<string, any> = { ...info.params, ...(vp || {}), ...mosFitDefaults(type, variant, own), ...own };
  if (type === 'reg' && variant) p.kind = variant;
  p.model = mpn;
  spiceInto(bs, p, info.pinNames(variant, p), type);
  const draft: PartDraft = { ref: mpn, type, variant, p, name: mpn, description: bs.identity?.description };
  if (bs.symbol === undefined || bs.symbol === null) return draft;
  // custom symbol: validate against the package pins, then map every device pin to symbol pins
  const pkgPins: any[] = Array.isArray(bs.package?.pins) ? bs.package.pins : [];
  const sym: SymbolDoc = { ...bs.symbol, id: bs.symbol.id || mpn.toLowerCase().replace(/[^a-z0-9._-]+/g, '-') };
  const a = auditSymbol(sym, pkgPins.map(x => String(x.number)));
  if (a.errors.length) throw new Error(`symbol.${a.errors[0]}${a.errors.length > 1 ? ` (and ${a.errors.length - 1} more symbol errors)` : ''}`);
  draft.symbol = sym;
  const devNames = info.pinNames(variant, p);
  const alias = FN_ALIAS[type] || {};
  const symNums = new Set(sym.pins.map(x => x.number));
  const symPins: (string | string[])[] = [];
  for (const dn of devNames) {
    let nums: string[] = [];
    const lp = live.pins && typeof live.pins === 'object' ? live.pins[dn] ?? live.pins[norm(dn)] ?? live.pins[dn.replace(/−/g, '-')] : undefined;
    if (lp !== undefined) nums = (Array.isArray(lp) ? lp : [lp]).map(String);
    else nums = pkgPins.filter(x => { const f = norm(x.function || ''); return f === norm(dn) || alias[f] === dn; }).map(x => String(x.number));
    nums = nums.filter(n => symNums.has(n));
    if (!nums.length) {
      // a symbol pin with the device pin's name also counts (symbols drawn without a package table)
      const byName = sym.pins.find(x => norm(x.name) === norm(dn));
      if (byName) nums = [byName.number];
    }
    if (!nums.length) throw new Error(`symbol: device pin "${dn}" of ${type}${variant ? ' (' + variant + ')' : ''} is not on the symbol. Give a package pin the function "${dn.replace(/−/g, '-').toLowerCase()}" or map it in model.live.pins`);
    symPins.push(nums.length === 1 ? nums[0] : nums);
  }
  draft.symPins = symPins;
  return draft;
}

/** The part object for an `add` op from a draft (pins are computed from `at` / rot by the op). */
export function draftPart(d: PartDraft): Record<string, any> {
  const part: Record<string, any> = { type: d.type, p: { ...d.p } };
  if (d.variant) part.variant = d.variant;
  if (d.symbol) { part.symbol = d.symbol.id; part.symPins = d.symPins; }
  return part;
}

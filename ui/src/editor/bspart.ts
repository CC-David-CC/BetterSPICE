// .bspart (docs/BSPART.md) -> placeable part: draft device type + variant + live parameters + model name, and the
// custom symbol (`symbol` section, docs/SYMBOL_FORMAT.md) with its device-pin mapping. Every failure throws an
// Error with the exact reason, so AI agents (create_part / place_part) and the library show it unchanged.
import { CATALOG } from './symbols/catalog';
import { auditSymbol, type SymbolDoc } from './symbols/usersym';

/** kind -> [device, variant] (docs/BSPART.md §3). Variant null = the device default or from identity. */
export const KIND_DEVICE: Record<string, [string, string | null]> = {
  'passive.resistor': ['res', null], 'passive.capacitor': ['cap', null], 'passive.inductor': ['ind', null],
  'passive.transformer': ['xfmr', null], 'passive.fuse': ['fuse', null], 'electromech.relay': ['vswitch', null],
  'diode.rectifier': ['diode', 'rectifier'], 'diode.signal': ['diode', 'signal'], 'diode.schottky': ['diode', 'schottky'], 'diode.zener': ['diode', 'zener'],
  'diode.tvs': ['diode', 'tvs'], 'diode.led': ['led', null],
  'transistor.npn': ['npn', null], 'transistor.pnp': ['pnp', null], 'transistor.nmos': ['nmos', null], 'transistor.pmos': ['pmos', null],
  'transistor.jfet': ['njf', null], 'transistor.njf': ['njf', null], 'transistor.pjf': ['pjf', null], 'transistor.igbt': ['igbt', null],
  'analog.opamp': ['opamp', '5pin'], 'analog.comparator': ['comparator', null], 'analog.reference': ['vref', null], 'analog.timer555': ['timer555', null],
  'regulator.ldo': ['reg', 'ldo'], 'regulator.buck': ['reg', 'buck'], 'regulator.boost': ['reg', 'boost'], 'regulator.chargepump': ['reg', 'chargepump'],
  'logic.gate': ['not', null], 'digital.mcu': ['ctrl', null], 'controller.pwm': ['pwmctl', null], 'driver.gate': ['gatedrv', null],
  'controller.led': ['ledctl', null], 'controller.charger': ['chgctl', null], 'converter.adc': ['adc', null], 'converter.dac': ['dac', null],
  'timing.pll': ['vco', null], 'generic.subckt': ['subckt', null],
};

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

/** Live parameters from datasheet quantities (docs/BSPART.md §10, the direct mappings). model.live.p overrides. */
export function deriveParams(bs: any, type: string, variant: string | undefined): Record<string, any> {
  const e = { ...(bs.electrical || {}), ...(bs.noise || {}) };
  const v = (k: string) => qval(e[k]);
  const p: Record<string, any> = {};
  const put = (k: string, x: number | undefined) => { if (x !== undefined && isFinite(x)) p[k] = x; };
  switch (type) {
    case 'res': put('r', v('resistance')); break;
    case 'cap': put('c', v('capacitance')); put('esr', v('esr')); break;
    case 'ind': put('l', v('inductance')); put('dcr', v('dcr')); break;
    case 'diode': case 'led': {
      const n = v('n_ideality') ?? (type === 'led' ? 1.9 : variant === 'schottky' ? 1.0 : variant === 'zener' ? 1.5 : 1.8);
      const vf = v('vf'), iF = cond(e.vf, 'if');
      if (vf !== undefined && iF !== undefined) { p.n = n; put('is', iF / (Math.exp(vf / (n * Vt)) - 1)); }
      put('rs', v('rs')); put('bv', variant === 'zener' ? v('vz') : variant === 'tvs' ? v('vbr') : v('vrrm')); put('cj0', v('cj'));
      const trr = v('trr'); if (trr !== undefined) p.tt = trr / 1.5;
      if (type === 'led' && bs.identity?.color) p.color = bs.identity.color;
      break;
    }
    case 'npn': case 'pnp': {
      put('bf', v('hfe')); put('vaf', v('vaf'));
      const vbe = v('vbe'), ic = cond(e.vbe, 'ic');
      if (vbe !== undefined && ic !== undefined) put('is', ic / Math.exp(Math.abs(vbe) / Vt));
      put('cjc', v('cob')); put('cje', v('cib'));
      break;
    }
    case 'nmos': case 'pmos': {
      const vth = v('vgs_th');
      if (vth !== undefined) p.vto = type === 'pmos' ? -Math.abs(vth) : Math.abs(vth);
      const ron = v('rds_on'), vgs = cond(e.rds_on, 'vgs');
      if (ron && vgs !== undefined && vth !== undefined && Math.abs(vgs) > Math.abs(vth)) put('kp', 1 / (ron * (Math.abs(vgs) - Math.abs(vth))));
      const ciss = v('ciss'), crss = v('crss');
      if (ciss !== undefined && crss !== undefined) { p.cgs = ciss - crss; p.cgd = crss; }
      break;
    }
    case 'opamp': { const a = v('avol'); if (a !== undefined) p.gain = Math.pow(10, a / 20); put('gbw', v('gbw')); put('slew', v('slew')); put('vos', v('vos')); put('iq', v('iq')); put('rout', v('rout')); break; }
    case 'vref': put('v', v('vref')); put('rout', v('zout')); break;
    case 'reg': {
      put('vset', v('vout')); put('vdo', v('vdo')); put('iq', v('iq')); put('ilim', v('ilim') ?? v('iout_max'));
      put('eff', v('eff')); put('fsw', v('fsw')); put('rout', v('rout'));
      if (variant) p.kind = variant;
      break;
    }
  }
  return p;
}

const norm = (s: string) => String(s).toLowerCase().replace(/−/g, '-').replace(/\s+/g, '');
/** bspart pin function names that differ from the catalog's device pin names */
const FN_ALIAS: Record<string, Record<string, string>> = { ctrl: { ain: 'ain0', out: 'out0' } };

/** Validate a .bspart object for placing and turn it into a part draft. Throws with the exact problem. */
export function bspartToDraft(bs: any): PartDraft {
  if (!bs || typeof bs !== 'object' || Array.isArray(bs)) throw new Error('bspart: expected a JSON object (docs/BSPART.md)');
  if (typeof bs.bspart !== 'string' || !/^1\./.test(bs.bspart)) throw new Error(`bspart: version ${JSON.stringify(bs.bspart)} is not supported; this reader handles 1.x`);
  const mpn = bs.identity?.mpn;
  if (typeof mpn !== 'string' || !mpn.trim()) throw new Error('identity.mpn: missing; every part needs its manufacturer part number');
  const kd = KIND_DEVICE[bs.kind];
  if (!kd) throw new Error(`kind: ${JSON.stringify(bs.kind)} is not a known kind; expected one of ${Object.keys(KIND_DEVICE).join(', ')}`);
  const live = bs.model?.live || {};
  let type = typeof live.device === 'string' && live.device ? live.device : kd[0];
  if (bs.kind === 'logic.gate' && !live.device) type = String(bs.identity?.function || 'not');
  if (bs.kind === 'transistor.jfet' && !live.device) type = bs.identity?.polarity === 'p' ? 'pjf' : 'njf';
  const info = CATALOG[type];
  if (!info) throw new Error(`model.live.device: "${type}" is not a device type of this build`);
  let variant: string | undefined = live.variant ?? kd[1] ?? bs.identity?.variant ?? undefined;
  if (bs.kind === 'analog.reference' && !live.variant && bs.identity?.topology === 'shunt') variant = 'shunt';
  if (variant && info.variants && !info.variants.some(x => x.id === variant)) variant = info.variants[0].id;
  if (!variant && info.variants) variant = type === 'opamp' ? '5pin' : info.variants[0].id;
  const p: Record<string, any> = { ...info.params, ...deriveParams(bs, type, variant), ...(live.p && typeof live.p === 'object' ? live.p : {}) };
  if (type === 'reg' && variant) p.kind = variant;
  p.model = mpn;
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
    if (!nums.length) throw new Error(`symbol: device pin "${dn}" of ${type}${variant ? ' (' + variant + ')' : ''} is not on the symbol; give a package pin the function "${dn.replace(/−/g, '-').toLowerCase()}" or map it in model.live.pins`);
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

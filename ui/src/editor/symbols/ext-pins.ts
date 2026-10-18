// Extension pin tables (AG7, part coverage): every type / variant from docs/DEVICES_EXT.md.
// Same format as pins.ts (PinDef kinds 'two' | 'fixed' | 'ic'); pins.ts spreads EXT_PINS into PINS and
// catalog.ts reads EXT_BASE (name, prefix, family, Basic-tier default params, variants, hotkey).
// Pin order = the order in docs/DEVICES_EXT.md. Local grid units, rotation 0, y down.
import type { PinDef } from './pins';
import type { IcPin, IcSpec, Side } from './iclayout';

type P3 = [string, number, number];
const two = (a: string, b: string, vertical = false): PinDef => ({ kind: 'two', names: [a, b], vertical });
const fixed = (variants: Record<string, P3[]>): PinDef => ({ kind: 'fixed', variants });
const ic = (spec: (variant?: string, params?: Record<string, any>) => IcSpec, note?: string): PinDef => ({ kind: 'ic', spec, note });
/** "VIN:l GND:b FB:l" -> pin table (local copy: pins.ts imports this module, so no runtime import back) */
export function pt(s: string): IcPin[] { return s.trim().split(/\s+/).filter(Boolean).map(t => { const i = t.lastIndexOf(':'); return { name: t.slice(0, i), side: t.slice(i + 1) as Side }; }); }
const seq = (n: number, f: (k: number) => string) => Array.from({ length: n }, (_, k) => f(k)).join(' ');
const clampInt = (v: any, lo: number, hi: number, d: number) => { const n = Math.round(Number(v ?? d)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

/* ------------------------------------------------------------ relays */
// Coil on the left (x = -2, pins top / bottom), contact poles to the right, pole pitch 4.
// Pole p (0-based), base B = 1 + 4p: nc (B, -3), no (B + 2, -3), com (B + 1, 3). Single-throw poles: contact
// straight above com at x = B + 1.
const COIL: P3[] = [['coil+', -2, -3], ['coil−', -2, 3]];
const COIL2: P3[] = [['set+', -4, -3], ['set−', -4, 3], ['reset+', -2, -3], ['reset−', -2, 3]];
const poleCO = (p: number, sfx: string): P3[] => { const B = 1 + 4 * p; return [['com' + sfx, B + 1, 3], ['no' + sfx, B + 2, -3], ['nc' + sfx, B, -3]]; };
const poleNO = (p: number, sfx: string, c = 'no'): P3[] => { const B = 1 + 4 * p; return [['com' + sfx, B + 1, 3], [c + sfx, B + 1, -3]]; };
const polesCO = (n: number): P3[] => n === 1 ? poleCO(0, '') : Array.from({ length: n }, (_, p) => poleCO(p, String(p + 1))).flat();

/* ------------------------------------------------------------ switches */
const SPDT: P3[] = [['com', -2, 0], ['a', 2, -1], ['b', 2, 1]];
const dip = (n: number): P3[] => Array.from({ length: n }, (_, k) => [['com' + (k + 1), -2, 2 * k - (n - 1)], ['a' + (k + 1), 2, 2 * k - (n - 1)]] as P3[]).flat();
const rotary = (n: number): P3[] => [['com', -2, 0], ...Array.from({ length: n }, (_, k) => ['p' + (k + 1), 2, 2 * k - (n - 1)] as P3)];

/* ------------------------------------------------------------ analog switches / muxes */
const AMUX: Record<string, { title: string; pins: string }> = {
  '1x4': { title: 'MUX 4:1', pins: 'Y0:l Y1:l Y2:l Y3:l Z:r S0:r S1:r EN:r VDD:t VSS:b' },
  '1x8': { title: 'MUX 8:1', pins: `${seq(8, k => `Y${k}:l`)} Z:r S0:r S1:r S2:r EN:r VDD:t VSS:b VEE:b` },
  '1x16': { title: 'MUX 16:1', pins: `${seq(16, k => `Y${k}:l`)} Z:r S0:r S1:r S2:r S3:r EN:r VDD:t VSS:b` },
  '2x4': { title: 'MUX 2×4:1', pins: 'X0:l X1:l X2:l X3:l Y0:l Y1:l Y2:l Y3:l X:r Y:r S0:r S1:r EN:r VDD:t VSS:b VEE:b' },
  '3x2': { title: 'MUX 3×2:1', pins: 'X0:l X1:l Y0:l Y1:l Z0:l Z1:l X:r Y:r Z:r S0:r S1:r S2:r EN:r VDD:t VSS:b VEE:b' },
  spst_quad: { title: 'SW ×4', pins: 'Y0:l Z0:r C0:b Y1:l Z1:r C1:b Y2:l Z2:r C2:b Y3:l Z3:r C3:b VDD:t VSS:b' },
  spst: { title: 'SPST', pins: 'NO:l COM:r IN:b VDD:t GND:b' },
  spdt: { title: 'SPDT', pins: 'NO:l NC:l COM:r IN:b VDD:t GND:b' },
  dual_spdt: { title: 'SPDT ×2', pins: 'NO1:l NC1:l COM1:r IN1:b NO2:l NC2:l COM2:r IN2:b VDD:t GND:b' },
};

/* ------------------------------------------------------------ optocouplers */
const OPTO_IN: P3[] = [['anode', -3, -1], ['cathode', -3, 1]];
const OPTO_CE: P3[] = [...OPTO_IN, ['collector', 3, -1], ['emitter', 3, 1]];

export const EXT_PINS: Record<string, PinDef> = {
  relay: fixed({
    '*': [...COIL, ...poleCO(0, '')],
    spst_no: [...COIL, ...poleNO(0, '')],
    spst_nc: [...COIL, ...poleNO(0, '', 'nc')],
    spdt: [...COIL, ...polesCO(1)],
    dpst_no: [...COIL, ...poleNO(0, '1'), ...poleNO(1, '2')],
    dpdt: [...COIL, ...polesCO(2)],
    '4pdt': [...COIL, ...polesCO(4)],
    reed: [...COIL, ...poleNO(0, '')],
  }),
  relay_latch: fixed({
    '*': [...COIL, ...polesCO(1)],
    single_coil: [...COIL, ...polesCO(1)],
    single_coil_2p: [...COIL, ...polesCO(2)],
    dual_coil: [...COIL2, ...polesCO(1)],
    dual_coil_2p: [...COIL2, ...polesCO(2)],
  }),
  ssr: fixed({ '*': [['in+', -3, -1], ['in−', -3, 1], ['out1', 3, -1], ['out2', 3, 1]] }),
  sw: fixed({
    '*': [['com', -2, 0], ['a', 2, 0]],
    spst: [['com', -2, 0], ['a', 2, 0]],
    spdt: SPDT, toggle: SPDT, slide: SPDT,
    dpst: [['com1', -2, -2], ['a1', 2, -2], ['com2', -2, 2], ['a2', 2, 2]],
    dpdt: [['com1', -2, -2], ['a1', 2, -3], ['b1', 2, -1], ['com2', -2, 2], ['a2', 2, 1], ['b2', 2, 3]],
    push_no: [['com', -2, 0], ['a', 2, 0]],
    push_nc: [['com', -2, 0], ['a', 2, 0]],
    tact4: [['a1', -2, -1], ['a2', -2, 1], ['b1', 2, -1], ['b2', 2, 1]],
    micro: [['com', -2, 0], ['nc', 2, -1], ['no', 2, 1]],
    reed: [['com', -2, 0], ['a', 2, 0]],
    dip1: dip(1), dip2: dip(2), dip3: dip(3), dip4: dip(4), dip5: dip(5), dip6: dip(6), dip8: dip(8), dip10: dip(10),
    rotary: rotary(8),
  }),
  encoder: ic(v => ({ title: 'ENC', pins: pt('A:l C:l B:l' + (v === '5pin' ? ' S1:r S2:r' : '')) }), 'variant 5pin adds the push switch S1, S2'),
  amux: ic(v => { const d = AMUX[v || '1x8'] || AMUX['1x8']; return { title: d.title, pins: pt(d.pins) }; }, 'pins per variant: 1x4, 1x8 (4051), 1x16 (4067), 2x4 (4052), 3x2 (4053), spst_quad (4066), spst, spdt, dual_spdt'),
  opto: fixed({
    '*': OPTO_CE,
    transistor: OPTO_CE, darlington: OPTO_CE, slot: OPTO_CE, reflective: OPTO_CE,
    transistor_b: [...OPTO_CE, ['base', 1, 3]],
    triac: [...OPTO_IN, ['mt1', 3, -1], ['mt2', 3, 1]],
    triac_zc: [...OPTO_IN, ['mt1', 3, -1], ['mt2', 3, 1]],
    logic: [...OPTO_IN, ['vcc', 1, -3], ['out', 3, 0], ['gnd', 1, 3], ['en', -1, -3]],
  }),
};

const V = (ids: string, names?: Record<string, string>) => ids.split(' ').map(id => ({ id, name: names?.[id] || id.replace(/_/g, ' ') }));

/** Base info per extension type: name, reference prefix, CATEGORIES.md family id, Basic-tier defaults, variants, hotkey. */
export const EXT_BASE: Record<string, { name: string; prefix: string; family: string; params: Record<string, any>; variants?: { id: string; name: string }[]; key?: string }> = {
  relay: {
    name: 'Relay', prefix: 'K', family: 'electromech', key: 'K',
    params: { vcoil: 5, rcoil: 70, ron: 0.05, t_op: 5e-3, t_rel: 3e-3 },
    variants: V('spdt spst_no spst_nc dpst_no dpdt 4pdt reed', { spdt: 'SPDT (1 form C)', spst_no: 'SPST-NO (1 form A)', spst_nc: 'SPST-NC (1 form B)', dpst_no: 'DPST-NO (2 form A)', dpdt: 'DPDT (2 form C)', '4pdt': '4PDT', reed: 'Reed relay' }),
  },
  relay_latch: {
    name: 'Latching relay', prefix: 'K', family: 'electromech',
    params: { vcoil: 5, rcoil: 125, t_op: 3e-3, pulse_min: 10e-3, state: 0 },
    variants: V('single_coil single_coil_2p dual_coil dual_coil_2p', { single_coil: 'Single coil, SPDT', single_coil_2p: 'Single coil, DPDT', dual_coil: 'Dual coil, SPDT', dual_coil_2p: 'Dual coil, DPDT' }),
  },
  ssr: { name: 'Solid-state relay', prefix: 'K', family: 'electromech', params: { if_on: 5e-3, ron: 0.1 }, variants: V('dc ac photomos', { dc: 'DC (MOSFET out)', ac: 'AC (triac, zero cross)', photomos: 'PhotoMOS (AC/DC)' }) },
  sw: {
    name: 'Switch', prefix: 'SW', family: 'electromech',
    params: { ron: 0.02, state: 0 },
    variants: V('spst spdt dpst dpdt push_no push_nc tact4 toggle slide micro reed dip1 dip2 dip3 dip4 dip5 dip6 dip8 dip10 rotary', {
      spst: 'SPST', spdt: 'SPDT', dpst: 'DPST', dpdt: 'DPDT', push_no: 'Push button (NO)', push_nc: 'Push button (NC)', tact4: 'Tactile, 4 pin',
      toggle: 'Toggle (SPDT)', slide: 'Slide (SPDT)', micro: 'Micro / limit switch', reed: 'Reed switch', rotary: 'Rotary (up to 8 pos.)',
    }),
  },
  encoder: { name: 'Rotary encoder', prefix: 'SW', family: 'electromech', params: { ppr: 20, pos: 0 }, variants: V('3pin 5pin', { '3pin': 'Encoder A/B/C', '5pin': 'Encoder + push switch' }) },
  amux: {
    name: 'Analog switch / mux', prefix: 'U', family: 'interface',
    params: { ron: 100 },
    variants: V('1x8 1x4 1x16 2x4 3x2 spst_quad spst spdt dual_spdt', { '1x8': '8:1 mux (4051)', '1x4': '4:1 mux', '1x16': '16:1 mux (4067)', '2x4': 'Dual 4:1 (4052)', '3x2': 'Triple 2:1 (4053)', spst_quad: 'Quad SPST (4066)', spst: 'SPST switch', spdt: 'SPDT switch', dual_spdt: 'Dual SPDT switch' }),
  },
  opto: {
    name: 'Optocoupler', prefix: 'U', family: 'opto',
    params: { ctr: 1, vf: 1.2 },
    variants: V('transistor transistor_b darlington triac triac_zc logic slot reflective', { transistor: 'Transistor out (PC817)', transistor_b: 'Transistor + base (4N25)', darlington: 'Darlington out', triac: 'Triac out (MOC3021)', triac_zc: 'Triac, zero cross (MOC3041)', logic: 'Logic out (6N137)', slot: 'Photo-interrupter (slot)', reflective: 'Reflective sensor (TCRT5000)' }),
  },
};

/** Clamp helper shared with ext-draw.ts (rotary positions etc.). */
export const extInt = clampInt;

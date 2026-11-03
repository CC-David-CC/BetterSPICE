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
export function pt(s: string): IcPin[] { return s.trim().split(/\s+/).filter(Boolean).map(t => { const i = t.lastIndexOf(':'); const side = i >= 0 ? t.slice(i + 1).toLowerCase() : ''; return /^[lrtb]$/.test(side) ? { name: t.slice(0, i), side: side as Side } : { name: t, side: 'l' as Side }; }); }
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
export const EXT_BASE: Record<string, { name: string; prefix: string; family: string; params: Record<string, any>; variants?: { id: string; name: string }[]; key?: string; suggestedKey?: string; variantParams?: Record<string, Record<string, any>> }> = {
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

/* ================================================================== batch 2: every other DEVICES_EXT.md type */

/** Side by pin name for package-ordered IC boxes: supplies top, grounds bottom, `outs` right, the rest left. */
const SUP = /^(VCC|VDD|VS|VM|VMOT|VIN\+?|AVCC|AVDD|VDDA|VBAT|V3|VCCA|VCCB|VCC1|VCC2|VB)(_\d+)?$/i;
const GNDP = /^(GND|VSS|VSSA|AGND|PGND|GND1|GND2|VIN−|VOUT−|V−)(_\d+)?$/i;
const pk = (names: string, outs: RegExp, top?: RegExp): IcPin[] => names.trim().split(/\s+/).map(name => ({
  name, side: (SUP.test(name) || top?.test(name) ? 't' : GNDP.test(name) ? 'b' : outs.test(name) ? 'r' : 'l') as Side,
}));
/** MCU-style: supplies top, grounds bottom, the remaining pins split half left / half right in package order. */
const halves = (names: string): IcPin[] => {
  const all = names.trim().split(/\s+/);
  const io = all.filter(n => !SUP.test(n) && !GNDP.test(n) && !/^(AREF|AVCC|VDDA|VSSA)/.test(n));
  const half = Math.ceil(io.length / 2);
  return all.map(name => ({ name, side: (SUP.test(name) || /^(AREF|AVCC|VDDA)/.test(name) ? 't' : GNDP.test(name) ? 'b' : io.indexOf(name) < half ? 'l' : 'r') as Side }));
};
const nums = (n: number, side: Side, from = 1) => Array.from({ length: n }, (_, k) => `${from + k}:${side}`).join(' ');
const stack = (n: number, a: string, b: string): P3[] => Array.from({ length: n }, (_, k) => [[a + (k + 1), -2, 2 * k - (n - 1)], [b + (k + 1), 2, 2 * k - (n - 1)]] as P3[]).flat();

/* ---- 74xx / 4000 packages: pins in package order (docs/DEVICES_EXT.md "Logic package pin orders") */
const Q2 = '1A 1B 1Y 2A 2B 2Y GND 3Y 3A 3B 4Y 4A 4B VCC';
const HEX = '1A 1Y 2A 2Y 3A 3Y GND 4Y 4A 5Y 5A 6Y 6A VCC';
const LOGIC: Record<string, { title: string; pins: string; outs: RegExp; top?: RegExp }> = {
  '00': { title: '74x00', pins: Q2, outs: /Y$/ }, '08': { title: '74x08', pins: Q2, outs: /Y$/ },
  '32': { title: '74x32', pins: Q2, outs: /Y$/ }, '86': { title: '74x86', pins: Q2, outs: /Y$/ },
  '02': { title: '74x02', pins: '1Y 1A 1B 2Y 2A 2B GND 3A 3B 3Y 4A 4B 4Y VCC', outs: /Y$/ },
  '04': { title: '74x04', pins: HEX, outs: /Y$/ }, '14': { title: '74x14', pins: HEX, outs: /Y$/ },
  '125': { title: '74x125', pins: '1nOE 1A 1Y 2nOE 2A 2Y GND 3Y 3A 3nOE 4Y 4A 4nOE VCC', outs: /Y$/ },
  '74': { title: '74x74', pins: '1nCLR 1D 1CLK 1nPRE 1Q 1nQ GND 2nQ 2Q 2nPRE 2CLK 2D 2nCLR VCC', outs: /Q$/ },
  '138': { title: '74x138', pins: 'A B C nG2A nG2B G1 nY7 GND nY6 nY5 nY4 nY3 nY2 nY1 nY0 VCC', outs: /^nY/ },
  '151': { title: '74x151', pins: 'D3 D2 D1 D0 Y nW nG GND C B A D7 D6 D5 D4 VCC', outs: /^(Y|nW)$/ },
  '157': { title: '74x157', pins: 'S 1A 1B 1Y 2A 2B 2Y GND 3Y 3B 3A 4Y 4B 4A nG VCC', outs: /Y$/ },
  '161': { title: '74x161', pins: 'nCLR CLK A B C D ENP GND nLOAD ENT QD QC QB QA RCO VCC', outs: /^(Q[A-D]|RCO)$/ },
  '164': { title: '74x164', pins: 'A B QA QB QC QD GND CLK nCLR QE QF QG QH VCC', outs: /^Q[A-H]$/ },
  '165': { title: '74x165', pins: 'SH_nLD CLK E F G H nQH GND QH SER A B C D CLK_INH VCC', outs: /^n?QH$/ },
  '244': { title: '74x244', pins: '1nOE 1A1 2Y4 1A2 2Y3 1A3 2Y2 1A4 2Y1 GND 2A1 1Y4 2A2 1Y3 2A3 1Y2 2A4 1Y1 2nOE VCC', outs: /Y\d$/ },
  '245': { title: '74x245', pins: 'DIR A1 A2 A3 A4 A5 A6 A7 A8 GND B8 B7 B6 B5 B4 B3 B2 B1 nOE VCC', outs: /^B\d$/ },
  '573': { title: '74x573', pins: 'nOE D1 D2 D3 D4 D5 D6 D7 D8 GND LE Q8 Q7 Q6 Q5 Q4 Q3 Q2 Q1 VCC', outs: /^Q\d$/ },
  '574': { title: '74x574', pins: 'nOE D1 D2 D3 D4 D5 D6 D7 D8 GND CLK Q8 Q7 Q6 Q5 Q4 Q3 Q2 Q1 VCC', outs: /^Q\d$/ },
  '595': { title: '74x595', pins: "QB QC QD QE QF QG QH GND QH' nSRCLR SRCLK RCLK nOE SER QA VCC", outs: /^Q[A-H]'?$/ },
  '123': { title: '74x123', pins: '1nA 1B 1nCLR 1nQ 2Q 2CEXT 2REXT GND 2nA 2B 2nCLR 2nQ 1Q 1CEXT 1REXT VCC', outs: /Q$/, top: /EXT$/ },
  '4017': { title: '4017', pins: 'Q5 Q1 Q0 Q2 Q6 Q7 Q3 VSS Q8 Q4 Q9 CO CLK_INH CLK RST VDD', outs: /^(Q\d|CO)$/ },
  '4040': { title: '4040', pins: 'Q12 Q6 Q5 Q7 Q4 Q3 Q2 VSS Q1 CLK RST Q9 Q8 Q10 Q11 VDD', outs: /^Q\d+$/ },
  '4060': { title: '4060', pins: 'Q12 Q13 Q14 Q6 Q5 Q7 Q4 VSS PHO PHOB PHI RST Q9 Q8 Q10 VDD', outs: /^(Q\d+|PHO|PHOB)$/ },
  '4511': { title: '4511', pins: 'B C nLT nBL LE D A VSS e d c b a g f VDD', outs: /^[a-g]$/ },
  '1g00': { title: '1G00', pins: 'A B GND Y VCC', outs: /^Y$/ }, '1g08': { title: '1G08', pins: 'A B GND Y VCC', outs: /^Y$/ },
  '1g32': { title: '1G32', pins: 'A B GND Y VCC', outs: /^Y$/ }, '1g86': { title: '1G86', pins: 'A B GND Y VCC', outs: /^Y$/ },
  '1g04': { title: '1G04', pins: 'NC A GND Y VCC', outs: /^Y$/ }, '1g14': { title: '1G14', pins: 'NC A GND Y VCC', outs: /^Y$/ },
  '1g125': { title: '1G125', pins: 'nOE A GND Y VCC', outs: /^Y$/ },
};

/* ---- single gates: IEEE shape, inputs on the left at pitch 2, out at (3, 0); `_p` adds VCC / GND at x = -1 */
const GATE_FN = ['and', 'nand', 'or', 'nor'];
const gateVariants: Record<string, P3[]> = {};
const gateIds: string[] = [];
const addGate = (id: string, pins: P3[], n: number) => {
  const top = Math.max(3, n + 1);
  gateVariants[id] = pins; gateVariants[id + '_p'] = [...pins, ['VCC', -1, -top], ['GND', -1, top]];
  gateIds.push(id, id + '_p');
};
for (const f of GATE_FN) for (const n of [2, 3, 4, 8]) addGate(f + n, [...Array.from({ length: n }, (_, k) => ['in' + (k + 1), -3, 2 * k - (n - 1)] as P3), ['out', 3, 0]], n);
for (const f of ['xor2', 'xnor2']) addGate(f, [['in1', -3, -1], ['in2', -3, 1], ['out', 3, 0]], 2);
for (const f of ['buf', 'inv', 'buf_st', 'inv_st']) addGate(f, [['in', -3, 0], ['out', 3, 0]], 1);
for (const f of ['tri_buf', 'tri_inv']) addGate(f, [['in', -3, 0], ['oe', 0, -2], ['out', 3, 0]], 1);

/* ---- simple IC boxes per variant */
type BoxTable = Record<string, { title: string; pins: string } | { title: string; list: IcPin[] }>;
const boxes = (t: BoxTable, def: string, note?: string): PinDef => ic(v => { const d: any = t[v || def] || t[def]; return { title: d.title, pins: d.list || pt(d.pins) }; }, note);

/** Old Rhai ctrl programs have `fn name(`; anything else is the MCU language (crates/bs-engine/src/devices/ext/mcu_lang.rs). */
export function isRhai(code: string): boolean { return /(^|[^A-Za-z0-9_])fn\s+[A-Za-z0-9_]+\s*\(/.test(code); }
/** Pins a program in the MCU language declares, in order (mirror of `declared_pins` in mcu_lang.rs): `pin NAME kind`
 *  (in / analog on the left, the rest on the right) and `bus NAME kind A B ...` (uart TX RX, i2c SDA SCL,
 *  spi SCK MOSI MISO CS, can TX RX). Tolerant: a line with an error still gives its pins. */
export function mcuPins(code: string): IcPin[] {
  const out: IcPin[] = [];
  const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const push = (n: string, side: Side) => { if (ident.test(n) && n !== 'VDD' && n !== 'GND' && !out.some(q => q.name === n)) out.push({ name: n, side }); };
  const BUS: Record<string, Side[]> = { uart: ['r', 'l'], i2c: ['r', 'r'], spi: ['r', 'r', 'l', 'r'], can: ['r', 'l'] };
  for (const raw of code.split('\n')) {
    let line = raw, q = false;
    for (let k = 0; k < raw.length; k++) {
      const c = raw[k];
      if (c === '"') q = !q; else if (c === '\\' && q) k++;
      else if (!q && (c === '#' || (c === '/' && raw[k + 1] === '/'))) { line = raw.slice(0, k); break; }
    }
    const t = line.trim().split(/\s+/);
    if (t.length < 3) continue;
    if (t[0] === 'pin') push(t[1], t[2] === 'in' || t[2] === 'analog' ? 'l' : 'r');
    else if (t[0] === 'bus') for (const [k, s] of (BUS[t[2]] || []).entries()) { if (!ident.test(t[3 + k] || '')) break; push(t[3 + k], s); }
  }
  return out;
}

const MCU: Record<string, { title: string; pins: string }> = {
  atmega328p_tqfp32: { title: 'ATmega328P', pins: 'PD3 PD4 GND_3 VCC_4 GND_5 VCC_6 PB6 PB7 PD5 PD6 PD7 PB0 PB1 PB2 PB3 PB4 PB5 AVCC ADC6 AREF GND_21 ADC7 PC0 PC1 PC2 PC3 PC4 PC5 PC6 PD0 PD1 PD2' },
  attiny85_dip8: { title: 'ATtiny85', pins: 'PB5 PB3 PB4 GND PB0 PB1 PB2 VCC' },
  stm32f103c8_lqfp48: { title: 'STM32F103C8', pins: 'VBAT PC13 PC14 PC15 PD0 PD1 NRST VSSA VDDA PA0 PA1 PA2 PA3 PA4 PA5 PA6 PA7 PB0 PB1 PB2 PB10 PB11 VSS_1 VDD_1 PB12 PB13 PB14 PB15 PA8 PA9 PA10 PA11 PA12 PA13 VSS_2 VDD_2 PA14 PA15 PB3 PB4 PB5 PB6 PB7 BOOT0 PB8 PB9 VSS_3 VDD_3' },
};

const PINS_B: Record<string, PinDef> = {
  /* protection / thermal / sensors, two-pin */
  pptc: two('a', 'b'), ntc: two('a', 'b'), ptc: two('a', 'b'), rtd: two('a', 'b'), ldr: two('a', 'b'), ferrite: two('a', 'b'),
  mov: two('a', 'b'), diac: two('a', 'b'), crd: two('anode', 'cathode'), strain: two('a', 'b'), photodiode: two('anode', 'cathode'),
  lamp: two('a', 'b'),
  tcouple: two('+', '−', true), dcmotor: two('+', '−', true), solenoid: two('+', '−', true), buzzer: two('+', '−', true),
  speaker: two('+', '−', true), solar: two('+', '−', true), peltier: two('+', '−', true),
  /* crystals and oscillators */
  xtal: fixed({ '*': [['x1', -2, 0], ['x2', 2, 0]], '2pin': [['x1', -2, 0], ['x2', 2, 0]], '4pin': [['x1', -2, 0], ['x2', 2, 0], ['case1', 0, -2], ['case2', 0, 2]] }),
  resonator: fixed({ '*': [['in', -2, 0], ['gnd', 0, 2], ['out', 2, 0]], '3pin': [['in', -2, 0], ['gnd', 0, 2], ['out', 2, 0]], '2pin': [['a', -2, 0], ['b', 2, 0]] }),
  xo: boxes({ xo: { title: 'XO', pins: 'EN:l GND:b OUT:r VDD:t' }, tcxo: { title: 'TCXO', pins: 'EN:l GND:b OUT:r VDD:t' }, mems: { title: 'MEMS', pins: 'EN:l GND:b OUT:r VDD:t' }, vcxo: { title: 'VCXO', pins: 'VC:l GND:b OUT:r VDD:t' } }, 'xo'),
  /* motors */
  stepper: boxes({ bipolar: { title: 'STEPPER', pins: 'a+:l a−:l b+:l b−:l' }, unipolar6: { title: 'STEPPER', pins: 'a1:l acom:l a2:l b1:l bcom:l b2:l' }, unipolar5: { title: 'STEPPER', pins: 'com:l a1:l b1:l a2:l b2:l' } }, 'bipolar'),
  servo: ic(() => ({ title: 'SERVO', pins: pt('sig:l vcc:t gnd:b') })),
  bldc: boxes({ sensorless: { title: 'BLDC', pins: 'u:l v:l w:l' }, hall: { title: 'BLDC', pins: 'u:l v:l w:l ha:r hb:r hc:r hvcc:t hgnd:b' } }, 'sensorless'),
  /* passives */
  pot_dual: fixed({ '*': [['a1', -2, -1], ['b1', 2, -1], ['w1', 0, -3], ['a2', -2, 3], ['b2', 2, 3], ['w2', 0, 1]] }),
  rnet: fixed({
    '*': stack(4, 'a', 'b'), iso2: stack(2, 'a', 'b'), iso4: stack(4, 'a', 'b'), iso8: stack(8, 'a', 'b'),
    bus4: [['com', 0, -2], ...Array.from({ length: 4 }, (_, k) => ['r' + (k + 1), 2 * k - 3, 2] as P3)],
    bus8: [['com', 0, -2], ...Array.from({ length: 8 }, (_, k) => ['r' + (k + 1), 2 * k - 7, 2] as P3)],
  }),
  cmc: fixed({ '*': [['a1', -2, -2], ['b1', 2, -2], ['a2', -2, 2], ['b2', 2, 2]] }),
  cap3: fixed({ '*': [['in', -2, 0], ['out', 2, 0], ['gnd', 0, 2]] }),
  xfmr_multi: fixed({
    '*': [['p1', -2, -2], ['p2', -2, 2], ['s1', 2, -2], ['sct', 2, 0], ['s2', 2, 2]],
    ct: [['p1', -2, -2], ['p2', -2, 2], ['s1', 2, -2], ['sct', 2, 0], ['s2', 2, 2]],
    ct_pri: [['p1', -2, -2], ['pct', -2, 0], ['p2', -2, 2], ['s1', 2, -2], ['s2', 2, 2]],
    dual: [['p1', -2, -2], ['p2', -2, 2], ['s1', 2, -3], ['s2', 2, -1], ['s3', 2, 1], ['s4', 2, 3]],
    flyback: [['p1', -2, -3], ['p2', -2, -1], ['a1', -2, 1], ['a2', -2, 3], ['s1', 2, -3], ['s2', 2, 3]],
    current: [['p1', -2, -2], ['p2', 2, -2], ['s1', -1, 2], ['s2', 1, 2]],
  }),
  jumper: fixed({ '*': [['a', -2, 0], ['b', 2, 0]], open: [['a', -2, 0], ['b', 2, 0]], closed: [['a', -2, 0], ['b', 2, 0]], link0: [['a', -2, 0], ['b', 2, 0]], '3way': [['a', -2, 0], ['b', 2, 0], ['c', 0, 2]] }),
  net_tie: fixed({ '*': [['a', -1, 0], ['b', 1, 0]], '2': [['a', -1, 0], ['b', 1, 0]], '3': [['a', -1, 0], ['b', 1, 0], ['c', 0, 1]] }),
  /* diodes, thyristors, protection */
  bridge: fixed({ '*': [['ac1', -2, 0], ['ac2', 2, 0], ['+', 0, -2], ['−', 0, 2]] }),
  diode2: fixed({
    '*': [['a1', -2, -1], ['a2', -2, 1], ['k', 2, 0]], cc: [['a1', -2, -1], ['a2', -2, 1], ['k', 2, 0]],
    ca: [['k1', -2, -1], ['k2', -2, 1], ['a', 2, 0]], series: [['a', -2, 0], ['mid', 0, 2], ['k', 2, 0]],
    dual: [['a1', -2, -1], ['k1', 2, -1], ['a2', -2, 1], ['k2', 2, 1]],
  }),
  esd: boxes({
    '1ch': { title: 'ESD', pins: 'io:l gnd:b' }, '2ch': { title: 'ESD', pins: 'io1:l io2:l gnd:b' }, '4ch': { title: 'ESD', pins: 'io1:l io2:l io3:l io4:l gnd:b' },
    '2ch_vbus': { title: 'ESD', pins: 'io1:l io2:l vbus:t gnd:b' }, '4ch_vbus': { title: 'ESD', pins: 'io1:l io2:l io3:l io4:l vbus:t gnd:b' },
    usblc6: { title: 'USBLC6', pins: 'io1a:l gnd:b io2a:l io2b:r vbus:t io1b:r' },
  }, '2ch'),
  scr: fixed({ '*': [['anode', -2, 0], ['cathode', 2, 0], ['gate', 1, 2]] }),
  triac: fixed({ '*': [['mt1', 2, 0], ['mt2', -2, 0], ['gate', 1, 2]] }),
  gdt: fixed({ '*': [['a', -2, 0], ['b', 2, 0]], '2pin': [['a', -2, 0], ['b', 2, 0]], '3pin': [['a', -2, 0], ['b', 2, 0], ['gnd', 0, 2]] }),
  /* transistors and switching ICs */
  darr: boxes({
    uln2003: { title: 'ULN2003', list: pk('in1 in2 in3 in4 in5 in6 in7 gnd com out7 out6 out5 out4 out3 out2 out1', /^out/, /^com$/) },
    uln2803: { title: 'ULN2803', list: pk('in1 in2 in3 in4 in5 in6 in7 in8 gnd com out8 out7 out6 out5 out4 out3 out2 out1', /^out/, /^com$/) },
  }, 'uln2003'),
  loadsw: boxes({
    loadsw: { title: 'LOAD SW', pins: 'VIN:l VOUT:r ON:l GND:b' }, efuse: { title: 'eFUSE', pins: 'VIN:l VOUT:r EN:l ILIM:r GND:b' },
    ideal_diode: { title: 'IDEAL D', pins: 'IN:l OUT:r CE:l GND:b' }, hiside: { title: 'HS SW', pins: 'IN:l OUT:r ON:l GND:b' },
  }, 'loadsw'),
  hbridge2: boxes({
    in_in: { title: 'DUAL H', pins: 'AIN1:l AIN2:l BIN1:l BIN2:l AOUT1:r AOUT2:r BOUT1:r BOUT2:r VM:t GND:b nSLEEP:l' },
    pwm_dir: { title: 'DUAL H', pins: 'AIN1:l AIN2:l PWMA:l BIN1:l BIN2:l PWMB:l STBY:l AO1:r AO2:r BO1:r BO2:r VM:t VCC:t GND:b' },
  }, 'in_in'),
  stepdrv: boxes({
    a4988: { title: 'A4988', pins: 'EN:l MS1:l MS2:l MS3:l RST:l SLP:l STEP:l DIR:l VMOT:t GND:b 1A:r 1B:r 2A:r 2B:r VDD:t VREF:r' },
    drv8825: { title: 'DRV8825', pins: 'EN:l MS1:l MS2:l MS3:l RST:l SLP:l STEP:l DIR:l VMOT:t GND:b 1A:r 1B:r 2A:r 2B:r VDD:t VREF:r' },
  }, 'a4988'),
  /* analog ICs */
  inamp: boxes({
    rg: { title: 'INA', pins: 'in+:l in−:l rg1:l rg2:l ref:b out:r v+:t v−:b' },
    fixed: { title: 'INA', pins: 'in+:l in−:l ref:b out:r v+:t v−:b' }, diff: { title: 'DIFF', pins: 'in+:l in−:l ref:b out:r v+:t v−:b' },
  }, 'rg'),
  csa: boxes({
    uni: { title: 'CSA', pins: 'IN+:l IN−:l OUT:r VS:t GND:b' }, bidir: { title: 'CSA', pins: 'IN+:l IN−:l OUT:r VS:t GND:b REF:r' },
    hs: { title: 'CSA', pins: 'IN+:l IN−:l OUT:r VS:t GND:b REF1:r REF2:r' },
  }, 'uni'),
  isense_hall: ic(() => ({ title: 'HALL I', pins: pt('ip+:l ip−:l vcc:t gnd:b out:r filt:r') })),
  mult: ic(() => ({ title: 'X·Y', pins: pt('x1:l x2:l y1:l y2:l z:r w:r v+:t v−:b') })),
  ota: ic(() => ({ title: 'OTA', pins: pt('in+:l in−:l iabc:b out:r v+:t v−:b') })),
  audioamp: boxes({
    btl: { title: 'AMP', pins: 'IN+:l IN−:l OUT+:r OUT−:r VDD:t GND:b SD:l' }, se: { title: 'AMP', pins: 'IN:l OUT:r VDD:t GND:b SD:l' },
    lm386: { title: 'LM386', pins: 'GAIN1:t IN−:l IN+:l GND:b OUT:r VS:t BYP:b GAIN8:t' },
  }, 'btl'),
  /* power */
  ldo: boxes({
    fixed3: { title: 'LDO', pins: 'IN:l GND:b OUT:r' }, adj3: { title: 'LDO ADJ', pins: 'ADJ:b OUT:r IN:l' },
    en5: { title: 'LDO', pins: 'IN:l GND:b EN:l NC:b OUT:r' }, en_pg: { title: 'LDO', pins: 'IN:l OUT:r EN:l PG:r GND:b' },
    neg3: { title: 'NEG LDO', pins: 'GND:t IN:l OUT:r' }, ams1117: { title: 'AMS1117', pins: 'GND:b OUT:r IN:l' },
    adj5: { title: 'LDO ADJ', pins: 'EN:l IN:l GND:b OUT:r ADJ:r' },
  }, 'fixed3'),
  buckic: boxes({
    async: { title: 'BUCK', pins: 'VIN:l SW:r GND:b FB:r EN:l BST:t' }, sync: { title: 'BUCK', pins: 'VIN:l SW:r GND:b FB:r EN:l BST:t PG:l' },
    module: { title: 'BUCK', pins: 'VIN:l SW:r GND:b FB:r EN:l BST:t' },
  }, 'async'),
  boostic: boxes({ async: { title: 'BOOST', pins: 'SW:r GND:b FB:r EN:l VIN:l' }, sync: { title: 'BOOST', pins: 'SW:t GND:b FB:r EN:l VIN:l VOUT:r' } }, 'async'),
  charger: boxes({
    tp4056: { title: 'TP4056', pins: 'TEMP:l PROG:l GND:b VCC:t BAT:r STDBY:r CHRG:r CE:l' },
    mcp73831: { title: 'MCP73831', pins: 'STAT:r VSS:b VBAT:r VDD:t PROG:l' },
  }, 'tp4056'),
  batprot: ic(() => ({ title: 'DW01A', pins: pt('OD:r CS:l OC:r TD:l VCC:t GND:b') })),
  psu_module: boxes({
    acdc: { title: 'AC/DC', pins: 'L:l N:l V+:r V−:r' }, dcdc_iso: { title: 'DC/DC ISO', pins: 'VIN+:l VIN−:l VOUT+:r VOUT−:r' },
    dcdc: { title: 'DC/DC', pins: 'VIN:l GND:b VOUT:r EN:l' },
  }, 'dcdc'),
  offline: boxes({ buck: { title: 'OFFLINE', pins: 'D:t S:b FB:l BP:l' }, flyback: { title: 'OFFLINE', pins: 'D:t S:b FB:l VDD:l' } }, 'buck'),
  /* optoelectronics */
  led_rgb: fixed({ '*': [['r', -2, -2], ['g', -2, 0], ['b', -2, 2], ['com', 2, 0]] }),
  led_bar: fixed({ '*': stack(10, 'a', 'k'), '4': stack(4, 'a', 'k'), '8': stack(8, 'a', 'k'), '10': stack(10, 'a', 'k') }),
  seg7: ic(() => ({ title: '7-SEG', pins: pt('a:l b:l c:l d:l e:l f:l g:l dp:l com:r') })),
  seg7x4: ic(() => ({ title: '7-SEG ×4', pins: pt('a:l b:l c:l d:l e:l f:l g:l dp:l d1:r d2:r d3:r d4:r') })),
  ledmatrix: ic(() => ({ title: '8×8', pins: pt(`${seq(8, k => `r${k + 1}:l`)} ${seq(8, k => `c${k + 1}:b`)}`) })),
  ws2812: ic(() => ({ title: 'WS2812', pins: pt('VDD:t DOUT:r GND:b DIN:l') })),
  phototr: fixed({ '*': [['collector', 1, -2], ['emitter', 1, 2]], '2pin': [['collector', 1, -2], ['emitter', 1, 2]], '3pin': [['collector', 1, -2], ['emitter', 1, 2], ['base', -2, 0]] }),
  irrx: ic(() => ({ title: 'IR RX', pins: pt('OUT:r GND:b VS:t') })),
  display: boxes({
    hd44780: { title: 'LCD 16×2', list: pk('VSS VDD V0 RS RW E D0 D1 D2 D3 D4 D5 D6 D7 A K', /^(A|K)$/) },
    oled_i2c: { title: 'OLED', pins: 'GND:b VCC:t SCL:l SDA:l' }, oled_spi: { title: 'OLED', pins: 'GND:b VCC:t D0:l D1:l RES:l DC:l CS:l' },
    tft_spi: { title: 'TFT', pins: 'VCC:t GND:b CS:l RESET:l DC:l SDI:l SCK:l LED:r SDO:r' },
    epaper: { title: 'E-PAPER', pins: 'VCC:t GND:b DIN:l CLK:l CS:l DC:l RST:l BUSY:r' },
  }, 'hd44780'),
  /* sensors */
  hall: ic(v => ({ title: v === 'linear' ? 'HALL LIN' : 'HALL', pins: pt('VCC:t GND:b OUT:r') })),
  asensor: ic(v => ({ title: ({ temp: 'TEMP', pressure: 'PRESS', humidity: 'RH', light: 'LIGHT', accel: 'ACCEL' } as Record<string, string>)[v || 'temp'] || 'SENSOR', pins: pt('VCC:t GND:b OUT:r') })),
  bridge_sensor: ic(() => ({ title: 'BRIDGE', pins: pt('exc+:t exc−:b out+:r out−:r') })),
  gas: ic(v => ({ title: (v || 'mq2').toUpperCase(), pins: pt('h1:l h2:l a:r b:r') })),
  mic: boxes({ electret: { title: 'MIC', pins: 'out:r gnd:b' }, mems_analog: { title: 'MIC', pins: 'VDD:t GND:b OUT:r' }, mems_pdm: { title: 'PDM MIC', pins: 'VDD:t GND:b CLK:l DATA:r LR:l' } }, 'electret'),
  touch: ic(() => ({ title: 'TTP223', pins: pt('Q:r VSS:b I:l AHLB:l VDD:t TOG:l') })),
  pir: ic(() => ({ title: 'PIR', pins: pt('VCC:t OUT:r GND:b') })),
  ultrasonic: ic(() => ({ title: 'HC-SR04', pins: pt('VCC:t TRIG:l ECHO:r GND:b') })),
  /* logic */
  gate: fixed({ '*': gateVariants.nand2, ...gateVariants }),
  logic: ic(v => { const d = LOGIC[v || '00'] || LOGIC['00']; return { title: d.title, pins: pk(d.pins, d.outs, d.top) }; }, 'pins in package order, see DEVICES_EXT.md'),
  lvlshift: boxes({
    '1t45': { title: '1T45', pins: 'VCCA:t GND:b A:l B:r DIR:l VCCB:t' },
    '2t45': { title: '2T45', pins: 'VCCA:t A1:l A2:l GND:b DIR:l B2:r B1:r VCCB:t' },
    txs2: { title: 'TXS', pins: 'VCCA:t VCCB:t OE:l GND:b A1:l A2:l B1:r B2:r' },
    txs8: { title: 'TXS0108', pins: `VCCA:t VCCB:t OE:l GND:b ${seq(8, k => `A${k + 1}:l`)} ${seq(8, k => `B${k + 1}:r`)}` },
  }, 'txs2'),
  /* interface */
  rs485: ic(() => ({ title: 'RS-485', pins: pt('RO:l nRE:l DE:l DI:l GND:b A:r B:r VCC:t') })),
  can: boxes({ '5v': { title: 'CAN', pins: 'TXD:l GND:b VCC:t RXD:l VREF:r CANL:r CANH:r S:l' }, '3v3': { title: 'CAN', pins: 'D:l GND:b VCC:t R:l VREF:r CANL:r CANH:r RS:l' } }, '5v'),
  rs232: boxes({
    max232: { title: 'MAX232', pins: 'C1+:t V+:r C1−:t C2+:t C2−:t V−:r T2OUT:r R2IN:r R2OUT:l T2IN:l T1IN:l R1OUT:l R1IN:r T1OUT:r GND:b VCC:t' },
    max3232: { title: 'MAX3232', pins: 'C1+:t V+:r C1−:t C2+:t C2−:t V−:r T2OUT:r R2IN:r R2OUT:l T2IN:l T1IN:l R1OUT:l R1IN:r T1OUT:r GND:b VCC:t' },
  }, 'max232'),
  isolator: boxes({
    '2ch': { title: 'ISO', pins: 'VCC1:t INA:l INB:l GND1:b GND2:b OUTB:r OUTA:r VCC2:t' },
    '4ch': { title: 'ISO', pins: 'VCC1:t GND1:b INA:l INB:l INC:l IND:l EN2:r GND2:b OUTD:r OUTC:r OUTB:r OUTA:r VCC2:t' },
    i2c: { title: 'ISO I2C', pins: 'VCC1:t SDA1:l SCL1:l GND1:b GND2:b SCL2:r SDA2:r VCC2:t' },
  }, '2ch'),
  chip: ic((v, p) => {
    const T: Record<string, [string, string]> = {
      eeprom: ['EEPROM', 'A0:l A1:l A2:l VSS:b SDA:r SCL:r WP:l VCC:t'], spi_flash: ['FLASH', 'nCS:l DO:r nWP:l GND:b DI:l CLK:l nHOLD:l VCC:t'],
      i2c_dev: ['I2C', 'VDD:t GND:b SCL:l SDA:l INT:r ADDR:l'], spi_dev: ['SPI', 'VDD:t GND:b SCK:l MOSI:l MISO:r CS:l INT:r'],
      usb_uart: ['CH340C', 'GND:b TXD:r RXD:l V3:t UD+:l UD−:l NC1:l NC2:l CTS:l DSR:l RI:l DCD:l DTR:r RTS:r R232:l VCC:t'],
      rtc: ['RTC', '32K:r VCC:t INT:r RST:l GND:b VBAT:t SDA:l SCL:l'],
    };
    const d = T[v || 'generic'];
    if (d) return { title: d[0], pins: pt(d[1]) };
    return { title: String(p?.title || 'IC').slice(0, 12), pins: pt(String(p?.pinout || '1:l 2:l 3:r 4:r')) };
  }, 'variant tables, or p.pinout ("name:side ...") for generic'),
  mcu: ic((v, p) => {
    const d = MCU[v || ''];
    if (d) return { title: d.title, pins: halves(d.pins) };
    const code = typeof p?.code === 'string' ? p.code : '';
    if (code.trim() && !isRhai(code)) return { title: String(p?.title || 'MCU').slice(0, 12), pins: [{ name: 'VDD', side: 't' }, { name: 'GND', side: 'b' }, ...mcuPins(code)] };
    return { title: String(p?.title || 'MCU').slice(0, 12), pins: pt(String(p?.pinout || 'VDD:t GND:b PA0:l PA1:l PB0:r PB1:r')) };
  }, 'presets, the declarations of a program in the MCU language, or p.pinout ("name:side ...") for generic'),
  /* timing, mixed-signal */
  timer556: ic(() => ({ title: '556', pins: pt('DIS1:l THR1:l CTRL1:l RST1:t OUT1:r TRIG1:l GND:b TRIG2:l OUT2:r RST2:t CTRL2:l THR2:l DIS2:l VCC:t') })),
  digipot: boxes({
    updown: { title: 'X9C', pins: 'nINC:l U_nD:l VH:r VSS:b VW:r VL:r nCS:l VCC:t' },
    spi: { title: 'DIGIPOT', pins: 'nCS:l SCK:l SDI_SDO:l VSS:b P0A:r P0W:r P0B:r VDD:t' },
    i2c: { title: 'DIGIPOT', pins: 'VDD:t VSS:b SCL:l SDA:l W:r B:r' },
  }, 'updown'),
  /* connectors and board items (pass-through) */
  conn: ic((v, p) => {
    const n = clampInt(p?.n, 1, 40, 4);
    const T: Record<string, string> = {
      usb_c: 'VBUS:l GND:l CC1:l CC2:l D+:l D-:l SBU1:l SBU2:l SHIELD:b', usb_micro: 'VBUS:l D-:l D+:l ID:l GND:l SHIELD:b',
      usb_a: 'VBUS:l D-:l D+:l GND:l SHIELD:b', barrel: 'TIP:l SLEEVE:l SW:l', trs: 'T:l R:l S:l', trs_sw: 'T:l R:l S:l TN:l RN:l',
      rj45: `${nums(8, 'l')} SHIELD:b`, sma: 'SIG:l GND:b', microsd: 'DAT2:l DAT3:l CMD:l VDD:l CLK:l VSS:l DAT0:l DAT1:l CD:l SHIELD:b',
      bat_holder: '+:l −:l', banana: 'P:l',
    };
    const title = String(p?.title || (v === 'usb_c' ? 'USB-C' : v === 'usb_micro' ? 'µUSB' : v === 'usb_a' ? 'USB-A' : v === 'microsd' ? 'µSD' : v === 'rj45' ? 'RJ45' : 'J')).slice(0, 10);
    if (v && T[v]) return { title, pins: pt(T[v]) };
    if (v === '2xN') return { title, pins: Array.from({ length: 2 * n }, (_, k) => ({ name: String(k + 1), side: (k % 2 ? 'r' : 'l') as Side })) };
    return { title, pins: pt(nums(n, 'l')) };
  }, '1xN / 2xN pins from p.n; named variants per DEVICES_EXT.md B12'),
  tp: fixed({ '*': [['tp', 0, 0]] }),
  mhole: fixed({ '*': [['mh', 0, 0]], pad: [['mh', 0, 0]], np: [['anchor', 0, 0]] }),
  fiducial: fixed({ '*': [['anchor', 0, 0]] }),
  /* RF */
  antenna: fixed({ '*': [['feed', 0, 2]], mono: [['feed', 0, 2]], dipole: [['feed+', -1, 2], ['feed−', 1, 2]], chip: [['feed', 0, 2], ['gnd', 2, 2]], pcb: [['feed', 0, 2], ['gnd', 2, 2]] }),
  saw: ic(() => ({ title: 'SAW', pins: pt('IN:l OUT:r GND:b') })),
  balun: ic(() => ({ title: 'BALUN', pins: pt('UNBAL:l GND:b BAL+:r BAL−:r') })),
  rfamp: ic(() => ({ title: 'RF AMP', pins: pt('IN:l OUT:r VCC:t GND:b') })),
  attenuator: ic(() => ({ title: 'ATT', pins: pt('IN:l OUT:r GND:b') })),
  // transmission lines (DEVICES_EXT.md B16): reference conductor at A− / B− (pair: refA / refB)
  tline: fixed({ '*': [['A+', -3, -1], ['A−', -3, 1], ['B+', 3, -1], ['B−', 3, 1]] }),
  tline_diff: fixed({ '*': [['A1', -3, -1], ['A2', -3, 1], ['B1', 3, -1], ['B2', 3, 1], ['refA', -2, 2], ['refB', 2, 2]] }),
};

const BASE_B: typeof EXT_BASE = {
  pptc: { name: 'Resettable fuse (PPTC)', prefix: 'F', family: 'protection', params: { ihold: 0.5, itrip: 1 } },
  ntc: { name: 'NTC thermistor', prefix: 'RT', family: 'sensors', params: { r25: 10e3, beta: 3950, t_amb: 25 }, variants: V('sensor icl', { sensor: 'Sensor', icl: 'Inrush limiter' }) },
  ptc: { name: 'PTC thermistor', prefix: 'RT', family: 'sensors', params: { r25: 100, t_amb: 25, t_c: 80 }, variants: V('switching linear', { switching: 'Ceramic (switching)', linear: 'Silicon (KTY)' }) },
  rtd: { name: 'RTD', prefix: 'RT', family: 'sensors', params: { r0: 100, t_amb: 25 }, variants: V('pt100 pt1000 ni1000', { pt100: 'Pt100', pt1000: 'Pt1000', ni1000: 'Ni1000' }) },
  tcouple: { name: 'Thermocouple', prefix: 'TC', family: 'sensors', params: { t_hot: 100, t_cold: 25 }, variants: V('K J T E N', { K: 'Type K', J: 'Type J', T: 'Type T', E: 'Type E', N: 'Type N' }) },
  ldr: { name: 'Photoresistor (LDR)', prefix: 'R', family: 'sensors', params: { r10: 15e3, gamma: 0.7, lux: 100 } },
  ferrite: { name: 'Ferrite bead', prefix: 'FB', family: 'passives', params: { z100: 600, dcr: 0.15 } },
  mov: { name: 'Varistor (MOV)', prefix: 'RV', family: 'protection', params: { v1ma: 470 } },
  diac: { name: 'DIAC / SIDAC', prefix: 'D', family: 'diodes', params: { vbo: 32 }, variants: V('diac sidac tss', { diac: 'DIAC', sidac: 'SIDAC', tss: 'Thyristor surge suppressor' }) },
  crd: { name: 'Current-regulating diode', prefix: 'D', family: 'diodes', params: { ip: 10e-3 } },
  strain: { name: 'Strain gauge', prefix: 'R', family: 'sensors', params: { r0: 350, gf: 2, strain: 0 } },
  photodiode: { name: 'Photodiode', prefix: 'D', family: 'opto', params: { s_lux: 5e-8, lux: 100 }, variants: V('pin ir uv', { pin: 'PIN photodiode', ir: 'IR photodiode', uv: 'UV photodiode' }) },
  lamp: { name: 'Lamp', prefix: 'LA', family: 'opto', params: { v_rated: 12, p_rated: 5 }, variants: V('lamp neon', { lamp: 'Incandescent', neon: 'Neon' }) },
  dcmotor: { name: 'DC motor', prefix: 'M', family: 'motors', params: { v_rated: 12, rpm_noload: 3000, i_stall: 1, t_load: 0 }, variants: V('brushed fan vibration gear', { brushed: 'Brushed DC', fan: 'DC fan', vibration: 'Vibration motor', gear: 'Gear motor' }) },
  solenoid: { name: 'Solenoid', prefix: 'L', family: 'motors', params: { v_rated: 12, r: 24, stroke: 5e-3 }, variants: V('pull push valve lock', { pull: 'Pull solenoid', push: 'Push solenoid', valve: 'Solenoid valve', lock: 'Solenoid lock' }) },
  buzzer: { name: 'Buzzer', prefix: 'BZ', family: 'audio', params: { f0: 2700, v_rated: 5, i_rated: 30e-3 }, variants: V('magnetic piezo active active_piezo', { magnetic: 'Magnetic (passive)', piezo: 'Piezo (passive)', active: 'Active (magnetic)', active_piezo: 'Active (piezo)' }) },
  speaker: { name: 'Speaker', prefix: 'LS', family: 'audio', params: { z: 8, fs: 150, p_rated: 1 } },
  solar: { name: 'Solar cell', prefix: 'SC', family: 'sources', params: { isc: 0.1, voc: 0.6, cells: 1, g: 1000 } },
  peltier: { name: 'Peltier (TEC)', prefix: 'TEC', family: 'motors', params: { r: 2 } },
  xtal: { name: 'Crystal', prefix: 'Y', family: 'timing', params: { freq: 16e6, cl: 18e-12, esr: 40 }, variants: V('2pin 4pin', { '2pin': 'Crystal, 2 pin', '4pin': 'Crystal, 4 pad SMD' }), suggestedKey: 'Y' },
  resonator: { name: 'Ceramic resonator', prefix: 'Y', family: 'timing', params: { freq: 8e6, cl_int: 15e-12 }, variants: V('3pin 2pin', { '3pin': 'Resonator, built-in caps', '2pin': 'Resonator, 2 pin' }) },
  xo: { name: 'Oscillator module', prefix: 'X', family: 'timing', params: { freq: 25e6 }, variants: V('xo tcxo vcxo mems', { xo: 'XO (CMOS)', tcxo: 'TCXO', vcxo: 'VCXO', mems: 'MEMS oscillator' }) },
  stepper: { name: 'Stepper motor', prefix: 'M', family: 'motors', params: { steps: 200, r_phase: 2.8, i_rated: 1, t_load: 0 }, variants: V('bipolar unipolar6 unipolar5', { bipolar: 'Bipolar (4 wire)', unipolar6: 'Unipolar (6 wire)', unipolar5: 'Unipolar (5 wire, 28BYJ-48)' }) },
  servo: { name: 'RC servo', prefix: 'M', family: 'motors', params: { range: 180, speed: 600 }, variants: V('analog digital continuous', { analog: 'Analog servo', digital: 'Digital servo', continuous: 'Continuous rotation' }) },
  bldc: { name: 'BLDC motor', prefix: 'M', family: 'motors', params: { kv: 1000, r_phase: 0.1, poles: 14, t_load: 0 }, variants: V('sensorless hall', { sensorless: 'Sensorless', hall: 'With Hall sensors' }) },
  pot_dual: { name: 'Dual potentiometer', prefix: 'RV', family: 'passives', params: { r: 10e3, pos: 0.5 }, variants: V('lin log', { lin: 'Linear', log: 'Log (audio)' }) },
  rnet: { name: 'Resistor network', prefix: 'RN', family: 'passives', params: { r: 10e3 }, variants: V('iso4 iso2 iso8 bus4 bus8', { iso2: '2 isolated', iso4: '4 isolated', iso8: '8 isolated', bus4: '4 bussed', bus8: '8 bussed' }) },
  cmc: { name: 'Common-mode choke', prefix: 'L', family: 'passives', params: { l: 1e-3, dcr: 0.05 } },
  cap3: { name: 'Feed-through capacitor', prefix: 'C', family: 'passives', params: { c: 100e-9 } },
  xfmr_multi: { name: 'Transformer, multi-winding', prefix: 'T', family: 'passives', params: { lp: 1e-3, ratio: 1 }, variants: V('ct ct_pri dual flyback current', { ct: 'Centre-tapped secondary', ct_pri: 'Centre-tapped primary', dual: 'Two secondaries', flyback: 'Flyback (with aux)', current: 'Current transformer' }) },
  jumper: { name: 'Jumper', prefix: 'JP', family: 'connectors', params: { state: 0 }, variants: V('open closed 3way link0', { open: 'Solder jumper (open)', closed: 'Solder jumper (closed)', '3way': '3-pad solder jumper', link0: '0 Ω link' }) },
  net_tie: { name: 'Net tie', prefix: 'NT', family: 'connectors', params: {}, variants: V('2 3', { '2': 'Net tie, 2 pads', '3': 'Net tie, 3 pads' }) },
  bridge: { name: 'Bridge rectifier', prefix: 'D', family: 'diodes', params: { vf: 1, irated: 2 } },
  diode2: { name: 'Dual diode', prefix: 'D', family: 'diodes', params: { kind: 'signal' }, variants: V('cc ca series dual', { cc: 'Common cathode', ca: 'Common anode', series: 'Series', dual: 'Isolated pair' }) },
  esd: { name: 'ESD protection array', prefix: 'D', family: 'protection', params: { vrwm: 5, cj: 1e-12 }, variants: V('2ch 1ch 4ch 2ch_vbus 4ch_vbus usblc6', { '1ch': '1 channel', '2ch': '2 channels', '4ch': '4 channels', '2ch_vbus': '2 channels + VBUS', '4ch_vbus': '4 channels + VBUS', usblc6: 'USBLC6-2 (SOT-23-6)' }) },
  scr: { name: 'SCR (thyristor)', prefix: 'Q', family: 'diodes', params: { igt: 200e-6, ih: 5e-3 } },
  triac: { name: 'TRIAC', prefix: 'Q', family: 'diodes', params: { igt: 10e-3, ih: 15e-3 } },
  gdt: { name: 'Gas discharge tube', prefix: 'GDT', family: 'protection', params: { v_spark: 90 }, variants: V('2pin 3pin', { '2pin': '2 electrode', '3pin': '3 electrode' }) },
  darr: { name: 'Darlington array', prefix: 'U', family: 'transistors', params: { vce_sat: 0.9, imax: 0.5 }, variants: V('uln2003 uln2803', { uln2003: 'ULN2003 (7 ch)', uln2803: 'ULN2803 (8 ch)' }) },
  loadsw: { name: 'Load switch / eFuse', prefix: 'U', family: 'power', params: { ron: 0.03, t_rise: 1e-3 }, variants: V('loadsw efuse ideal_diode hiside', { loadsw: 'Load switch', efuse: 'eFuse', ideal_diode: 'Ideal diode', hiside: 'High-side switch' }) },
  hbridge2: { name: 'Dual H-bridge driver', prefix: 'U', family: 'motors', params: { ron: 0.36 }, variants: V('in_in pwm_dir', { in_in: 'IN/IN (DRV8833, L298)', pwm_dir: 'PWM + IN (TB6612)' }) },
  stepdrv: { name: 'Stepper driver', prefix: 'U', family: 'motors', params: { ilim: 1, ron: 0.4 }, variants: V('a4988 drv8825', { a4988: 'A4988', drv8825: 'DRV8825' }) },
  inamp: { name: 'Instrumentation amp', prefix: 'U', family: 'analog', params: { gbw: 1e6, gain: 1 }, variants: V('rg fixed diff', { rg: 'Gain set by Rg', fixed: 'Fixed gain', diff: 'Difference amp' }) },
  csa: { name: 'Current-sense amp', prefix: 'U', family: 'analog', params: { gain: 50 }, variants: V('uni bidir hs', { uni: 'Unidirectional', bidir: 'Bidirectional (REF)', hs: 'High-side, 2 REF' }) },
  isense_hall: { name: 'Hall current sensor', prefix: 'U', family: 'sensors', params: { sens: 0.185 } },
  mult: { name: 'Analog multiplier', prefix: 'U', family: 'analog', params: {} },
  ota: { name: 'OTA', prefix: 'U', family: 'analog', params: {} },
  audioamp: { name: 'Audio amplifier', prefix: 'U', family: 'audio', params: { gain: 20 }, variants: V('btl se lm386', { btl: 'Bridge-tied (class D / AB)', se: 'Single-ended', lm386: 'LM386' }) },
  ldo: { name: 'LDO regulator IC', prefix: 'U', family: 'power', params: { vset: 3.3, vdo: 0.3, ilim: 0.6 }, variants: V('fixed3 adj3 en5 en_pg neg3 ams1117 adj5', { fixed3: 'Fixed, 3 pin', adj3: 'Adjustable (LM317)', en5: 'With EN (SOT-23-5)', en_pg: 'EN + power-good', neg3: 'Negative (79xx)', ams1117: 'AMS1117 (SOT-223)', adj5: 'Adjustable, ADJ to GND, EN (MIC29752)' }) },
  buckic: { name: 'Buck converter IC', prefix: 'U', family: 'power', params: { vref: 0.8, fsw: 5e5, ilim: 3 }, variants: V('async sync module', { async: 'Async (ext. diode)', sync: 'Synchronous', module: 'Averaged (fast)' }) },
  boostic: { name: 'Boost converter IC', prefix: 'U', family: 'power', params: { vref: 0.6, fsw: 1.2e6, ilim: 4 }, variants: V('async sync', { async: 'Async (MT3608)', sync: 'Synchronous' }) },
  charger: { name: 'Li-ion charger IC', prefix: 'U', family: 'power', params: { vfloat: 4.2, k_prog: 1200 }, variants: V('tp4056 mcp73831', { tp4056: 'TP4056', mcp73831: 'MCP73831' }) },
  batprot: { name: 'Battery protection IC', prefix: 'U', family: 'power', params: { v_oc: 4.25, v_od: 2.4 } },
  psu_module: { name: 'Power module', prefix: 'PS', family: 'power', params: { vout: 5, pout: 3 }, variants: V('dcdc dcdc_iso acdc', { dcdc: 'DC/DC module', dcdc_iso: 'Isolated DC/DC', acdc: 'AC/DC module' }) },
  offline: { name: 'Off-line switcher IC', prefix: 'U', family: 'power', params: { ilim: 0.25, vfb: 1.65 }, variants: V('buck flyback') },
  led_rgb: { name: 'RGB LED', prefix: 'LED', family: 'opto', params: { vf_r: 2, vf_g: 3.1, vf_b: 3.1 }, variants: V('cc ca', { cc: 'Common cathode', ca: 'Common anode' }) },
  led_bar: { name: 'LED bar graph', prefix: 'LED', family: 'opto', params: { vf: 2, color: 'red' }, variants: V('10 8 4', { '4': '4 LEDs', '8': '8 LEDs', '10': '10 LEDs' }) },
  seg7: { name: '7-segment display', prefix: 'DS', family: 'displays', params: { vf: 2, color: 'red' }, variants: V('cc ca', { cc: 'Common cathode', ca: 'Common anode' }) },
  seg7x4: { name: '4-digit 7-segment', prefix: 'DS', family: 'displays', params: { vf: 2, color: 'red' }, variants: V('cc ca', { cc: 'Common cathode', ca: 'Common anode' }) },
  ledmatrix: { name: 'LED matrix 8×8', prefix: 'DS', family: 'displays', params: { vf: 2, color: 'red' }, variants: V('row_anode row_cathode', { row_anode: 'Row anode', row_cathode: 'Row cathode' }) },
  ws2812: { name: 'Addressable LED', prefix: 'LED', family: 'opto', params: { i_led: 12e-3 }, variants: V('ws2812b sk6812_rgbw', { ws2812b: 'WS2812B', sk6812_rgbw: 'SK6812 RGBW' }) },
  phototr: { name: 'Phototransistor', prefix: 'Q', family: 'opto', params: { s_lux: 1e-6, lux: 100 }, variants: V('2pin 3pin', { '2pin': 'C, E', '3pin': 'C, E, B' }) },
  irrx: { name: 'IR receiver module', prefix: 'U', family: 'opto', params: { f0: 38e3, carrier: 0 } },
  display: { name: 'Display module', prefix: 'DS', family: 'displays', params: { idd: 1.5e-3 }, variants: V('hd44780 oled_i2c oled_spi tft_spi epaper', { hd44780: 'Character LCD (HD44780)', oled_i2c: 'OLED, I2C', oled_spi: 'OLED, SPI', tft_spi: 'TFT, SPI', epaper: 'E-paper' }) },
  hall: { name: 'Hall sensor', prefix: 'U', family: 'sensors', params: { b: 0, bop: 10, brp: 7 }, variants: V('switch latch omni linear', { switch: 'Unipolar switch', latch: 'Bipolar latch', omni: 'Omnipolar', linear: 'Linear (analog)' }) },
  asensor: { name: 'Analog sensor', prefix: 'U', family: 'sensors', params: { x: 25, sens: 0.01, offset: 0 }, variants: V('temp pressure humidity light accel generic', { temp: 'Temperature IC (LM35)', pressure: 'Pressure', humidity: 'Humidity', light: 'Ambient light', accel: 'Accelerometer axis', generic: 'Generic' }), suggestedKey: 'Z' },
  bridge_sensor: { name: 'Bridge sensor', prefix: 'U', family: 'sensors', params: { r_bridge: 350, sens: 2, x: 0 }, variants: V('loadcell pressure', { loadcell: 'Load cell', pressure: 'Pressure bridge' }) },
  gas: { name: 'Gas sensor', prefix: 'U', family: 'sensors', params: { r_h: 33, ppm: 100 }, variants: V('mq2 mq135 mq7', { mq2: 'MQ-2', mq135: 'MQ-135', mq7: 'MQ-7' }) },
  mic: { name: 'Microphone', prefix: 'MK', family: 'audio', params: { sens: -42, spl: 94, tone_f: 1e3 }, variants: V('electret mems_analog mems_pdm', { electret: 'Electret', mems_analog: 'MEMS, analog', mems_pdm: 'MEMS, PDM' }) },
  touch: { name: 'Touch sensor IC', prefix: 'U', family: 'sensors', params: { touch: 0 } },
  pir: { name: 'PIR motion module', prefix: 'U', family: 'sensors', params: { motion: 0, t_hold: 2 } },
  ultrasonic: { name: 'Ultrasonic ranger', prefix: 'U', family: 'sensors', params: { dist: 0.5 } },
  gate: { name: 'Logic gate', prefix: 'U', family: 'logic', params: { family: 'hc', vcc: 5 }, variants: gateIds.map(id => ({ id, name: id.replace('_p', ' + supply pins').replace('_st', ' Schmitt').replace('tri_', 'tri-state ') })), suggestedKey: 'N' },
  logic: { name: 'Logic IC (74xx / 4000)', prefix: 'U', family: 'logic', params: { family: 'hc' }, variants: Object.entries(LOGIC).map(([id, d]) => ({ id, name: d.title })) },
  lvlshift: { name: 'Level translator', prefix: 'U', family: 'logic', params: {}, variants: V('txs2 txs8 1t45 2t45', { txs2: 'Auto-direction, 2 ch', txs8: 'TXS0108 (8 ch)', '1t45': 'LVC1T45 (DIR)', '2t45': 'LVC2T45 (DIR)' }) },
  rs485: { name: 'RS-485 transceiver', prefix: 'U', family: 'interface', params: {} },
  can: { name: 'CAN transceiver', prefix: 'U', family: 'interface', params: {}, variants: V('5v 3v3', { '5v': '5 V (TJA1050)', '3v3': '3.3 V (SN65HVD230)' }) },
  rs232: { name: 'RS-232 transceiver', prefix: 'U', family: 'interface', params: {}, variants: V('max232 max3232', { max232: 'MAX232', max3232: 'MAX3232' }) },
  isolator: { name: 'Digital isolator', prefix: 'U', family: 'interface', params: {}, variants: V('2ch 4ch i2c', { '2ch': '2 channel', '4ch': '4 channel', i2c: 'I2C isolator' }) },
  chip: { name: 'Integrated circuit', prefix: 'U', family: 'interface', params: { idd: 1e-3 }, variants: V('generic eeprom spi_flash i2c_dev spi_dev usb_uart rtc', { generic: 'Generic (pinout)', eeprom: 'I2C EEPROM (24Cxx)', spi_flash: 'SPI flash (W25Qxx)', i2c_dev: 'I2C device', spi_dev: 'SPI device', usb_uart: 'USB-UART (CH340C)', rtc: 'RTC (DS3231)' }) },
  mcu: { name: 'Microcontroller', prefix: 'U', family: 'mcu', params: { idd: 10e-3, gpio: '' }, variants: V('generic atmega328p_tqfp32 attiny85_dip8 stm32f103c8_lqfp48', { generic: 'Generic (pinout)', atmega328p_tqfp32: 'ATmega328P (TQFP-32)', attiny85_dip8: 'ATtiny85 (DIP-8)', stm32f103c8_lqfp48: 'STM32F103C8 (LQFP-48)' }) },
  timer556: { name: '556 dual timer', prefix: 'U', family: 'timing', params: {} },
  digipot: { name: 'Digital potentiometer', prefix: 'U', family: 'mixed', params: { r: 10e3, steps: 100, code: 50 }, variants: V('updown spi i2c', { updown: 'Up/down (X9C)', spi: 'SPI (MCP41xx)', i2c: 'I2C' }) },
  conn: {
    name: 'Connector', prefix: 'J', family: 'connectors', params: { n: 4 }, suggestedKey: 'H',
    variants: V('1xN 2xN usb_c usb_micro usb_a barrel trs trs_sw rj45 sma microsd bat_holder banana', { '1xN': 'Header / terminal 1×N', '2xN': 'Header 2×N', usb_c: 'USB-C', usb_micro: 'Micro-USB', usb_a: 'USB-A', barrel: 'DC barrel jack', trs: 'Audio jack TRS', trs_sw: 'Audio jack + switches', rj45: 'RJ45', sma: 'SMA / U.FL', microsd: 'microSD socket', bat_holder: 'Battery holder', banana: 'Banana / test jack' }),
  },
  tp: { name: 'Test point', prefix: 'TP', family: 'connectors', params: {}, variants: V('pad loop', { pad: 'Pad', loop: 'Loop' }) },
  mhole: { name: 'Mounting hole', prefix: 'H', family: 'connectors', params: {}, variants: V('pad np', { pad: 'Plated (connected)', np: 'Non-plated' }) },
  fiducial: { name: 'Fiducial', prefix: 'FID', family: 'connectors', params: {}, variants: V('global local') },
  antenna: { name: 'Antenna', prefix: 'AE', family: 'rf', params: { r_rad: 50, f0: 2.45e9 }, variants: V('mono dipole chip pcb', { mono: 'Monopole', dipole: 'Dipole', chip: 'Chip antenna', pcb: 'PCB antenna' }) },
  saw: { name: 'SAW filter', prefix: 'FL', family: 'rf', params: { f0: 433.92e6, bw: 1e6 } },
  balun: { name: 'Balun', prefix: 'T', family: 'rf', params: {}, variants: V('1:1 1:2 1:4') },
  rfamp: { name: 'RF amplifier', prefix: 'U', family: 'rf', params: { gain_db: 15, f3db: 3e9, p1db: 15 } },
  attenuator: { name: 'RF attenuator', prefix: 'AT', family: 'rf', params: { atten_db: 10 } },
  tline: {
    name: 'Transmission line', prefix: 'T', family: 'rf', params: {},
    variants: V('ideal microstrip stripline cpwg wire pair coax twisted', { ideal: 'Ideal line (Z0, delay)', microstrip: 'PCB trace (microstrip)', stripline: 'PCB trace (stripline)', cpwg: 'PCB coplanar waveguide', wire: 'Wire over ground', pair: 'Wire pair', coax: 'Coax cable', twisted: 'Twisted pair' }),
  },
  tline_diff: {
    name: 'Differential pair', prefix: 'T', family: 'rf', params: {},
    variants: V('microstrip stripline twisted wires ideal', { microstrip: 'Differential pair PCB (microstrip)', stripline: 'Differential pair PCB (stripline)', twisted: 'Twisted pair over ground', wires: 'Parallel wires over ground', ideal: 'Ideal coupled pair (Zodd, Zeven)' }),
  },
};
Object.assign(EXT_PINS, PINS_B);
Object.assign(EXT_BASE, BASE_B);

// Parameters a variant starts with on top of `params` (catalog.ts variantParams): the engine's own defaults for that
// variant, which the type-wide `params` would otherwise override on placement (a Pt1000 placed as 100 Ω, a reed relay
// with a power relay's coil, a closed solder jumper placed open, a bipolar latch that releases at +7 mT).
const VARIANT_PARAMS: Record<string, Record<string, Record<string, any>>> = {
  relay: { reed: { rcoil: 500, ron: 0.15, t_op: 0.5e-3, t_rel: 0.1e-3 } },
  opto: { darlington: { ctr: 5 }, slot: { ctr: 0.2 }, reflective: { ctr: 0.05 } },
  ntc: { icl: { r25: 5, beta: 2800 } },
  ptc: { linear: { r25: 1000 } },
  rtd: { pt1000: { r0: 1000 }, ni1000: { r0: 1000 } },
  diac: { sidac: { vbo: 120 }, tss: { vbo: 58 } },
  buzzer: { piezo: { f0: 4000 }, active_piezo: { f0: 4000 } },
  jumper: { closed: { state: 1 }, link0: { state: 1 } },
  ldo: { adj3: { vdo: 1.2 }, neg3: { vset: 5 }, ams1117: { vdo: 1.2, ilim: 1 } },
  charger: { mcp73831: { k_prog: 1000 } },
  display: { oled_i2c: { idd: 0.4e-3 }, oled_spi: { idd: 0.4e-3 }, tft_spi: { idd: 6e-3 }, epaper: { idd: 0.1e-3 } },
  hall: { latch: { brp: -10 } },
  digipot: { spi: { steps: 129 }, i2c: { steps: 128 } },
  // a coin vibration motor (3 V, 12 000 rpm) and a 12 V case fan, not the 12 V / 3000 rpm / 1 A brushed default
  // gear: a yellow TT gear motor (6 V, 1:48): rpm_noload is the motor shaft, so the output turns 10 000 / 48 ≈ 208 rpm
  dcmotor: { vibration: { v_rated: 3, rpm_noload: 12000, i_stall: 0.12 }, fan: { i_stall: 0.3 }, gear: { v_rated: 6, rpm_noload: 10000, gear: 48, i_stall: 1.5, i_noload: 0.15 } },
  psu_module: { acdc: { vin_min: 85, vin_max: 265 } },
  // radiation resistance of a quarter-wave monopole and a half-wave dipole
  antenna: { mono: { r_rad: 36.5 }, dipole: { r_rad: 73 } },
  // typical parts: MPX5100-class pressure (kPa), HIH-4030 humidity (%RH), TEMT6000 + 10 kΩ light (lx), ADXL335 axis (g) at 3.3 V
  asensor: {
    pressure: { x: 50, sens: 0.045, offset: 0.2, ratiometric: 1 }, humidity: { x: 50, sens: 0.031, offset: 0.958, ratiometric: 1 },
    light: { x: 100, sens: 0.005, offset: 0 }, accel: { x: 0, sens: 0.33, offset: 1.65, ratiometric: 1, vcc_ref: 3.3 }, generic: { x: 0.5, sens: 1, offset: 0 },
  },
};
for (const [t, vp] of Object.entries(VARIANT_PARAMS)) if (EXT_BASE[t]) EXT_BASE[t].variantParams = vp;

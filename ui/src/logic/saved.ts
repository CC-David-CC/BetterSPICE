// Logic analyser decoders as the circuit file keeps them (`logic.decoders` in the .bsc, docs/ARCHITECTURE.md), and the
// decoder settings type. Pure functions (no DOM, no signals), so the file format is unit tested on its own.
import {
  UART_DEFAULT, SPI_DEFAULT, CAN_DEFAULT, ONEWIRE_DEFAULT, PWM_DEFAULT, MANCHESTER_DEFAULT,
  type UartCfg, type SpiCfg, type CanCfg, type OneWireCfg, type PwmCfg, type ManchesterCfg,
} from './decoders';

export type DecoderKind = 'uart' | 'i2c' | 'spi' | 'can' | 'onewire' | 'pwm' | 'manchester';
export const DECODER_KINDS: DecoderKind[] = ['uart', 'i2c', 'spi', 'can', 'onewire', 'pwm', 'manchester'];
/** The name of each kind in the panel, the lanes and undo. */
export const KIND_NAME: Record<DecoderKind, string> = { uart: 'UART', i2c: 'I2C', spi: 'SPI', can: 'CAN', onewire: '1-Wire', pwm: 'PWM', manchester: 'Manchester' };
/** The settings of the newer kinds are there only on a decoder of that kind. */
export interface DecoderCfg {
  id: string; kind: DecoderKind; /** role -> channel name */ ch: Record<string, string>; uart: UartCfg; spi: SpiCfg;
  can?: CanCfg; onewire?: OneWireCfg; pwm?: PwmCfg; manchester?: ManchesterCfg;
}

/** The channel roles of each decoder kind, in the order the panel shows them. */
export const DECODER_ROLES: Record<DecoderKind, string[]> = { uart: ['line'], i2c: ['scl', 'sda'], spi: ['clk', 'mosi', 'miso', 'cs'], can: ['line'], onewire: ['line'], pwm: ['line'], manchester: ['line'] };

/** One decoder in the file: its kind, its channels by role, and the settings of that kind only. */
export interface SavedDecoder { kind: DecoderKind; ch: Record<string, string>; uart?: UartCfg; spi?: SpiCfg; can?: CanCfg; onewire?: OneWireCfg; pwm?: PwmCfg; manchester?: ManchesterCfg }

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** The file form of the decoders (no ids; channels that are not set are left out). */
export function decodersToDoc(cfgs: DecoderCfg[]): SavedDecoder[] {
  return cfgs.map(c => {
    const ch: Record<string, string> = {};
    for (const r of DECODER_ROLES[c.kind]) if (c.ch[r]) ch[r] = c.ch[r];
    const d: SavedDecoder = { kind: c.kind, ch };
    if (c.kind === 'uart') d.uart = { ...c.uart };
    if (c.kind === 'spi') d.spi = { ...c.spi };
    if (c.kind === 'can') d.can = { ...CAN_DEFAULT, ...c.can };
    if (c.kind === 'onewire') d.onewire = { ...ONEWIRE_DEFAULT, ...c.onewire };
    if (c.kind === 'pwm') d.pwm = { ...PWM_DEFAULT, ...c.pwm };
    if (c.kind === 'manchester') d.manchester = { ...MANCHESTER_DEFAULT, ...c.manchester };
    return d;
  });
}

function uartOf(x: unknown): UartCfg {
  const u = isObj(x) ? x : {}, d = UART_DEFAULT;
  const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : def);
  return {
    baud: num(u.baud, 0, 1e9, d.baud),
    bits: Math.round(num(u.bits, 5, 9, d.bits)),
    parity: u.parity === 'even' || u.parity === 'odd' ? u.parity : 'none',
    stop: u.stop === 2 ? 2 : 1,
    invert: typeof u.invert === 'boolean' ? u.invert : d.invert,
    msbFirst: typeof u.msbFirst === 'boolean' ? u.msbFirst : d.msbFirst,
  };
}
function spiOf(x: unknown): SpiCfg {
  const s = isObj(x) ? x : {}, d = SPI_DEFAULT;
  const bits = typeof s.bits === 'number' && Number.isFinite(s.bits) ? Math.max(2, Math.min(32, Math.round(s.bits))) : d.bits;
  return {
    cpol: s.cpol === 1 ? 1 : s.cpol === 0 ? 0 : d.cpol,
    cpha: s.cpha === 1 ? 1 : s.cpha === 0 ? 0 : d.cpha,
    bits,
    msbFirst: typeof s.msbFirst === 'boolean' ? s.msbFirst : d.msbFirst,
    csActiveLow: typeof s.csActiveLow === 'boolean' ? s.csActiveLow : d.csActiveLow,
  };
}

const numIn = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : def);
const boolOr = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
function canOf(x: unknown): CanCfg {
  const c = isObj(x) ? x : {}, d = CAN_DEFAULT;
  return { rate: numIn(c.rate, 0, 1e8, d.rate), samplePoint: numIn(c.samplePoint, 0.5, 0.9, d.samplePoint) };
}
function onewireOf(x: unknown): OneWireCfg { const c = isObj(x) ? x : {}; return { overdrive: boolOr(c.overdrive, ONEWIRE_DEFAULT.overdrive) }; }
function pwmOf(x: unknown): PwmCfg { const c = isObj(x) ? x : {}; return { activeLow: boolOr(c.activeLow, PWM_DEFAULT.activeLow) }; }
function manchesterOf(x: unknown): ManchesterCfg {
  const c = isObj(x) ? x : {}, d = MANCHESTER_DEFAULT;
  return {
    rate: numIn(c.rate, 0, 1e9, d.rate),
    convention: c.convention === 'thomas' ? 'thomas' : c.convention === 'ieee' ? 'ieee' : d.convention,
    bits: Math.round(numIn(c.bits, 1, 32, d.bits)),
    msbFirst: boolOr(c.msbFirst, d.msbFirst),
  };
}

/** The decoders a circuit's `logic` value holds, with defaults for settings it leaves out. Entries of an unknown kind
 *  and anything that is not a decoder are skipped, so a hand-edited or newer file never breaks the panel. */
export function decodersFromDoc(logic: unknown, newId: () => string): DecoderCfg[] {
  const list = isObj(logic) && Array.isArray(logic.decoders) ? logic.decoders : [];
  const out: DecoderCfg[] = [];
  for (const x of list) {
    if (!isObj(x) || !DECODER_KINDS.includes(x.kind as DecoderKind)) continue;
    const kind = x.kind as DecoderKind, src = isObj(x.ch) ? x.ch : {};
    const ch: Record<string, string> = {};
    for (const r of DECODER_ROLES[kind]) ch[r] = typeof src[r] === 'string' ? (src[r] as string) : '';
    const c: DecoderCfg = { id: newId(), kind, ch, uart: uartOf(x.uart), spi: spiOf(x.spi) };
    if (kind === 'can') c.can = canOf(x.can);
    if (kind === 'onewire') c.onewire = onewireOf(x.onewire);
    if (kind === 'pwm') c.pwm = pwmOf(x.pwm);
    if (kind === 'manchester') c.manchester = manchesterOf(x.manchester);
    out.push(c);
  }
  return out;
}

/** The circuit's new `logic` value with these decoders: its other keys are kept, and with no decoders and nothing else
 *  the key goes (undefined), so a circuit that never had decoders saves as before. */
export function logicWithDecoders(logic: unknown, cfgs: DecoderCfg[]): Record<string, unknown> | undefined {
  const rest: Record<string, unknown> = isObj(logic) ? { ...logic } : {};
  delete rest.decoders;
  if (cfgs.length) return { ...rest, decoders: decodersToDoc(cfgs) };
  return Object.keys(rest).length ? rest : undefined;
}

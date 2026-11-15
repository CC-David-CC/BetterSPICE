// The logic-analyzer channels of the JS live engine, as the WASM engine gives them (engine.rs digital_names, record_digital;
// live.rs digital_channels, take_digital; bs-wasm digitalChannels, takeDigital): every part with digital values (Rust
// Device::digital) has channels "<part id>.<name>" of a width (1 for a bit, else a bus), fixed at load; the values are
// recorded at the start (every channel), after every accepted step and after a debugger command (the ones that changed),
// and drained by takeDigital as { t, ch, value } with NaN for an unknown value.
// A part of this engine gives its values with a method digital(out) (j2 parts: mcu, its GPIO block, ctrl, display, fsm,
// dac, ws2812); the devices.ts types whose Rust parts have channels are read here (logic.rs Logic, mixed.rs PwmGen,
// ics.rs Comparator and Timer555, digital.rs Chip for gate, thermal.rs Fuse and ThermR for pptc) and so are the ports of J1
// and J4 that have channels in Rust (logic, relay, amux, pwmctl, ledctl, vco, can, hbridge2, sw, pfd, divider, hbridge,
// gatedrv, pir / ultrasonic / touch, xo).
import type { Dev } from '../devices';

/** [name, width, value]: value NaN = unknown (Rust DigitalValue::UNKNOWN) */
export type DigOut = [string, number, number][];
const b = (v: unknown) => (v ? 1 : 0);
/** a part whose load gave an error (it is not built in Rust, so it has no channels); a warning keeps them */
const bad = (d: Dev) => d.loadDiags.some(x => x.severity !== 'warning');
const LOGIC = new Set(['not', 'and', 'or', 'nand', 'nor', 'xor']);
const FLOPS = new Set(['dff', 'jkff', 'tff', 'dlatch', 'srlatch']);

/** Device::digital of a part, false when it has none. */
export function digitalOf(d: Dev, out: DigOut): boolean {
  const f = (d as unknown as { digital?: (o: DigOut) => void }).digital;
  if (typeof f === 'function') { f.call(d, out); return true; }
  const x = d as unknown as Record<string, any>, t = d.part.type;
  // subckt.rs Equiv (j6/subckt.ts, its part the equivalent's): one unit's channels as they are, several units' with the
  // unit number after each name
  if (Array.isArray(x.units) && x.units.length && Array.isArray(x.units[0]) && x.units[0][0]?.part) {
    if (bad(d)) return false;
    if (x.units.length === 1) return digitalOf(x.units[0][0], out);
    const n0 = out.length;
    x.units.forEach(([u]: [Dev], k: number) => { const v: DigOut = []; digitalOf(u, v); for (const [nm, w, val] of v) out.push([`${nm}${k + 1}`, w, val]); });
    return out.length > n0;
  }
  if (LOGIC.has(t)) { out.push(['out', 1, b(x.out?.[0])]); return true; }
  if (FLOPS.has(t)) { out.push(['q', 1, b(x.out?.[0])]); return true; }
  switch (t) {
    case 'counter4': out.push(['q', 4, Number(x.state) & 15]); return true;
    case 'pwmgen': case 'comparator': out.push(['out', 1, b(x.high)]); return true;
    case 'timer555': out.push(['q', 1, b(x.q)]); return true;
    case 'fuse': out.push(['blown', 1, b(x.blown)]); return true;
    // thermal.rs ThermR (a pptc only): tripped while R at the last linearisation temperature (t_last, the solve's own,
    // not the accepted one) is above 100 r_ref, r_ref the post-trip one after the first trip
    case 'pptc':
      if (x.pptc === null || x.pptc === undefined || typeof x.r !== 'function' || !x.law) return false;
      out.push(['tripped', 1, b(x.r(x.tLast)[0] > 100 * x.pptc)]); return true;
    case 'gate': out.push(['in', Math.min(64, Number(x.nin) || 1), Number(x.lv) || 0], ['out', 1, Number(x.outNow) || 0]); return true;
    // the ports of J1 (j1/) and J4 (j4/), read from their fields: digital.rs Chip, relay.rs Relay, amux.rs Amux, ctrl_pwm.rs
    // PwmCtl (pwmctl, ledctl), blocks.rs Vco, iface.rs Can, power2.rs Hbridge2
    case 'logic':
      if (!x.ok || !Array.isArray(x.ins) || !Array.isArray(x.outs)) return false;
      out.push(['in', Math.min(64, x.ins.length), Number(x.lv) || 0], ['out', Math.min(64, x.outs.length), Number(x.outNow) || 0]); return true;
    case 'relay': case 'relay_latch':
      if (typeof x.driven !== 'function' || typeof x.uiState !== 'function' || !x.ok) return false;
      out.push(['coil', 1, b(x.driven())], ['state', 1, b(x.uiState() > 0.5)]); return true;
    case 'amux':
      if (!x.ok || !Array.isArray(x.secs)) return false;
      x.secs.forEach((sc: { cur: number | null }, i: number) => out.push([x.secs.length === 1 ? 'ch' : `ch${i}`, 5, sc.cur ?? 31]));
      return true;
    case 'pwmctl': case 'ledctl':
      if (!x.gate || typeof x.gate.high !== 'function' || d.loadDiags.length) return false;
      out.push(['gate', 1, b(x.gate.high())], ['run', 1, b(x.run)]); return true;
    case 'vco': if (d.loadDiags.length) return false; out.push(['out', 1, b(x.high)]); return true;
    case 'can': if (typeof x.bits !== 'number' || d.loadDiags.length) return false; out.push(['dominant', 1, b(x.bits & 4)]); return true;
    case 'hbridge2': if (!x.ok || !Array.isArray(x.ins) || d.loadDiags.length) return false; out.push(['in', x.ins.length, Number(x.lv) || 0]); return true;
    // switch.rs Sw, blocks.rs Pfd and Divider, ctrl.rs Hbridge and GateDrv, modules.rs Module, osc.rs Xo (J4's j4/ ports)
    case 'sw': if (!x.ok || typeof x.width !== 'number') return false; out.push(['state', x.width, x.width === 1 ? b(x.state !== 0) : Number(x.state) || 0]); return true;
    case 'pfd': if (!x.up?.edge || !x.dn?.edge || bad(d)) return false; out.push(['up', 1, b(x.up.edge.target > 0)], ['dn', 1, b(x.dn.edge.target > 0)]); return true;
    case 'divider': if (typeof x.high !== 'function' || !x.out || bad(d)) return false; out.push(['out', 1, b(x.high())]); return true;
    case 'hbridge': if (!x.ok || !Array.isArray(x.lv) || bad(d)) return false; out.push(['in1', 1, b(x.lv[0])], ['in2', 1, b(x.lv[1])]); return true;
    case 'gatedrv': {
      if (!x.ok || !Array.isArray(x.outs) || !x.outs.length || bad(d)) return false;
      const names = x.outs.length === 2 ? ['ho', 'lo'] : x.outs[0][2] ? ['ho'] : ['out'];
      x.outs.forEach((o: [{ high: () => boolean }, number, boolean], k: number) => out.push([names[k], 1, b(o[0].high())]));
      return true;
    }
    case 'pir': case 'ultrasonic': case 'touch': if (!x.ok || !x.lvl || bad(d)) return false; out.push(['out', 1, b(x.lvl.target > 0.5)]); return true;
    case 'xo': if (!x.edge || bad(d)) return false; out.push(['out', 1, b(x.running && x.edge.target > 0.5)]); return true;
  }
  return j6Digital(d, x, t, out);
}

/** The channels of J6's ports (j6/), read from their fields as each Rust part's Device::digital gives them (beta hunt HM2-4:
 *  none of them had a channel): ctrl_uc.rs Uc384x, prot.rs Thyristor, ssr.rs Ssr, opto.rs Opto, power2.rs Charger, mech.rs
 *  Encoder and Solenoid, iface.rs LvlShift / Rs485 / Rs232 / Isolator, sensors.rs Hall, blocks.rs Adc / Sh / Deadtime / Uvlo /
 *  Ocp, analog.rs Timer556, ctrl.rs Supervisor, motors.rs Bldc, modules.rs PdmMic, models_b.rs Irrx (subckt.rs Equiv in digitalOf). */
function j6Digital(d: Dev, x: Record<string, any>, t: string, out: DigOut): boolean {
  if (x.ok === false || bad(d)) return false;
  switch (t) {
    case 'uc384x': if (!x.eo) return false; out.push(['out', 1, b(x.eo.target > 0.5)], ['run', 1, b(x.run)]); return true;
    case 'scr': case 'triac': case 'diac': case 'gdt': if (!x.th?.main) return false; out.push(['on', 1, b(x.th.main.on())]); return true;
    case 'ssr': if (typeof x.on !== 'function' || !x.input) return false; out.push(['state', 1, b(x.on())]); return true;
    case 'opto':
      if (!x.out) return false;
      if (x.out.kind === 'triac') { out.push(['state', 1, b(x.out.tr.on())]); return true; }
      if (x.out.kind === 'logic') { out.push(['out_low', 1, b(x.out.on)]); return true; }
      return false;
    // power2.rs ChgState::Charging (j6/power2.ts const enum Chg: Off 0, Charging 1, Done 2)
    case 'charger': if (typeof x.st !== 'number' || !x.pv) return false; out.push(['charging', 1, b(x.st === 1)]); return true;
    case 'encoder': if (!x.a?.closed || !x.b?.closed) return false; out.push(['A', 1, b(x.a.closed())], ['B', 1, b(x.b.closed())]); return true;
    case 'solenoid': if (typeof x.x !== 'number' || typeof x.stroke !== 'number') return false; out.push(['in', 1, b(x.x > 0.5 * x.stroke)]); return true;
    case 'lvlshift': if (!Array.isArray(x.ch) || !x.ch.length) return false; out.push(['io', 2 * x.ch.length + 1, Number(x.bits) || 0]); return true;
    case 'rs485': if (typeof x.bits !== 'number' || !x.ro) return false; out.push(['RO', 1, b((x.bits & 8) === 8)]); return true;
    case 'rs232': if (typeof x.bits !== 'number' || !x.vp) return false; out.push(['in', 4, x.bits]); return true;
    case 'isolator': if (!Array.isArray(x.chans) || !x.chans.length) return false; out.push(['in', x.chans.length, x.bits & 0xff]); return true;
    case 'hall': if (typeof x.kind !== 'string' || x.kind === 'linear') return false; out.push(['out_low', 1, b(x.on)]); return true;
    case 'adc':
      if (typeof x.code !== 'number' || !x.built) return false;
      out.push(['d', Math.min(64, x.bits), x.code]);
      if (x.sd) out.push(['bs', 1, b(x.bit)]);
      return true;
    case 'sh': if (!x.ctrl || !x.track) return false; out.push(['track', 1, b(x.ctrl.state)]); return true;
    case 'deadtime': if (!x.a?.edge || !x.b?.edge) return false; out.push(['outA', 1, b(x.a.edge.target > 0)], ['outB', 1, b(x.b.edge.target > 0)]); return true;
    case 'uvlo': if (!x.th || !x.out) return false; out.push(['ok', 1, b(x.th.state)]); return true;
    case 'ocp': if (!x.out) return false; out.push(['fault', 1, b(x.fault)]); return true;
    // analog.rs Timer556: both halves' Timer555 channels, one after the other (the same names twice, as Rust)
    case 'timer556': { if (!x.a || !x.b) return false; const n0 = out.length; digitalOf(x.a, out); digitalOf(x.b, out); return out.length > n0; }
    case 'supervisor': if (!x.out || typeof x.out.high !== 'function') return false; out.push(['out', 1, b(x.out.high())]); return true;
    case 'bldc': if (!Array.isArray(x.halls) || !x.halls.length) return false; out.push(['hall', 3, Number(x.hallBits) || 0]); return true;
    case 'mic': if (d.part.variant !== 'mems_pdm' || !x.drive) return false; out.push(['data', 1, b(x.bit)]); return true;
    case 'irrx': if (!x.lvl) return false; out.push(['out', 1, b(x.lvl.target > 0.5)]); return true;
  }
  return false;
}

/** The channels of a loaded circuit and the edges recorded since the last take. */
export class DigitalLog {
  names: { name: string; width: number; part: string }[] = [];
  devs: Dev[] = [];
  last: number[] = [];
  t: number[] = []; ch: number[] = []; value: number[] = [];
  private buf: DigOut = [];
  /** the parts' channels, fixed from here (engine.rs Engine::new) */
  constructor(devs: Dev[]) {
    for (const d of devs) {
      this.buf.length = 0;
      if (!digitalOf(d, this.buf) || !this.buf.length) continue;
      this.devs.push(d);
      for (const [n, w] of this.buf) this.names.push({ name: `${d.id}.${n}`, width: w, part: d.id });
    }
  }
  /** engine.rs record_digital: every value on the first call, else the ones that changed */
  record(t: number) {
    if (!this.devs.length) return;
    const first = this.last.length === 0;
    let k = 0;
    for (const d of this.devs) {
      this.buf.length = 0;
      digitalOf(d, this.buf);
      for (const [, , v] of this.buf) {
        if (first) { this.last.push(v); this.push(t, k, v); }
        else if (k < this.last.length && !Object.is(this.last[k], v) && !(Number.isNaN(v) && Number.isNaN(this.last[k]))) { this.last[k] = v; this.push(t, k, v); }
        k++;
      }
    }
  }
  private push(t: number, k: number, v: number) {
    // a log nobody drains (a script run without a logic analyzer) stops growing at 4 M edges
    if (this.t.length >= 4e6) return;
    this.t.push(t); this.ch.push(k); this.value.push(v);
  }
  take(): { t: Float64Array; ch: Uint32Array; value: Float64Array } {
    const r = { t: Float64Array.from(this.t), ch: Uint32Array.from(this.ch), value: Float64Array.from(this.value) };
    this.t = []; this.ch = []; this.value = [];
    return r;
  }
}
